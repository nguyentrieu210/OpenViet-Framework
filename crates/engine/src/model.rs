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
    pub created_by: String,
    pub updated_at: DateTime<Utc>,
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
}
