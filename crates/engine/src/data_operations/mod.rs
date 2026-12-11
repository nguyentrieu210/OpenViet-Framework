//! Durable, tenant-owned data transfers. Storage is bounded by explicit operator quotas.
//! Transfer tables are regenerable staging/artifacts, deliberately excluded from tenant backups.
pub mod csv_stream;
use crate::auth::Role;
use crate::error::{EngineError, Result};
use crate::model::{DocumentRecord, ReportQuery};
use crate::query::PreparedDocumentQuery;
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use uuid::Uuid;

pub const UPLOAD_CHUNK_BYTES: usize = 1024 * 1024;
pub const BATCH_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_CELL_BYTES: usize = 64 * 1024;
pub const MAX_CSV_ROW_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DataOperationLimits {
    pub max_rows: u64,
    pub max_upload_bytes: u64,
    pub max_snapshot_bytes: u64,
    pub max_artifact_bytes: u64,
    pub max_tenant_bytes: u64,
    pub max_groups: u64,
    pub max_active: usize,
    pub batch_rows: usize,
    pub retention_hours: u32,
    pub xlsx_compressed_bytes: u64,
    pub xlsx_expanded_bytes: u64,
}
impl Default for DataOperationLimits {
    fn default() -> Self {
        Self {
            max_rows: 5_000_000,
            max_upload_bytes: 512 * 1024 * 1024,
            max_snapshot_bytes: 1024 * 1024 * 1024,
            max_artifact_bytes: 512 * 1024 * 1024,
            max_tenant_bytes: 2 * 1024 * 1024 * 1024,
            max_groups: 250_000,
            max_active: 4,
            batch_rows: 500,
            retention_hours: 24,
            xlsx_compressed_bytes: 16 * 1024 * 1024,
            xlsx_expanded_bytes: 128 * 1024 * 1024,
        }
    }
}
impl DataOperationLimits {
    pub fn from_env() -> Result<Self> {
        let mut limits = Self::default();
        for (name, target) in [
            ("OVF_DATA_MAX_ROWS", &mut limits.max_rows),
            ("OVF_DATA_MAX_UPLOAD_BYTES", &mut limits.max_upload_bytes),
            (
                "OVF_DATA_MAX_SNAPSHOT_BYTES",
                &mut limits.max_snapshot_bytes,
            ),
            (
                "OVF_DATA_MAX_ARTIFACT_BYTES",
                &mut limits.max_artifact_bytes,
            ),
            ("OVF_DATA_MAX_TENANT_BYTES", &mut limits.max_tenant_bytes),
            ("OVF_DATA_MAX_GROUPS", &mut limits.max_groups),
            (
                "OVF_DATA_XLSX_COMPRESSED_BYTES",
                &mut limits.xlsx_compressed_bytes,
            ),
            (
                "OVF_DATA_XLSX_EXPANDED_BYTES",
                &mut limits.xlsx_expanded_bytes,
            ),
        ] {
            if let Ok(raw) = std::env::var(name) {
                *target = raw.parse().map_err(|_| {
                    EngineError::BadRequest(format!("{name} must be a positive integer"))
                })?;
                if *target == 0 || *target > i64::MAX as u64 / 4 {
                    return Err(EngineError::BadRequest(format!(
                        "{name} is outside its supported range"
                    )));
                }
            }
        }
        if let Ok(raw) = std::env::var("OVF_DATA_RETENTION_HOURS") {
            limits.retention_hours = raw
                .parse()
                .ok()
                .filter(|v| (1..=720).contains(v))
                .ok_or_else(|| {
                    EngineError::BadRequest("OVF_DATA_RETENTION_HOURS must be 1..720".into())
                })?;
        }
        Ok(limits)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DataOperationKind {
    Import,
    Export,
    Report,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DataOperationStatus {
    Uploading,
    Ready,
    Queued,
    Running,
    Paused,
    Cancelled,
    Completed,
    CompletedWithErrors,
    Failed,
}
impl DataOperationStatus {
    pub fn active(self) -> bool {
        matches!(
            self,
            Self::Uploading | Self::Ready | Self::Queued | Self::Running | Self::Paused
        )
    }
    pub fn complete(self) -> bool {
        matches!(self, Self::Completed | Self::CompletedWithErrors)
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Uploading => "uploading",
            Self::Ready => "ready",
            Self::Queued => "queued",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Cancelled => "cancelled",
            Self::Completed => "completed",
            Self::CompletedWithErrors => "completed_with_errors",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateDataOperation {
    pub kind: DataOperationKind,
    pub app: String,
    pub doctype: String,
    #[serde(default)]
    pub query: Option<ReportQuery>,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub file_size: Option<u64>,
    #[serde(default)]
    pub sheet: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartDataOperation {
    #[serde(default)]
    pub mapping: Option<BTreeMap<String, String>>,
    #[serde(default)]
    pub source_utc_offset: Option<String>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct OperationProgress {
    pub phase: String,
    pub uploaded_bytes: u64,
    pub uploaded_chunks: u64,
    pub input_offset: u64,
    pub input_rows: u64,
    pub total_rows: Option<u64>,
    pub processed_rows: u64,
    pub succeeded_rows: u64,
    pub failed_rows: u64,
    pub source_bytes: u64,
    pub result_bytes: u64,
    pub error_bytes: u64,
    pub row_bytes: u64,
    pub group_bytes: u64,
    pub group_count: u64,
    pub result_chunks: u64,
    pub error_chunks: u64,
    pub row_chunks: u64,
    pub result_rows: u64,
    pub emit_cursor: u64,
    pub columns: Vec<String>,
    #[serde(default)]
    pub csv_numeric_fields: bool,
    pub headers: Vec<String>,
    pub normalized_upload: bool,
    pub normalized_bytes: u64,
    pub normalized_chunks: u64,
}
impl OperationProgress {
    pub fn stored_bytes(&self) -> u64 {
        self.uploaded_bytes
            .saturating_add(self.normalized_bytes)
            .saturating_add(self.source_bytes)
            .saturating_add(self.result_bytes)
            .saturating_add(self.error_bytes)
            .saturating_add(self.row_bytes)
            .saturating_add(self.group_bytes)
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DataOperation {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub created_by: String,
    pub kind: DataOperationKind,
    pub status: DataOperationStatus,
    pub request: CreateDataOperation,
    pub mapping: Option<BTreeMap<String, String>>,
    #[serde(default)]
    pub source_utc_offset: Option<String>,
    #[serde(default)]
    pub selected_sheet: Option<String>,
    pub initiating_roles: Vec<Role>,
    pub authority_fingerprint: String,
    pub progress: OperationProgress,
    pub revision: i64,
    pub lease_token: Option<Uuid>,
    pub lease_until: Option<DateTime<Utc>>,
    pub error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}
#[derive(Debug, Clone, Serialize)]
pub struct DataOperationView {
    pub id: Uuid,
    pub kind: DataOperationKind,
    pub status: DataOperationStatus,
    pub app: String,
    pub doctype: String,
    pub filename: Option<String>,
    pub file_size: Option<u64>,
    pub sheet: Option<String>,
    pub progress: OperationProgress,
    pub error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}
impl From<&DataOperation> for DataOperationView {
    fn from(op: &DataOperation) -> Self {
        Self {
            id: op.id,
            kind: op.kind,
            status: op.status,
            app: op.request.app.clone(),
            doctype: op.request.doctype.clone(),
            filename: op.request.filename.clone(),
            file_size: op.request.file_size,
            sheet: op
                .selected_sheet
                .clone()
                .or_else(|| op.request.sheet.clone()),
            progress: op.progress.clone(),
            error: op.error.clone(),
            created_at: op.created_at,
            updated_at: op.updated_at,
            expires_at: op.expires_at,
        }
    }
}
#[derive(Debug, Clone)]
pub struct OperationChunk {
    pub stream: String,
    pub sequence: u64,
    pub bytes: Vec<u8>,
    pub first_row: u64,
    pub last_row: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OperationGroup {
    pub key: String,
    pub value: Value,
    pub count: u64,
    pub metrics: Vec<Value>,
    #[serde(default)]
    pub ordinal: u64,
}
#[derive(Debug, Clone, Serialize)]
pub struct DataOperationRows {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
    pub total: u64,
    pub offset: u64,
    pub limit: u32,
}
#[derive(Debug, Clone, Serialize)]
pub struct DataOperationPreview {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
    pub sheets: Vec<String>,
    pub warnings: Vec<String>,
}
#[derive(Debug, Clone, Serialize)]
pub struct DataArtifact {
    pub filename: String,
    pub content_type: String,
    pub bytes: u64,
    pub chunks: u64,
}

/// Separate typed store extension keeps transfer SQL out of application services.
#[async_trait]
pub trait DataOperationStore: Send + Sync {
    async fn create_data_operation(
        &self,
        operation: DataOperation,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation>;
    async fn read_data_operation(&self, tenant: Uuid, id: Uuid) -> Result<DataOperation>;
    async fn list_data_operations(
        &self,
        tenant: Uuid,
        owner: &str,
        limit: u32,
    ) -> Result<Vec<DataOperation>>;
    async fn claim_data_operation(&self, tenant: Uuid) -> Result<Option<DataOperation>>;
    #[allow(clippy::too_many_arguments)]
    async fn commit_data_operation(
        &self,
        operation: DataOperation,
        expected_revision: i64,
        expected_lease: Option<Uuid>,
        chunks: Vec<OperationChunk>,
        groups: Vec<OperationGroup>,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation>;
    async fn data_operation_chunk(
        &self,
        tenant: Uuid,
        id: Uuid,
        stream: &str,
        sequence: u64,
    ) -> Result<Option<OperationChunk>>;
    async fn data_operation_row_chunks(
        &self,
        tenant: Uuid,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<OperationChunk>>;
    async fn capture_data_source(
        &self,
        operation: DataOperation,
        query: PreparedDocumentQuery,
        limits: &DataOperationLimits,
    ) -> Result<DataOperation>;
    async fn read_data_source(
        &self,
        tenant: Uuid,
        id: Uuid,
        after: u64,
        limit: u32,
    ) -> Result<Vec<(u64, DocumentRecord)>>;
    async fn data_source_accessible(
        &self,
        tenant: Uuid,
        id: Uuid,
        query: PreparedDocumentQuery,
        from: u64,
        to: u64,
    ) -> Result<bool>;
    async fn data_operation_groups(
        &self,
        tenant: Uuid,
        id: Uuid,
        keys: &[String],
    ) -> Result<Vec<OperationGroup>>;
    async fn order_data_operation_groups(&self, operation: DataOperation) -> Result<DataOperation>;
    async fn read_data_operation_groups(
        &self,
        tenant: Uuid,
        id: Uuid,
        after: u64,
        limit: u32,
    ) -> Result<Vec<OperationGroup>>;
    async fn purge_expired_data_operations(&self, tenant: Uuid) -> Result<u64>;
}
pub(crate) fn verify_update(old: &DataOperation, revision: i64, lease: Option<Uuid>) -> Result<()> {
    if old.revision != revision {
        return Err(EngineError::Conflict(
            "operation changed; reload its current state".into(),
        ));
    }
    if let Some(lease) = lease {
        if old.status != DataOperationStatus::Running
            || old.lease_token != Some(lease)
            || old.lease_until.is_none_or(|until| until <= Utc::now())
        {
            return Err(EngineError::Conflict(
                "operation lease expired or was cancelled".into(),
            ));
        }
    }
    if old.expires_at <= Utc::now() {
        return Err(EngineError::Conflict(
            "operation expired; create a new operation".into(),
        ));
    }
    Ok(())
}
pub(crate) fn enforce_quota(
    operations: impl Iterator<Item = DataOperation>,
    candidate: &DataOperation,
    limits: &DataOperationLimits,
) -> Result<()> {
    let mut bytes = candidate.progress.stored_bytes();
    let mut active = usize::from(candidate.status.active());
    let mut retained = 1usize;
    for op in operations.filter(|op| op.id != candidate.id) {
        retained += 1;
        bytes = bytes.saturating_add(op.progress.stored_bytes());
        active += usize::from(op.status.active());
    }
    if retained > 200 {
        return Err(EngineError::BadRequest("tenant may retain at most 200 data operations; wait for expiry or remove completed operations".into()));
    }
    if bytes > limits.max_tenant_bytes {
        return Err(EngineError::BadRequest("tenant data-operation storage quota exceeded; remove/expire old operations or increase the operator quota".into()));
    }
    if active > limits.max_active {
        return Err(EngineError::BadRequest(
            "too many active data operations for this tenant".into(),
        ));
    }
    if candidate
        .progress
        .result_bytes
        .saturating_add(candidate.progress.error_bytes)
        .saturating_add(candidate.progress.row_bytes)
        > limits.max_artifact_bytes
    {
        return Err(EngineError::BadRequest(
            "data artifact exceeds the configured quota; no complete result is published".into(),
        ));
    }
    if candidate.progress.group_count > limits.max_groups {
        return Err(EngineError::BadRequest(
            "report group count exceeds configured quota".into(),
        ));
    }
    Ok(())
}
