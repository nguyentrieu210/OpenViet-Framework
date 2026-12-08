use crate::auth::Principal;
use crate::authz::{Action, CedarAuthorizer};
use crate::blob::{
    sanitize_content_type, sanitize_filename, sha256_hex, BlobStore, MemoryBlobStore,
    MAX_ATTACHMENT_BYTES,
};
use crate::error::{EngineError, Result};
use crate::model::{
    AttachmentRecord, AuditEntry, AvailableAction, BlobReconcileReport, CreateWebhookInput,
    DispatchSummary, DocTypePermissionRule, DocumentRecord, LinkOption, ListQuery, ListResult,
    OutboxDeliveryRecord, OutboxEvent, RealtimeEvent, SchemaVersionEntry, UpsertPermissionInput,
    WebhookSubscription,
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
    dry_run_frappe_import, AppRegistry, DocType, DocumentState, FieldType, FrappeDocTypeInput,
    FrappeImportReport, RegisteredDocType, ValidationError, WorkflowTransitionSpec, CUSTOM_APP_ID,
};
use chrono::Utc;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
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

fn actor_matching_rules<'a>(
    actor: &Principal,
    rules: &'a [DocTypePermissionRule],
) -> Vec<&'a DocTypePermissionRule> {
    let roles = actor.role_names();
    if roles.contains(&"admin") {
        return Vec::new();
    }
    rules
        .iter()
        .filter(|r| roles.contains(&r.role.as_str()))
        .collect()
}

fn hidden_fields_for_actor(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
) -> Result<BTreeSet<String>> {
    let matched = actor_matching_rules(actor, rules);
    if matched.is_empty() {
        return Ok(BTreeSet::new());
    }
    if !matched.iter().any(|r| r.allow_read) {
        return Err(EngineError::Denied);
    }
    // A field is hidden if EVERY matching role hides it.
    let mut hidden: BTreeSet<String> = matched[0].hidden_fields.iter().cloned().collect();
    for rule in &matched[1..] {
        let next: BTreeSet<String> = rule.hidden_fields.iter().cloned().collect();
        hidden.retain(|f| next.contains(f));
    }
    Ok(hidden)
}

fn mask_value_fields(val: &mut Value, hidden: &BTreeSet<String>) {
    if hidden.is_empty() {
        return;
    }
    if let Some(obj) = val.as_object_mut() {
        for field in hidden {
            obj.remove(field);
        }
    }
}

fn mask_record_fields(record: &mut DocumentRecord, hidden: &BTreeSet<String>) {
    mask_value_fields(&mut record.data, hidden);
}

/// P0-06: Fill missing fields with their schema default so legacy documents remain readable/editable
/// after non-breaking schema evolutions.
fn apply_schema_defaults(doc: &DocType, data: &mut Value) {
    let Some(obj) = data.as_object_mut() else {
        return;
    };
    for field in &doc.fields {
        if let Some(ref default_val) = field.default {
            if !obj.contains_key(&field.name) {
                obj.insert(field.name.clone(), default_val.clone());
            }
        }
    }
}

/// P0-06: Prevent breaking schema mutations when documents already exist for a custom DocType.
fn enforce_schema_compatibility(old: &DocType, new: &DocType) -> Result<()> {
    let old_map: BTreeMap<&str, &ovf_core::Field> =
        old.fields.iter().map(|f| (f.name.as_str(), f)).collect();
    let new_map: BTreeMap<&str, &ovf_core::Field> =
        new.fields.iter().map(|f| (f.name.as_str(), f)).collect();

    for (&name, &old_f) in &old_map {
        let Some(&new_f) = new_map.get(name) else {
            return Err(EngineError::Conflict(format!(
                "cannot remove field '{name}' while documents exist"
            )));
        };
        if new_f.field_type != old_f.field_type {
            return Err(EngineError::Conflict(format!(
                "cannot change field_type of '{name}' while documents exist"
            )));
        }
        if !old_f.required && new_f.required && new_f.default.is_none() {
            return Err(EngineError::Conflict(format!(
                "making field '{name}' required requires a default value while documents exist"
            )));
        }
    }
    for (&name, &new_f) in &new_map {
        if !old_map.contains_key(name) && new_f.required && new_f.default.is_none() {
            return Err(EngineError::Conflict(format!(
                "adding required field '{name}' requires a default value while documents exist"
            )));
        }
    }
    Ok(())
}

