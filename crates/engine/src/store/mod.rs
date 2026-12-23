mod references;
pub use references::ReferenceCatalog;
mod related;
pub use related::{RelatedRule, RelatedTarget};
mod memory;
mod postgres;
mod schema;
mod unique_links;
pub(crate) use unique_links::link_key;

pub use memory::MemoryDocumentStore;
pub use postgres::PgDocumentStore;
pub use postgres::{objects, team_chat};

use crate::error::{EngineError, Result};
use crate::model::{
    AttachmentRecord, AuditEntry, BackgroundJobRecord, BackupSnapshotRecord, BackupSnapshotSummary,
    CreateNotificationInput, DocTypePermissionRule, DocumentRecord, EnqueueJobInput,
    InstalledAppRecord, ListQuery, ListResult, NotificationRecord, OutboxDeliveryRecord,
    OutboxEvent, SavedReport, SchemaVersionEntry, TenantUserRecord, UpsertPermissionInput,
    UpsertSavedReportInput, UpsertTenantUserInput, WebhookSubscription,
};
use async_trait::async_trait;
use chrono::{DateTime, Datelike, TimeDelta, Utc};
use ovf_core::{AppRegistry, DocType, DocumentState};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

// shortcut: numbering periods follow Vietnam time (UTC+7, no DST); make it a tenant setting once an
// organization in another time zone uses `.YYYY.` or `.MM.` series.
fn numbering_period(now: DateTime<Utc>) -> (i32, u32) {
    let local = now + TimeDelta::hours(7);
    (local.year(), local.month())
}

#[cfg(test)]
#[test]
fn numbering_period_changes_at_midnight_in_vietnam() {
    let at = |raw: &str| numbering_period(raw.parse().unwrap());
    assert_eq!(at("2026-12-31T16:59:59Z"), (2026, 12));
    assert_eq!(at("2026-12-31T17:00:00Z"), (2027, 1));
    assert_eq!(at("2027-01-31T23:30:00Z"), (2027, 2));
}

/// Pure business rule run under the store's write lock, before audit/outbox writes.
/// Receives the current record, target status and *other* submitted records in
/// the same tenant, type and group. Never expose those records to the client.
#[derive(Clone, Copy)]
pub struct SubmittedSetRule {
    pub app: &'static str,
    pub doctype: &'static str,
    /// Required string fields defining independent groups.
    pub group_by: &'static [&'static str],
    pub validate: fn(&DocumentRecord, DocumentState, Vec<DocumentRecord>) -> Result<()>,
}

impl SubmittedSetRule {
    fn applies(&self, doc: &DocumentRecord, next: DocumentState) -> bool {
        self.app == doc.app && self.doctype == doc.doctype && doc.status != next
            && (doc.status == DocumentState::Submitted || next == DocumentState::Submitted)
    }

    fn group(&self, doc: &DocumentRecord) -> Result<Value> {
        let mut group = serde_json::json!({});
        for &field in self.group_by {
            let value = doc.data[field].as_str()
                .ok_or_else(|| EngineError::Conflict("missing document group".into()))?;
            group[field] = Value::String(value.into());
        }
        Ok(group)
    }

    fn check(&self, doc: &DocumentRecord, next: DocumentState, other: Vec<DocumentRecord>) -> Result<()> {
        if other.len() + usize::from(next == DocumentState::Submitted) > 10_000 {
            return Err(EngineError::Conflict("document group exceeds validation limit".into()));
        }
        (self.validate)(doc, next, other)
    }
}

fn check_marketplace_install_update(
    current_version: &str,
    current_settings: &Value,
    version: &str,
    settings: &Value,
) -> Result<()> {
    if let Some(floor) = current_settings.get("ovf_write_floor").and_then(Value::as_object) {
        if version.parse::<u32>().ok() < current_version.parse::<u32>().ok()
            || floor.iter().any(|(name,v)| settings["ovf_write_floor"][name].as_u64() < v.as_u64()) {
            return Err(EngineError::Conflict("cannot remove or lower an active application write floor".into()));
        }
    }
    let Some(current_digest) = current_settings["marketplace_digest"].as_str() else {
        return Ok(());
    };
    let current = current_version.parse::<u32>().ok();
    let target = version.parse::<u32>().ok();
    let next_digest = settings["marketplace_digest"].as_str();
    if target.zip(current).is_some_and(|(target, current)| target >= current)
        && next_digest.is_some()
        && (target != current || next_digest == Some(current_digest))
    {
        return Ok(());
    }
    Err(EngineError::Conflict("signed application installation changed; review the current release".into()))
}

