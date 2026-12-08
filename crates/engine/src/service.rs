use crate::auth::Principal;
use crate::authz::{Action, CedarAuthorizer};
use crate::blob::{
    sanitize_content_type, sanitize_filename, sha256_hex, BlobStore, MemoryBlobStore,
    MAX_ATTACHMENT_BYTES,
};
use crate::error::{EngineError, Result};
use crate::model::{
    AttachmentRecord, AuditEntry, AvailableAction, CreateWebhookInput, DispatchSummary,
    DocumentRecord, LinkOption, ListQuery, ListResult, OutboxDeliveryRecord, OutboxEvent,
    RealtimeEvent, WebhookSubscription,
};
use crate::rules::evaluate_routing_rule;
use crate::store::{
    CreateAttachmentParams, CreateDocumentParams, CreateWebhookParams, DocumentStore,
    RecordDeliveryParams, TransitionDocumentParams, UpdateDocumentParams, WorkflowTransitionParams,
};
use crate::webhooks::{
    sign_webhook_payload, validate_webhook_url, HttpWebhookSender, WebhookSender,
};
use ovf_core::{
    dry_run_frappe_import, AppRegistry, DocType, DocumentState, FrappeDocTypeInput,
    FrappeImportReport, RegisteredDocType, WorkflowTransitionSpec, CUSTOM_APP_ID,
};
use chrono::Utc;
use serde_json::Value;
use std::collections::BTreeSet;
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};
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
    blobs: Arc<dyn BlobStore>,
    webhook_sender: Arc<dyn WebhookSender>,
    events_tx: broadcast::Sender<RealtimeEvent>,
    active_tenants: RwLock<BTreeSet<Uuid>>,
}

impl DocumentService {
    pub fn new(
        registry: Arc<AppRegistry>,
        authorizer: Arc<CedarAuthorizer>,
        store: Arc<dyn DocumentStore>,
    ) -> Self {
        let sender: Arc<dyn WebhookSender> = match HttpWebhookSender::new() {
            Ok(http) => Arc::new(http),
            Err(_) => Arc::new(crate::webhooks::MockWebhookSender::new()),
        };
        let (events_tx, _) = broadcast::channel(256);
        Self {
            registry,
            authorizer,
            store,
            blobs: Arc::new(MemoryBlobStore::new()),
            webhook_sender: sender,
            events_tx,
            active_tenants: RwLock::new(BTreeSet::new()),
        }
    }

    pub async fn track_tenant(&self, tenant_id: Uuid) {
        self.active_tenants.write().await.insert(tenant_id);
    }