/// P1-03: Enforce metadata `field.read_only` on the backend for non-admin actors.
fn enforce_readonly_fields(
    actor: &Principal,
    doc: &DocType,
    existing_data: Option<&Value>,
    new_data: &Value,
) -> Result<()> {
    if actor.role_names().contains(&"admin") {
        return Ok(());
    }
    let Some(new_obj) = new_data.as_object() else {
        return Ok(());
    };
    match existing_data.and_then(|v| v.as_object()) {
        None => {
            for field in &doc.fields {
                if !field.read_only {
                    continue;
                }
                if let Some(val) = new_obj.get(&field.name) {
                    if !val.is_null() && field.default.as_ref() != Some(val) {
                        return Err(EngineError::Denied);
                    }
                }
            }
        }
        Some(old_obj) => {
            for field in &doc.fields {
                if !field.read_only {
                    continue;
                }
                if new_obj.get(&field.name) != old_obj.get(&field.name) {
                    return Err(EngineError::Denied);
                }
            }
        }
    }
    Ok(())
}

fn enforce_action_and_field_write_rules(
    actor: &Principal,
    rules: &[DocTypePermissionRule],
    action: Action,
    existing_data: Option<&Value>,
    new_data: Option<&Value>,
) -> Result<()> {
    let matched = actor_matching_rules(actor, rules);
    if matched.is_empty() {
        return Ok(());
    }
    let allowed = match action {
        Action::Create => matched.iter().any(|r| r.allow_create),
        Action::Update => matched.iter().any(|r| r.allow_update),
        Action::Submit => matched.iter().any(|r| r.allow_submit),
        Action::Cancel => matched.iter().any(|r| r.allow_cancel),
        _ => true,
    };
    if !allowed {
        return Err(EngineError::Denied);
    }
    let Some(new_obj) = new_data.and_then(|v| v.as_object()) else {
        return Ok(());
    };
    // A field is write-restricted if EVERY matching role marks it hidden or readonly.
    let mut restricted: BTreeSet<String> = matched[0]
        .hidden_fields
        .iter()
        .chain(matched[0].readonly_fields.iter())
        .cloned()
        .collect();
    for rule in &matched[1..] {
        let next: BTreeSet<String> = rule
            .hidden_fields
            .iter()
            .chain(rule.readonly_fields.iter())
            .cloned()
            .collect();
        restricted.retain(|f| next.contains(f));
    }
    if restricted.is_empty() {
        return Ok(());
    }
    match existing_data.and_then(|v| v.as_object()) {
        None => {
            for field in &restricted {
                if let Some(val) = new_obj.get(field) {
                    if !val.is_null() {
                        return Err(EngineError::Denied);
                    }
                }
            }
        }
        Some(old_obj) => {
            for field in &restricted {
                if new_obj.get(field) != old_obj.get(field) {
                    return Err(EngineError::Denied);
                }
            }
        }
    }
    Ok(())
}

