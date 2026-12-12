use crate::error::{EngineError, Result};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use uuid::Uuid;

pub const ARCHIVE_FORMAT: &str = "ovf-tenant-archive/3";
pub const ARCHIVE_CHUNK_BYTES: usize = 2 * 1024 * 1024;
pub const ARCHIVE_MAX_ROW_BYTES: usize = 8 * 1024 * 1024;
pub const ARCHIVE_BATCH_ROWS: usize = 256;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveManifest {
    pub format: String,
    pub tenant_id: Uuid,
    pub tables: BTreeMap<String, u64>,
    pub chunk_count: u64,
    pub byte_count: u64,
    pub chain_sha256: String,
    pub captured_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupArchive {
    pub tenant_id: Uuid,
    pub id: Uuid,
    pub label: String,
    pub status: String,
    pub phase: String,
    pub revision: i64,
    pub requested_by: String,
    pub requester_directory_bound: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub lease_token: Option<Uuid>,
    pub lease_until: Option<DateTime<Utc>>,
    pub attempts: u32,
    pub rows: u64,
    pub bytes: u64,
    pub chunks: u64,
    pub error: Option<String>,
    pub manifest: Option<ArchiveManifest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveChunkInfo {
    pub index: u64,
    pub kind: String,
    pub name: String,
    pub rows: u64,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone)]
pub struct ArchiveChunk {
    pub info: ArchiveChunkInfo,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveChunkUpload {
    #[serde(flatten)]
    pub info: ArchiveChunkInfo,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveCreateInput {
    pub label: Option<String>,
    #[serde(default)]
    pub import_manifest: Option<ArchiveManifest>,
}

pub fn next_chain(previous: &str, info: &ArchiveChunkInfo) -> Result<String> {
    let descriptor =
        serde_json::to_vec(&(previous, info)).map_err(|e| EngineError::Internal(e.to_string()))?;
    Ok(crate::blob::sha256_hex(&descriptor))
}

pub fn empty_chain() -> String {
    crate::blob::sha256_hex(ARCHIVE_FORMAT.as_bytes())
}

pub(crate) fn validate_archive_row(tenant: Uuid, table: &str, row: &Value) -> Result<()> {
    let (_, keys) = crate::backup::TABLES
        .iter()
        .find(|(name, _)| *name == table)
        .ok_or_else(|| EngineError::BadRequest("unknown archive table".into()))?;
    if row.get("tenant_id").and_then(Value::as_str) != Some(tenant.to_string().as_str()) {
        return Err(EngineError::Denied);
    }
    if keys
        .iter()
        .any(|key| row.get(*key).is_none_or(Value::is_null))
    {
        return Err(EngineError::BadRequest(format!(
            "archive primary key missing in {table}"
        )));
    }
    Ok(())
}

pub(crate) fn validate_chunk(tenant: Uuid, chunk: &ArchiveChunk) -> Result<()> {
    if chunk.data.len() > ARCHIVE_MAX_ROW_BYTES
        || chunk.info.bytes != chunk.data.len() as u64
        || chunk.info.sha256 != crate::blob::sha256_hex(&chunk.data)
    {
        return Err(EngineError::BadRequest(
            "archive chunk size or checksum mismatch".into(),
        ));
    }
    match chunk.info.kind.as_str() {
        "table" => {
            // An empty-table marker has no rows to validate. Check its descriptor
            // here as well, so an unbounded name cannot bypass the payload quota.
            if !crate::backup::TABLES
                .iter()
                .any(|(name, _)| *name == chunk.info.name)
            {
                return Err(EngineError::BadRequest("unknown archive table".into()));
            }
            let mut count = 0;
            for line in chunk
                .data
                .split(|b| *b == b'\n')
                .filter(|line| !line.is_empty())
            {
                let value: Value = serde_json::from_slice(line)
                    .map_err(|_| EngineError::BadRequest("invalid archive row".into()))?;
                validate_archive_row(tenant, &chunk.info.name, &value)?;
                count += 1;
            }
            if count != chunk.info.rows || count > ARCHIVE_BATCH_ROWS as u64 {
                return Err(EngineError::BadRequest(
                    "archive chunk row count mismatch".into(),
                ));
            }
        }
        "blob" => {
            if chunk.info.rows != 0 || chunk.data.len() > crate::blob::MAX_ATTACHMENT_BYTES {
                return Err(EngineError::BadRequest(
                    "invalid archive attachment chunk".into(),
                ));
            }
            let (id, digest) =
                chunk.info.name.split_once('_').ok_or_else(|| {
                    EngineError::BadRequest("invalid archive attachment key".into())
                })?;
            if Uuid::parse_str(id).is_err() || digest != chunk.info.sha256 {
                return Err(EngineError::BadRequest(
                    "archive attachment identity mismatch".into(),
                ));
            }
        }
        _ => return Err(EngineError::BadRequest("unknown archive chunk kind".into())),
    }
    Ok(())
}

pub fn archive_storage_quota() -> u64 {
    std::env::var("OVF_ARCHIVE_MAX_BYTES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(10 * 1024 * 1024 * 1024)
}

#[async_trait]
pub trait ArchiveStore: Send + Sync {
    /// Holds an exclusive worker fence until drop, including during long SQL restores.
    async fn try_lock_archive_job(&self, tenant: Uuid, id: Uuid) -> Result<Option<Box<dyn Send>>>;
    async fn archive_create(&self, record: BackupArchive) -> Result<BackupArchive>;
    async fn archive_read(&self, tenant: Uuid, id: Uuid) -> Result<BackupArchive>;
    async fn archive_list(
        &self,
        tenant: Uuid,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<BackupArchive>>;
    async fn archive_save(
        &self,
        record: BackupArchive,
        expected_revision: i64,
    ) -> Result<BackupArchive>;
    async fn archive_delete(&self, tenant: Uuid, id: Uuid) -> Result<()>;
    async fn archive_chunks(
        &self,
        tenant: Uuid,
        id: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<ArchiveChunkInfo>>;
    async fn archive_chunk(&self, tenant: Uuid, id: Uuid, index: u64) -> Result<ArchiveChunk>;
    async fn archive_blob(&self, tenant: Uuid, id: Uuid, key: &str) -> Result<ArchiveChunk>;
    async fn archive_put_chunk(
        &self,
        tenant: Uuid,
        id: Uuid,
        chunk: ArchiveChunk,
        lease: Option<Uuid>,
    ) -> Result<()>;
    async fn archive_clear_chunks(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()>;
    async fn archive_capture_tables(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()>;
    async fn archive_record_restore_blob(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
        index: u64,
    ) -> Result<()>;
    async fn archive_unreferenced_restore_blobs(
        &self,
        tenant: Uuid,
        id: Uuid,
        lease: Uuid,
        offset: u64,
        limit: u32,
    ) -> Result<Vec<(u64, String)>>;
    async fn archive_clear_restore_blobs(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()>;
    async fn archive_restore_tables(&self, tenant: Uuid, id: Uuid, lease: Uuid) -> Result<()>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_table_chunks_require_bounded_allowlisted_descriptors() {
        let tenant = Uuid::new_v4();
        let mut chunk = ArchiveChunk {
            info: ArchiveChunkInfo {
                index: 0,
                kind: "table".into(),
                name: "document".into(),
                rows: 0,
                bytes: 0,
                sha256: crate::blob::sha256_hex(&[]),
            },
            data: Vec::new(),
        };
        validate_chunk(tenant, &chunk).expect("legitimate empty table");
        for name in [
            "unknown".to_string(),
            "../document".to_string(),
            "x".repeat(128 * 1024),
        ] {
            chunk.info.name = name;
            assert!(matches!(
                validate_chunk(tenant, &chunk),
                Err(EngineError::BadRequest(_))
            ));
        }
    }
}
