use crate::controller::{Before, Change};
use super::permissions::{
    enforce_action_and_field_write_rules, enforce_record_access, hidden_fields_for_actor,
    mask_write_response,
};
use super::schema::{apply_schema_defaults, reject_unsaved_unique_defaults};
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{AvailableAction, CreateNotificationInput, DocumentRecord};
use crate::rules::evaluate_routing_rule;
use crate::store::WorkflowTransitionParams;
use ovf_core::{DocumentState, WorkflowAfterAction, WorkflowTransitionSpec};
use uuid::Uuid;

fn actor_can_execute_transition(
    actor: &Principal,
    doc: &DocumentRecord,
    tr: &WorkflowTransitionSpec,
) -> bool {
    if tr.forbid_creator && actor.user_id() == doc.created_by {
        return false;
    }
    if matches!(tr.action.as_str(), "approve" | "reject")
        && doc.approval_chain.as_ref().is_some_and(|chain| !chain.can_review(actor.user_id()))
    {
        return false;
    }
    let actor_roles = actor.role_names();
    let has_allowed = tr
        .allowed_roles
        .iter()
        .any(|allowed| actor_roles.contains(&allowed.as_str()));
    if !has_allowed {
        return false;
    }
    if tr.enforce_required_role {
        if let Some(required) = doc.required_role.as_deref() {
            // Admin satisfies any approval tier; otherwise actor must hold the snapshotted tier.
            let satisfies = actor_roles.contains(&"admin") || actor_roles.contains(&required);
            if !satisfies {
                return false;
            }
        }
    }
    true
}

impl DocumentService {
    async fn direct_allowed(&self, actor: &Principal, doc: &DocumentRecord) -> Result<bool> {
        let Some(rule) = actor.approval_rules.iter()
            .find(|rule| rule.app == doc.app && rule.doctype == doc.doctype)
        else { return Ok(false) };
        Ok(doc.status == ovf_core::DocumentState::Draft && doc.approval_chain.is_none()
            && rule.allows_direct(&doc.data)? && !self.store.requires_review(doc).await?)
    }

