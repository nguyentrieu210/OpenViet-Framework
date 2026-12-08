use super::{
    state_to_str, CreateAttachmentParams, CreateDocumentParams, CreateWebhookParams, DocumentStore,
    RecordDeliveryParams, TransitionDocumentParams, UpdateDocumentParams, WorkflowTransitionParams,
};
use crate::error::{EngineError, Result};
use crate::model::{
    AttachmentRecord, AuditEntry, BackgroundJobRecord, BackupSnapshotRecord, BackupSnapshotSummary,
    CreateNotificationInput, DocTypePermissionRule, DocumentRecord, EnqueueJobInput,
    InstalledAppRecord, ListQuery, ListResult, NotificationRecord, OutboxDeliveryRecord,
    OutboxEvent, SavedReport, SchemaVersionEntry, TenantUserRecord, UpsertPermissionInput,
    UpsertSavedReportInput, UpsertTenantUserInput, WebhookSubscription,
};
use async_trait::async_trait;
use chrono::{DateTime, Datelike, Utc};
use ovf_core::{render_naming_series, DocType, DocumentState};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use tokio::sync::RwLock;
use uuid::Uuid;

/// Tenant-isolated in-memory store for automated unit/integration tests and ephemeral local testing.
#[derive(Default)]
struct MemoryState {
    docs: BTreeMap<(Uuid, Uuid), DocumentRecord>,
    idempotency: BTreeMap<(Uuid, String, String, String), Uuid>,
    counters: BTreeMap<(Uuid, String), i64>,
    uniques: BTreeMap<(Uuid, String, String, String, String), Uuid>,
    audits: BTreeMap<(Uuid, Uuid), Vec<AuditEntry>>,
    outbox: Vec<OutboxEvent>,
    outbox_locks: BTreeMap<(Uuid, Uuid), DateTime<Utc>>,
    tenant_index: BTreeMap<Uuid, DateTime<Utc>>,
    custom_doctypes: BTreeMap<(Uuid, String), DocType>,
    custom_doctype_history: BTreeMap<(Uuid, String), Vec<SchemaVersionEntry>>,
    permissions: BTreeMap<(Uuid, Uuid), DocTypePermissionRule>,
    attachments: BTreeMap<(Uuid, Uuid), AttachmentRecord>,
    webhooks: BTreeMap<(Uuid, Uuid), WebhookSubscription>,
    deliveries: Vec<OutboxDeliveryRecord>,
    saved_reports: BTreeMap<(Uuid, Uuid), SavedReport>,
    notifications: BTreeMap<(Uuid, Uuid), NotificationRecord>,
    jobs: BTreeMap<(Uuid, Uuid), BackgroundJobRecord>,
    tenant_users: BTreeMap<(Uuid, String), TenantUserRecord>,
    installed_apps: BTreeMap<(Uuid, String), InstalledAppRecord>,
    backup_snapshots: BTreeMap<(Uuid, Uuid), BackupSnapshotRecord>,
}

#[derive(Default)]
pub struct MemoryDocumentStore {
    state: RwLock<MemoryState>,
}