#[derive(Debug, Clone)]
pub struct CreationSource {
    pub document_id: Uuid,
    pub expected_version: i64,
    pub amend: bool,
}

impl CreationSource {
    pub(crate) fn comment(&self) -> String {
        serde_json::json!({"operation": if self.amend { "amend" } else { "copy" }, "source_document_id": self.document_id, "source_version": self.expected_version}).to_string()
    }
}

pub struct PreparedBatch {
    pub(crate) tenant: Uuid,
    pub(crate) actor: String,
    pub(crate) key: String,
    pub(crate) digest: String,
    pub(crate) entries: Vec<CreateDocumentParams>,
}

pub enum BatchOutcome {
    Created(Vec<DocumentRecord>),
    Replay(Vec<Uuid>),
}

/// Determined inside the insert transaction, including when two writers race.
pub enum CreateOutcome {
    Created(DocumentRecord),
    Replay(DocumentRecord),
}

impl CreateOutcome {
    pub fn into_record(self) -> DocumentRecord {
        match self {
            Self::Created(doc) | Self::Replay(doc) => doc,
        }
    }
}

impl PreparedBatch {
    fn replay(&self, receipt: &Value) -> Result<BatchOutcome> {
        if receipt["digest"] != self.digest {
            return Err(EngineError::Conflict("batch key already used with another payload or actor".into()));
        }
        serde_json::from_value(receipt["ids"].clone()).map(BatchOutcome::Replay)
            .map_err(|e|EngineError::Internal(e.to_string()))
    }

    fn receipt(&self, docs: &[DocumentRecord]) -> Value {
        serde_json::json!({"digest":self.digest,"ids":docs.iter().map(|r|r.id).collect::<Vec<_>>()})
    }
}

pub struct CreateDocumentParams {
    pub source: Option<CreationSource>,
    pub marketplace_pin: Option<crate::marketplace::MarketplaceWritePin>,
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub doctype_version: u32,
    pub naming_series: Option<String>,
    pub initial_workflow_state: Option<String>,
    pub unique_values: Vec<(String, String)>,
    pub data: Value,
    pub actor_id: String,
    pub idempotency_key: Option<String>,
}

impl CreateDocumentParams {
    // The current draft may have been edited, migrated or restored since creation.
    // The immutable version-one audit also survives a backup/restore.
    fn verify_replay(
        &self,
        record: &DocumentRecord,
        actor: Option<&str>,
        snapshot: Option<&Value>,
        comment: Option<&str>,
    ) -> Result<()> {
        if record.created_by != self.actor_id
            || actor != Some(self.actor_id.as_str())
            || snapshot != Some(&self.data)
            || comment != self.source.as_ref().map(CreationSource::comment).as_deref()
        {
            return Err(EngineError::Conflict(
                "idempotency key already used with different payload or actor".into(),
            ));
        }
        Ok(())
    }
}

pub struct DeleteDraft<'a> {
    pub(crate) source: &'a DocumentRecord,
    pub(crate) actor: &'a str,
    pub(crate) schema_version: u32,
    pub(crate) registry: &'a AppRegistry,
}

impl DeleteDraft<'_> {
    // Refuse targets of any declared Link, including child and dynamic links.
    // A scan for current values alone would race a concurrent link write.
    fn check_catalog(&self, custom: Vec<DocType>) -> Result<()> {
        let registry = self.registry.with_custom_doctypes(custom).map_err(EngineError::Internal)?;
        for source in registry.doctypes() {
            let targets = |target: &str| {
                let (app, name) = target.split_once('.').unwrap_or((&source.app, target));
                app == self.source.app && name == self.source.doctype
            };
            for field in &source.metadata.fields {
                let Some(target) = field.target_doctype.as_deref() else { continue };
                let incoming = match target.strip_prefix('@') {
                    Some(key) => source.metadata.fields.iter().find(|f| f.name == key)
                        .is_none_or(|f| f.options.iter().any(|option| targets(option))),
                    None => targets(target),
                };
                if incoming {
                    return Err(EngineError::Conflict("cannot delete a draft of a Link target type".into()));
                }
            }
        }
        Ok(())
    }

    fn check_locked(&self, row: &DocumentRecord, attached: bool) -> Result<()> {
        if row != self.source || row.status != DocumentState::Draft || attached {
            return Err(EngineError::Conflict("draft changed or still has attachments".into()));
        }
        Ok(())
    }
}

