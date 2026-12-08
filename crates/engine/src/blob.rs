//! Tenant-partitioned blob storage for document attachments (SPEC 003).
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::PathBuf;
use tokio::sync::RwLock;
use uuid::Uuid;

pub const MAX_ATTACHMENT_BYTES: usize = 5 * 1024 * 1024;

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn sanitize_filename(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 255 {
        return Err(EngineError::BadRequest(
            "filename must be 1..=255 characters".into(),
        ));
    }
    if trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return Err(EngineError::BadRequest(
            "filename contains forbidden path or control characters".into(),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn sanitize_content_type(raw: Option<&str>) -> String {
    let Some(ct) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return "application/octet-stream".into();
    };
    let base = ct.split(';').next().unwrap_or("").trim();
    if base.len() <= 120
        && base.contains('/')
        && base
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'.' | b'+'))
    {
        base.to_ascii_lowercase()
    } else {
        "application/octet-stream".into()
    }
}

fn validate_storage_key(key: &str) -> Result<()> {
    if key.is_empty()
        || key.len() > 200
        || key.contains("..")
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(EngineError::BadRequest("invalid storage key".into()));
    }
    Ok(())
}

#[async_trait]
pub trait BlobStore: Send + Sync {
    async fn put(&self, tenant_id: Uuid, key: &str, bytes: Vec<u8>) -> Result<()>;
    async fn get(&self, tenant_id: Uuid, key: &str) -> Result<Vec<u8>>;
    async fn delete(&self, tenant_id: Uuid, key: &str) -> Result<()>;
}

#[derive(Default)]
pub struct MemoryBlobStore {
    blobs: RwLock<BTreeMap<(Uuid, String), Vec<u8>>>,
}

impl MemoryBlobStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl BlobStore for MemoryBlobStore {
    async fn put(&self, tenant_id: Uuid, key: &str, bytes: Vec<u8>) -> Result<()> {
        validate_storage_key(key)?;
        let mut guard = self.blobs.write().await;
        guard.insert((tenant_id, key.to_string()), bytes);
        Ok(())
    }

    async fn get(&self, tenant_id: Uuid, key: &str) -> Result<Vec<u8>> {
        validate_storage_key(key)?;
        let guard = self.blobs.read().await;
        guard
            .get(&(tenant_id, key.to_string()))
            .cloned()
            .ok_or(EngineError::NotFound)
    }

    async fn delete(&self, tenant_id: Uuid, key: &str) -> Result<()> {
        validate_storage_key(key)?;
        let mut guard = self.blobs.write().await;
        guard.remove(&(tenant_id, key.to_string()));
        Ok(())
    }
}

/// Tenant-partitioned local filesystem blob store (`<root>/<tenant_id>/<key>`).
pub struct LocalFsBlobStore {
    root: PathBuf,
}

impl LocalFsBlobStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn path_for(&self, tenant_id: Uuid, key: &str) -> Result<PathBuf> {
        validate_storage_key(key)?;
        Ok(self.root.join(tenant_id.to_string()).join(key))
    }
}

#[async_trait]
impl BlobStore for LocalFsBlobStore {
    async fn put(&self, tenant_id: Uuid, key: &str, bytes: Vec<u8>) -> Result<()> {
        let path = self.path_for(tenant_id, key)?;
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| EngineError::Internal(e.to_string()))?;
        }
        let tmp = path.with_extension("tmp");
        tokio::fs::write(&tmp, &bytes)
            .await
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        tokio::fs::rename(&tmp, &path)
            .await
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(())
    }

    async fn get(&self, tenant_id: Uuid, key: &str) -> Result<Vec<u8>> {
        let path = self.path_for(tenant_id, key)?;
        tokio::fs::read(&path).await.map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                EngineError::NotFound
            } else {
                EngineError::Internal(e.to_string())
            }
        })
    }

    async fn delete(&self, tenant_id: Uuid, key: &str) -> Result<()> {
        let path = self.path_for(tenant_id, key)?;
        match tokio::fs::remove_file(&path).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(EngineError::Internal(e.to_string())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filename_and_content_type_sanitization() {
        assert_eq!(sanitize_filename("invoice-2026.pdf").unwrap(), "invoice-2026.pdf");
        assert!(sanitize_filename("../etc/passwd").is_err());
        assert!(sanitize_filename("a/b.txt").is_err());
        assert!(sanitize_filename("a\\b.txt").is_err());
        assert!(sanitize_filename("   ").is_err());

        assert_eq!(sanitize_content_type(Some("application/pdf; charset=utf-8")), "application/pdf");
        assert_eq!(sanitize_content_type(Some("bad header\r\n")), "application/octet-stream");
        assert_eq!(sanitize_content_type(None), "application/octet-stream");
        assert_eq!(sha256_hex(b"hello").len(), 64);
    }
}
