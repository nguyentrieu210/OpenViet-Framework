mod memory;
mod postgres;

pub use memory::MemoryDocumentStore;
pub use postgres::PgDocumentStore;

use crate::error::{EngineError, Result};
use crate::model::{
    AttachmentRecord, AuditEntry, BackgroundJobRecord, BackupSnapshotRecord, BackupSnapshotSummary,
    CreateNotificationInput, DocTypePermissionRule, DocumentRecord, EnqueueJobInput,
    InstalledAppRecord, ListQuery, ListResult, NotificationRecord, OutboxDeliveryRecord,
    OutboxEvent, SavedReport, SchemaVersionEntry, TenantUserRecord, UpsertPermissionInput,
    UpsertSavedReportInput, UpsertTenantUserInput, WebhookSubscription,
};
use async_trait::async_trait;
use ovf_core::{DocType, DocumentState};
use serde_json::Value;
use std::collections::BTreeSet;
use uuid::Uuid;

pub struct CreateDocumentParams {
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

pub struct UpdateDocumentParams {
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

pub struct TransitionDocumentParams {
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub id: Uuid,
    pub expected_version: i64,
    pub target_state: DocumentState,
    pub actor_id: String,
}

pub struct WorkflowTransitionParams {
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub id: Uuid,
    pub expected_version: i64,
    pub expected_workflow_state: String,
    pub next_workflow_state: String,
    pub next_doc_status: DocumentState,
    pub next_required_role: Option<String>,
    pub next_rule_version: Option<i32>,
    pub action: String,
    pub comment: Option<String>,
    pub actor_id: String,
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

#[async_trait]
pub trait DocumentStore: Send + Sync {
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
    async fn create(&self, params: CreateDocumentParams) -> Result<DocumentRecord>;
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
    ) -> Result<DocType>;
    async fn update_custom_doctype(
        &self,
        tenant_id: Uuid,
        doc: DocType,
        actor_id: &str,
        change_note: Option<&str>,
    ) -> Result<DocType>;
    async fn delete_custom_doctype(&self, tenant_id: Uuid, name: &str) -> Result<()>;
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
    async fn delete_permission(&self, tenant_id: Uuid, id: Uuid) -> Result<()>;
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
        result: Option<Value>,
        error: Option<&str>,
    ) -> Result<()>;
    async fn list_tenant_users(&self, tenant_id: Uuid) -> Result<Vec<TenantUserRecord>>;
    async fn upsert_tenant_user(
        &self,
        tenant_id: Uuid,
        input: UpsertTenantUserInput,
        actor_id: &str,
    ) -> Result<TenantUserRecord>;
    async fn delete_tenant_user(&self, tenant_id: Uuid, user_id: &str) -> Result<()>;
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
    async fn read_backup_snapshot(
        &self,
        tenant_id: Uuid,
        id: Uuid,
    ) -> Result<BackupSnapshotRecord>;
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
