use crate::auth::Principal;
use crate::authz::{Action, CedarAuthorizer};
use crate::error::{EngineError, Result};
use crate::model::{
    AuditEntry, AvailableAction, DocumentRecord, LinkOption, ListQuery, ListResult, OutboxEvent,
};
use crate::rules::evaluate_routing_rule;
use crate::store::{
    CreateDocumentParams, DocumentStore, TransitionDocumentParams, UpdateDocumentParams,
    WorkflowTransitionParams,
};
use ovf_core::{
    AppRegistry, DocType, DocumentState, RegisteredDocType, WorkflowTransitionSpec, CUSTOM_APP_ID,
};
use serde_json::Value;
use std::sync::Arc;
use uuid::Uuid;

fn extract_unique_values(doc: &DocType, data: &Value) -> Vec<(String, String)> {
    let Some(obj) = data.as_object() else {
        return Vec::new();
    };
    let mut pairs = Vec::new();
    for field in &doc.fields {
        if !field.unique {
            continue;
        }
        let Some(val) = obj.get(&field.name) else {
            continue;
        };
        let normalized = match val {
            Value::Null => continue,
            Value::String(s) => s.trim().to_string(),
            Value::Number(n) => n.to_string(),
            _ => continue,
        };
        if !normalized.is_empty() {
            pairs.push((field.name.clone(), normalized));
        }
    }
    pairs
}