    pub async fn available_actions(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AvailableAction>> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Read,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let _ = hidden_fields_for_actor(actor, &perm_rules)?;
        let Some(wf) = &registered.metadata.workflow else {
            return Ok(Vec::new());
        };
        let record = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        enforce_record_access(actor, &perm_rules, &record, Action::Read)?;
        if self
            .authorizer
            .authorize(
                actor,
                record.tenant_id,
                &registered.app,
                &registered.metadata.name,
                Some(record.id),
                Action::Workflow,
            )
            .is_err()
        {
            return Ok(Vec::new());
        }
        let current_wf = record
            .workflow_state
            .as_deref()
            .or_else(|| wf.initial_state().map(|s| s.name.as_str()))
            .unwrap_or("");
        let mut actions = Vec::new();
        let direct = wf.find_transition(current_wf, "confirm_direct").is_some()
            && self.direct_allowed(actor, &record).await?;
        for tr in wf.transitions_from(current_wf) {
            if tr.action == "confirm_direct" && (!direct
                || enforce_record_access(actor, &perm_rules, &record, Action::Update).is_err()
                || enforce_action_and_field_write_rules(actor, &perm_rules, Action::Update, None, None).is_err())
            {
                continue;
            }
            if !direct && tr.action == "request_signature" { continue; }
            if direct && matches!(tr.action.as_str(), "request_approval" | "report_completion") {
                continue;
            }
            if !actor_can_execute_transition(actor, &record, tr)
                || !ovf_core::conditions_match(
                    &tr.conditions,
                    &registered.metadata.fields,
                    &record.data,
                )
            {
                continue;
            }
            if let Some(target) = wf.state(&tr.to_state) {
                let permission = match target.doc_status {
                    DocumentState::Submitted => Action::Submit,
                    DocumentState::Cancelled => Action::Cancel,
                    DocumentState::Draft => Action::Workflow,
                };
                if enforce_record_access(actor, &perm_rules, &record, permission).is_err() {
                    continue;
                }
                if target.doc_status == DocumentState::Submitted
                    && enforce_action_and_field_write_rules(
                        actor,
                        &perm_rules,
                        Action::Submit,
                        None,
                        None,
                    )
                    .is_err()
                {
                    continue;
                }
                if target.doc_status == DocumentState::Cancelled
                    && enforce_action_and_field_write_rules(
                        actor,
                        &perm_rules,
                        Action::Cancel,
                        None,
                        None,
                    )
                    .is_err()
                {
                    continue;
                }
                let review = record.approval_chain.as_ref().filter(|_| tr.action == "approve");
                let target = if review.is_some_and(|c| c.more_after_this()) {
                    wf.state(current_wf).ok_or(EngineError::Denied)?
                } else { target };
                actions.push(AvailableAction {
                    action: tr.action.clone(),
                    label: review.map_or_else(|| tr.label.clone(), |c|
                        format!("Duyệt cấp {}/{}", c.completed + 1, c.reviewers.len())),
                    to_state: target.name.clone(),
                    to_state_label: target.label.clone(),
                    target_doc_status: target.doc_status,
                    require_comment: tr.require_comment,
                });
            }
        }
        Ok(actions)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn execute_workflow(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
        action: &str,
        comment: Option<String>,
    ) -> Result<DocumentRecord> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        let Some(wf) = &registered.metadata.workflow else {
            return Err(EngineError::Conflict(format!(
                "{}.{} does not declare a workflow",
                registered.app, registered.metadata.name
            )));
        };
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Workflow,
        )?;
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let _ = hidden_fields_for_actor(actor, &perm_rules)?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }

        let cleaned_comment = comment
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());
        if let Some(ref c) = cleaned_comment {
            if c.chars().count() > 500 {
                return Err(EngineError::BadRequest(
                    "comment must be at most 500 characters".into(),
                ));
            }
        }

        let mut record = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        enforce_record_access(actor, &perm_rules, &record, Action::Read)?;
        let unique_defaults = reject_unsaved_unique_defaults(&registered.metadata, &record.data);
        apply_schema_defaults(&registered.metadata, &mut record.data);

        let current_wf = record
            .workflow_state
            .clone()
            .or_else(|| wf.initial_state().map(|s| s.name.clone()))
            .ok_or_else(|| EngineError::Internal("missing initial workflow state".into()))?;

        let Some(transition) = wf.find_transition(&current_wf, action) else {
            return Err(EngineError::Conflict(format!(
                "action '{action}' is not valid from workflow state '{current_wf}'"
            )));
        };
        let target_state = wf
            .state(&transition.to_state)
            .ok_or_else(|| EngineError::Internal("invalid workflow target state".into()))?;

        if action == "confirm_direct" {
            if !self.direct_allowed(actor, &record).await? {
                return Err(EngineError::Conflict("Chứng từ cần duyệt. Hãy tải lại để xem quy trình hiện tại.".into()));
            }
            enforce_record_access(actor, &perm_rules, &record, Action::Update)?;
            enforce_action_and_field_write_rules(actor, &perm_rules, Action::Update, None, None)?;
        }
        let row_action = match target_state.doc_status {
            DocumentState::Submitted => Action::Submit,
            DocumentState::Cancelled => Action::Cancel,
            DocumentState::Draft => Action::Workflow,
        };
        enforce_record_access(actor, &perm_rules, &record, row_action)?;
        if !actor_can_execute_transition(actor, &record, transition)
            || !ovf_core::conditions_match(
                &transition.conditions,
                &registered.metadata.fields,
                &record.data,
            )
        {
            return Err(EngineError::Denied);
        }
        if target_state.doc_status == DocumentState::Submitted {
            enforce_action_and_field_write_rules(actor, &perm_rules, Action::Submit, None, None)?;
        } else if target_state.doc_status == DocumentState::Cancelled {
            enforce_action_and_field_write_rules(actor, &perm_rules, Action::Cancel, None, None)?;
        }
        if transition.require_comment && cleaned_comment.is_none() {
            return Err(EngineError::BadRequest(format!(
                "comment is required for workflow action '{action}'"
            )));
        }

        // Same condition as storing the filled data below.
        let store_data = record.status == DocumentState::Draft
            && target_state.doc_status != DocumentState::Cancelled;
        if store_data {
            unique_defaults?;
        }

        let initial_name = wf.initial_state().map(|s| s.name.as_str()).unwrap_or("");
        let leaving_initial = current_wf == initial_name;
        let mut chain = record.approval_chain.clone();
        let mut intermediate = false;
        if leaving_initial && action == "request_approval" {
            chain = actor.approval_rules.iter()
                .find(|rule| rule.app == app && rule.doctype == doctype)
                .map(|rule| rule.route(&record.data, &record.created_by, actor.user_id()))
                .transpose()?.flatten();
        } else if target_state.name == initial_name {
            chain = None;
        } else if let Some(review) = &mut chain {
            if action == "approve" {
                intermediate = review.more_after_this();
                review.completed += 1;
            } else if target_state.doc_status == DocumentState::Submitted {
                return Err(EngineError::Denied);
            }
        }
        // A partial approval is audited like any other workflow action, but cannot
        // submit stock, run submit hooks, or release the draft for editing.
        let target_state = if intermediate {
            wf.state(&current_wf).ok_or(EngineError::Denied)?
        } else { target_state };

        let change = Change { actor, app: &registered.app, doctype: &registered.metadata.name, data: &record.data, previous: Some(&record) };
        self.before_change(Before::Workflow, &change)?;
        if target_state.doc_status != DocumentState::Cancelled {
            self.before_change(Before::Validate, &change)?;
        }
        // Re-validate full document before requesting approval or entering submitted state
        if leaving_initial || target_state.doc_status == DocumentState::Submitted {
            self.active_registry(&custom_reg)
                .validate_document(&registered.app, &registered.metadata.name, &record.data)
                .map_err(EngineError::Validation)?;
        }

        if target_state.doc_status != DocumentState::Cancelled {
            self.verify_link_references(actor, self.active_registry(&custom_reg), &registered.app, &registered.metadata, &record.data).await?;
        }
        self.verify_attachment_references(
            actor,
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &record.data,
        )
        .await?;
        let marketplace_pin = self.validate_extensions(
            actor,
            &registered.app,
            &registered.metadata.name,
            "workflow",
            &record.data,
        )
        .await?;

        if target_state.doc_status != DocumentState::Cancelled {
            self.before_change(Before::Validated, &change)?;
        }
        self.before_change(match target_state.doc_status {
            DocumentState::Submitted => Before::Submit,
            DocumentState::Cancelled => Before::Cancel,
            DocumentState::Draft => Before::Save,
        }, &change)?;

        // Evaluate versioned GoRules ZEN routing rule when leaving initial draft into review
        let (next_required_role, next_rule_version) =
            if leaving_initial && target_state.doc_status == DocumentState::Draft {
                if let Some(rule_id) = wf.routing_rule.as_deref() {
                    let decision = evaluate_routing_rule(rule_id, &record.data).await?;
                    (Some(decision.required_role), Some(decision.rule_version))
                } else if !wf.routing_rules.is_empty() {
                    let rule = wf
                        .routing_rules
                        .iter()
                        .find(|rule| {
                            ovf_core::conditions_match(
                                &rule.conditions,
                                &registered.metadata.fields,
                                &record.data,
                            )
                        })
                        .ok_or_else(|| {
                            EngineError::BadRequest(
                                "no workflow routing rule matches this document".into(),
                            )
                        })?;
                    (
                        Some(rule.required_role.clone()),
                        Some(i32::try_from(wf.version).map_err(|_| {
                            EngineError::BadRequest("workflow version too large".into())
                        })?),
                    )
                } else {
                    (None, None)
                }
            } else if target_state.name == initial_name {
                // Reopened back to draft: clear previous routing snapshot so next submission re-evaluates
                (None, None)
            } else {
                (record.required_role.clone(), record.workflow_rule_version)
            };

        let notify_in_app = transition
            .after_actions
            .as_ref()
            .is_some_and(|actions| actions.contains(&WorkflowAfterAction::NotifyCreator));
        let notify_legacy =
            transition.after_actions.is_none() && record.created_by != actor.user_id();
        let notification = if notify_in_app || notify_legacy {
            let severity = match target_state.doc_status {
                DocumentState::Submitted => "success",
                DocumentState::Cancelled => "warning",
                DocumentState::Draft => "info",
            };
            let input = CreateNotificationInput {
                recipient_user_id: record.created_by.clone(),
                title: if notify_in_app {
                    "Hồ sơ của bạn đã chuyển bước".into()
                } else {
                    format!(
                        "{} {} ({})",
                        record.doc_no.as_deref().unwrap_or(&record.doctype),
                        transition.label,
                        target_state.label
                    )
                },
                body: if notify_in_app {
                    "Mở hồ sơ để xem trạng thái hiện tại của quy trình.".into()
                } else {
                    format!(
                        "Người dùng {} đã thực hiện '{}' trên {}.{}",
                        actor.user_id(),
                        transition.action,
                        record.app,
                        record.doctype
                    )
                },
                severity: severity.into(),
                app: Some(record.app.clone()),
                doctype: Some(record.doctype.clone()),
                document_id: Some(id),
            };
            Some(crate::platform::NotificationDelivery {
                send_email: notify_legacy
                    && self
                        .notification_email_enabled(actor.tenant_id(), &input.recipient_user_id)
                        .await?,
                input,
            })
        } else {
            None
        };

        let mut rec = self
            .store
            .workflow_transition(WorkflowTransitionParams {
                marketplace_pin,
                tenant_id: actor.tenant_id(),
                notification,
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                id,
                expected_version,
                expected_workflow_state: current_wf,
                next_workflow_state: target_state.name.clone(),
                next_doc_status: target_state.doc_status,
                // Store exactly what was validated, so a later schema default cannot change it.
                data: store_data.then_some(record.data),
                next_required_role,
                next_rule_version,
                approval_chain: chain,
                action: transition.action.clone(),
                comment: cleaned_comment,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.workflow_transitioned", actor.user_id())
            .await;
        mask_write_response(actor, &perm_rules, &mut rec);
        Ok(rec)
    }
}