pub struct DocumentService {
    registry: Arc<AppRegistry>,
    authorizer: Arc<CedarAuthorizer>,
    store: Arc<dyn DocumentStore>,
    blobs: Arc<dyn BlobStore>,
    webhook_sender: Arc<dyn WebhookSender>,
    events_tx: broadcast::Sender<RealtimeEvent>,
    active_tenants: RwLock<BTreeSet<Uuid>>,
    outbox_retry_delay_secs: i32,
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
            outbox_retry_delay_secs: 15,
        }
    }

    pub fn with_outbox_retry_delay_secs(mut self, secs: i32) -> Self {
        self.outbox_retry_delay_secs = secs.max(0);
        self
    }

    pub async fn track_tenant(&self, tenant_id: Uuid) {
        self.active_tenants.write().await.insert(tenant_id);
        let _ = self.store.record_tenant(tenant_id).await;
    }

    pub async fn tracked_tenants(&self) -> Vec<Uuid> {
        self.active_tenants.read().await.iter().copied().collect()
    }

    /// P1-01: Combines in-memory active tenants with the durable `ovf.tenant_index` table so
    /// outbox workers resume processing all tenants immediately after a restart.
    pub async fn discover_all_tenants(&self) -> Vec<Uuid> {
        let mut all: BTreeSet<Uuid> = self.active_tenants.read().await.iter().copied().collect();
        if let Ok(indexed) = self.store.list_indexed_tenants().await {
            all.extend(indexed);
        }
        all.into_iter().collect()
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<RealtimeEvent> {
        self.events_tx.subscribe()
    }

    async fn emit_event(&self, rec: &DocumentRecord, event_type: &str, actor_id: &str) {
        self.active_tenants.write().await.insert(rec.tenant_id);
        let _ = self.store.record_tenant(rec.tenant_id).await;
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

    /// P1-02: Verify that every non-empty `FieldType::Link` reference (top-level and child table
    /// rows) points to an existing, non-cancelled record inside the actor's tenant.
    async fn verify_link_references(
        &self,
        tenant_id: Uuid,
        registry: &AppRegistry,
        app: &str,
        doc: &DocType,
        data: &Value,
    ) -> Result<()> {
        let Some(obj) = data.as_object() else {
            return Ok(());
        };
        let mut errors = Vec::new();
        for field in &doc.fields {
            match field.field_type {
                FieldType::Link => {
                    let Some(target) = field.target_doctype.as_deref() else {
                        continue;
                    };
                    let Some(val) = obj
                        .get(&field.name)
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    else {
                        continue;
                    };
                    let (target_app, target_dt) = target.split_once('.').unwrap_or((app, target));
                    if !self
                        .store
                        .link_target_exists(tenant_id, target_app, target_dt, val)
                        .await?
                    {
                        errors.push(ValidationError {
                            field: Some(field.name.clone()),
                            code: "broken_link".into(),
                            message: format!(
                                "referenced {target_app}.{target_dt} '{val}' does not exist or is cancelled"
                            ),
                        });
                    }
                }
                FieldType::Table => {
                    let Some(child_ref) = field.child_doctype.as_deref() else {
                        continue;
                    };
                    let (child_app, child_name) =
                        child_ref.split_once('.').unwrap_or((app, child_ref));
                    let Some(child_reg) = registry.doctype(child_app, child_name) else {
                        continue;
                    };
                    let Some(rows) = obj.get(&field.name).and_then(Value::as_array) else {
                        continue;
                    };
                    for (idx, row) in rows.iter().enumerate() {
                        let Some(row_obj) = row.as_object() else {
                            continue;
                        };
                        for col in &child_reg.metadata.fields {
                            if col.field_type != FieldType::Link {
                                continue;
                            }
                            let Some(target) = col.target_doctype.as_deref() else {
                                continue;
                            };
                            let Some(val) = row_obj
                                .get(&col.name)
                                .and_then(Value::as_str)
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                            else {
                                continue;
                            };
                            let (target_app, target_dt) =
                                target.split_once('.').unwrap_or((child_app, target));
                            if !self
                                .store
                                .link_target_exists(tenant_id, target_app, target_dt, val)
                                .await?
                            {
                                errors.push(ValidationError {
                                    field: Some(format!("{}[{idx}].{}", field.name, col.name)),
                                    code: "broken_link".into(),
                                    message: format!(
                                        "referenced {target_app}.{target_dt} '{val}' does not exist or is cancelled"
                                    ),
                                });
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        if !errors.is_empty() {
            return Err(EngineError::Validation(errors));
        }
        Ok(())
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

    pub async fn update_custom_doctype(
        &self,
        actor: &Principal,
        name: &str,
        doc: DocType,
        change_note: Option<String>,
    ) -> Result<RegisteredDocType> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            name,
            None,
            Action::ManageSchema,
        )?;
        if doc.name != name {
            return Err(EngineError::BadRequest(format!(
                "custom DocType name '{}' cannot be renamed to '{}'",
                name, doc.name
            )));
        }
        let existing = self.store.list_custom_doctypes(actor.tenant_id()).await?;
        let Some(old_doc) = existing.iter().find(|d| d.name == name).cloned() else {
            return Err(EngineError::NotFound);
        };
        if self
            .store
            .has_documents(actor.tenant_id(), CUSTOM_APP_ID, name)
            .await?
        {
            enforce_schema_compatibility(&old_doc, &doc)?;
        }
        let staged: Vec<DocType> = existing
            .into_iter()
            .map(|d| if d.name == name { doc.clone() } else { d })
            .collect();
        self.registry
            .with_custom_doctypes(staged)
            .map_err(EngineError::BadRequest)?;
        let note = change_note
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(ref n) = note {
            if n.chars().count() > 500 {
                return Err(EngineError::BadRequest(
                    "change_note must be at most 500 characters".into(),
                ));
            }
        }
        let saved = self
            .store
            .update_custom_doctype(actor.tenant_id(), doc, actor.user_id(), note.as_deref())
            .await?;
        Ok(RegisteredDocType {
            app: CUSTOM_APP_ID.into(),
            metadata: saved,
        })
    }

    pub async fn delete_custom_doctype(&self, actor: &Principal, name: &str) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            name,
            None,
            Action::ManageSchema,
        )?;
        self.store
            .delete_custom_doctype(actor.tenant_id(), name)
            .await
    }

    pub async fn list_custom_doctype_history(
        &self,
        actor: &Principal,
        name: &str,
    ) -> Result<Vec<SchemaVersionEntry>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            CUSTOM_APP_ID,
            name,
            None,
            Action::List,
        )?;
        self.store
            .list_custom_doctype_history(actor.tenant_id(), name)
            .await
    }

    pub async fn list_permissions(&self, actor: &Principal) -> Result<Vec<DocTypePermissionRule>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "permissions",
            None,
            Action::List,
        )?;
        let all = self.store.list_permissions(actor.tenant_id()).await?;
        let roles = actor.role_names();
        if roles.contains(&"admin") {
            Ok(all)
        } else {
            Ok(all
                .into_iter()
                .filter(|r| roles.contains(&r.role.as_str()))
                .collect())
        }
    }

    pub async fn upsert_permission(
        &self,
        actor: &Principal,
        mut input: UpsertPermissionInput,
    ) -> Result<DocTypePermissionRule> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "permissions",
            None,
            Action::ManageSchema,
        )?;
        input.app = input.app.trim().to_string();
        input.doctype = input.doctype.trim().to_string();
        input.role = input.role.trim().to_ascii_lowercase();
        if !matches!(
            input.role.as_str(),
            "viewer" | "editor" | "approver" | "admin"
        ) {
            return Err(EngineError::BadRequest(format!(
                "invalid role: {}",
                input.role
            )));
        }
        let (_custom_reg, registered) = self
            .resolve_standalone_doctype(actor.tenant_id(), &input.app, &input.doctype)
            .await?;
        let valid_fields: BTreeSet<&str> = registered
            .metadata
            .fields
            .iter()
            .map(|f| f.name.as_str())
            .collect();
        let clean_field_list = |fields: Vec<String>| -> Result<Vec<String>> {
            let mut seen = BTreeSet::new();
            let mut out = Vec::new();
            for raw in fields {
                let f = raw.trim().to_string();
                if f.is_empty() {
                    continue;
                }
                if !valid_fields.contains(f.as_str()) {
                    return Err(EngineError::BadRequest(format!(
                        "unknown field '{f}' on {}.{}",
                        registered.app, registered.metadata.name
                    )));
                }
                if seen.insert(f.clone()) {
                    out.push(f);
                }
            }
            Ok(out)
        };
        input.hidden_fields = clean_field_list(input.hidden_fields)?;
        input.readonly_fields = clean_field_list(input.readonly_fields)?;
        self.store
            .upsert_permission(actor.tenant_id(), input, actor.user_id())
            .await
    }

    pub async fn delete_permission(&self, actor: &Principal, id: Uuid) -> Result<()> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "permissions",
            Some(id),
            Action::ManageSchema,
        )?;
        self.store.delete_permission(actor.tenant_id(), id).await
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let mut result = self
            .store
            .list(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                query,
            )
            .await?;
        for item in &mut result.items {
            apply_schema_defaults(&registered.metadata, &mut item.data);
            mask_record_fields(item, &hidden);
        }
        Ok(result)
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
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
            .map(|mut r| {
                apply_schema_defaults(&registered.metadata, &mut r.data);
                mask_record_fields(&mut r, &hidden);
                to_link_option(&registered.metadata, r)
            })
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let mut record = self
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
        apply_schema_defaults(&registered.metadata, &mut record.data);
        mask_record_fields(&mut record, &hidden);
        Ok(record)
    }

    pub async fn create(
        &self,
        actor: &Principal,
        app: &str,
        doctype: &str,
        mut data: Value,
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        apply_schema_defaults(&registered.metadata, &mut data);
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Create, None, Some(&data))?;
        enforce_readonly_fields(actor, &registered.metadata, None, &data)?;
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
        self.verify_link_references(
            actor.tenant_id(),
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;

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
        mut data: Value,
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        apply_schema_defaults(&registered.metadata, &mut data);
        let has_perm_rules = !actor_matching_rules(actor, &perm_rules).is_empty();
        let has_readonly_meta = !actor.role_names().contains(&"admin")
            && registered.metadata.fields.iter().any(|f| f.read_only);
        if has_perm_rules || has_readonly_meta {
            let mut existing = self
                .store
                .read(
                    actor.tenant_id(),
                    &registered.app,
                    &registered.metadata.name,
                    id,
                )
                .await?;
            apply_schema_defaults(&registered.metadata, &mut existing.data);
            if has_perm_rules {
                enforce_action_and_field_write_rules(
                    actor,
                    &perm_rules,
                    Action::Update,
                    Some(&existing.data),
                    Some(&data),
                )?;
            }
            if has_readonly_meta {
                enforce_readonly_fields(actor, &registered.metadata, Some(&existing.data), &data)?;
            }
        }
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        self.active_registry(&custom_reg)
            .validate_document(&registered.app, &registered.metadata.name, &data)
            .map_err(EngineError::Validation)?;
        self.verify_link_references(
            actor.tenant_id(),
            self.active_registry(&custom_reg),
            &registered.app,
            &registered.metadata,
            &data,
        )
        .await?;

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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Submit, None, None)?;
        if expected_version <= 0 {
            return Err(EngineError::BadRequest(
                "expected_version must be positive".into(),
            ));
        }
        let mut existing = self
            .store
            .read(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        apply_schema_defaults(&registered.metadata, &mut existing.data);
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Cancel, None, None)?;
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let hidden = hidden_fields_for_actor(actor, &perm_rules)?;
        let mut entries = self
            .store
            .audit(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
                id,
            )
            .await?;
        if !hidden.is_empty() {
            for entry in &mut entries {
                mask_value_fields(&mut entry.data_snapshot, &hidden);
            }
        }
        Ok(entries)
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        let _ = hidden_fields_for_actor(actor, &perm_rules)?;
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(
                actor.tenant_id(),
                &registered.app,
                &registered.metadata.name,
            )
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Update, None, None)?;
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(actor.tenant_id(), &rec.app, &rec.doctype)
            .await?;
        let _ = hidden_fields_for_actor(actor, &perm_rules)?;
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
        let perm_rules = self
            .store
            .list_permissions_for_doctype(actor.tenant_id(), &existing.app, &existing.doctype)
            .await?;
        enforce_action_and_field_write_rules(actor, &perm_rules, Action::Update, None, None)?;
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

    /// P1-10: Scan the tenant's BlobStore partition and delete unreferenced orphan blobs left
    /// behind by interrupted uploads or transient storage failures.
    pub async fn reconcile_orphan_blobs(&self, actor: &Principal) -> Result<BlobReconcileReport> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "blobs",
            None,
            Action::ManageSchema,
        )?;
        let keys = self.blobs.list_keys(actor.tenant_id()).await?;
        let referenced = self
            .store
            .list_all_attachment_keys(actor.tenant_id())
            .await?;
        let mut deleted_orphans = 0usize;
        let mut failed_deletes = 0usize;
        for key in &keys {
            if !referenced.contains(key) {
                match self.blobs.delete(actor.tenant_id(), key).await {
                    Ok(()) => deleted_orphans += 1,
                    Err(_) => failed_deletes += 1,
                }
            }
        }
        Ok(BlobReconcileReport {
            scanned_blobs: keys.len(),
            referenced_blobs: referenced.len(),
            deleted_orphans,
            failed_deletes,
        })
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
        let sub = self
            .store
            .create_webhook(CreateWebhookParams {
                tenant_id: actor.tenant_id(),
                name,
                target_url,
                event_types,
                signing_secret: secret,
                actor_id: actor.user_id().to_string(),
            })
            .await?;
        self.track_tenant(actor.tenant_id()).await;
        Ok(sub)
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
            .lease_pending_outbox(actor.tenant_id(), bounded, 60)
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
            let mut event_failed = false;
            let mut last_err: Option<String> = None;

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
                        event_failed = true;
                        let truncated: String = err_msg.chars().take(500).collect();
                        last_err = Some(truncated.clone());
                        self.store
                            .record_outbox_delivery(RecordDeliveryParams {
                                tenant_id: actor.tenant_id(),
                                outbox_id: ev.id,
                                subscription_id: sub.id,
                                status: "failed".into(),
                                http_status: None,
                                last_error: Some(truncated),
                            })
                            .await?;
                    }
                }
            }

            if event_failed {
                self.store
                    .mark_outbox_failed(
                        actor.tenant_id(),
                        ev.id,
                        last_err.as_deref().unwrap_or("webhook delivery failed"),
                        5,
                        self.outbox_retry_delay_secs,
                    )
                    .await?;
            } else {
                self.store
                    .mark_outbox_dispatched(actor.tenant_id(), ev.id)
                    .await?;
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