fn value_as_display(val: Option<&Value>) -> Option<String> {
    match val? {
        Value::Null => None,
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn to_link_option(doc: &DocType, record: DocumentRecord) -> LinkOption {
    let first_unique = doc
        .fields
        .iter()
        .find(|f| f.unique)
        .and_then(|f| value_as_display(record.data.get(&f.name)));
    let value = record
        .doc_no
        .clone()
        .or(first_unique)
        .unwrap_or_else(|| record.id.to_string());

    let title = doc
        .title_field
        .as_deref()
        .and_then(|tf| value_as_display(record.data.get(tf)));
    let label = match title {
        Some(t) if t != value => format!("{value} — {t}"),
        _ => value.clone(),
    };

    LinkOption {
        id: record.id,
        value,
        label,
        status: record.status,
    }
}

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

pub struct DocumentService {
    registry: Arc<AppRegistry>,
    authorizer: Arc<CedarAuthorizer>,
    store: Arc<dyn DocumentStore>,
}

impl DocumentService {
    pub fn new(
        registry: Arc<AppRegistry>,
        authorizer: Arc<CedarAuthorizer>,
        store: Arc<dyn DocumentStore>,
    ) -> Self {
        Self {
            registry,
            authorizer,
            store,
        }
    }

    async fn resolve_standalone_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<(Option<AppRegistry>, RegisteredDocType)> {
        let (custom_registry, registered) = if app == CUSTOM_APP_ID {
            let custom_docs = self.store.list_custom_doctypes(tenant_id).await?;
            let reg = self
                .registry
                .with_custom_doctypes(custom_docs)
                .map_err(EngineError::Internal)?;
            let found = reg
                .doctype(app, doctype)
                .ok_or_else(|| EngineError::DocTypeNotFound {
                    app: app.into(),
                    doctype: doctype.into(),
                })?;
            (Some(reg), found)
        } else {
            let found = self
                .registry
                .doctype(app, doctype)
                .ok_or_else(|| EngineError::DocTypeNotFound {
                    app: app.into(),
                    doctype: doctype.into(),
                })?;
            (None, found)
        };
        if registered.metadata.is_child {
            return Err(EngineError::BadRequest(format!(
                "child DocType {}.{} cannot be accessed standalone",
                registered.app, registered.metadata.name
            )));
        }
        Ok((custom_registry, registered))
    }

    fn active_registry<'a>(&'a self, custom: &'a Option<AppRegistry>) -> &'a AppRegistry {
        custom.as_ref().unwrap_or(&self.registry)
    }

    pub async fn list_custom_doctypes(&self, actor: &Principal) -> Result<Vec<RegisteredDocType>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            "_schema",
            None,
            Action::List,
        )?;
        let docs = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        Ok(docs
            .into_iter()
            .map(|metadata| RegisteredDocType {
                app: CUSTOM_APP_ID.into(),
                metadata,
            })
            .collect())
    }

    pub async fn create_custom_doctype(
        &self,
        actor: &Principal,
        doc: DocType,
    ) -> Result<RegisteredDocType> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            &doc.name,
            None,
            Action::ManageSchema,
        )?;
        let mut existing = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        if existing.iter().any(|d| d.name == doc.name) {
            return Err(EngineError::Conflict(format!(
                "custom DocType '{}' already exists",
                doc.name
            )));
        }
        existing.push(doc.clone());
        self.registry
            .with_custom_doctypes(existing)
            .map_err(EngineError::BadRequest)?;
        let saved = self
            .store
            .create_custom_doctype(actor.tenant_id(), doc, actor.user_id())
            .await?;
        Ok(RegisteredDocType {
            app: CUSTOM_APP_ID.into(),
            metadata: saved,
        })
    }

    pub async fn validate_document_for_actor(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        data: &Value,
    ) -> Result<RegisteredDocType> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, data)
            .map_err(EngineError::Validation)?;
        Ok(registered)
    }

    pub async fn list(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        self.store
            .list(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                query,
            )
            .await
    }

    pub async fn lookup(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: Option<u32>,
    ) -> Result<Vec<LinkOption>> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::List,
        )?;
        let bounded = limit.unwrap_or(20).clamp(1, 20);
        let rows = self
            .store
            .search(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                query_text,
                bounded,
            )
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| to_link_option(&registered.metadata, r))
            .collect())
    }

    pub async fn read(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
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
        let record = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        self.authorizer.authorize(
            actor,
            record.tenant_id,
            &registered.app,
            &registered.metadata.name,
            Some(record.id),
            Action::Read,
        )?;
        Ok(record)
    }

    pub async fn create(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        data: Value,
        idempotency_key: Option<String>,
    ) -> Result<DocumentRecord> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            None,
            Action::Create,
        )?;
        if let Some(ref key) = idempotency_key {
            let trimmed = key.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 200 {
                return Err(EngineError::BadRequest(
                    "Idempotency-Key must be 1..=200 non-blank characters".into(),
                ));
            }
        }
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;

        let unique_values = extract_unique_values(&registered.metadata, &data);
        let initial_workflow_state = registered
            .metadata
            .workflow
            .as_ref()
            .and_then(|wf| wf.initial_state().map(|s| s.name.clone()));

        self.store
            .create(CreateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                doctype_version: registered.metadata.version,
                naming_series: registered.metadata.naming_series,
                initial_workflow_state,
                unique_values,
                data,
                actor_id: actor.user_id().to_string(),
                idempotency_key: idempotency_key.map(|k| k.trim().to_string()),
            })
            .await
    }

    pub async fn update(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
        data: Value,
    ) -> Result<DocumentRecord> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Update,
        )?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;

        let unique_values = extract_unique_values(&registered.metadata, &data);
        let required_workflow_state = registered
            .metadata
            .workflow
            .as_ref()
            .and_then(|wf| wf.initial_state().map(|s| s.name.clone()));

        self.store
            .update(UpdateDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                doctype_version: registered.metadata.version,
                expected_version,
                required_workflow_state,
                unique_values,
                data,
                actor_id: actor.user_id().to_string(),
            })
            .await
    }

    pub async fn submit(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
    ) -> Result<DocumentRecord> {
        let (custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        if !registered.metadata.is_submittable {
            return Err(EngineError::Conflict(format!(
                "{}.{} is not submittable",
                registered.app, registered.metadata.name
            )));
        }
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Submit,
        )?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        let existing = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &existing.data)
            .map_err(EngineError::Validation)?;

        self.store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Submitted,
                actor_id: actor.user_id().to_string(),
            })
            .await
    }

    pub async fn cancel(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
        expected_version: i64,
    ) -> Result<DocumentRecord> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        if !registered.metadata.is_submittable {
            return Err(EngineError::Conflict(format!(
                "{}.{} is not submittable",
                registered.app, registered.metadata.name
            )));
        }
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Cancel,
        )?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }

        self.store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Cancelled,
                actor_id: actor.user_id().to_string(),
            })
            .await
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

        let record = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;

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

        self.store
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
            .await
    }

    pub async fn audit(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(id),
            Action::Audit,
        )?;
        self.store
            .audit(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await
    }

    pub async fn list_outbox(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<Vec<OutboxEvent>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "outbox",
            None,
            Action::Outbox,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        self.store.list_outbox(actor.tenant_id(), bounded).await
    }
}
