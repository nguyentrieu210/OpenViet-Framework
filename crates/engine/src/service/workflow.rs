use super::permissions::{enforce_action_and_field_write_rules, hidden_fields_for_actor};
use super::schema::apply_schema_defaults;
use super::DocumentService;
use crate::auth::Principal;
use crate::authz::Action;
use crate::error::{EngineError, Result};
use crate::model::{AvailableAction, CreateNotificationInput, DocumentRecord};
use crate::rules::evaluate_routing_rule;
use crate::store::WorkflowTransitionParams;
use ovf_core::{DocumentState, WorkflowTransitionSpec};
use uuid::Uuid;

fn actor_can_execute_transition(
    actor: &Principal,
    doc: &DocumentRecord,
    tr: &WorkflowTransitionSpec,
) -> bool {
    if tr.forbid_creator && actor.user_id() == doc.created_by {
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
        for tr in wf.transitions_from(current_wf) {
            if !actor_can_execute_transition(actor, &record, tr) {
                continue;
            }
            if let Some(target) = wf.state(&tr.to_state) {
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
                actions.push(AvailableAction {
                    action: tr.action.clone(),
                    label: tr.label.clone(),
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

        if !actor_can_execute_transition(actor, &record, transition) {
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

        // Re-validate full document before requesting approval or entering submitted state
        let initial_name = wf.initial_state().map(|s| s.name.as_str()).unwrap_or("");
        let leaving_initial = current_wf == initial_name;
        if leaving_initial || target_state.doc_status == DocumentState::Submitted {
            self.active_registry(&custom_reg)
                .validate_document(&registered.app, &registered.metadata.name, &record.data)
                .map_err(EngineError::Validation)?;
        }

        // Evaluate versioned GoRules ZEN routing rule when leaving initial draft into review
        let (next_required_role, next_rule_version) =
            if leaving_initial && target_state.doc_status == DocumentState::Draft {
                if let Some(rule_id) = wf.routing_rule.as_deref() {
                    let decision = evaluate_routing_rule(rule_id, &record.data).await?;
                    (Some(decision.required_role), Some(decision.rule_version))
                } else {
                    (None, None)
                }
            } else if target_state.name == initial_name {
                // Reopened back to draft: clear previous routing snapshot so next submission re-evaluates
                (None, None)
            } else {
                (record.required_role.clone(), record.workflow_rule_version)
            };

        let rec = self
            .store
            .workflow_transition(WorkflowTransitionParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                expected_workflow_state: current_wf,
                next_workflow_state: target_state.name.clone(),
                next_doc_status: target_state.doc_status,
                next_required_role,
                next_rule_version,
                action: transition.action.clone(),
                comment: cleaned_comment,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.workflow_transitioned", actor.user_id()).await;
        if rec.created_by != actor.user_id() {
            let severity = match target_state.doc_status {
                DocumentState::Submitted => "success",
                DocumentState::Cancelled => "warning",
                DocumentState::Draft => "info",
            };
            let _ = self
                .store
                .create_notification(
                    actor.tenant_id(),
                    CreateNotificationInput {
                        recipient_user_id: rec.created_by.clone(),
                        title: format!(
                            "{} {} ({})",
                            rec.doc_no.as_deref().unwrap_or(&rec.doctype),
                            transition.label,
                            target_state.label
                        ),
                        body: format!(
                            "Người dùng {} đã thực hiện '{}' trên {}.{}",
                            actor.user_id(),
                            transition.action,
                            rec.app,
                            rec.doctype
                        ),
                        severity: severity.into(),
                        app: Some(rec.app.clone()),
                        doctype: Some(rec.doctype.clone()),
                        document_id: Some(rec.id),
                    },
                )
                .await;
        }
        Ok(rec)
    }
}