    pub async fn tracked_tenants(&self) -> Vec<Uuid> {
        self.active_tenants.read().await.iter().copied().collect()
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<RealtimeEvent> {
        self.events_tx.subscribe()
    }

    async fn emit_event(&self, rec: &DocumentRecord, event_type: &str, actor_id: &str) {
        self.active_tenants.write().await.insert(rec.tenant_id);
        let _ = self.events_tx.send(RealtimeEvent {
            tenant_id: rec.tenant_id,
            app: rec.app.clone(),
            doctype: rec.doctype.clone(),
            document_id: rec.id,
            version: rec.version,
            event_type: event_type.to_string(),
            actor_id: actor_id.to_string(),
            timestamp: Utc::now(),
        });
    }

    pub fn with_blobs(mut self, blobs: Arc<dyn BlobStore>) -> Self {
        self.blobs = blobs;
        self
    }

    pub fn with_webhook_sender(mut self, sender: Arc<dyn WebhookSender>) -> Self {
        self.webhook_sender = sender;
        self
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

    pub async fn import_frappe_doctype(
        &self,
        actor: &Principal,
        input: &FrappeDocTypeInput,
        apply: bool,
    ) -> Result<FrappeImportReport> {
        let action = if apply {
            Action::ManageSchema
        } else {
            Action::List
        };
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            "_schema",
            None,
            action,
        )?;
        let existing = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        let report = dry_run_frappe_import(&self.registry, &existing, input);
        if apply && report.dry_run_valid {
            self.store
                .create_custom_doctype(actor.tenant_id(), report.doctype.clone(), actor.user_id())
                .await?;
        }
        Ok(report)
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

        let rec = self
            .store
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
            .await?;
        self.emit_event(&rec, "document.created", actor.user_id()).await;
        Ok(rec)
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

        let rec = self
            .store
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
            .await?;
        self.emit_event(&rec, "document.updated", actor.user_id()).await;
        Ok(rec)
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

        let rec = self
            .store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Submitted,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.submitted", actor.user_id()).await;
        Ok(rec)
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

        let rec = self
            .store
            .transition(TransitionDocumentParams {
                tenant_id: actor.tenant_id(),
                app: registered.app,
                doctype: registered.metadata.name,
                id,
                expected_version,
                target_state: DocumentState::Cancelled,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.emit_event(&rec, "document.cancelled", actor.user_id()).await;
        Ok(rec)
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
        Ok(rec)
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

    pub async fn list_attachments(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        document_id: Uuid,
    ) -> Result<Vec<AttachmentRecord>> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(document_id),
            Action::Read,
        )?;
        self.store
            .list_attachments(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                document_id,
            )
            .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn upload_attachment(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        document_id: Uuid,
        filename: &str,
        content_type: Option<&str>,
        bytes: Vec<u8>,
    ) -> Result<AttachmentRecord> {
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), app, doctype)
            .await?;
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            &registered.app,
            &registered.metadata.name,
            Some(document_id),
            Action::Update,
        )?;
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err(EngineError::BadRequest(format!(
                "attachment exceeds maximum size of {MAX_ATTACHMENT_BYTES} bytes"
            )));
        }
        let clean_name = sanitize_filename(filename)?;
        let clean_ct = sanitize_content_type(content_type);
        let size_bytes = i64::try_from(bytes.len())
            .map_err(|_| EngineError::BadRequest("attachment too large".into()))?;
        let digest = sha256_hex(&bytes);
        let id = Uuid::new_v4();
        let storage_key = format!("{id}_{digest}");