pub struct UpdateDocumentParams {
    pub marketplace_pin: Option<crate::marketplace::MarketplaceWritePin>,
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub id: Uuid,
    pub doctype_version: u32,
    pub expected_version: i64,
    pub required_workflow_state: Option<String>,
    pub unique_values: Vec<(String, String)>,
    pub data: Value,
    pub actor_id: String,
}

impl UpdateDocumentParams {
    fn check_current(&self, document: &DocumentRecord) -> Result<()> {
        if self.doctype_version < document.doctype_version {
            return Err(EngineError::Conflict("a newer document schema is already in use".into()));
        }
        if document.status != DocumentState::Draft {
            return Err(EngineError::Conflict(
                "submitted or cancelled documents cannot be edited".into(),
            ));
        }
        if let Some(required) = &self.required_workflow_state {
            if document.workflow_state.as_ref() != Some(required) {
                return Err(EngineError::Conflict(format!(
                    "document in workflow state '{}' cannot be edited directly; must be in '{required}'",
                    document.workflow_state.as_deref().unwrap_or("none")
                )));
            }
        }
        if document.version != self.expected_version {
            return Err(EngineError::Conflict(format!(
                "version conflict: expected {}, current {}",
                self.expected_version, document.version
            )));
        }
        for (field, value) in &self.unique_values {
            if value.is_empty() || value.chars().count() > 200 {
                return Err(EngineError::BadRequest(format!(
                    "unique field '{field}' requires 1..200 characters"
                )));
            }
        }
        Ok(())
    }
}

pub type UpdateUniqueReservations = BTreeMap<(String, String), Uuid>;

pub struct TransitionDocumentParams {
    pub marketplace_pin: Option<crate::marketplace::MarketplaceWritePin>,
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub doctype_version: u32,
    pub id: Uuid,
    pub expected_version: i64,
    pub target_state: DocumentState,
    /// Validated data to store with a submission; `None` keeps the stored data.
    pub data: Option<Value>,
    pub actor_id: String,
}

pub struct WorkflowTransitionParams {
    pub marketplace_pin: Option<crate::marketplace::MarketplaceWritePin>,
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub doctype_version: u32,
    pub id: Uuid,
    pub expected_version: i64,
    pub expected_workflow_state: String,
    pub next_workflow_state: String,
    pub next_doc_status: DocumentState,
    /// Validated draft data to store with the transition; `None` keeps the stored data.
    pub data: Option<Value>,
    pub next_required_role: Option<String>,
    pub next_rule_version: Option<i32>,
    pub approval_chain: Option<crate::approval::ApprovalChain>,
    pub action: String,
    pub comment: Option<String>,
    pub actor_id: String,
    pub notification: Option<crate::platform::NotificationDelivery>,
}

pub struct CreateAttachmentParams {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub app: String,
    pub doctype: String,
    pub document_id: Uuid,
    pub filename: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256_hex: String,
    pub storage_key: String,
    pub actor_id: String,
}

pub struct CreateWebhookParams {
    pub tenant_id: Uuid,
    pub name: String,
    pub target_url: String,
    pub event_types: Vec<String>,
    pub signing_secret: String,
    pub actor_id: String,
}

pub struct RecordDeliveryParams {
    pub tenant_id: Uuid,
    pub outbox_id: Uuid,
    pub subscription_id: Uuid,
    pub status: String,
    pub http_status: Option<i32>,
    pub last_error: Option<String>,
}

pub struct CreateBackupSnapshotParams {
    pub tenant_id: Uuid,
    pub label: String,
    pub checksum_sha256: String,
    pub document_count: i32,
    pub custom_doctype_count: i32,
    pub payload: Value,
    pub actor_id: String,
}

/// Constructed only after service authorization and verification. Never deserialize
/// this from a client. Each missing entry represents an enabled registry default.
pub struct VerifiedRollout {
    pub(crate) audit: Value,
    pub(crate) tenant: Uuid,
    pub(crate) app_id: String,
    pub(crate) expected: BTreeMap<String, Option<InstalledAppRecord>>,
    pub(crate) pins: BTreeMap<String, crate::marketplace::MarketplaceWritePin>,
    pub(crate) version: String,
    pub(crate) settings: Value,
    pub(crate) actor: String,
}

