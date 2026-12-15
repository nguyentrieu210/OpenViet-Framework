use chrono::{DateTime, Utc};
use ovf_core::DocumentState;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DocumentRecord {
    pub tenant_id: Uuid,
    pub id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc_no: Option<String>,
    pub app: String,
    pub doctype: String,
    pub doctype_version: u32,
    pub data: Value,
    pub status: DocumentState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow_state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required_role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow_rule_version: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_chain: Option<crate::approval::ApprovalChain>,
    pub version: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idempotency_key: Option<String>,
    pub created_by: String,
    pub updated_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub submitted_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cancelled_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AvailableAction {
    pub action: String,
    pub label: String,
    pub to_state: String,
    pub to_state_label: String,
    pub target_doc_status: DocumentState,
    pub require_comment: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LinkOption {
    pub id: Uuid,
    pub value: String,
    pub label: String,
    pub status: DocumentState,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AuditEntry {
    pub tenant_id: Uuid,
    pub document_id: Uuid,
    pub version: i64,
    pub actor_id: String,
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    pub data_snapshot: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OutboxEvent {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub document_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub version: i64,
    pub event_type: String,
    pub payload: Value,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dispatched_at: Option<DateTime<Utc>>,
    #[serde(default = "default_outbox_status")]
    pub status: String,
    #[serde(default)]
    pub attempt_count: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_retry_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

fn default_outbox_status() -> String {
    "pending".into()
}

#[derive(Debug, Clone, Default)]
pub struct ListQuery {
    pub status: Option<DocumentState>,
    pub limit: u32,
    pub offset: u32,
}

impl ListQuery {
    pub fn bounded(status: Option<DocumentState>, limit: Option<u32>, offset: Option<u32>) -> Self {
        let limit = limit.unwrap_or(50).clamp(1, 100);
        let offset = offset.unwrap_or(0);
        Self {
            status,
            limit,
            offset,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListResult {
    pub items: Vec<DocumentRecord>,
    pub total: u64,
    pub limit: u32,
    pub offset: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BlobReconcileReport {
    pub scanned_blobs: usize,
    pub referenced_blobs: usize,
    pub deleted_orphans: usize,
    pub failed_deletes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AttachmentRecord {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub app: String,
    pub doctype: String,
    pub document_id: Uuid,
    pub filename: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256_hex: String,
    #[serde(skip_serializing)]
    pub storage_key: String,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WebhookSubscription {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub name: String,
    pub target_url: String,
    pub event_types: Vec<String>,
    #[serde(skip_serializing)]
    pub signing_secret: String,
    pub is_active: bool,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateWebhookInput {
    pub name: String,
    pub target_url: String,
    pub event_types: Vec<String>,
    pub signing_secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OutboxDeliveryRecord {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub outbox_id: Uuid,
    pub subscription_id: Uuid,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub delivered_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DispatchSummary {
    pub events_claimed: usize,
    pub deliveries_succeeded: usize,
    pub deliveries_failed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RealtimeEvent {
    pub tenant_id: Uuid,
    pub app: String,
    pub doctype: String,
    pub document_id: Uuid,
    pub version: i64,
    pub event_type: String,
    pub actor_id: String,
    pub timestamp: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SchemaVersionEntry {
    pub tenant_id: Uuid,
    pub name: String,
    pub version: u32,
    pub definition: ovf_core::DocType,
    pub actor_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub change_note: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataAction {
    Import,
    Export,
    Print,
    Report,
    Copy,
    Amend,
    Share,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct OperationPermissions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub import: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub print: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amend: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share: Option<bool>,
}

impl OperationPermissions {
    pub fn is_empty(&self) -> bool {
        self.import.is_none() && self.export.is_none() && self.print.is_none() && self.report.is_none()
            && self.amend.is_none() && self.copy.is_none() && self.share.is_none()
    }

    pub(crate) fn permits(&self, action: DataAction) -> bool {
        match action {
            DataAction::Import => self.import,
            DataAction::Export => self.export,
            DataAction::Print => self.print,
            DataAction::Report => self.report,
            DataAction::Amend => self.amend,
            DataAction::Copy => self.copy,
            DataAction::Share => Some(self.share == Some(true)),
        }.unwrap_or(true)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DocTypePermissionRule {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub app: String,
    pub doctype: String,
    pub role: String,
    pub allow_read: bool,
    pub allow_create: bool,
    pub allow_update: bool,
    pub allow_submit: bool,
    pub allow_cancel: bool,
    pub hidden_fields: Vec<String>,
    pub readonly_fields: Vec<String>,
    #[serde(default)]
    pub owner_only: bool,
    #[serde(default, skip_serializing_if = "OperationPermissions::is_empty")]
    pub operation_permissions: OperationPermissions,
    pub created_by: String,
    pub updated_at: DateTime<Utc>,
}

impl DocTypePermissionRule {
    pub(crate) fn operation_audit_payload(&self, action: &str) -> Value {
        serde_json::json!({
            "action": action, "permission_id": self.id, "app": self.app,
            "doctype": self.doctype, "role": self.role,
            "operation_permissions": self.operation_permissions,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertPermissionInput {
    pub app: String,
    pub doctype: String,
    pub role: String,
    pub allow_read: bool,
    pub allow_create: bool,
    pub allow_update: bool,
    pub allow_submit: bool,
    pub allow_cancel: bool,
    #[serde(default)]
    pub hidden_fields: Vec<String>,
    #[serde(default)]
    pub readonly_fields: Vec<String>,
    #[serde(default)]
    pub owner_only: bool,
    /// Omission preserves stored overrides. An empty object resets overrides to inherited policy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation_permissions: Option<OperationPermissions>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionReadDiagnosisInput {
    pub app: String,
    pub doctype: String,
    pub document_id: Uuid,
    pub user_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionReadReason {
    Allowed,
    DirectoryInactive,
    NoActiveGrants,
    RecordSecurity,
    DocumentUnavailable,
    CedarPolicy,
    DocTypePermission,
    DataScope,
    Ownership,
}

#[derive(Debug, Serialize)]
pub struct PermissionReadDiagnosis {
    pub allowed: bool,
    pub reason: PermissionReadReason,
    pub audit_id: Uuid,
}

// --- v1.1.0: Dynamic Report & Dashboard Builder (SPEC 009) ---

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedReport {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub name: String,
    pub label: String,
    pub app: String,
    pub doctype: String,
    pub columns: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aggregate_field: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aggregate_op: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_filter: Option<String>,
    pub chart_type: String,
    pub created_by: String,
    pub updated_at: DateTime<Utc>,
    #[serde(default = "default_empty_obj")]
    pub query_options: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertSavedReportInput {
    pub name: String,
    pub label: String,
    pub app: String,
    pub doctype: String,
    #[serde(default)]
    pub columns: Vec<String>,
    #[serde(default)]
    pub group_by: Option<String>,
    #[serde(default)]
    pub aggregate_field: Option<String>,
    #[serde(default)]
    pub aggregate_op: Option<String>,
    #[serde(default)]
    pub status_filter: Option<String>,
    #[serde(default = "default_chart_type")]
    pub chart_type: String,
    #[serde(default = "default_empty_obj")]
    pub query_options: Value,
}

fn default_chart_type() -> String {
    "table".into()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ReportQuery {
    pub app: String,
    pub doctype: String,
    #[serde(default)]
    pub columns: Vec<String>,
    #[serde(default)]
    pub group_by: Option<String>,
    #[serde(default)]
    pub aggregate_field: Option<String>,
    #[serde(default)]
    pub aggregate_op: Option<String>,
    #[serde(default)]
    pub status_filter: Option<DocumentState>,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub filters: Vec<crate::query::QueryFilter>,
    #[serde(default)]
    pub sort_by: Option<String>,
    #[serde(default)]
    pub sort_dir: Option<crate::query::SortDirection>,
    #[serde(default)]
    pub offset: Option<u32>,
    #[serde(default)]
    pub aggregates: Vec<ReportAggregate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ReportAggregate {
    #[serde(default)]
    pub field: Option<String>,
    pub op: String,
    #[serde(default)]
    pub alias: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReportChartPoint {
    pub label: String,
    pub value: String,
    pub count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReportResult {
    pub app: String,
    pub doctype: String,
    pub columns: Vec<String>,
    pub rows: Vec<serde_json::Map<String, Value>>,
    pub total_records: u64,
    pub total_rows: u64,
    pub offset: u32,
    pub limit: u32,
    pub has_more: bool,
    pub aggregates_complete: bool,
    pub chart_series: Vec<ReportChartPoint>,
    pub generated_at: DateTime<Utc>,
}

// --- v1.1.0: Notification Center ---

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NotificationRecord {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub recipient_user_id: String,
    pub title: String,
    pub body: String,
    pub severity: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doctype: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_id: Option<Uuid>,
    pub is_read: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateNotificationInput {
    pub recipient_user_id: String,
    pub title: String,
    pub body: String,
    #[serde(default = "default_severity")]
    pub severity: String,
    #[serde(default)]
    pub app: Option<String>,
    #[serde(default)]
    pub doctype: Option<String>,
    #[serde(default)]
    pub document_id: Option<Uuid>,
}

fn default_severity() -> String {
    "info".into()
}

// --- v1.1.0: Background Job Engine ---

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BackgroundJobRecord {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub job_type: String,
    pub payload: Value,
    pub status: String,
    pub attempt_count: i32,
    pub max_attempts: i32,
    pub lease_token: Option<Uuid>,
    pub lease_until: Option<DateTime<Utc>>,
    pub next_attempt_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnqueueJobInput {
    pub job_type: String,
    #[serde(default = "default_empty_obj")]
    pub payload: Value,
    #[serde(default = "default_max_attempts")]
    pub max_attempts: i32,
}

fn default_empty_obj() -> Value {
    Value::Object(serde_json::Map::new())
}

fn default_max_attempts() -> i32 {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JobRunSummary {
    pub jobs_claimed: usize,
    pub jobs_completed: usize,
    pub jobs_failed: usize,
}

// --- v1.2.0: Identity & User/Role Directory ---

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TenantUserRecord {
    pub tenant_id: Uuid,
    pub user_id: String,
    pub display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub roles: Vec<String>,
    pub status: String,
    #[serde(default = "default_system_user")]
    pub user_type: String,
    pub updated_by: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertTenantUserInput {
    pub user_id: String,
    pub display_name: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub roles: Vec<String>,
    #[serde(default = "default_user_status")]
    pub status: String,
    #[serde(default = "default_system_user")]
    pub user_type: String,
}

fn default_system_user() -> String {
    "system".into()
}

fn default_user_status() -> String {
    "active".into()
}

// --- v1.2.0: Application Installer & Upgrade Manager ---

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstalledAppRecord {
    pub tenant_id: Uuid,
    pub app_id: String,
    pub installed_version: String,
    pub enabled: bool,
    pub settings: Value,
    pub installed_by: String,
    pub installed_at: DateTime<Utc>,
    pub upgraded_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstallAppInput {
    pub app_id: String,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default = "default_empty_obj")]
    pub settings: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppCatalogStatus {
    pub app_id: String,
    pub name: String,
    pub available_version: String,
    pub doctype_count: usize,
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_version: Option<String>,
    pub upgrade_available: bool,
    pub enabled: bool,
    pub settings: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upgraded_at: Option<DateTime<Utc>>,
}

// --- v1.2.0: Backup & Restore Manager ---

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BackupSnapshotSummary {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub label: String,
    pub status: String,
    pub checksum_sha256: String,
    pub document_count: i32,
    pub custom_doctype_count: i32,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BackupSnapshotRecord {
    #[serde(flatten)]
    pub summary: BackupSnapshotSummary,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateBackupInput {
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RestoreSnapshotReport {
    pub snapshot_id: Uuid,
    pub checksum_verified: bool,
    pub documents_restored: usize,
    pub audits_restored: usize,
    pub attachments_restored: usize,
    pub custom_doctypes_restored: usize,
    pub saved_reports_restored: usize,
    pub permissions_restored: usize,
    pub tenant_users_restored: usize,
    pub installed_apps_restored: usize,
    pub restored_at: DateTime<Utc>,
}