        // Verify target document exists in tenant before persisting blob bytes
        let _ = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                document_id,
            )
            .await?;
        self.blobs
            .put(actor.tenant_id(), &storage_key, bytes)
            .await?;
        match self
            .store
            .create_attachment(CreateAttachmentParams {
                tenant_id: actor.tenant_id(),
                id,
                app: registered.app,
                doctype: registered.metadata.name,
                document_id,
                filename: clean_name,
                content_type: clean_ct,
                size_bytes,
                sha256_hex: digest,
                storage_key: storage_key.clone(),
                actor_id: actor.user_id().to_string(),
            })
            .await
        {
            Ok(rec) => Ok(rec),
            Err(err) => {
                let _ = self.blobs.delete(actor.tenant_id(), &storage_key).await;
                Err(err)
            }
        }
    }

    pub async fn download_attachment(
        &self,
        actor: &Principal,
        attachment_id: Uuid,
    ) -> Result<(AttachmentRecord, Vec<u8>)> {
        let rec = self
            .store
            .read_attachment(actor.tenant_id(), attachment_id)
            .await?;
        self.authorizer.authorize(
            actor,
            rec.tenant_id,
            &rec.app,
            &rec.doctype,
            Some(rec.document_id),
            Action::Read,
        )?;
        let bytes = self.blobs.get(actor.tenant_id(), &rec.storage_key).await?;
        Ok((rec, bytes))
    }

    pub async fn delete_attachment(
        &self,
        actor: &Principal,
        attachment_id: Uuid,
    ) -> Result<AttachmentRecord> {
        let existing = self
            .store
            .read_attachment(actor.tenant_id(), attachment_id)
            .await?;
        self.authorizer.authorize(
            actor,
            existing.tenant_id,
            &existing.app,
            &existing.doctype,
            Some(existing.document_id),
            Action::Update,
        )?;
        let deleted = self
            .store
            .delete_attachment(actor.tenant_id(), attachment_id)
            .await?;
        let _ = self
            .blobs
            .delete(actor.tenant_id(), &deleted.storage_key)
            .await;
        Ok(deleted)
    }

    pub async fn list_webhooks(&self, actor: &Principal) -> Result<Vec<WebhookSubscription>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "webhooks",
            None,
            Action::Outbox,
        )?;
        self.store.list_webhooks(actor.tenant_id()).await
    }

    pub async fn create_webhook(
        &self,
        actor: &Principal,
        input: CreateWebhookInput,
    ) -> Result<WebhookSubscription> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "webhooks",
            None,
            Action::Outbox,
        )?;
        let name = input.name.trim().to_string();
        if name.is_empty() || name.len() > 120 {
            return Err(EngineError::BadRequest(
                "webhook name must be 1..=120 characters".into(),
            ));
        }
        let target_url = validate_webhook_url(&input.target_url)?;
        let secret = input.signing_secret.trim().to_string();
        if secret.len() < 16 || secret.len() > 256 {
            return Err(EngineError::BadRequest(
                "signing_secret must be 16..=256 characters".into(),
            ));
        }
        let event_types: Vec<String> = input
            .event_types
            .into_iter()
            .map(|e| e.trim().to_string())
            .filter(|e| !e.is_empty())
            .collect();
        if event_types.is_empty() {
            return Err(EngineError::BadRequest(
                "at least one event_type (or '*') is required".into(),
            ));
        }
        self.store
            .create_webhook(CreateWebhookParams {
                tenant_id: actor.tenant_id(),
                name,
                target_url,
                event_types,
                signing_secret: secret,
                actor_id: actor.user_id().to_string(),
            })
            .await
    }

    pub async fn delete_webhook(&self, actor: &Principal, webhook_id: Uuid) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "webhooks",
            Some(webhook_id),
            Action::Outbox,
        )?;
        self.store
            .delete_webhook(actor.tenant_id(), webhook_id)
            .await
    }

    pub async fn dispatch_outbox(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<DispatchSummary> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "outbox",
            None,
            Action::Outbox,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        let events = self
            .store
            .claim_pending_outbox(actor.tenant_id(), bounded)
            .await?;
        let webhooks: Vec<WebhookSubscription> = self
            .store
            .list_webhooks(actor.tenant_id())
            .await?
            .into_iter()
            .filter(|w| w.is_active)
            .collect();

        let mut succeeded = 0usize;
        let mut failed = 0usize;

        for ev in &events {
            let body = serde_json::to_vec(ev).map_err(|e| EngineError::Internal(e.to_string()))?;
            for sub in &webhooks {
                let matches = sub
                    .event_types
                    .iter()
                    .any(|et| et == "*" || et == &ev.event_type);
                if !matches {
                    continue;
                }
                let sig = sign_webhook_payload(&sub.signing_secret, &body);
                match self
                    .webhook_sender
                    .send(&sub.target_url, &sig, &ev.event_type, ev.id, body.clone())
                    .await
                {
                    Ok(code) => {
                        succeeded += 1;
                        self.store
                            .record_outbox_delivery(RecordDeliveryParams {
                                tenant_id: actor.tenant_id(),
                                outbox_id: ev.id,
                                subscription_id: sub.id,
                                status: "delivered".into(),
                                http_status: Some(i32::from(code)),
                                last_error: None,
                            })
                            .await?;
                    }
                    Err(err_msg) => {
                        failed += 1;
                        self.store
                            .record_outbox_delivery(RecordDeliveryParams {
                                tenant_id: actor.tenant_id(),
                                outbox_id: ev.id,
                                subscription_id: sub.id,
                                status: "failed".into(),
                                http_status: None,
                                last_error: Some(err_msg.chars().take(500).collect()),
                            })
                            .await?;
                    }
                }
            }
        }

        Ok(DispatchSummary {
            events_claimed: events.len(),
            deliveries_succeeded: succeeded,
            deliveries_failed: failed,
        })
    }

    pub async fn list_outbox_deliveries(
        &self,
        actor: &Principal,
        limit: Option<u32>,
    ) -> Result<Vec<OutboxDeliveryRecord>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "outbox",
            None,
            Action::Outbox,
        )?;
        let bounded = limit.unwrap_or(50).clamp(1, 100);
        self.store
            .list_outbox_deliveries(actor.tenant_id(), bounded)
            .await
    }
}