impl VerifiedRollout {
    fn validate(&self, app: &str, current: Option<&InstalledAppRecord>) -> Result<()> {
        if current != self.expected[app].as_ref() {
            return Err(EngineError::Conflict("installation or dependency changed during rollout".into()));
        }
        if app == self.app_id {
            let row = current.ok_or(EngineError::NotFound)?;
            check_marketplace_install_update(&row.installed_version, &row.settings, &self.version, &self.settings)?;
        }
        Ok(())
    }
}

#[async_trait]
pub trait DocumentStore:
    Send
    + Sync
    + crate::archives::ArchiveStore
    + crate::drive::DriveStore
    + crate::organizations::OrganizationStore
    + crate::data_operations::DataOperationStore
{
    /// Optional product constraint, rechecked under the write lock by persistent stores.
    async fn requires_review(&self, _record: &DocumentRecord) -> Result<bool> { Ok(false) }

    /// A store must opt into serving traffic. No tenant data is read by probes.
    async fn ready_for_writes(&self) -> bool { false }

    async fn marketplace_entitlements(
        &self,
        tenant_id: Uuid,
    ) -> Result<Vec<crate::marketplace::Entitlement>>;
    async fn apply_marketplace_billing_event(
        &self,
        event: crate::marketplace::BillingEvent,
    ) -> Result<bool>;

    async fn list_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
    ) -> Result<Vec<crate::website::SiteContent>>;
    async fn read_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
    ) -> Result<crate::website::SiteContent>;
    async fn save_site_content(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
        input: crate::website::SiteContentInput,
        actor: &str,
    ) -> Result<crate::website::SiteContent>;
    async fn query_documents(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: crate::query::PreparedDocumentQuery,
        all: bool,
    ) -> Result<ListResult>;
    /// Hold across all blob I/O and corresponding attachment metadata writes.
    async fn lock_blob_operations(&self, tenant_id: Uuid) -> Result<Box<dyn Send>>;
    async fn list(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query: ListQuery,
    ) -> Result<ListResult>;
    async fn search(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        query_text: Option<&str>,
        limit: u32,
    ) -> Result<Vec<DocumentRecord>>;
    async fn read(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<DocumentRecord>;
    async fn preflight_create(
        &self,
        params: &CreateDocumentParams,
    ) -> Result<Option<DocumentRecord>>;
    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord>;
    /// Compatibility for third-party stores that only implement create. Stores
    /// supporting replay must override this at the transaction boundary.
    async fn create_with_outcome(&self, params: CreateDocumentParams) -> Result<CreateOutcome> {
        self.create(params).await.map(CreateOutcome::Created)
    }
    async fn create_batch(&self, batch: PreparedBatch) -> Result<BatchOutcome>;
    /// Read reservations held by the document and any candidate reservations owned by other documents.
    async fn preflight_update_uniques(
        &self,
        params: &UpdateDocumentParams,
    ) -> Result<UpdateUniqueReservations>;
    async fn delete_draft(&self, _request: DeleteDraft<'_>) -> Result<()> {
        Err(EngineError::Denied)
    }
    async fn deleted_drafts(
        &self, _tenant: Uuid, _app: &str, _doctype: &str, _id: Option<Uuid>, _after: Option<Uuid>,
    ) -> Result<Vec<DocumentRecord>> {
        Err(EngineError::Denied)
    }
    async fn migrate_drafts(
        &self, _source_version: u32, _rows: Vec<UpdateDocumentParams>,
    ) -> Result<Vec<DocumentRecord>> {
        Err(EngineError::Denied)
    }
    async fn restore_draft(&self, _params: UpdateDocumentParams) -> Result<DocumentRecord> {
        Err(EngineError::Denied)
    }
    async fn update(&self, params: UpdateDocumentParams) -> Result<DocumentRecord>;
    async fn transition(&self, params: TransitionDocumentParams) -> Result<DocumentRecord>;
    async fn workflow_transition(&self, params: WorkflowTransitionParams)
        -> Result<DocumentRecord>;
    async fn audit(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        id: Uuid,
    ) -> Result<Vec<AuditEntry>>;
    async fn list_outbox(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<OutboxEvent>>;
    async fn list_custom_doctypes(&self, tenant_id: Uuid) -> Result<Vec<DocType>>;
    async fn create_custom_doctype(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        actor_id: &str,
        registry: &AppRegistry,
    ) -> Result<DocType>;
    async fn create_custom_doctype_with_rules(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        actor_id: &str,
        registry: &AppRegistry,
        rules: Vec<UpsertPermissionInput>,
        profile_revisions: Vec<(String, i64)>,
    ) -> Result<DocType> {
        if !rules.is_empty() || !profile_revisions.is_empty() {
            return Err(EngineError::BadRequest("atomic permission import is unsupported by this store".into()));
        }
        self.create_custom_doctype(tenant_id, doc, actor_id, registry).await
    }
    async fn update_custom_doctype(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        expected_version: u32,
        actor_id: &str,
        change_note: Option<&str>,
        registry: &AppRegistry,
    ) -> Result<DocType>;
    async fn delete_custom_doctype(
        &self,
        tenant_id: Uuid,
        name: &str,
        expected_version: u32,
    ) -> Result<()>;
    async fn list_custom_doctype_history(
        &self,
        tenant_id: Uuid,
        name: &str,
    ) -> Result<Vec<SchemaVersionEntry>>;
    async fn list_permissions(&self, tenant_id: Uuid) -> Result<Vec<DocTypePermissionRule>>;
    async fn list_permissions_for_doctype(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
    ) -> Result<Vec<DocTypePermissionRule>>;
    async fn upsert_permission(
        &self,
        tenant_id: Uuid,
        input: UpsertPermissionInput,
        actor_id: &str,
    ) -> Result<DocTypePermissionRule>;
    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid, actor_id: &str) -> Result<()>;
    async fn cloud_candidates(
        &self,
        tenant_id: Uuid,
        needle: &str,
        before: Option<(chrono::DateTime<chrono::Utc>, Uuid)>,
        limit: usize,
    ) -> Result<Vec<AttachmentRecord>>;

    async fn list_attachments(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        document_id: Uuid,
    ) -> Result<Vec<AttachmentRecord>>;
    async fn create_attachment(&self, params: CreateAttachmentParams) -> Result<AttachmentRecord>;
    async fn read_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord>;
    async fn delete_attachment(&self, tenant_id: Uuid, id: Uuid) -> Result<AttachmentRecord>;
    async fn list_webhooks(&self, tenant_id: Uuid) -> Result<Vec<WebhookSubscription>>;
    async fn create_webhook(&self, params: CreateWebhookParams) -> Result<WebhookSubscription>;
    async fn delete_webhook(&self, tenant_id: Uuid, id: Uuid) -> Result<()>;
    async fn has_documents(&self, tenant_id: Uuid, app: &str, doctype: &str) -> Result<bool>;
    async fn link_target_exists(
        &self,
        tenant_id: Uuid,
        app: &str,
        doctype: &str,
        value: &str,
    ) -> Result<bool>;
    /// A unique Link needs a single target, not just a successful existence check.
    async fn unique_link_target(
        &self,
        _tenant_id: Uuid,
        _app: &str,
        _doctype: &str,
        _value: &str,
    ) -> Result<Option<Uuid>> {
        Err(EngineError::Internal("store does not support unique Links".into()))
    }
    async fn list_all_attachment_keys(&self, tenant_id: Uuid) -> Result<BTreeSet<String>>;
    async fn record_tenant(&self, tenant_id: Uuid) -> Result<()>;
    async fn list_indexed_tenants(&self) -> Result<Vec<Uuid>>;
    async fn lease_pending_outbox(
        &self,
        tenant_id: Uuid,
        limit: u32,
        lease_secs: i32,
    ) -> Result<Vec<OutboxEvent>>;
    async fn mark_outbox_dispatched(&self, tenant_id: Uuid, outbox_id: Uuid) -> Result<()>;
    async fn mark_outbox_failed(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
        error: &str,
        max_attempts: i32,
        retry_delay_secs: i32,
    ) -> Result<()>;
    async fn record_outbox_delivery(
        &self,
        params: RecordDeliveryParams,
    ) -> Result<OutboxDeliveryRecord>;
    async fn successful_outbox_subscriptions(
        &self,
        tenant_id: Uuid,
        outbox_id: Uuid,
    ) -> Result<Vec<Uuid>>;
    async fn list_outbox_deliveries(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<OutboxDeliveryRecord>>;
    async fn list_saved_reports(&self, tenant_id: Uuid) -> Result<Vec<SavedReport>>;
    async fn upsert_saved_report(
        &self,
        tenant_id: Uuid,
        input: UpsertSavedReportInput,
        actor_id: &str,
    ) -> Result<SavedReport>;
    async fn delete_saved_report(&self, tenant_id: Uuid, id: Uuid) -> Result<()>;
    async fn list_notifications(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
        unread_only: bool,
        limit: u32,
    ) -> Result<Vec<NotificationRecord>>;
    async fn read_notification(
        &self,
        tenant_id: Uuid,
        id: Uuid,
    ) -> Result<Option<NotificationRecord>>;
    async fn create_notification_with_email(
        &self,
        tenant_id: Uuid,
        input: CreateNotificationInput,
        send_email: bool,
    ) -> Result<NotificationRecord>;
    async fn create_notification(
        &self,
        tenant_id: Uuid,
        input: CreateNotificationInput,
    ) -> Result<NotificationRecord>;
    async fn mark_notification_read(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
        id: Uuid,
    ) -> Result<()>;
    async fn mark_all_notifications_read(
        &self,
        tenant_id: Uuid,
        recipient_user_id: &str,
    ) -> Result<u64>;
    async fn export_tenant_backup(&self, tenant_id: Uuid) -> Result<Value>;
    async fn restore_tenant_backup(
        &self,
        tenant_id: Uuid,
        rows: &Value,
        validate_only: bool,
    ) -> Result<()>;
    async fn platform_records_by_subject(
        &self,
        tenant_id: Uuid,
        kind: &str,
        user_id: &str,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>>;
    async fn platform_records(
        &self,
        tenant_id: Uuid,
        kind: &str,
        scope: &str,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>>;
    async fn recent_assignments(
        &self,
        tenant_id: Uuid,
        user_id: &str,
        sent: bool,
        limit: u32,
    ) -> Result<Vec<crate::platform::PlatformRecord>>;
    async fn platform_record(
        &self,
        tenant_id: Uuid,
        kind: &str,
        key: &str,
    ) -> Result<Option<crate::platform::PlatformRecord>>;
    async fn save_platform_record(
        &self,
        record: crate::platform::PlatformRecord,
        expected_revision: Option<i64>,
        notification: Option<crate::platform::NotificationDelivery>,
    ) -> Result<crate::platform::PlatformRecord>;

    async fn create_forwarded_ecosystem_receipt(
        &self,
        _record: crate::platform::PlatformRecord,
        _destination: &crate::ecosystem::DeliveryDestination,
        _event_id: Uuid,
    ) -> Result<()> {
        Err(EngineError::BadRequest("ecosystem forwarding requires PostgreSQL".into()))
    }
    async fn claim_ecosystem_delivery(
        &self,
        _destination: &crate::ecosystem::DeliveryDestination,
    ) -> Result<Option<crate::ecosystem::DeliveryClaim>> {
        Ok(None)
    }
    async fn finish_ecosystem_delivery(
        &self,
        _tenant: Uuid,
        _binding: &str,
        _claim: &crate::ecosystem::DeliveryClaim,
        _result: crate::ecosystem::DeliveryResult,
    ) -> Result<()> {
        Err(EngineError::NotFound)
    }
    async fn ecosystem_deliveries(
        &self,
        _tenant: Uuid,
        _binding: &str,
        _source_tenant: Uuid,
        _limit: u32,
    ) -> Result<Vec<crate::ecosystem::DeliveryStatus>> {
        Ok(Vec::new())
    }
    async fn retry_ecosystem_delivery(
        &self,
        _destination: &crate::ecosystem::DeliveryDestination,
        _event_id: Uuid,
        _actor: &str,
    ) -> Result<bool> {
        Ok(false)
    }
    async fn save_ecosystem_workspace_link(
        &self,
        _tenant: Uuid,
        _binding: &str,
        _source_tenant: Uuid,
        _resource_id: Uuid,
        _actor: &str,
        _input: crate::ecosystem::WorkspaceLinkInput,
    ) -> Result<crate::ecosystem::WorkspaceLink> {
        Err(EngineError::BadRequest("ecosystem workspace requires PostgreSQL".into()))
    }
    async fn ecosystem_workspace_inbox(
        &self,
        _tenant: Uuid,
        _assignee: &str,
        _bindings: &[String],
        _limit: u32,
    ) -> Result<Vec<crate::ecosystem::WorkspaceEventRow>> {
        Ok(Vec::new())
    }
    async fn ecosystem_workspace_timeline(
        &self,
        _tenant: Uuid,
        _binding: &str,
        _source_tenant: Uuid,
        _assignee: &str,
        _resource_id: Uuid,
        _limit: u32,
    ) -> Result<Vec<crate::ecosystem::WorkspaceEventRow>> {
        Err(EngineError::NotFound)
    }

    async fn enqueue_due_schedules(&self, tenant_id: Uuid, limit: u32) -> Result<usize>;
    async fn list_jobs(&self, tenant_id: Uuid, limit: u32) -> Result<Vec<BackgroundJobRecord>>;
    async fn enqueue_job(
        &self,
        tenant_id: Uuid,
        input: EnqueueJobInput,
        actor_id: &str,
    ) -> Result<BackgroundJobRecord>;
    async fn claim_queued_jobs(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<BackgroundJobRecord>>;
    async fn finish_job(
        &self,
        tenant_id: Uuid,
        job_id: Uuid,
        lease_token: Uuid,
        result: Option<Value>,
        error: Option<&str>,
    ) -> Result<()>;
    async fn read_tenant_user(
        &self,
        tenant_id: Uuid,
        user_id: &str,
    ) -> Result<Option<TenantUserRecord>>;
    async fn list_tenant_users(&self, tenant_id: Uuid) -> Result<Vec<TenantUserRecord>>;
    async fn active_display_names(
        &self, tenant_id: Uuid, ids: &[String],
    ) -> Result<BTreeMap<String, String>>;
    async fn upsert_tenant_user(
        &self,
        tenant_id: Uuid,
        input: UpsertTenantUserInput,
        actor_id: &str,
    ) -> Result<TenantUserRecord>;
    async fn delete_tenant_user(&self, tenant_id: Uuid, user_id: &str) -> Result<()>;
    async fn commit_rollout(&self, _change: VerifiedRollout) -> Result<InstalledAppRecord> {
        Err(EngineError::Conflict("store does not support atomic rollouts".into()))
    }
    /// Resolve both parts of a subject's directory authority without caching across requests.
    async fn directory_entry(
        &self,
        tenant: Uuid,
        user: &str,
    ) -> Result<(Option<crate::organizations::OrganizationMembership>, Option<TenantUserRecord>)> {
        Ok((
            self.organization_membership_for_user(tenant, user).await?,
            self.read_tenant_user(tenant, user).await?,
        ))
    }

    async fn list_installed_apps(&self, tenant_id: Uuid) -> Result<Vec<InstalledAppRecord>>;
    async fn upsert_installed_app(
        &self,
        tenant_id: Uuid,
        app_id: &str,
        version: &str,
        enabled: bool,
        settings: Value,
        actor_id: &str,
    ) -> Result<InstalledAppRecord>;
    async fn delete_installed_app(&self, tenant_id: Uuid, app_id: &str) -> Result<()>;
    async fn list_backup_snapshots(
        &self,
        tenant_id: Uuid,
        limit: u32,
    ) -> Result<Vec<BackupSnapshotSummary>>;
    async fn create_backup_snapshot(
        &self,
        params: CreateBackupSnapshotParams,
    ) -> Result<BackupSnapshotSummary>;
    async fn read_backup_snapshot(&self, tenant_id: Uuid, id: Uuid)
        -> Result<BackupSnapshotRecord>;
    async fn mark_backup_snapshot_status(
        &self,
        tenant_id: Uuid,
        id: Uuid,
        status: &str,
    ) -> Result<()>;
    async fn delete_backup_snapshot(&self, tenant_id: Uuid, id: Uuid) -> Result<()>;
    async fn count_tenant_documents(&self, tenant_id: Uuid) -> Result<i32>;
}

pub(super) fn state_to_str(state: DocumentState) -> &'static str {
    match state {
        DocumentState::Draft => "draft",
        DocumentState::Submitted => "submitted",
        DocumentState::Cancelled => "cancelled",
    }
}

pub(super) fn parse_state(raw: &str) -> Result<DocumentState> {
    match raw {
        "draft" => Ok(DocumentState::Draft),
        "submitted" => Ok(DocumentState::Submitted),
        "cancelled" => Ok(DocumentState::Cancelled),
        other => Err(EngineError::Internal(format!(
            "invalid stored status: {other}"
        ))),
    }
}
