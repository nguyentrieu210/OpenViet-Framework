use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, sqlx::FromRow)]
pub struct PlatformRecord {
    pub tenant_id: Uuid,
    pub kind: String,
    pub key: String,
    pub scope: String,
    pub revision: i64,
    pub payload: Value,
    pub updated_by: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoleProfileInput {
    pub name: String,
    pub label: String,
    pub capability_roles: Vec<String>,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RoleProfile {
    pub name: String,
    pub label: String,
    pub capability_roles: Vec<String>,
    pub enabled: bool,
    pub revision: i64,
    pub updated_by: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobScheduleInput {
    pub id: Option<Uuid>,
    pub name: String,
    pub job_type: String,
    #[serde(default = "empty_object")]
    pub payload: Value,
    pub interval_seconds: u32,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub next_run_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct JobSchedule {
    pub id: Uuid,
    pub name: String,
    pub job_type: String,
    pub payload: Value,
    pub interval_seconds: u32,
    pub enabled: bool,
    pub next_run_at: DateTime<Utc>,
    pub last_job_id: Option<Uuid>,
    pub revision: i64,
    pub created_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityInput {
    pub kind: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub assignee_user_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DocumentActivity {
    pub id: Uuid,
    pub app: String,
    pub doctype: String,
    pub document_id: Uuid,
    pub kind: String,
    pub body: String,
    pub assignee_user_id: Option<String>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkItem {
    #[serde(flatten)]
    pub activity: DocumentActivity,
    pub sender_name: Option<String>,
    pub assignee_name: Option<String>,
    pub doc_no: Option<String>,
    pub status: ovf_core::DocumentState,
    pub workflow_state: Option<String>,
    pub due_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DocumentTimelineEntry {
    pub id: String,
    pub kind: String,
    pub body: Option<String>,
    pub assignee_user_id: Option<String>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
}

fn yes() -> bool {
    true
}
fn empty_object() -> Value {
    serde_json::json!({})
}

pub(crate) fn valid_key(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value.as_bytes()[0].is_ascii_lowercase()
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

pub(crate) fn allowed_job(job: &str) -> bool {
    matches!(
        job,
        "outbox.dispatch" | "blobs.reconcile" | "report.snapshot" | "backup.snapshot"
    )
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecordScope {
    pub app: String,
    pub doctype: String,
    pub field: String,
    pub allowed_values: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserDataScopeInput {
    pub user_id: String,
    pub app: String,
    pub doctype: String,
    pub field: String,
    pub allowed_values: Vec<String>,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UserDataScope {
    pub key: String,
    pub user_id: String,
    #[serde(flatten)]
    pub scope: RecordScope,
    pub enabled: bool,
    pub revision: i64,
    pub updated_by: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocumentShareInput {
    pub user_id: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub expires_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DocumentShare {
    pub key: String,
    pub user_id: String,
    pub app: String,
    pub doctype: String,
    pub document_id: Uuid,
    pub enabled: bool,
    pub expires_at: Option<DateTime<Utc>>,
    pub revision: i64,
    pub created_by: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct NotificationDelivery {
    pub input: crate::model::CreateNotificationInput,
    pub send_email: bool,
}

pub(crate) fn validate_revision(revision: Option<i64>) -> crate::error::Result<()> {
    if revision.is_some_and(|value| value <= 0 || value == i64::MAX) {
        return Err(crate::error::EngineError::BadRequest(
            "expected_revision must be a positive, incrementable version".into(),
        ));
    }
    Ok(())
}
