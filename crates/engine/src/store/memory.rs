#[path = "memory_related.rs"]
mod related;
use super::related::Mutation;
#[path = "memory_archives.rs"]
mod archives;
#[path = "memory_drive.rs"]
mod drive;
#[path = "data_memory.rs"]
mod data_operations;
#[path = "memory_organizations.rs"]
mod organizations;
use super::schema;
use super::{
    check_marketplace_install_update, state_to_str, CreateAttachmentParams, CreateBackupSnapshotParams, CreateDocumentParams,
    CreateWebhookParams, DocumentStore, RecordDeliveryParams, TransitionDocumentParams,
    UpdateDocumentParams, UpdateUniqueReservations, WorkflowTransitionParams,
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
use chrono::{DateTime, Utc};
use ovf_core::{render_naming_series, AppRegistry, DocType, DocumentState, CUSTOM_APP_ID};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use tokio::sync::RwLock;
use uuid::Uuid;

/// Tenant-isolated in-memory store for automated unit/integration tests and ephemeral local testing.
#[derive(Default, Clone)]
struct MemoryState {
    organization_memberships:
        BTreeMap<(String, Uuid), crate::organizations::OrganizationMembership>,
    organization_creations: BTreeMap<(String, String), crate::organizations::OrganizationCreation>,
    avatars: BTreeMap<String, crate::organizations::IdentityAvatar>,
    account_appearances: BTreeMap<String, crate::organizations::AccountAppearance>,
    account_names: BTreeMap<String, crate::organizations::AccountName>,
    organization_invitations: BTreeMap<String, crate::organizations::OrganizationInvitation>,
    organization_sessions: BTreeMap<String, crate::organizations::OrganizationSession>,
    marketplace_entitlements: BTreeMap<(Uuid, String), crate::marketplace::Entitlement>,
    marketplace_billing_events: BTreeMap<(Uuid, String), String>,

    site_content: BTreeMap<(Uuid, String, String), crate::website::SiteContent>,
    site_content_history: Vec<crate::website::SiteContentHistory>,
    docs: BTreeMap<(Uuid, Uuid), DocumentRecord>,
    deleted_drafts: BTreeMap<(Uuid, Uuid), DocumentRecord>,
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
    platform_records: BTreeMap<(Uuid, String, String), crate::platform::PlatformRecord>,
    tenant_users: BTreeMap<(Uuid, String), TenantUserRecord>,
    installed_apps: BTreeMap<(Uuid, String), InstalledAppRecord>,
    backup_snapshots: BTreeMap<(Uuid, Uuid), BackupSnapshotRecord>,
}

fn resolve_unique_link(
    state: &MemoryState, tenant: Uuid, app: &str, doctype: &str, raw: &str,
) -> Result<Option<Uuid>> {
    let aliases: BTreeSet<_> = state.uniques.iter()
        .filter(|((tid, a, dt, field, value), _)| {
            *tid == tenant && a == app && dt == doctype && !field.starts_with('@') && value == raw
        })
        .map(|(_, id)| *id)
        .collect();
    let matches = state.docs.values().filter(|doc| {
        doc.tenant_id == tenant && doc.app == app && doc.doctype == doctype
            && doc.status != DocumentState::Cancelled
            && (doc.doc_no.as_deref() == Some(raw) || doc.id.to_string() == raw || aliases.contains(&doc.id))
    });
    super::unique_links::single_target(matches.map(|doc| doc.id))
}

fn check_link_reservations(
    state: &MemoryState, tenant: Uuid, app: &str, doctype: &str,
    owner: Option<Uuid>, values: &[(String, String)],
) -> Result<()> {
    let aliases = link_reservations(state, tenant, app, doctype, values)?;
    super::unique_links::check_owners(aliases, owner)
}

fn link_reservations(
    state: &MemoryState, tenant: Uuid, app: &str, doctype: &str,
    values: &[(String, String)],
) -> Result<UpdateUniqueReservations> {
    use super::unique_links::{bindings, changed};
    let mut reservations = UpdateUniqueReservations::new();
    for binding in bindings(values) {
        let (field, raw, id) = binding?;
        let target = state.docs.get(&(tenant, id)).ok_or_else(changed)?;
        if resolve_unique_link(state, tenant, &target.app, &target.doctype, raw)? != Some(id) {
            return Err(changed());
        }
        // Older documents only reserved the text as originally entered.
        let mut aliases = vec![id.to_string()];
        aliases.extend(target.doc_no.clone());
        aliases.extend(state.uniques.iter()
            .filter(|((tid, _, _, name, _), doc_id)| *tid == tenant && **doc_id == id && !name.starts_with('@'))
            .map(|((_, _, _, _, value), _)| value.clone()));
        for alias in aliases {
            let key = (tenant, app.to_owned(), doctype.to_owned(), field.to_owned(), alias);
            if let Some(existing) = state.uniques.get(&key) {
                reservations.insert((key.3, key.4), *existing);
            }
        }
    }
    Ok(reservations)
}

fn memory_insert_notification(
    state: &mut MemoryState,
    tenant_id: Uuid,
    input: CreateNotificationInput,
    send_email: bool,
) -> NotificationRecord {
    let now = Utc::now();
    let record = NotificationRecord {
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
        created_at: now,
    };
    state
        .notifications
        .insert((tenant_id, record.id), record.clone());
    if send_email {
        let id = Uuid::new_v4();
        state.jobs.insert(
            (tenant_id, id),
            BackgroundJobRecord {
                tenant_id,
                id,
                job_type: "notification.email".into(),
                payload: json!({"notification_id":record.id}),
                status: "queued".into(),
                attempt_count: 0,
                max_attempts: 5,
                lease_token: None,
                lease_until: None,
                next_attempt_at: now,
                last_error: None,
                result: None,
                created_by: "system-notifications".into(),
                created_at: now,
                started_at: None,
                completed_at: None,
            },
        );
    }
    record
}

fn memory_backup_rows(state: &MemoryState, tenant_id: Uuid) -> Result<Value> {
    memory_backup_rows_with_limits(state, tenant_id, true)
}

fn memory_backup_rows_with_limits(
    state: &MemoryState,
    tenant_id: Uuid,
    bounded: bool,
) -> Result<Value> {
    let mut tables = serde_json::Map::new();
    macro_rules! records {
        ($name:literal,$source:expr) => {{
            let rows = ($source)
                .filter(|r| r.tenant_id == tenant_id)
                .map(serde_json::to_value)
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|e| EngineError::Internal(e.to_string()))?;
            tables.insert($name.into(), Value::Array(rows));
        }};
    }
    records!("document", state.docs.values());
    let documents = tables.get_mut("document").and_then(Value::as_array_mut).unwrap();
    for deleted in state.deleted_drafts.values().filter(|d| d.tenant_id == tenant_id) {
        let mut value = serde_json::to_value(deleted).map_err(|e| EngineError::Internal(e.to_string()))?;
        value["deleted_at"] = json!(deleted.updated_at);
        documents.push(value);
    }
    records!(
        "document_audit",
        state.audits.values().flat_map(|v| v.iter())
    );
    records!("document_outbox", state.outbox.iter());
    records!("outbox_delivery", state.deliveries.iter());
    records!("doctype_permission", state.permissions.values());
    records!("saved_report", state.saved_reports.values());
    records!("notification", state.notifications.values());
    records!("background_job", state.jobs.values());
    records!("tenant_user", state.tenant_users.values());
    records!("installed_app", state.installed_apps.values());
    records!("platform_record", state.platform_records.values());
    records!("site_content", state.site_content.values());
    records!("site_content_history", state.site_content_history.iter());
    records!(
        "custom_doctype_history",
        state.custom_doctype_history.values().flat_map(|v| v.iter())
    );
    let attachments = state
        .attachments
        .values()
        .filter(|r| r.tenant_id == tenant_id)
        .map(|r| {
            let mut v =
                serde_json::to_value(r).map_err(|e| EngineError::Internal(e.to_string()))?;
            v["storage_key"] = Value::String(r.storage_key.clone());
            Ok(v)
        })
        .collect::<Result<Vec<Value>>>()?;
    tables.insert("attachment".into(), Value::Array(attachments));
    let hooks = state
        .webhooks
        .values()
        .filter(|r| r.tenant_id == tenant_id)
        .map(|r| {
            let mut v =
                serde_json::to_value(r).map_err(|e| EngineError::Internal(e.to_string()))?;
            v["signing_secret"] = Value::String(r.signing_secret.clone());
            Ok(v)
        })
        .collect::<Result<Vec<Value>>>()?;
    tables.insert("webhook_subscription".into(), Value::Array(hooks));
    tables.insert("custom_doctype".into(),Value::Array(state.custom_doctypes.iter().filter(|((tid,_),_)|*tid==tenant_id)
        .map(|((_,name),doc)|json!({"tenant_id":tenant_id,"name":name,"version":doc.version,"definition":doc})).collect()));
    tables.insert("naming_counter".into(),Value::Array(state.counters.iter().filter(|((tid,_),_)|*tid==tenant_id)
        .map(|((_,series),value)|json!({"tenant_id":tenant_id,"series_key":series,"current_value":value})).collect()));
    tables.insert("document_unique".into(),Value::Array(state.uniques.iter().filter(|((tid,_,_,_,_),_)|*tid==tenant_id)
        .map(|((_,app,doctype,field,value),doc_id)|json!({"tenant_id":tenant_id,"app":app,"doctype":doctype,"field_name":field,"field_value":value,"document_id":doc_id})).collect()));
    let rows = Value::Object(tables);
    crate::backup::validate_rows_with_limits(tenant_id, &rows, bounded)?;
    Ok(rows)
}