impl MemoryDocumentStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn outbox_events(&self, tenant_id: Uuid) -> Vec<OutboxEvent> {
        let guard = self.state.read().await;
        guard
            .outbox
            .iter()
            .filter(|e| e.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

#[async_trait]
impl DocumentStore for MemoryDocumentStore {
    async fn list(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult> {
        let guard = self.state.read().await;
        let mut matches: Vec<DocumentRecord> = guard
            .docs
            .values()
            .filter(|d| {
                d.tenant_id == tenant_id
                    && d.app == app
                    && d.doctype == doctype
                    && query.status.is_none_or(|s| d.status == s)
            })
            .cloned()
            .collect();
        matches.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| b.id.cmp(&a.id)));
        let total = matches.len() as u64;
        let start = usize::try_from(query.offset).unwrap_or(usize::MAX);
        let limit = usize::try_from(query.limit).unwrap_or(50);
        let items = matches.into_iter().skip(start).take(limit).collect();
        Ok(ListResult {
            items,
            total,
            limit: query.limit,
            offset: query.offset,
        })
    }

    async fn search(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: u32,
    ) -> Result<Vec<DocumentRecord>> {
        let guard = self.state.read().await;
        let needle = query_text
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(str::to_lowercase);
        let mut matches: Vec<DocumentRecord> = guard
            .docs
            .values()
            .filter(|d| {
                if d.tenant_id != tenant_id
                    || d.app != app
                    || d.doctype != doctype
                    || d.status == DocumentState::Cancelled
                {
                    return false;
                }
                let Some(ref q) = needle else {
                    return true;
                };
                if d.doc_no
                    .as_deref()
                    .is_some_and(|no| no.to_lowercase().contains(q))
                {
                    return true;
                }
                if d.id.to_string().to_lowercase().contains(q) {
                    return true;
                }
                d.data.to_string().to_lowercase().contains(q)
            })
            .cloned()
            .collect();
        matches.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| b.id.cmp(&a.id)));
        matches.truncate(usize::try_from(limit).unwrap_or(20));
        Ok(matches)
    }

    async fn read(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord> {
        let guard = self.state.read().await;
        let Some(doc) = guard.docs.get(&(tenant_id, id)) else {
            return Err(EngineError::NotFound);
        };
        if doc.app != app || doc.doctype != doctype {
            return Err(EngineError::NotFound);
        }
        Ok(doc.clone())
    }

    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;

        if let Some(ref key) = params.idempotency_key {
            let idem_key = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                key.clone(),
            );
            if let Some(&existing_id) = guard.idempotency.get(&idem_key) {
                if let Some(existing) = guard.docs.get(&(params.tenant_id, existing_id)) {
                    if existing.created_by == params.actor_id && existing.data == params.data {
                        return Ok(existing.clone());
                    }
                    return Err(EngineError::Conflict(
                        "idempotency key already used with different payload or actor".into(),
                    ));
                }
            }
        }

        for (field_name, field_value) in &params.unique_values {
            let ukey = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                field_name.clone(),
                field_value.clone(),
            );
            if guard.uniques.contains_key(&ukey) {
                return Err(EngineError::Conflict(format!(
                    "duplicate value '{field_value}' for unique field '{field_name}'"
                )));
            }
        }

        let now = Utc::now();
        let doc_no = match &params.naming_series {
            Some(pattern) => {
                let (series_key, _) =
                    render_naming_series(pattern, now.year(), now.month(), 1)
                        .map_err(EngineError::Internal)?;
                let entry = guard
                    .counters
                    .entry((params.tenant_id, series_key))
                    .or_insert(0);
                *entry += 1;
                let (_, formatted) =
                    render_naming_series(pattern, now.year(), now.month(), *entry)
                        .map_err(EngineError::Internal)?;
                Some(formatted)
            }
            None => None,
        };

        let id = Uuid::new_v4();
        let record = DocumentRecord {
            tenant_id: params.tenant_id,
            id,
            doc_no,
            app: params.app.clone(),
            doctype: params.doctype.clone(),
            doctype_version: params.doctype_version,
            data: params.data.clone(),
            status: DocumentState::Draft,
            workflow_state: params.initial_workflow_state,
            required_role: None,
            workflow_rule_version: None,
            version: 1,
            idempotency_key: params.idempotency_key.clone(),
            created_by: params.actor_id.clone(),
            updated_by: params.actor_id.clone(),
            created_at: now,
            updated_at: now,
            submitted_at: None,
            cancelled_at: None,
        };

        for (field_name, field_value) in params.unique_values {
            guard.uniques.insert(
                (
                    params.tenant_id,
                    params.app.clone(),
                    params.doctype.clone(),
                    field_name,
                    field_value,
                ),
                id,
            );
        }

        if let Some(ref key) = params.idempotency_key {
            guard.idempotency.insert(
                (
                    params.tenant_id,
                    params.app.clone(),
                    params.doctype.clone(),
                    key.clone(),
                ),
                id,
            );
        }
        guard.docs.insert((params.tenant_id, id), record.clone());
        guard
            .audits
            .entry((params.tenant_id, id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: id,
                version: 1,
                actor_id: params.actor_id.clone(),
                action: "create".into(),
                comment: None,
                data_snapshot: params.data,
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: id,
            app: record.app.clone(),
            doctype: record.doctype.clone(),
            version: 1,
            event_type: "document.created".into(),
            payload: json!({
                "tenant_id": record.tenant_id,
                "document_id": record.id,
                "doc_no": record.doc_no,
                "app": record.app,
                "doctype": record.doctype,
                "version": 1,
                "status": "draft",
                "workflow_state": record.workflow_state,
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(record)
    }

    async fn update(&self, params: UpdateDocumentParams) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        let Some(existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
            return Err(EngineError::NotFound);
        };
        if existing.app != params.app || existing.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        if existing.status != DocumentState::Draft {
            return Err(EngineError::Conflict(
                "submitted or cancelled documents cannot be edited".into(),
            ));
        }
        if let Some(ref req_wf) = params.required_workflow_state {
            if existing.workflow_state.as_deref() != Some(req_wf.as_str()) {
                return Err(EngineError::Conflict(format!(
                    "document in workflow state '{}' cannot be edited directly; must be in '{req_wf}'",
                    existing.workflow_state.as_deref().unwrap_or("none")
                )));
            }
        }
        if existing.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, existing.version
            )));
        }

        for (field_name, field_value) in &params.unique_values {
            let ukey = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                field_name.clone(),
                field_value.clone(),
            );
            if let Some(&owner) = guard.uniques.get(&ukey) {
                if owner != params.id {
                    return Err(EngineError::Conflict(format!(
                        "duplicate value '{field_value}' for unique field '{field_name}'"
                    )));
                }
            }
        }

        guard
            .uniques
            .retain(|(tid, _, _, _, _), doc_id| !(*tid == params.tenant_id && *doc_id == params.id));
        for (field_name, field_value) in params.unique_values {
            guard.uniques.insert(
                (
                    params.tenant_id,
                    params.app.clone(),
                    params.doctype.clone(),
                    field_name,
                    field_value,
                ),
                params.id,
            );
        }

        let now = Utc::now();
        let mut updated = existing;
        updated.data = params.data.clone();
        updated.doctype_version = params.doctype_version;
        updated.version += 1;
        updated.updated_by = params.actor_id.clone();
        updated.updated_at = now;

        guard
            .docs
            .insert((params.tenant_id, params.id), updated.clone());
        guard
            .audits
            .entry((params.tenant_id, params.id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: params.id,
                version: updated.version,
                actor_id: params.actor_id.clone(),
                action: "update".into(),
                comment: None,
                data_snapshot: params.data,
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: params.id,
            app: updated.app.clone(),
            doctype: updated.doctype.clone(),
            version: updated.version,
            event_type: "document.updated".into(),
            payload: json!({
                "tenant_id": updated.tenant_id,
                "document_id": updated.id,
                "doc_no": updated.doc_no,
                "version": updated.version,
                "status": "draft",
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(updated)
    }

    async fn transition(&self, params: TransitionDocumentParams) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        let Some(existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
            return Err(EngineError::NotFound);
        };
        if existing.app != params.app || existing.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        if !existing.status.can_transition_to(params.target_state) {
            return Err(EngineError::Conflict(format!(
                "cannot transition document from {:?} to {:?}",
                existing.status, params.target_state
            )));
        }
        if existing.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, existing.version
            )));
        }

        let now = Utc::now();
        let mut updated = existing;
        updated.status = params.target_state;
        updated.version += 1;
        updated.updated_by = params.actor_id.clone();
        updated.updated_at = now;
        let (action, event_type) = match params.target_state {
            DocumentState::Submitted => {
                updated.submitted_at = Some(now);
                ("submit", "document.submitted")
            }
            DocumentState::Cancelled => {
                updated.cancelled_at = Some(now);
                guard.uniques.retain(|(tid, _, _, _, _), doc_id| {
                    !(*tid == params.tenant_id && *doc_id == params.id)
                });
                ("cancel", "document.cancelled")
            }
            DocumentState::Draft => {
                return Err(EngineError::Conflict(
                    "cannot transition document back to draft".into(),
                ));
            }
        };

        guard
            .docs
            .insert((params.tenant_id, params.id), updated.clone());
        guard
            .audits
            .entry((params.tenant_id, params.id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: params.id,
                version: updated.version,
                actor_id: params.actor_id.clone(),
                action: action.into(),
                comment: None,
                data_snapshot: updated.data.clone(),
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: params.id,
            app: updated.app.clone(),
            doctype: updated.doctype.clone(),
            version: updated.version,
            event_type: event_type.into(),
            payload: json!({
                "tenant_id": updated.tenant_id,
                "document_id": updated.id,
                "doc_no": updated.doc_no,
                "version": updated.version,
                "status": state_to_str(updated.status),
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(updated)
    }

    async fn workflow_transition(
        &self,
        params: WorkflowTransitionParams,
    ) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        let Some(existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
            return Err(EngineError::NotFound);
        };
        if existing.app != params.app || existing.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        if existing.version != params.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                params.expected_version, existing.version
            )));
        }
        if existing.workflow_state.as_deref() != Some(params.expected_workflow_state.as_str()) {
            return Err(EngineError::Conflict(format!(
                "workflow state changed concurrently: expected '{}', current '{}'",
                params.expected_workflow_state,
                existing.workflow_state.as_deref().unwrap_or("none")
            )));
        }
        if existing.status != params.next_doc_status
            && !existing.status.can_transition_to(params.next_doc_status)
        {
            return Err(EngineError::Conflict(format!(
                "illegal document status transition {:?} -> {:?}",
                existing.status, params.next_doc_status
            )));
        }

        let now = Utc::now();
        let mut updated = existing.clone();
        if existing.status != DocumentState::Submitted
            && params.next_doc_status == DocumentState::Submitted
        {
            updated.submitted_at = Some(now);
        }
        if existing.status != DocumentState::Cancelled
            && params.next_doc_status == DocumentState::Cancelled
        {
            updated.cancelled_at = Some(now);
            guard.uniques.retain(|(tid, _, _, _, _), doc_id| {
                !(*tid == params.tenant_id && *doc_id == params.id)
            });
        }
        updated.status = params.next_doc_status;
        updated.workflow_state = Some(params.next_workflow_state);
        updated.required_role = params.next_required_role;
        updated.workflow_rule_version = params.next_rule_version;
        updated.version += 1;
        updated.updated_by = params.actor_id.clone();
        updated.updated_at = now;

        let audit_action = format!("workflow:{}", params.action);
        guard
            .docs
            .insert((params.tenant_id, params.id), updated.clone());
        guard
            .audits
            .entry((params.tenant_id, params.id))
            .or_default()
            .push(AuditEntry {
                tenant_id: params.tenant_id,
                document_id: params.id,
                version: updated.version,
                actor_id: params.actor_id.clone(),
                action: audit_action.clone(),
                comment: params.comment.clone(),
                data_snapshot: updated.data.clone(),
                created_at: now,
            });
        guard.outbox.push(OutboxEvent {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            document_id: params.id,
            app: updated.app.clone(),
            doctype: updated.doctype.clone(),
            version: updated.version,
            event_type: "document.workflow_transitioned".into(),
            payload: json!({
                "tenant_id": updated.tenant_id,
                "document_id": updated.id,
                "doc_no": updated.doc_no,
                "version": updated.version,
                "status": state_to_str(updated.status),
                "workflow_state": updated.workflow_state,
                "required_role": updated.required_role,
                "action": audit_action,
                "comment": params.comment,
                "actor_id": params.actor_id,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(updated)
    }

    async fn audit(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>> {
        let guard = self.state.read().await;
        let Some(existing) = guard.docs.get(&(tenant_id, id)) else {
            return Err(EngineError::NotFound);
        };
        if existing.app != app || existing.doctype != doctype {
            return Err(EngineError::NotFound);
        }
        Ok(guard
            .audits
            .get(&(tenant_id, id))
            .cloned()
            .unwrap_or_default())
    }

    async fn list_outbox(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<OutboxEvent>> {
        let guard = self.state.read().await;
        let mut events: Vec<OutboxEvent> = guard
            .outbox
            .iter()
            .filter(|e| e.tenant_id == tenant_id)
            .cloned()
            .collect();
        events.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        events.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(events)
    }

    async fn list_custom_doctypes(&self, tenant_id: Uuid) -> Result<Vec<DocType>> {
        let guard = self.state.read().await;
        Ok(guard
            .custom_doctypes
            .iter()
            .filter(|((tid, _), _)| *tid == tenant_id)
            .map(|(_, doc)| doc.clone())
            .collect())
    }

    async fn create_custom_doctype(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
    ) -> Result<DocType> {
        let mut guard = self.state.write().await;
        let key = (tenant_id, doc.name.clone());
        if guard.custom_doctypes.contains_key(&key) {
            return Err(EngineError::Conflict(format!(
                "custom DocType '{}' already exists",
                doc.name
            )));
        }
        let max_hist_ver = guard
            .custom_doctype_history
            .get(&key)
            .and_then(|entries| entries.iter().map(|e| e.version).max())
            .unwrap_or(0);
        doc.version = max_hist_ver + 1;
        guard.custom_doctypes.insert(key.clone(), doc.clone());
        guard
            .custom_doctype_history
            .entry(key)
            .or_default()
            .push(SchemaVersionEntry {
                tenant_id,
                name: doc.name.clone(),
                version: doc.version,
                definition: doc.clone(),
                actor_id: actor_id.to_string(),
                change_note: Some(if max_hist_ver == 0 {
                    "Initial version".into()
                } else {
                    "Recreated schema".into()
                }),
                created_at: Utc::now(),
            });
        Ok(doc)
    }

    async fn update_custom_doctype(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
        change_note: Option<&str>,
    ) -> Result<DocType> {
        let mut guard = self.state.write().await;
        let key = (tenant_id, doc.name.clone());
        let Some(existing) = guard.custom_doctypes.get(&key) else {
            return Err(EngineError::NotFound);
        };
        doc.version = existing.version + 1;
        guard.custom_doctypes.insert(key.clone(), doc.clone());
        guard
            .custom_doctype_history
            .entry(key)
            .or_default()
            .push(SchemaVersionEntry {
                tenant_id,
                name: doc.name.clone(),
                version: doc.version,
                definition: doc.clone(),
                actor_id: actor_id.to_string(),
                change_note: change_note.map(str::to_string),
                created_at: Utc::now(),
            });
        Ok(doc)
    }

    async fn delete_custom_doctype(&self, tenant_id: Uuid, name: &str) -> Result<()> {
        let mut guard = self.state.write().await;
        let has_docs = guard
            .docs
            .values()
            .any(|d| d.tenant_id == tenant_id && d.app == "custom" && d.doctype == name);
        if has_docs {
            return Err(EngineError::Conflict(format!(
                "cannot delete custom DocType '{name}' while documents exist"
            )));
        }
        guard
            .custom_doctypes
            .remove(&(tenant_id, name.to_string()))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn list_custom_doctype_history(
        &self,
        tenant_id: Uuid,
        name: &str,
    ) -> Result<Vec<SchemaVersionEntry>> {
        let guard = self.state.read().await;
        let mut list = guard
            .custom_doctype_history
            .get(&(tenant_id, name.to_string()))
            .cloned()
            .unwrap_or_default();
        list.sort_by_key(|a| std::cmp::Reverse(a.version));
        Ok(list)
    }

    async fn list_permissions(&self, tenant_id: Uuid) -> Result<Vec<DocTypePermissionRule>> {
        let guard = self.state.read().await;
        let mut list: Vec<DocTypePermissionRule> = guard
            .permissions
            .values()
            .filter(|p| p.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| {
            a.app
                .cmp(&b.app)
                .then_with(|| a.doctype.cmp(&b.doctype))
                .then_with(|| a.role.cmp(&b.role))
        });
        Ok(list)
    }

    async fn list_permissions_for_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<Vec<DocTypePermissionRule>> {
        let guard = self.state.read().await;
        let mut list: Vec<DocTypePermissionRule> = guard
            .permissions
            .values()
            .filter(|p| p.tenant_id == tenant_id && p.app == app && p.doctype == doctype)
            .cloned()
            .collect();
        list.sort_by(|a, b| a.role.cmp(&b.role));
        Ok(list)
    }

    async fn upsert_permission(
        &self,
        tenant_id: Uuid,
        input: UpsertPermissionInput,
        actor_id: &str,
    ) -> Result<DocTypePermissionRule> {
        let mut guard = self.state.write().await;
        let existing_id = guard
            .permissions
            .values()
            .find(|p| {
                p.tenant_id == tenant_id
                    && p.app == input.app
                    && p.doctype == input.doctype
                    && p.role == input.role
            })
            .map(|p| p.id);
        let id = existing_id.unwrap_or_else(Uuid::new_v4);
        let rule = DocTypePermissionRule {
            tenant_id,
            id,
            app: input.app,
            doctype: input.doctype,
            role: input.role,
            allow_read: input.allow_read,
            allow_create: input.allow_create,
            allow_update: input.allow_update,
            allow_submit: input.allow_submit,
            allow_cancel: input.allow_cancel,
            hidden_fields: input.hidden_fields,
            readonly_fields: input.readonly_fields,
            created_by: actor_id.to_string(),
            updated_at: Utc::now(),
        };
        guard.permissions.insert((tenant_id, id), rule.clone());
        Ok(rule)
    }

    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .permissions
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn list_attachments(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        document_id: Uuid,
    ) -> Result<Vec<AttachmentRecord>> {
        let guard = self.state.read().await;
        let Some(doc) = guard.docs.get(&(tenant_id, document_id)) else {
            return Err(EngineError::NotFound);
        };
        if doc.app != app || doc.doctype != doctype {
            return Err(EngineError::NotFound);
        }
        let mut list: Vec<AttachmentRecord> = guard
            .attachments
            .values()
            .filter(|a| {
                a.tenant_id == tenant_id
                    && a.app == app
                    && a.doctype == doctype
                    && a.document_id == document_id
            })
            .cloned()
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        Ok(list)
    }

    async fn create_attachment(&self, params: CreateAttachmentParams) -> Result<AttachmentRecord> {
        let mut guard = self.state.write().await;
        let Some(doc) = guard.docs.get(&(params.tenant_id, params.document_id)) else {
            return Err(EngineError::NotFound);
        };
        if doc.app != params.app || doc.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        let record = AttachmentRecord {
            tenant_id: params.tenant_id,
            id: params.id,
            app: params.app,
            doctype: params.doctype,
            document_id: params.document_id,
            filename: params.filename,
            content_type: params.content_type,
            size_bytes: params.size_bytes,
            sha256_hex: params.sha256_hex,
            storage_key: params.storage_key,
            created_by: params.actor_id,
            created_at: Utc::now(),
        };
        guard
            .attachments
            .insert((params.tenant_id, record.id), record.clone());
        Ok(record)
    }

    async fn read_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord> {
        let guard = self.state.read().await;
        guard
            .attachments
            .get(&(tenant_id, id))
            .cloned()
            .ok_or(EngineError::NotFound)
    }

    async fn delete_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord> {
        let mut guard = self.state.write().await;
        guard
            .attachments
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)
    }

    async fn list_webhooks(&self, tenant_id: Uuid) -> Result<Vec<WebhookSubscription>> {
        let guard = self.state.read().await;
        let mut list: Vec<WebhookSubscription> = guard
            .webhooks
            .values()
            .filter(|w| w.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        Ok(list)
    }

    async fn create_webhook(&self, params: CreateWebhookParams) -> Result<WebhookSubscription> {
        let mut guard = self.state.write().await;
        let sub = WebhookSubscription {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            name: params.name,
            target_url: params.target_url,
            event_types: params.event_types,
            signing_secret: params.signing_secret,
            is_active: true,
            created_by: params.actor_id,
            created_at: Utc::now(),
        };
        guard
            .webhooks
            .insert((params.tenant_id, sub.id), sub.clone());
        Ok(sub)
    }

    async fn delete_webhook(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .webhooks
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        guard
            .deliveries
            .retain(|d| !(d.tenant_id == tenant_id && d.subscription_id == id));
        Ok(())
    }

    async fn has_documents(&self, tenant_id: Uuid, app: &str, doctype: &str) -> Result<bool> {
        let guard = self.state.read().await;
        Ok(guard
            .docs
            .values()
            .any(|d| d.tenant_id == tenant_id && d.app == app && d.doctype == doctype))
    }

    async fn link_target_exists(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        value: &str,
    ) -> Result<bool> {
        let guard = self.state.read().await;
        let direct_match = guard.docs.values().any(|d| {
            d.tenant_id == tenant_id
                && d.app == app
                && d.doctype == doctype
                && d.status != DocumentState::Cancelled
                && (d.doc_no.as_deref() == Some(value) || d.id.to_string() == value)
        });
        if direct_match {
            return Ok(true);
        }
        let unique_match = guard
            .uniques
            .iter()
            .any(|((tid, a, dt, _, fv), doc_id)| {
                *tid == tenant_id
                    && a == app
                    && dt == doctype
                    && fv == value
                    && guard
                        .docs
                        .get(&(tenant_id, *doc_id))
                        .is_some_and(|d| d.status != DocumentState::Cancelled)
            });
        Ok(unique_match)
    }

    async fn list_all_attachment_keys(&self, tenant_id: Uuid) -> Result<BTreeSet<String>> {
        let guard = self.state.read().await;
        Ok(guard
            .attachments
            .values()
            .filter(|a| a.tenant_id == tenant_id)
            .map(|a| a.storage_key.clone())
            .collect())
    }

    async fn record_tenant(&self, tenant_id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard.tenant_index.insert(tenant_id, Utc::now());
        Ok(())
    }

    async fn list_indexed_tenants(&self) -> Result<Vec<Uuid>> {
        let guard = self.state.read().await;
        let mut pairs: Vec<(Uuid, DateTime<Utc>)> =
            guard.tenant_index.iter().map(|(&id, &ts)| (id, ts)).collect();
        pairs.sort_by_key(|a| std::cmp::Reverse(a.1));
        Ok(pairs.into_iter().map(|(id, _)| id).collect())
    }

    async fn lease_pending_outbox(
        &self,
        tenant_id: Uuid,
        limit: u32,
        lease_secs: i32,
    ) -> Result<Vec<OutboxEvent>> {
        let mut guard = self.state.write().await;
        let max = usize::try_from(limit).unwrap_or(50);
        let now = Utc::now();
        let lease_until = now + chrono::Duration::seconds(i64::from(lease_secs.max(1)));
        let mut leased = Vec::new();
        let mut leased_ids = Vec::new();
        for ev in &guard.outbox {
            if leased.len() >= max {
                break;
            }
            if ev.tenant_id != tenant_id || ev.status != "pending" || ev.dispatched_at.is_some() {
                continue;
            }
            if ev.next_retry_at.is_some_and(|t| t > now) {
                continue;
            }
            if guard
                .outbox_locks
                .get(&(tenant_id, ev.id))
                .is_some_and(|&until| until >= now)
            {
                continue;
            }
            leased_ids.push(ev.id);
            leased.push(ev.clone());
        }
        for id in leased_ids {
            guard.outbox_locks.insert((tenant_id, id), lease_until);
        }
        Ok(leased)
    }

    async fn mark_outbox_dispatched(&self, tenant_id: Uuid, outbox_id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard.outbox_locks.remove(&(tenant_id, outbox_id));
        if let Some(ev) = guard
            .outbox
            .iter_mut()
            .find(|e| e.tenant_id == tenant_id && e.id == outbox_id)
        {
            ev.status = "dispatched".into();
            ev.dispatched_at = Some(Utc::now());
            ev.next_retry_at = None;
            ev.last_error = None;
        }
        Ok(())
    }

    async fn mark_outbox_failed(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
        error: &str,
        max_attempts: i32,
        retry_delay_secs: i32,
    ) -> Result<()> {
        let mut guard = self.state.write().await;
        guard.outbox_locks.remove(&(tenant_id, outbox_id));
        if let Some(ev) = guard
            .outbox
            .iter_mut()
            .find(|e| e.tenant_id == tenant_id && e.id == outbox_id)
        {
            ev.attempt_count += 1;
            ev.last_error = Some(error.to_string());
            if ev.attempt_count >= max_attempts {
                ev.status = "dead_letter".into();
                ev.next_retry_at = None;
            } else {
                ev.status = "pending".into();
                let delay = (retry_delay_secs.max(0) * ev.attempt_count).min(300);
                ev.next_retry_at = Some(Utc::now() + chrono::Duration::seconds(i64::from(delay)));
            }
        }
        Ok(())
    }

    async fn record_outbox_delivery(
        &self,
        params: RecordDeliveryParams,
    ) -> Result<OutboxDeliveryRecord> {
        let mut guard = self.state.write().await;
        let rec = OutboxDeliveryRecord {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            outbox_id: params.outbox_id,
            subscription_id: params.subscription_id,
            status: params.status,
            http_status: params.http_status,
            last_error: params.last_error,
            delivered_at: Utc::now(),
        };
        guard.deliveries.push(rec.clone());
        Ok(rec)
    }

    async fn list_outbox_deliveries(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<OutboxDeliveryRecord>> {
        let guard = self.state.read().await;
        let mut list: Vec<OutboxDeliveryRecord> = guard
            .deliveries
            .iter()
            .filter(|d| d.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| b.delivered_at.cmp(&a.delivered_at).then_with(|| b.id.cmp(&a.id)));
        list.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(list)
    }

    async fn list_saved_reports(&self, tenant_id: Uuid) -> Result<Vec<SavedReport>> {
        let guard = self.state.read().await;
        let mut list: Vec<SavedReport> = guard
            .saved_reports
            .values()
            .filter(|r| r.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.name.cmp(&b.name)));
        Ok(list)
    }

    async fn upsert_saved_report(
        &self,
        tenant_id: Uuid,
        input: UpsertSavedReportInput,
        actor_id: &str,
    ) -> Result<SavedReport> {
        let mut guard = self.state.write().await;
        let existing_id = guard
            .saved_reports
            .values()
            .find(|r| r.tenant_id == tenant_id && r.name == input.name)
            .map(|r| r.id);
        let id = existing_id.unwrap_or_else(Uuid::new_v4);
        let rec = SavedReport {
            tenant_id,
            id,
            name: input.name,
            label: input.label,
            app: input.app,
            doctype: input.doctype,
            columns: input.columns,
            group_by: input.group_by,
            aggregate_field: input.aggregate_field,
            aggregate_op: input.aggregate_op,
            status_filter: input.status_filter,
            chart_type: input.chart_type,
            created_by: actor_id.to_string(),
            updated_at: Utc::now(),
        };
        guard.saved_reports.insert((tenant_id, id), rec.clone());
        Ok(rec)
    }

    async fn delete_saved_report(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .saved_reports
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn list_notifications(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
        unread_only: bool,
        limit: u32,
    ) -> Result<Vec<NotificationRecord>> {
        let guard = self.state.read().await;
        let mut list: Vec<NotificationRecord> = guard
            .notifications
            .values()
            .filter(|n| {
                n.tenant_id == tenant_id
                    && n.recipient_user_id == recipient_user_id
                    && (!unread_only || !n.is_read)
            })
            .cloned()
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        list.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(list)
    }

    async fn create_notification(
        &self,
        tenant_id: Uuid,
        input: CreateNotificationInput,
    ) -> Result<NotificationRecord> {
        let mut guard = self.state.write().await;
        let rec = NotificationRecord {
            tenant_id,
            id: Uuid::new_v4(),
            recipient_user_id: input.recipient_user_id,
            title: input.title,
            body: input.body,
            severity: input.severity,
            app: input.app,
            doctype: input.doctype,
            document_id: input.document_id,
            is_read: false,
            created_at: Utc::now(),
        };
        guard.notifications.insert((tenant_id, rec.id), rec.clone());
        Ok(rec)
    }

    async fn mark_notification_read(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
        id: Uuid,
    ) -> Result<()> {
        let mut guard = self.state.write().await;
        let Some(n) = guard.notifications.get_mut(&(tenant_id, id)) else {
            return Err(EngineError::NotFound);
        };
        if n.recipient_user_id != recipient_user_id {
            return Err(EngineError::NotFound);
        }
        n.is_read = true;
        Ok(())
    }

    async fn mark_all_notifications_read(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
    ) -> Result<u64> {
        let mut guard = self.state.write().await;
        let mut count = 0u64;
        for n in guard.notifications.values_mut() {
            if n.tenant_id == tenant_id
                && n.recipient_user_id == recipient_user_id
                && !n.is_read
            {
                n.is_read = true;
                count += 1;
            }
        }
        Ok(count)
    }

    async fn list_jobs(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<BackgroundJobRecord>> {
        let guard = self.state.read().await;
        let mut list: Vec<BackgroundJobRecord> = guard
            .jobs
            .values()
            .filter(|j| j.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        list.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(list)
    }

    async fn enqueue_job(
        &self,
        tenant_id: Uuid,
        input: EnqueueJobInput,
        actor_id: &str,
    ) -> Result<BackgroundJobRecord> {
        let mut guard = self.state.write().await;
        let rec = BackgroundJobRecord {
            tenant_id,
            id: Uuid::new_v4(),
            job_type: input.job_type,
            payload: input.payload,
            status: "queued".into(),
            attempt_count: 0,
            max_attempts: input.max_attempts.clamp(1, 20),
            last_error: None,
            result: None,
            created_by: actor_id.to_string(),
            created_at: Utc::now(),
            started_at: None,
            completed_at: None,
        };
        guard.jobs.insert((tenant_id, rec.id), rec.clone());
        Ok(rec)
    }

    async fn claim_queued_jobs(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<BackgroundJobRecord>> {
        let mut guard = self.state.write().await;
        let max = usize::try_from(limit).unwrap_or(20);
        let mut ids: Vec<(DateTime<Utc>, Uuid)> = guard
            .jobs
            .values()
            .filter(|j| j.tenant_id == tenant_id && j.status == "queued")
            .map(|j| (j.created_at, j.id))
            .collect();
        ids.sort_by_key(|a| (a.0, a.1));
        let now = Utc::now();
        let mut claimed = Vec::new();
        for (_, id) in ids.into_iter().take(max) {
            if let Some(j) = guard.jobs.get_mut(&(tenant_id, id)) {
                j.status = "running".into();
                j.attempt_count += 1;
                j.started_at = Some(now);
                claimed.push(j.clone());
            }
        }
        Ok(claimed)
    }

    async fn finish_job(
        &self,
        tenant_id: Uuid,
        job_id: Uuid,
        result: Option<Value>,
        error: Option<&str>,
    ) -> Result<()> {
        let mut guard = self.state.write().await;
        if let Some(j) = guard.jobs.get_mut(&(tenant_id, job_id)) {
            match error {
                None => {
                    j.status = "completed".into();
                    j.result = result;
                    j.last_error = None;
                    j.completed_at = Some(Utc::now());
                }
                Some(err_msg) => {
                    j.last_error = Some(err_msg.to_string());
                    if j.attempt_count >= j.max_attempts {
                        j.status = "failed".into();
                        j.completed_at = Some(Utc::now());
                    } else {
                        j.status = "queued".into();
                    }
                }
            }
        }
        Ok(())
    }

    async fn list_tenant_users(&self, tenant_id: Uuid) -> Result<Vec<TenantUserRecord>> {
        let guard = self.state.read().await;
        let mut list: Vec<TenantUserRecord> = guard
            .tenant_users
            .values()
            .filter(|u| u.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| a.user_id.cmp(&b.user_id));
        Ok(list)
    }

    async fn upsert_tenant_user(
        &self,
        tenant_id: Uuid,
        input: UpsertTenantUserInput,
        actor_id: &str,
    ) -> Result<TenantUserRecord> {
        let mut guard = self.state.write().await;
        let rec = TenantUserRecord {
            tenant_id,
            user_id: input.user_id.clone(),
            display_name: input.display_name,
            email: input.email,
            roles: input.roles,
            status: input.status,
            updated_by: actor_id.to_string(),
            updated_at: Utc::now(),
        };
        guard
            .tenant_users
            .insert((tenant_id, input.user_id), rec.clone());
        Ok(rec)
    }

    async fn delete_tenant_user(&self, tenant_id: Uuid, user_id: &str) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .tenant_users
            .remove(&(tenant_id, user_id.to_string()))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn list_installed_apps(&self, tenant_id: Uuid) -> Result<Vec<InstalledAppRecord>> {
        let guard = self.state.read().await;
        let mut list: Vec<InstalledAppRecord> = guard
            .installed_apps
            .values()
            .filter(|a| a.tenant_id == tenant_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| a.app_id.cmp(&b.app_id));
        Ok(list)
    }

    async fn upsert_installed_app(
        &self,
        tenant_id: Uuid,
        app_id: &str,
        version: &str,
        enabled: bool,
        settings: Value,
        actor_id: &str,
    ) -> Result<InstalledAppRecord> {
        let mut guard = self.state.write().await;
        let now = Utc::now();
        let installed_at = guard
            .installed_apps
            .get(&(tenant_id, app_id.to_string()))
            .map(|a| a.installed_at)
            .unwrap_or(now);
        let rec = InstalledAppRecord {
            tenant_id,
            app_id: app_id.to_string(),
            installed_version: version.to_string(),
            enabled,
            settings,
            installed_by: actor_id.to_string(),
            installed_at,
            upgraded_at: now,
        };
        guard
            .installed_apps
            .insert((tenant_id, app_id.to_string()), rec.clone());
        Ok(rec)
    }

    async fn delete_installed_app(&self, tenant_id: Uuid, app_id: &str) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .installed_apps
            .remove(&(tenant_id, app_id.to_string()))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn list_backup_snapshots(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<BackupSnapshotSummary>> {
        let guard = self.state.read().await;
        let mut list: Vec<BackupSnapshotSummary> = guard
            .backup_snapshots
            .values()
            .filter(|s| s.summary.tenant_id == tenant_id)
            .map(|s| s.summary.clone())
            .collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.id.cmp(&a.id)));
        list.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(list)
    }

    async fn create_backup_snapshot(
        &self,
        tenant_id: Uuid,
        label: &str,
        checksum_sha256: &str,
        document_count: i32,
        custom_doctype_count: i32,
        payload: Value,
        actor_id: &str,
    ) -> Result<BackupSnapshotSummary> {
        let mut guard = self.state.write().await;
        let summary = BackupSnapshotSummary {
            tenant_id,
            id: Uuid::new_v4(),
            label: label.to_string(),
            status: "completed".into(),
            checksum_sha256: checksum_sha256.to_string(),
            document_count,
            custom_doctype_count,
            created_by: actor_id.to_string(),
            created_at: Utc::now(),
        };
        let rec = BackupSnapshotRecord {
            summary: summary.clone(),
            payload,
        };
        guard.backup_snapshots.insert((tenant_id, summary.id), rec);
        Ok(summary)
    }

    async fn read_backup_snapshot(
        &self,
        tenant_id: Uuid,
        id: Uuid,
    ) -> Result<BackupSnapshotRecord> {
        let guard = self.state.read().await;
        guard
            .backup_snapshots
            .get(&(tenant_id, id))
            .cloned()
            .ok_or(EngineError::NotFound)
    }

    async fn mark_backup_snapshot_status(
        &self,
        tenant_id: Uuid,
        id: Uuid,
        status: &str,
    ) -> Result<()> {
        let mut guard = self.state.write().await;
        let rec = guard
            .backup_snapshots
            .get_mut(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        rec.summary.status = status.to_string();
        Ok(())
    }

    async fn delete_backup_snapshot(&self, tenant_id: Uuid, id: Uuid) -> Result<()> {
        let mut guard = self.state.write().await;
        guard
            .backup_snapshots
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        Ok(())
    }

    async fn count_tenant_documents(&self, tenant_id: Uuid) -> Result<i32> {
        let guard = self.state.read().await;
        let count = guard
            .docs
            .values()
            .filter(|d| d.tenant_id == tenant_id)
            .count();
        Ok(i32::try_from(count).unwrap_or(i32::MAX))
    }
}