#[derive(Default)]
pub struct MemoryDocumentStore {
    references: super::ReferenceCatalog,
    related: &'static [super::RelatedRule],
    submitted_rule: Option<super::SubmittedSetRule>,
    drive: RwLock<BTreeMap<Uuid, drive::Drive>>,
    data_state: RwLock<data_operations::DataMemoryState>,
    state: RwLock<MemoryState>,
    archives: RwLock<archives::MemoryArchives>,
    blob_locks: tokio::sync::Mutex<BTreeMap<Uuid, std::sync::Arc<tokio::sync::Mutex<()>>>>,
}

fn custom_catalog(state: &MemoryState, tenant_id: Uuid) -> Vec<DocType> {
    state.custom_doctypes.iter().filter(|((tenant, _), _)| *tenant == tenant_id)
        .map(|(_, doc)| doc.clone()).collect()
}

fn check_current_document_schema(
    state: &MemoryState,
    tenant_id: Uuid,
    app: &str,
    doctype: &str,
    expected: u32,
) -> Result<()> {
    if app != CUSTOM_APP_ID {
        if let Some(entry) = state.installed_apps.get(&(tenant_id,app.to_owned())) {
            schema::require_native_writer(&entry.settings,doctype,expected)?;
        }
        return Ok(());
    }
    let version = state.custom_doctypes.get(&(tenant_id, doctype.into())).map(|doc| doc.version);
    schema::require_current_schema(expected, version)
}

fn check_marketplace_pin(
    state: &MemoryState,
    tenant: Uuid,
    app: &str,
    pin: Option<&crate::marketplace::MarketplaceWritePin>,
) -> Result<()> {
    let Some(pin) = pin else { return Ok(()); };
    let key = (tenant, app.to_owned());
    if state.installed_apps.get(&key).is_none_or(|entry| {
        !pin.matches(&entry.installed_version, entry.enabled, &entry.settings)
    }) {
        return Err(EngineError::Conflict("signed application installation changed during the operation".into()));
    }
    if pin.requires_subscription && state.marketplace_entitlements.get(&key).is_none_or(|entry| !entry.active()) {
        return Err(EngineError::Denied);
    }
    Ok(())
}

impl MemoryDocumentStore {
    pub fn with_submitted_rule(mut self, rule: super::SubmittedSetRule) -> Self {
        self.submitted_rule = Some(rule);
        self
    }

    fn check_submission(&self, state: &MemoryState, doc: &DocumentRecord, next: DocumentState) -> Result<()> {
        let Some(rule) = self.submitted_rule.filter(|r| r.applies(doc, next)) else {
            return Ok(());
        };
        let group = rule.group(doc)?;
        let other = state.docs.values().filter(|d| {
            d.tenant_id == doc.tenant_id && d.app == doc.app && d.doctype == doc.doctype
                && d.status == DocumentState::Submitted && d.id != doc.id
                && rule.group_by.iter().all(|&k| d.data[k] == group[k])
        }).take(10_001).cloned().collect();
        rule.check(doc, next, other)
    }

    async fn write_draft(&self, params: UpdateDocumentParams, restore: bool) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        self.write_draft_in(&mut guard, params, restore, None)
    }

    fn write_draft_in(
        &self,
        guard: &mut MemoryState, params: UpdateDocumentParams, restore: bool, source_version: Option<u32>,
    ) -> Result<DocumentRecord> {
        check_marketplace_pin(guard, params.tenant_id, &params.app, params.marketplace_pin.as_ref())?;
        check_current_document_schema(guard, params.tenant_id, &params.app, &params.doctype, params.doctype_version)?;
        let records = if restore { &guard.deleted_drafts } else { &guard.docs };
        let Some(existing) = records.get(&(params.tenant_id, params.id)).cloned() else {
            return Err(EngineError::NotFound);
        };
        if existing.app != params.app || existing.doctype != params.doctype {
            return Err(EngineError::NotFound);
        }
        params.check_current(&existing)?;
        self.check_incoming(guard, &existing, &params.data)?;
        self.related_check(guard, Mutation::draft(params.tenant_id, Some(params.id), &params.app, &params.doctype, &params.data))?;
        check_link_reservations(guard, params.tenant_id, &params.app, &params.doctype, Some(params.id), &params.unique_values)?;
        if source_version.is_some_and(|v| existing.doctype_version != v) {
            return Err(EngineError::Conflict("source schema changed during migration".into()));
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
                    if field_name.starts_with("@link:") {
                        return Err(EngineError::Conflict("duplicate unique Link target".into()));
                    }
                    return Err(EngineError::Conflict(format!(
                        "duplicate value '{field_value}' for unique field '{field_name}'"
                    )));
                }
            }
        }

        if restore {
            guard.deleted_drafts.remove(&(params.tenant_id, params.id));
        }
        guard.uniques.retain(|(tid, _, _, _, _), doc_id| {
            !(*tid == params.tenant_id && *doc_id == params.id)
        });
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
                action: if restore { "restore" } else if source_version.is_some() { "migrate" } else { "update" }.into(),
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
            event_type: if restore { "document.restored" } else { "document.updated" }.into(),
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


    fn replay_draft(
        guard: &MemoryState,
        params: &CreateDocumentParams,
    ) -> Result<Option<DocumentRecord>> {
        let Some(key) = &params.idempotency_key else {
            return Ok(None);
        };
        let Some(&id) = guard.idempotency.get(&(
            params.tenant_id,
            params.app.clone(),
            params.doctype.clone(),
            key.clone(),
        )) else {
            return Ok(None);
        };
        let identity = (params.tenant_id, id);
        let record = guard.docs.get(&identity).ok_or_else(|| {
            EngineError::Conflict("idempotency key belongs to a deleted draft".into())
        })?;
        let creation = guard
            .audits
            .get(&identity)
            .and_then(|entries| entries.iter().find(|e| e.version == 1 && e.action == "create"));
        params.verify_replay(
            record,
            creation.map(|e| e.actor_id.as_str()),
            creation.map(|e| &e.data_snapshot),
            creation.and_then(|e| e.comment.as_deref()),
        )?;
        Ok(Some(record.clone()))
    }

    fn insert_draft(&self, guard: &mut MemoryState, params: CreateDocumentParams) -> Result<super::CreateOutcome> {
        check_marketplace_pin(guard, params.tenant_id, &params.app, params.marketplace_pin.as_ref())?;
        check_current_document_schema(guard, params.tenant_id, &params.app, &params.doctype, params.doctype_version)?;

        if let Some(existing) = Self::replay_draft(guard, &params)? {
            return Ok(super::CreateOutcome::Replay(existing));
        }

        self.related_check(guard, Mutation::draft(params.tenant_id, None, &params.app, &params.doctype, &params.data))?;
        check_link_reservations(guard, params.tenant_id, &params.app, &params.doctype, None, &params.unique_values)?;
        let source_comment = if let Some(source) = &params.source {
            let record = guard
                .docs
                .get(&(params.tenant_id, source.document_id))
                .filter(|r| r.app == params.app && r.doctype == params.doctype)
                .ok_or(EngineError::NotFound)?;
            if record.version != source.expected_version
                || (source.amend && record.status != DocumentState::Cancelled)
            {
                return Err(EngineError::Conflict(
                    "source document state or version changed".into(),
                ));
            }
            Some(source.comment())
        } else {
            None
        };

        for (field_name, field_value) in &params.unique_values {
            let ukey = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                field_name.clone(),
                field_value.clone(),
            );
            if guard.uniques.contains_key(&ukey) {
                if field_name.starts_with("@link:") {
                    return Err(EngineError::Conflict("duplicate unique Link target".into()));
                }
                return Err(EngineError::Conflict(format!(
                    "duplicate value '{field_value}' for unique field '{field_name}'"
                )));
            }
        }

        let now = Utc::now();
        let doc_no = match &params.naming_series {
            Some(pattern) => {
                let (year, month) = super::numbering_period(now);
                let (series_key, _) = render_naming_series(pattern, year, month, 1)
                    .map_err(EngineError::Internal)?;
                let entry = guard
                    .counters
                    .entry((params.tenant_id, series_key))
                    .or_insert(0);
                *entry += 1;
                let (_, formatted) = render_naming_series(pattern, year, month, *entry)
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
            approval_chain: None,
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
                comment: source_comment.clone(),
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
                "comment": source_comment,
            }),
            created_at: now,
            dispatched_at: None,
            status: "pending".into(),
            attempt_count: 0,
            next_retry_at: None,
            last_error: None,
        });

        Ok(super::CreateOutcome::Created(record))
    }


    async fn restore_memory_backup(
        &self,
        tenant_id: Uuid,
        rows: &Value,
        validate_only: bool,
        bounded: bool,
    ) -> Result<()> {
        crate::backup::validate_rows_with_limits(tenant_id, rows, bounded)?;
        let mut guard = self.state.write().await;
        let current = memory_backup_rows_with_limits(&guard, tenant_id, bounded)?;
        let mut merged = serde_json::Map::new();
        for (table, keys) in crate::backup::TABLES {
            let key = |row: &Value| {
                serde_json::to_string(&keys.iter().map(|k| &row[*k]).collect::<Vec<_>>())
                    .map_err(|e| EngineError::BadRequest(e.to_string()))
            };
            let mut entries = std::collections::BTreeMap::new();
            for row in current[*table]
                .as_array()
                .ok_or_else(|| EngineError::BadRequest("invalid current backup".into()))?
            {
                entries.insert(key(row)?, row.clone());
            }
            for row in rows[*table]
                .as_array()
                .ok_or_else(|| EngineError::BadRequest("invalid backup array".into()))?
            {
                let k = key(row)?;
                if entries.get(&k).is_some_and(|old| old != row) {
                    return Err(EngineError::Conflict(format!(
                        "restore would overwrite changed records in {table}"
                    )));
                }
                entries.insert(k, row.clone());
            }
            merged.insert(
                (*table).into(),
                Value::Array(entries.into_values().collect()),
            );
        }
        let rows = Value::Object(merged);
        let parse = |name: &str| -> Result<Vec<Value>> {
            rows[name]
                .as_array()
                .cloned()
                .ok_or_else(|| EngineError::BadRequest("invalid restore table".into()))
        };
        let mut next = guard.clone();
        macro_rules! restore_map {
            ($table:literal,$field:ident,$ty:ty,$key:expr) => {{
                for value in parse($table)? {
                    let record: $ty = serde_json::from_value(value)
                        .map_err(|e| EngineError::BadRequest(e.to_string()))?;
                    let key = ($key)(&record);
                    next.$field.insert(key, record);
                }
            }};
        }
        restore_map!("document", docs, DocumentRecord, |r: &DocumentRecord| (
            r.tenant_id,
            r.id
        ));
        restore_map!(
            "attachment",
            attachments,
            AttachmentRecord,
            |r: &AttachmentRecord| (r.tenant_id, r.id)
        );
        restore_map!(
            "webhook_subscription",
            webhooks,
            WebhookSubscription,
            |r: &WebhookSubscription| (r.tenant_id, r.id)
        );
        restore_map!(
            "doctype_permission",
            permissions,
            DocTypePermissionRule,
            |r: &DocTypePermissionRule| (r.tenant_id, r.id)
        );
        restore_map!(
            "saved_report",
            saved_reports,
            SavedReport,
            |r: &SavedReport| (r.tenant_id, r.id)
        );
        restore_map!(
            "notification",
            notifications,
            NotificationRecord,
            |r: &NotificationRecord| (r.tenant_id, r.id)
        );
        restore_map!(
            "background_job",
            jobs,
            BackgroundJobRecord,
            |r: &BackgroundJobRecord| (r.tenant_id, r.id)
        );
        restore_map!(
            "tenant_user",
            tenant_users,
            TenantUserRecord,
            |r: &TenantUserRecord| (r.tenant_id, r.user_id.clone())
        );
        restore_map!(
            "installed_app",
            installed_apps,
            InstalledAppRecord,
            |r: &InstalledAppRecord| (r.tenant_id, r.app_id.clone())
        );
        restore_map!(
            "platform_record",
            platform_records,
            crate::platform::PlatformRecord,
            |r: &crate::platform::PlatformRecord| (r.tenant_id, r.kind.clone(), r.key.clone())
        );
        restore_map!(
            "site_content",
            site_content,
            crate::website::SiteContent,
            |r: &crate::website::SiteContent| (r.tenant_id, r.kind.clone(), r.key.clone())
        );
        next.site_content_history
            .retain(|r| r.tenant_id != tenant_id);
        for value in parse("site_content_history")? {
            next.site_content_history.push(
                serde_json::from_value(value)
                    .map_err(|e| EngineError::BadRequest(e.to_string()))?,
            );
        }
        next.audits.retain(|(tid, _), _| *tid != tenant_id);
        for v in parse("document_audit")? {
            let r: AuditEntry =
                serde_json::from_value(v).map_err(|e| EngineError::BadRequest(e.to_string()))?;
            if !next.docs.contains_key(&(tenant_id, r.document_id)) {
                return Err(EngineError::BadRequest("audit document missing".into()));
            }
            next.audits
                .entry((tenant_id, r.document_id))
                .or_default()
                .push(r);
        }
        next.custom_doctype_history
            .retain(|(tid, _), _| *tid != tenant_id);
        for v in parse("custom_doctype_history")? {
            let r: SchemaVersionEntry =
                serde_json::from_value(v).map_err(|e| EngineError::BadRequest(e.to_string()))?;
            next.custom_doctype_history
                .entry((tenant_id, r.name.clone()))
                .or_default()
                .push(r);
        }
        next.outbox.retain(|r| r.tenant_id != tenant_id);
        for v in parse("document_outbox")? {
            next.outbox.push(
                serde_json::from_value(v).map_err(|e| EngineError::BadRequest(e.to_string()))?,
            );
        }
        next.deliveries.retain(|r| r.tenant_id != tenant_id);
        for v in parse("outbox_delivery")? {
            next.deliveries.push(
                serde_json::from_value(v).map_err(|e| EngineError::BadRequest(e.to_string()))?,
            );
        }
        let text = |v: &Value, k: &str| -> Result<String> {
            v[k].as_str()
                .map(str::to_string)
                .ok_or_else(|| EngineError::BadRequest(format!("invalid backup field {k}")))
        };
        for v in parse("custom_doctype")? {
            let doc: DocType = serde_json::from_value(v["definition"].clone())
                .map_err(|e| EngineError::BadRequest(e.to_string()))?;
            if doc.name != text(&v, "name")? {
                return Err(EngineError::BadRequest("DocType identity mismatch".into()));
            }
            next.custom_doctypes
                .insert((tenant_id, doc.name.clone()), doc);
        }
        for v in parse("naming_counter")? {
            next.counters.insert(
                (tenant_id, text(&v, "series_key")?),
                v["current_value"]
                    .as_i64()
                    .filter(|n| *n >= 0)
                    .ok_or_else(|| EngineError::BadRequest("invalid naming counter".into()))?,
            );
        }
        for v in parse("document_unique")? {
            let id = Uuid::parse_str(&text(&v, "document_id")?)
                .map_err(|e| EngineError::BadRequest(e.to_string()))?;
            if !next.docs.contains_key(&(tenant_id, id)) {
                return Err(EngineError::BadRequest(
                    "unique reservation document missing".into(),
                ));
            }
            next.uniques.insert(
                (
                    tenant_id,
                    text(&v, "app")?,
                    text(&v, "doctype")?,
                    text(&v, "field_name")?,
                    text(&v, "field_value")?,
                ),
                id,
            );
        }
        for r in next.docs.values().filter(|r| r.tenant_id == tenant_id) {
            if let Some(key) = &r.idempotency_key {
                let key = (tenant_id, r.app.clone(), r.doctype.clone(), key.clone());
                if next.idempotency.get(&key).is_some_and(|id| *id != r.id) {
                    return Err(EngineError::Conflict(
                        "idempotency collision during restore".into(),
                    ));
                }
                next.idempotency.insert(key, r.id);
            }
        }
        // Tombstones participate in audit and idempotency validation, but are
        // never restored as visible drafts, even from a PostgreSQL snapshot.
        for row in parse("document")? {
            if row["deleted_at"].is_null() {
                continue;
            }
            let id = Uuid::parse_str(&text(&row, "id")?)
                .map_err(|e| EngineError::BadRequest(e.to_string()))?;
            let key = (tenant_id, id);
            let deleted = next.docs.remove(&key)
                .filter(|d| d.status == DocumentState::Draft)
                .ok_or_else(|| EngineError::BadRequest("invalid deleted draft".into()))?;
            next.deleted_drafts.insert(key, deleted);
        }
        for a in next
            .attachments
            .values()
            .filter(|a| a.tenant_id == tenant_id)
        {
            if !next
                .docs
                .get(&(tenant_id, a.document_id))
                .is_some_and(|d| d.app == a.app && d.doctype == a.doctype)
            {
                return Err(EngineError::BadRequest(
                    "attachment document missing".into(),
                ));
            }
        }
        if !validate_only {
            *guard = next;
        }
        Ok(())
    }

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

fn write_permission(
    guard: &mut MemoryState,
    tenant_id: Uuid,
    input: UpsertPermissionInput,
    actor_id: &str,
) -> DocTypePermissionRule {
    let existing = guard
        .permissions
        .values()
        .find(|p| {
            p.tenant_id == tenant_id
                && p.app == input.app
                && p.doctype == input.doctype
                && p.role == input.role
        });
    let id = existing.map(|permission| permission.id).unwrap_or_else(Uuid::new_v4);
    let explicit_operations = input.operation_permissions.is_some();
    let operation_permissions = input.operation_permissions.unwrap_or_else(|| {
        existing.map(|permission| permission.operation_permissions.clone()).unwrap_or_default()
    });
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
        owner_only: input.owner_only,
        operation_permissions,
        created_by: actor_id.to_string(),
        updated_at: Utc::now(),
    };
    if explicit_operations {
        let key = Uuid::new_v4().to_string();
        let audit = crate::platform::PlatformRecord {
            tenant_id, kind: "security_audit".into(), key: key.clone(), scope: "doctype_operations".into(), revision: 1,
            payload: rule.operation_audit_payload("upsert"), updated_by: actor_id.into(), updated_at: Utc::now(),
        };
        guard.platform_records.insert((tenant_id, audit.kind.clone(), key), audit);
    }
    guard.permissions.insert((tenant_id, id), rule.clone());
    rule
}

#[async_trait]
impl DocumentStore for MemoryDocumentStore {
    async fn ready_for_writes(&self) -> bool { true }

    async fn marketplace_entitlements(
        &self,
        tenant_id: Uuid,
    ) -> Result<Vec<crate::marketplace::Entitlement>> {
        Ok(self
            .state
            .read()
            .await
            .marketplace_entitlements
            .values()
            .filter(|row| row.tenant_id == tenant_id)
            .cloned()
            .collect())
    }
    async fn apply_marketplace_billing_event(
        &self,
        event: crate::marketplace::BillingEvent,
    ) -> Result<bool> {
        let mut state = self.state.write().await;
        let tenant = event.entitlement.tenant_id;
        let event_key = (tenant, event.event_id.clone());
        if let Some(hash) = state.marketplace_billing_events.get(&event_key) {
            return if hash == &event.payload_sha256 {
                Ok(false)
            } else {
                Err(EngineError::Conflict(
                    "billing event identity reused with changed payload".into(),
                ))
            };
        }
        let key = (tenant, event.entitlement.app_id.clone());
        let apply = state
            .marketplace_entitlements
            .get(&key)
            .is_none_or(|old| old.accepts(&event.entitlement));
        state
            .marketplace_billing_events
            .insert(event_key, event.payload_sha256);
        if apply {
            state
                .marketplace_entitlements
                .insert(key, event.entitlement);
        }
        Ok(apply)
    }

    async fn list_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
    ) -> Result<Vec<crate::website::SiteContent>> {
        Ok(self
            .state
            .read()
            .await
            .site_content
            .values()
            .filter(|row| row.tenant_id == tenant_id && row.kind == kind)
            .cloned()
            .collect())
    }
    async fn read_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
    ) -> Result<crate::website::SiteContent> {
        self.state
            .read()
            .await
            .site_content
            .get(&(tenant_id, kind.into(), key.into()))
            .cloned()
            .ok_or(EngineError::NotFound)
    }
    async fn save_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
        input: crate::website::SiteContentInput,
        actor: &str,
    ) -> Result<crate::website::SiteContent> {
        let mut guard = self.state.write().await;
        let identity = (tenant_id, kind.to_string(), key.to_string());
        let old = guard.site_content.get(&identity);
        if old.map(|row| row.version) != input.expected_version {
            return Err(EngineError::Conflict(
                "website content changed; reload before saving".into(),
            ));
        }
        let version = old.map_or(1, |row| row.version + 1);
        let (published_payload, published_version) = match input.publish {
            Some(true) => (Some(input.payload.clone()), Some(version)),
            Some(false) => (None, None),
            None => (
                old.and_then(|r| r.published_payload.clone()),
                old.and_then(|r| r.published_version),
            ),
        };
        let record = crate::website::SiteContent {
            tenant_id,
            kind: kind.into(),
            key: key.into(),
            version,
            payload: input.payload,
            published_payload,
            published_version,
            updated_by: actor.into(),
            updated_at: Utc::now(),
        };
        guard.site_content.insert(identity, record.clone());
        guard
            .site_content_history
            .push(crate::website::SiteContentHistory {
                tenant_id,
                kind: kind.into(),
                key: key.into(),
                version,
                payload: record.payload.clone(),
                publish: input.publish,
                actor_id: actor.into(),
                created_at: record.updated_at,
            });
        Ok(record)
    }
    async fn query_documents(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: crate::query::PreparedDocumentQuery,
        all: bool,
    ) -> Result<ListResult> {
        let guard = self.state.read().await;
        let mut matches = Vec::new();
        let mut bytes = 0usize;
        for record in guard.docs.values().filter(|d| {
            d.tenant_id == tenant_id && d.app == app && d.doctype == doctype && query.matches(d)
        }) {
            if all {
                bytes = bytes.saturating_add(record.data.to_string().len() + 1024);
                if matches.len() as u64 >= crate::query::MAX_REPORT_RECORDS
                    || bytes > crate::query::MAX_REPORT_BYTES
                {
                    return Err(EngineError::BadRequest("report exceeds 100000 records or 32 MiB; narrow the filters (no partial aggregate was returned)".into()));
                }
            }
            matches.push(record);
        }
        matches.sort_by(|a, b| query.compare(a, b));
        let total = matches.len() as u64;
        let items = if all {
            matches.into_iter().cloned().collect()
        } else {
            matches
                .into_iter()
                .skip(query.offset as usize)
                .take(query.limit as usize)
                .cloned()
                .collect()
        };
        Ok(ListResult {
            items,
            total,
            limit: query.limit,
            offset: if all { 0 } else { query.offset },
        })
    }
    async fn lock_blob_operations(&self, tenant_id: Uuid) -> Result<Box<dyn Send>> {
        let lock = {
            let mut locks = self.blob_locks.lock().await;
            locks
                .entry(tenant_id)
                .or_insert_with(|| std::sync::Arc::new(tokio::sync::Mutex::new(())))
                .clone()
        };
        let guard = lock.try_lock_owned().map_err(|_| {
            EngineError::Conflict("tenant blob operation is active; retry later".into())
        })?;
        Ok(Box::new(guard))
    }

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
        matches.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| b.id.cmp(&a.id))
        });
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
        matches.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| b.id.cmp(&a.id))
        });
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

    async fn preflight_create(
        &self,
        params: &CreateDocumentParams,
    ) -> Result<Option<DocumentRecord>> {
        let guard = self.state.read().await;
        check_marketplace_pin(&guard, params.tenant_id, &params.app, params.marketplace_pin.as_ref())?;
        if let Some(existing) = Self::replay_draft(&guard, params)? {
            return Ok(Some(existing));
        }
        check_link_reservations(&guard, params.tenant_id, &params.app, &params.doctype, None, &params.unique_values)?;
        for (field, value) in &params.unique_values {
            if guard.uniques.contains_key(&(
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                field.clone(),
                value.clone(),
            )) {
                return Err(EngineError::Conflict(format!(
                    "duplicate value for unique field '{field}'"
                )));
            }
        }
        Ok(None)
    }

    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord> {
        self.create_with_outcome(params).await.map(super::CreateOutcome::into_record)
    }

    async fn create_with_outcome(&self, params: CreateDocumentParams) -> Result<super::CreateOutcome> {
        let mut guard = self.state.write().await;
        self.insert_draft(&mut guard, params)
    }

    async fn create_batch(&self, mut batch: super::PreparedBatch) -> Result<super::BatchOutcome> {
        let mut guard = self.state.write().await;
        let key = (batch.tenant, "document_batch".to_owned(), batch.key.clone());
        if let Some(receipt) = guard.platform_records.get(&key) {
            return batch.replay(&receipt.payload);
        }
        let mut staged = guard.clone();
        let mut docs = Vec::with_capacity(batch.entries.len());
        for entry in std::mem::take(&mut batch.entries) {
            docs.push(self.insert_draft(&mut staged, entry)?.into_record());
        }
        staged.platform_records.insert(key, crate::platform::PlatformRecord {
            tenant_id: batch.tenant, kind: "document_batch".into(), payload: batch.receipt(&docs),
            key:batch.key, scope:String::new(), revision:1, updated_by:batch.actor, updated_at:Utc::now(),
        });
        *guard = staged;
        Ok(super::BatchOutcome::Created(docs))
    }

    async fn preflight_update_uniques(
        &self,
        params: &UpdateDocumentParams,
    ) -> Result<UpdateUniqueReservations> {
        let state = self.state.read().await;
        check_marketplace_pin(&state, params.tenant_id, &params.app, params.marketplace_pin.as_ref())?;
        check_current_document_schema(
            &state,
            params.tenant_id,
            &params.app,
            &params.doctype,
            params.doctype_version,
        )?;
        let current = state
            .docs
            .get(&(params.tenant_id, params.id))
            .filter(|doc| doc.app == params.app && doc.doctype == params.doctype)
            .ok_or(EngineError::NotFound)?;
        params.check_current(current)?;

        let mut reservations: UpdateUniqueReservations = state
            .uniques
            .iter()
            .filter(|((tenant, app, doctype, _, _), owner)| {
                *tenant == params.tenant_id
                    && app == &params.app
                    && doctype == &params.doctype
                    && **owner == params.id
            })
            .map(|((_, _, _, field, value), owner)| ((field.clone(), value.clone()), *owner))
            .collect();
        for (field, value) in &params.unique_values {
            let key = (
                params.tenant_id,
                params.app.clone(),
                params.doctype.clone(),
                field.clone(),
                value.clone(),
            );
            if let Some(owner) = state.uniques.get(&key) {
                reservations.insert((field.clone(), value.clone()), *owner);
            }
        }
        reservations.extend(link_reservations(
            &state, params.tenant_id, &params.app, &params.doctype, &params.unique_values,
        )?);
        Ok(reservations)
    }

    async fn delete_draft(&self, request: super::DeleteDraft<'_>) -> Result<()> {
        let mut state = self.state.write().await;
        let doc = request.source;
        let tenant = doc.tenant_id;
        let key = (tenant, doc.id);
        check_current_document_schema(&state, tenant, &doc.app, &doc.doctype, request.schema_version)?;
        request.check_catalog(state.custom_doctypes.iter()
            .filter(|((t, _), _)| *t == tenant).map(|(_, d)| d.clone()).collect())?;
        let current = state.docs.get(&key).ok_or(EngineError::NotFound)?;
        let attached = state.attachments.values().any(|a| a.tenant_id == tenant && a.document_id == doc.id);
        request.check_locked(current, attached)?;
        state.docs.remove(&key);
        let mut deleted = doc.clone();
        deleted.version += 1;
        deleted.updated_at = Utc::now();
        deleted.updated_by = request.actor.into();
        state.deleted_drafts.insert(key, deleted);
        state.uniques.retain(|(t, ..), id| (*t, *id) != key);
        let now = Utc::now();
        let version = doc.version + 1;
        state.audits.entry(key).or_default().push(AuditEntry {
            tenant_id: tenant, document_id: doc.id, version, actor_id: request.actor.into(),
            action: "delete".into(), comment: None, data_snapshot: doc.data.clone(), created_at: now,
        });
        state.outbox.push(OutboxEvent {
            tenant_id: tenant, id: Uuid::new_v4(), document_id: doc.id,
            app: doc.app.clone(), doctype: doc.doctype.clone(), version,
            event_type: "document.deleted".into(),
            payload: json!({"tenant_id":tenant,"document_id":doc.id,"actor_id":request.actor,
                "version":version,"action":"delete","status":"draft","app":doc.app,"doctype":doc.doctype}),
            created_at: now, dispatched_at: None, status: "pending".into(),
            attempt_count: 0, next_retry_at: None, last_error: None,
        });
        Ok(())
    }

    async fn deleted_drafts(
        &self, tenant: Uuid, app: &str, doctype: &str, id: Option<Uuid>, after: Option<Uuid>,
    ) -> Result<Vec<DocumentRecord>> {
        let state = self.state.read().await;
        Ok(state.deleted_drafts.values().filter(|r| {
            r.tenant_id == tenant && r.app == app && r.doctype == doctype
                && id.is_none_or(|wanted| r.id == wanted)
                && after.is_none_or(|cursor| r.id > cursor)
        }).take(32).cloned().collect())
    }

    async fn migrate_drafts(
        &self, source_version: u32, rows: Vec<UpdateDocumentParams>,
    ) -> Result<Vec<DocumentRecord>> {
        let tenant = rows.first().ok_or_else(|| EngineError::BadRequest("empty migration".into()))?.tenant_id;
        let mut guard = self.state.write().await;
        let mut staged = guard.clone();
        let mut saved = Vec::with_capacity(rows.len());
        for row in rows {
            if row.tenant_id != tenant {
                return Err(EngineError::Denied);
            }
            saved.push(self.write_draft_in(&mut staged, row, false, Some(source_version))?);
        }
        *guard = staged;
        Ok(saved)
    }

    async fn restore_draft(&self, params: UpdateDocumentParams) -> Result<DocumentRecord> {
        self.write_draft(params, true).await
    }

    async fn update(&self, params: UpdateDocumentParams) -> Result<DocumentRecord> {
        self.write_draft(params, false).await
    }

    async fn transition(&self, params: TransitionDocumentParams) -> Result<DocumentRecord> {
        let mut guard = self.state.write().await;
        check_marketplace_pin(&guard, params.tenant_id, &params.app, params.marketplace_pin.as_ref())?;
        check_current_document_schema(&guard, params.tenant_id, &params.app, &params.doctype, params.doctype_version)?;
        let Some(mut existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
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

        if let Some(data) = params.data {
            existing.data = data;
        }
        self.related_check(&guard, Mutation::transition(&existing, params.target_state))?;
        self.check_submission(&guard, &existing, params.target_state)?;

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
        check_marketplace_pin(&guard, params.tenant_id, &params.app, params.marketplace_pin.as_ref())?;
        check_current_document_schema(&guard, params.tenant_id, &params.app, &params.doctype, params.doctype_version)?;
        let Some(mut existing) = guard.docs.get(&(params.tenant_id, params.id)).cloned() else {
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

        if let Some(data) = params.data {
            existing.data = data;
        }
        self.related_check(&guard, Mutation::transition(&existing, params.next_doc_status))?;
        self.check_submission(&guard, &existing, params.next_doc_status)?;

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
        updated.approval_chain = params.approval_chain;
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
                "approval_step": updated.approval_chain.as_ref().map(|c| c.completed),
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

        if let Some(delivery) = params.notification {
            memory_insert_notification(
                &mut guard,
                params.tenant_id,
                delivery.input,
                delivery.send_email,
            );
        }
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
        events.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });
        events.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(events)
    }

    async fn list_custom_doctypes(&self, tenant_id: Uuid) -> Result<Vec<DocType>> {
        let guard = self.state.read().await;
        Ok(custom_catalog(&guard, tenant_id))
    }

    async fn create_custom_doctype(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        actor_id: &str,
        registry: &AppRegistry,
    ) -> Result<DocType> {
        self.create_custom_doctype_with_rules(tenant_id, doc, actor_id, registry, Vec::new(), Vec::new()).await
    }

    async fn create_custom_doctype_with_rules(
        &self,
        tenant_id: Uuid,
        mut doc: DocType,
        actor_id: &str,
        registry: &AppRegistry,
        rules: Vec<UpsertPermissionInput>,
        profile_revisions: Vec<(String, i64)>,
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
        doc.version = max_hist_ver
            .checked_add(1).ok_or_else(|| EngineError::Conflict("schema version exhausted".into()))?;
        let mut definitions = custom_catalog(&guard, tenant_id);
        definitions.push(doc.clone());
        schema::validate_catalog(registry, definitions)?;
        if !rules.is_empty() && guard.permissions.values().any(|p| {
            p.tenant_id == tenant_id && p.app == ovf_core::CUSTOM_APP_ID && p.doctype == doc.name
        }) {
            return Err(EngineError::Conflict("review existing rules before recreating this DocType".into()));
        }
        for (name, expected) in profile_revisions {
            let current = guard.platform_records.get(&(tenant_id, "role".into(), name)).map(|row|row.revision);
            if current != Some(expected) {
                return Err(EngineError::Conflict("role profile changed during import".into()));
            }
        }
        for input in rules {
            write_permission(&mut guard, tenant_id, input, actor_id);
        }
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
        expected_version: u32,
        actor_id: &str,
        change_note: Option<&str>,
        registry: &AppRegistry,
    ) -> Result<DocType> {
        let mut guard = self.state.write().await;
        let key = (tenant_id, doc.name.clone());
        let mut definitions = custom_catalog(&guard, tenant_id);
        let position = definitions.iter().position(|definition| definition.name == doc.name)
            .ok_or(EngineError::NotFound)?;
        let current = &definitions[position];
        schema::require_revision(expected_version, current.version)?;
        let matching = guard.docs.values().filter(|record| {
            record.tenant_id == tenant_id && record.app == CUSTOM_APP_ID && record.doctype == doc.name
        });
        let has_documents = matching.clone().next().is_some();
        let active_states = matching.filter(|record| record.status != DocumentState::Cancelled)
            .map(|record| (record.workflow_state.clone(), state_to_str(record.status).to_string()))
            .collect();
        schema::check_schema_update(&definitions, current, &mut doc, has_documents, &active_states)?;
        doc.version = current.version.checked_add(1)
            .ok_or_else(|| EngineError::Conflict("schema version exhausted".into()))?;
        definitions[position] = doc.clone();
        schema::validate_catalog(registry, definitions)?;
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

    async fn delete_custom_doctype(
        &self,
        tenant_id: Uuid,
        name: &str,
        expected_version: u32,
    ) -> Result<()> {
        let mut guard = self.state.write().await;
        let definitions = custom_catalog(&guard, tenant_id);
        let current = definitions.iter().find(|doc| doc.name == name).ok_or(EngineError::NotFound)?;
        schema::require_revision(expected_version, current.version)?;
        schema::check_schema_delete(&definitions, name)?;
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
        let rule = write_permission(&mut guard, tenant_id, input, actor_id);
        Ok(rule)
    }

    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid, actor_id: &str) -> Result<()> {
        let mut guard = self.state.write().await;
        let removed = guard
            .permissions
            .remove(&(tenant_id, id))
            .ok_or(EngineError::NotFound)?;
        if !removed.operation_permissions.is_empty() {
            let key = Uuid::new_v4().to_string();
            let audit = crate::platform::PlatformRecord {
                tenant_id, kind: "security_audit".into(), key: key.clone(), scope: "doctype_operations".into(), revision: 1,
                payload: removed.operation_audit_payload("delete"), updated_by: actor_id.into(), updated_at: Utc::now(),
            };
            guard.platform_records.insert((tenant_id, audit.kind.clone(), key), audit);
        }
        Ok(())
    }

    async fn cloud_candidates(
        &self,
        tenant_id: Uuid,
        needle: &str,
        before: Option<(chrono::DateTime<chrono::Utc>, Uuid)>,
        limit: usize,
    ) -> Result<Vec<AttachmentRecord>> {
        let guard = self.state.read().await;
        let mut rows: Vec<_> = guard.attachments.values().filter(|a| {
            a.tenant_id == tenant_id
                && before.is_none_or(|cursor| (a.created_at, a.id) < cursor)
                && a.filename.to_lowercase().contains(needle)
        }).collect();
        rows.sort_unstable_by_key(|a| std::cmp::Reverse((a.created_at, a.id)));
        Ok(rows.into_iter().take(limit).cloned().collect())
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
        list.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });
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
        list.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });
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

    async fn unique_link_target(
        &self, tenant_id: Uuid, app: &str, doctype: &str, value: &str,
    ) -> Result<Option<Uuid>> {
        let guard = self.state.read().await;
        resolve_unique_link(&guard, tenant_id, app, doctype, value)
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
        let unique_match = guard.uniques.iter().any(|((tid, a, dt, key, fv), doc_id)| {
            !key.starts_with('@') && *tid == tenant_id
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
        let mut pairs: Vec<(Uuid, DateTime<Utc>)> = guard
            .tenant_index
            .iter()
            .map(|(&id, &ts)| (id, ts))
            .collect();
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

    async fn successful_outbox_subscriptions(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
    ) -> Result<Vec<Uuid>> {
        let guard = self.state.read().await;
        Ok(guard
            .deliveries
            .iter()
            .filter(|delivery| {
                delivery.tenant_id == tenant_id
                    && delivery.outbox_id == outbox_id
                    && delivery.status == "delivered"
            })
            .map(|delivery| delivery.subscription_id)
            .collect())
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
        list.sort_by(|a, b| {
            b.delivered_at
                .cmp(&a.delivered_at)
                .then_with(|| b.id.cmp(&a.id))
        });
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
        list.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| a.name.cmp(&b.name))
        });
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
            query_options: input.query_options,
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
        list.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });
        list.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(list)
    }

    async fn read_notification(
        &self,
        tenant_id: Uuid,
        id: Uuid,
    ) -> Result<Option<NotificationRecord>> {
        Ok(self
            .state
            .read()
            .await
            .notifications
            .get(&(tenant_id, id))
            .cloned())
    }
    async fn create_notification_with_email(
        &self,
        tenant_id: Uuid,
        input: CreateNotificationInput,
        send_email: bool,
    ) -> Result<NotificationRecord> {
        let mut state = self.state.write().await;
        Ok(memory_insert_notification(
            &mut state, tenant_id, input, send_email,
        ))
    }
    async fn create_notification(
        &self,
        tenant_id: Uuid,
        input: CreateNotificationInput,
    ) -> Result<NotificationRecord> {
        self.create_notification_with_email(tenant_id, input, false)
            .await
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
            if n.tenant_id == tenant_id && n.recipient_user_id == recipient_user_id && !n.is_read {
                n.is_read = true;
                count += 1;
            }
        }
        Ok(count)
    }

    async fn export_tenant_backup(&self, tenant_id: Uuid) -> Result<Value> {
        memory_backup_rows(&*self.state.read().await, tenant_id)
    }
    async fn restore_tenant_backup(
        &self,
        tenant_id: Uuid,
        rows: &Value,
        validate_only: bool,
    ) -> Result<()> {
        self.restore_memory_backup(tenant_id, rows, validate_only, true)
            .await
    }

    async fn platform_records_by_subject(
        &self,
        tenant_id: Uuid,
        kind: &str,
        user_id: &str,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>> {
        let state = self.state.read().await;
        let mut rows: Vec<_> = state
            .platform_records
            .values()
            .filter(|r| {
                r.tenant_id == tenant_id
                    && r.kind == kind
                    && r.payload["user_id"].as_str() == Some(user_id)
            })
            .cloned()
            .collect();
        rows.sort_by(|a, b| a.key.cmp(&b.key));
        rows.truncate(limit as usize);
        Ok(rows)
    }
    async fn platform_records(
        &self,
        tenant_id: Uuid,
        kind: &str,
        scope: &str,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>> {
        let guard = self.state.read().await;
        let mut records: Vec<_> = guard
            .platform_records
            .values()
            .filter(|r| r.tenant_id == tenant_id && r.kind == kind && r.scope == scope)
            .cloned()
            .collect();
        records.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then(a.key.cmp(&b.key)));
        records.truncate(limit as usize);
        Ok(records)
    }
    async fn platform_record(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
    ) -> Result<Option<crate::platform::PlatformRecord>> {
        Ok(self
            .state
            .read()
            .await
            .platform_records
            .get(&(tenant_id, kind.into(), key.into()))
            .cloned())
    }
    async fn recent_assignments(
        &self,
        tenant_id: Uuid,
        user_id: &str,
        sent: bool,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>> {
        let guard = self.state.read().await;
        let mut records: Vec<_> = guard
            .platform_records
            .values()
            .filter(|record| {
                record.tenant_id == tenant_id
                    && record.kind == "activity"
                    && record.payload["kind"].as_str() == Some("assignment")
                    && record.payload[if sent {
                        "created_by"
                    } else {
                        "assignee_user_id"
                    }]
                    .as_str()
                        == Some(user_id)
            })
            .cloned()
            .collect();
        records.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then(a.key.cmp(&b.key)));
        records.truncate(limit as usize);
        Ok(records)
    }
    async fn save_platform_record(
        &self,
        mut record: crate::platform::PlatformRecord,
        expected_revision: Option<i64>,
        notification: Option<crate::platform::NotificationDelivery>,
    ) -> Result<crate::platform::PlatformRecord> {
        let mut guard = self.state.write().await;
        if matches!(record.kind.as_str(), "role" | "org_structure")
            && guard
                .tenant_users
                .contains_key(&(record.tenant_id, record.updated_by.clone()))
            && !organizations::directory_admin(&guard, record.tenant_id, &record.updated_by)
        {
            return Err(EngineError::Denied);
        }
        let key = (record.tenant_id, record.kind.clone(), record.key.clone());
        let existing = guard.platform_records.get(&key);
        if existing.map(|r| r.revision) != expected_revision
            || (existing.is_some()
                && matches!(record.kind.as_str(), "activity" | "security_audit" | "ecosystem_event"))
        {
            return Err(EngineError::Conflict(
                "platform record revision changed".into(),
            ));
        }
        if record.kind == "ecosystem_event" && guard.platform_records.values().any(|existing| {
            existing.tenant_id == record.tenant_id
                && existing.kind == record.kind
                && existing.scope == record.scope
                && existing.payload["source_tenant_id"] == record.payload["source_tenant_id"]
                && existing.payload["resource_id"] == record.payload["resource_id"]
                && existing.payload["resource_version"] == record.payload["resource_version"]
        }) {
            return Err(EngineError::Conflict("ecosystem resource revision already recorded".into()));
        }
        record.revision = expected_revision.unwrap_or(0) + 1;
        record.updated_at = Utc::now();
        if matches!(
            record.kind.as_str(),
            "role" | "schedule" | "share" | "data_scope" | "form_layout" | "org_structure"
        ) {
            let audit = crate::platform::PlatformRecord {
                tenant_id: record.tenant_id,
                kind: "security_audit".into(),
                key: Uuid::new_v4().to_string(),
                scope: record.kind.clone(),
                revision: 1,
                payload: json!({"key":record.key,"before":existing.map(|r|&r.payload),"after":record.payload}),
                updated_by: record.updated_by.clone(),
                updated_at: record.updated_at,
            };
            guard.platform_records.insert(
                (audit.tenant_id, audit.kind.clone(), audit.key.clone()),
                audit,
            );
        }
        guard.platform_records.insert(key, record.clone());
        if let Some(delivery) = notification {
            memory_insert_notification(
                &mut guard,
                record.tenant_id,
                delivery.input,
                delivery.send_email,
            );
        }
        Ok(record)
    }
    async fn enqueue_due_schedules(&self, tenant_id: Uuid, limit: u32) -> Result<usize> {
        let mut guard = self.state.write().await;
        let now = Utc::now();
        let mut due = Vec::new();
        for (key, record) in &guard.platform_records {
            if record.tenant_id != tenant_id || record.kind != "schedule" {
                continue;
            }
            let schedule: crate::platform::JobSchedule =
                serde_json::from_value(record.payload.clone())
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
            if schedule.enabled && schedule.next_run_at <= now {
                due.push((key.clone(), schedule));
            }
        }
        due.sort_by_key(|(_, s)| (s.next_run_at, s.id));
        let mut count = 0;
        for (key, mut schedule) in due.into_iter().take(limit as usize) {
            if !crate::platform::allowed_job(&schedule.job_type) || schedule.interval_seconds < 60 {
                return Err(EngineError::BadRequest("invalid persisted schedule".into()));
            }
            if !organizations::directory_admin(&guard, tenant_id, &schedule.created_by) {
                schedule.enabled = false;
                let record = guard
                    .platform_records
                    .get_mut(&key)
                    .ok_or(EngineError::NotFound)?;
                record.revision += 1;
                schedule.revision = record.revision;
                record.payload = serde_json::to_value(&schedule)
                    .map_err(|e| EngineError::Internal(e.to_string()))?;
                record.updated_at = now;
                let audit_key = Uuid::new_v4().to_string();
                guard.platform_records.insert((tenant_id,"security_audit".into(),audit_key.clone()),crate::platform::PlatformRecord{
                    tenant_id,kind:"security_audit".into(),key:audit_key,scope:"schedule".into(),revision:1,
                    payload:json!({"action":"schedule.disabled","reason":"creator_authority_unavailable","schedule_id":schedule.id,"created_by":schedule.created_by}),
                    updated_by:"system:scheduler".into(),updated_at:now,
                });
                continue;
            }
            let id = Uuid::new_v4();
            let job = BackgroundJobRecord {
                tenant_id,
                id,
                job_type: schedule.job_type.clone(),
                payload: schedule.payload.clone(),
                status: "queued".into(),
                attempt_count: 0,
                max_attempts: 3,
                lease_token: None,
                lease_until: None,
                next_attempt_at: now,
                last_error: None,
                result: None,
                created_by: schedule.created_by.clone(),
                created_at: now,
                started_at: None,
                completed_at: None,
            };
            schedule.last_job_id = Some(id);
            schedule.next_run_at =
                now + chrono::Duration::seconds(i64::from(schedule.interval_seconds));
            let record = guard
                .platform_records
                .get_mut(&key)
                .ok_or(EngineError::NotFound)?;
            record.revision += 1;
            schedule.revision = record.revision;
            record.payload =
                serde_json::to_value(schedule).map_err(|e| EngineError::Internal(e.to_string()))?;
            record.updated_at = now;
            guard.jobs.insert((tenant_id, id), job);
            count += 1;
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
        list.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });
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
            lease_token: None,
            lease_until: None,
            next_attempt_at: Utc::now(),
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
        let now = Utc::now();
        for job in guard.jobs.values_mut().filter(|j| {
            j.tenant_id == tenant_id
                && j.status == "running"
                && j.lease_until.is_none_or(|t| t <= now)
        }) {
            if job.attempt_count >= job.max_attempts {
                job.status = "failed".into();
                job.completed_at = Some(now);
                job.lease_token = None;
                job.lease_until = None;
                job.last_error = Some("worker lease expired after final attempt".into());
            } else {
                job.status = "queued".into();
                job.next_attempt_at = now;
                job.lease_token = None;
                job.lease_until = None;
            }
        }
        let mut ids: Vec<_> = guard
            .jobs
            .values()
            .filter(|j| {
                j.tenant_id == tenant_id
                    && j.status == "queued"
                    && j.next_attempt_at <= now
                    && j.attempt_count < j.max_attempts
            })
            .map(|j| (j.next_attempt_at, j.created_at, j.id))
            .collect();
        ids.sort();
        let mut claimed = Vec::new();
        for (_, _, id) in ids.into_iter().take(limit as usize) {
            let j = guard
                .jobs
                .get_mut(&(tenant_id, id))
                .ok_or(EngineError::NotFound)?;
            j.status = "running".into();
            j.attempt_count += 1;
            j.started_at = Some(now);
            j.lease_token = Some(Uuid::new_v4());
            j.lease_until = Some(now + chrono::Duration::seconds(300));
            claimed.push(j.clone());
        }
        Ok(claimed)
    }

    async fn finish_job(
        &self,
        tenant_id: Uuid,
        job_id: Uuid,
        lease_token: Uuid,
        result: Option<Value>,
        error: Option<&str>,
    ) -> Result<()> {
        let mut guard = self.state.write().await;
        let j = guard
            .jobs
            .get_mut(&(tenant_id, job_id))
            .ok_or(EngineError::NotFound)?;
        let now = Utc::now();
        if j.status != "running"
            || j.lease_token != Some(lease_token)
            || j.lease_until.is_none_or(|t| t <= now)
        {
            return Err(EngineError::Conflict("job lease is stale".into()));
        }
        j.lease_token = None;
        j.lease_until = None;
        if let Some(err) = error {
            j.last_error = Some(err.into());
            if j.attempt_count >= j.max_attempts {
                j.status = "failed".into();
                j.completed_at = Some(now);
            } else {
                j.status = "queued".into();
                j.next_attempt_at = now
                    + chrono::Duration::seconds(
                        (5_i64 * (1_i64 << j.attempt_count.min(6))).min(300),
                    );
            }
        } else {
            j.status = "completed".into();
            j.result = result;
            j.last_error = None;
            j.completed_at = Some(now);
        }
        Ok(())
    }

    async fn read_tenant_user(
        &self,
        tenant_id: Uuid,
        user_id: &str,
    ) -> Result<Option<TenantUserRecord>> {
        let state = self.state.read().await;
        Ok(state.tenant_users.get(&(tenant_id, user_id.to_string()))
            .map(|user| organizations::directory_user(&state, user)))
    }

    async fn active_display_names(
        &self, tenant_id: Uuid, ids: &[String],
    ) -> Result<BTreeMap<String, String>> {
        let state = self.state.read().await;
        let mut names = BTreeMap::new();
        for id in ids {
            if let Some(user) = state.tenant_users.get(&(tenant_id, id.clone())) {
                if user.status != "active" || state.organization_memberships.values().any(|m|
                    m.tenant_id == tenant_id && m.user_id == *id && m.status != "active") {
                    continue;
                }
                names.insert(id.clone(), organizations::directory_user(&state, user).display_name);
            }
        }
        Ok(names)
    }

    async fn list_tenant_users(&self, tenant_id: Uuid) -> Result<Vec<TenantUserRecord>> {
        let guard = self.state.read().await;
        let mut list: Vec<TenantUserRecord> = guard
            .tenant_users
            .values()
            .filter(|u| u.tenant_id == tenant_id)
            .map(|user| organizations::directory_user(&guard, user))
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
        // Serialize role changes with organization grants; stale administrators
        // cannot demote each other after the first transaction removes authority.
        if (guard
            .tenant_users
            .contains_key(&(tenant_id, actor_id.into()))
            || guard
                .organization_memberships
                .values()
                .any(|m| m.tenant_id == tenant_id && m.user_id == actor_id))
            && !organizations::directory_admin(&guard, tenant_id, actor_id)
        {
            return Err(EngineError::Denied);
        }
        if input.status == "active" {
            if let Some(member) = guard
                .organization_memberships
                .values_mut()
                .find(|m| m.tenant_id == tenant_id && m.user_id == input.user_id)
            {
                member.status = "active".into();
                member.updated_at = Utc::now();
            }
        }
        let rec = TenantUserRecord {
            tenant_id,
            user_id: input.user_id.clone(),
            display_name: input.display_name,
            email: input.email,
            roles: input.roles,
            status: input.status,
            user_type: input.user_type,
            updated_by: actor_id.to_string(),
            updated_at: Utc::now(),
        };
        let audit_key = Uuid::new_v4().to_string();
        let audit = crate::platform::PlatformRecord {
            tenant_id,
            kind: "security_audit".into(),
            key: audit_key.clone(),
            scope: "tenant_user".into(),
            revision: 1,
            payload: json!({"key":rec.user_id,"before":guard.tenant_users.get(&(tenant_id,rec.user_id.clone())),"after":rec}),
            updated_by: actor_id.into(),
            updated_at: rec.updated_at,
        };
        guard
            .platform_records
            .insert((tenant_id, "security_audit".into(), audit_key), audit);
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

    async fn commit_rollout(&self, change: super::VerifiedRollout) -> Result<InstalledAppRecord> {
        let mut guard = self.state.write().await;
        for app in change.expected.keys() {
            change.validate(app, guard.installed_apps.get(&(change.tenant, app.clone())))?;
            check_marketplace_pin(&guard, change.tenant, app, change.pins.get(app))?;
        }
        let entry = guard.installed_apps.get_mut(&(change.tenant, change.app_id))
            .ok_or(EngineError::NotFound)?;
        entry.installed_version = change.version;
        entry.settings = change.settings;
        entry.installed_by = change.actor;
        entry.upgraded_at = Utc::now();
        let installed = entry.clone();
        let key = Uuid::new_v4().to_string();
        let audit = crate::platform::PlatformRecord {
            tenant_id: change.tenant,
            kind: "security_audit".into(),
            key: key.clone(),
            scope: "marketplace_rollout".into(),
            revision: 1,
            payload: change.audit,
            updated_by: installed.installed_by.clone(),
            updated_at: installed.upgraded_at,
        };
        guard.platform_records.insert((change.tenant, audit.kind.clone(), key), audit);
        Ok(installed)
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
        let current = guard.installed_apps.get(&(tenant_id, app_id.to_string()));
        if let Some(current) = current {
            check_marketplace_install_update(&current.installed_version, &current.settings, version, &settings)?;
        }
        let installed_at = current.map(|entry| entry.installed_at).unwrap_or(now);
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
        list.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });
        list.truncate(usize::try_from(limit).unwrap_or(50));
        Ok(list)
    }

    async fn create_backup_snapshot(
        &self,
        params: CreateBackupSnapshotParams,
    ) -> Result<BackupSnapshotSummary> {
        let mut guard = self.state.write().await;
        let summary = BackupSnapshotSummary {
            tenant_id: params.tenant_id,
            id: Uuid::new_v4(),
            label: params.label,
            status: "completed".into(),
            checksum_sha256: params.checksum_sha256,
            document_count: params.document_count,
            custom_doctype_count: params.custom_doctype_count,
            created_by: params.actor_id,
            created_at: Utc::now(),
        };
        let rec = BackupSnapshotRecord {
            summary: summary.clone(),
            payload: params.payload,
        };
        guard
            .backup_snapshots
            .insert((params.tenant_id, summary.id), rec);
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
#[cfg(test)]
mod lease_tests {
    use super::*;
    #[tokio::test]
    async fn expired_worker_leases_are_reclaimed_and_stale_completions_rejected() {
        let store = MemoryDocumentStore::new();
        let tenant = Uuid::new_v4();
        let job = store
            .enqueue_job(
                tenant,
                EnqueueJobInput {
                    job_type: "blobs.reconcile".into(),
                    payload: json!({}),
                    max_attempts: 2,
                },
                "admin",
            )
            .await
            .unwrap();
        let first = store.claim_queued_jobs(tenant, 1).await.unwrap().remove(0);
        let first_token = first.lease_token.unwrap();
        assert!(store.claim_queued_jobs(tenant, 1).await.unwrap().is_empty());
        {
            let mut state = store.state.write().await;
            state.jobs.get_mut(&(tenant, job.id)).unwrap().lease_until =
                Some(Utc::now() - chrono::Duration::seconds(1));
        }
        let second = store.claim_queued_jobs(tenant, 1).await.unwrap().remove(0);
        assert_eq!(second.attempt_count, 2);
        assert_ne!(second.lease_token, Some(first_token));
        assert!(matches!(
            store
                .finish_job(tenant, job.id, first_token, Some(json!({})), None)
                .await,
            Err(EngineError::Conflict(_))
        ));
        store
            .finish_job(
                tenant,
                job.id,
                second.lease_token.unwrap(),
                Some(json!({"ok":true})),
                None,
            )
            .await
            .unwrap();
        assert_eq!(
            store.list_jobs(tenant, 10).await.unwrap()[0].status,
            "completed"
        );
    }
    #[tokio::test]
    async fn retry_delay_and_final_lease_exhaustion_do_not_strand_running_jobs() {
        let store = MemoryDocumentStore::new();
        let tenant = Uuid::new_v4();
        let job = store
            .enqueue_job(
                tenant,
                EnqueueJobInput {
                    job_type: "blobs.reconcile".into(),
                    payload: json!({}),
                    max_attempts: 2,
                },
                "admin",
            )
            .await
            .unwrap();
        let first = store.claim_queued_jobs(tenant, 1).await.unwrap().remove(0);
        store
            .finish_job(
                tenant,
                job.id,
                first.lease_token.unwrap(),
                None,
                Some("transient"),
            )
            .await
            .unwrap();
        let queued = store.list_jobs(tenant, 10).await.unwrap().remove(0);
        assert_eq!(queued.status, "queued");
        assert!(queued.next_attempt_at > Utc::now());
        assert!(store.claim_queued_jobs(tenant, 1).await.unwrap().is_empty());
        {
            let mut state = store.state.write().await;
            state
                .jobs
                .get_mut(&(tenant, job.id))
                .unwrap()
                .next_attempt_at = Utc::now() - chrono::Duration::seconds(1);
        }
        let second = store.claim_queued_jobs(tenant, 1).await.unwrap().remove(0);
        assert_eq!(second.attempt_count, 2);
        {
            let mut state = store.state.write().await;
            state.jobs.get_mut(&(tenant, job.id)).unwrap().lease_until =
                Some(Utc::now() - chrono::Duration::seconds(1));
        }
        assert!(store.claim_queued_jobs(tenant, 1).await.unwrap().is_empty());
        let failed = store.list_jobs(tenant, 10).await.unwrap().remove(0);
        assert_eq!(failed.status, "failed");
        assert!(failed.completed_at.is_some());
        assert!(failed.lease_token.is_none());
    }
}
