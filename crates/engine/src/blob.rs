//! Tenant-partitioned blob storage for document attachments (SPEC 003).
//! Supports in-memory storage, local filesystem (`LocalFsBlobStore`), and S3-compatible
//! object storage (`S3BlobStore` with AWS SigV4 signing for MinIO, Cloudflare R2, and AWS S3).
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use reqwest::{redirect::Policy, Client, Method};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;
use tokio::sync::RwLock;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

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
    fn providers(&self, _tenant: Uuid) -> Vec<crate::providers::Provider> {
        vec![crate::providers::Provider::primary("default")]
    }
    fn upload_key(&self, _tenant: Uuid, _app: &str, requested: Option<&str>, base: &str) -> Result<String> {
        if requested.is_some_and(|id| id != "primary") {
            return Err(EngineError::BadRequest("unknown Cloud provider".into()));
        }
        Ok(base.to_owned())
    }
    async fn put(&self, tenant_id: Uuid, key: &str, bytes: Vec<u8>) -> Result<()>;
    async fn get(&self, tenant_id: Uuid, key: &str) -> Result<Vec<u8>>;
    async fn delete(&self, tenant_id: Uuid, key: &str) -> Result<()>;
    async fn list_keys(&self, tenant_id: Uuid) -> Result<Vec<String>>;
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

    async fn list_keys(&self, tenant_id: Uuid) -> Result<Vec<String>> {
        let guard = self.blobs.read().await;
        Ok(guard
            .keys()
            .filter(|(tid, _)| *tid == tenant_id)
            .map(|(_, k)| k.clone())
            .collect())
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

    async fn list_keys(&self, tenant_id: Uuid) -> Result<Vec<String>> {
        let dir = self.root.join(tenant_id.to_string());
        let mut rd = match tokio::fs::read_dir(&dir).await {
            Ok(rd) => rd,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(EngineError::Internal(e.to_string())),
        };
        let mut keys = Vec::new();
        while let Some(entry) = rd
            .next_entry()
            .await
            .map_err(|e| EngineError::Internal(e.to_string()))?
        {
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if name.ends_with(".tmp") || validate_storage_key(&name).is_err() {
                continue;
            }
            keys.push(name);
        }
        Ok(keys)
    }
}

#[derive(Debug, Clone)]
pub struct S3BlobConfig {
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    pub access_key_id: String,
    pub secret_access_key: String,
}

/// S3-compatible path-style object storage adapter signed with AWS Signature Version 4.
/// Compatible with MinIO, Cloudflare R2, Garage, and AWS S3 without external SDK bloat.
pub struct S3BlobStore {
    client: Client,
    endpoint: String,
    host_header: String,
    bucket: String,
    region: String,
    access_key_id: String,
    secret_access_key: String,
}

fn hmac_sha256_bytes(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts arbitrary key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

impl S3BlobStore {
    pub fn new(config: S3BlobConfig) -> Result<Self> {
        let endpoint = config.endpoint.trim().trim_end_matches('/').to_string();
        let rest = endpoint
            .strip_prefix("https://")
            .or_else(|| endpoint.strip_prefix("http://"))
            .ok_or_else(|| {
                EngineError::BadRequest("S3 endpoint must start with http:// or https://".into())
            })?;
        let host_header = rest.split('/').next().unwrap_or("").to_string();
        if host_header.is_empty() {
            return Err(EngineError::BadRequest("invalid S3 endpoint host".into()));
        }
        let bucket = config.bucket.trim().to_string();
        if bucket.is_empty()
            || !bucket
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_'))
        {
            return Err(EngineError::BadRequest("invalid S3 bucket name".into()));
        }
        let region = if config.region.trim().is_empty() {
            "us-east-1".into()
        } else {
            config.region.trim().to_string()
        };
        if config.access_key_id.trim().is_empty() || config.secret_access_key.trim().is_empty() {
            return Err(EngineError::BadRequest(
                "S3 access_key_id and secret_access_key are required".into(),
            ));
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(30))
            .redirect(Policy::none())
            .build()
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(Self {
            client,
            endpoint,
            host_header,
            bucket,
            region,
            access_key_id: config.access_key_id.trim().to_string(),
            secret_access_key: config.secret_access_key.trim().to_string(),
        })
    }

    pub fn canonical_uri(&self, tenant_id: Uuid, key: &str) -> Result<String> {
        validate_storage_key(key)?;
        Ok(format!("/{}/{tenant_id}/{key}", self.bucket))
    }

    pub fn sign_v4_headers(
        &self,
        method: &str,
        canonical_uri: &str,
        payload_hash: &str,
        now: DateTime<Utc>,
    ) -> (String, String) {
        self.sign_v4_headers_with_query(method, canonical_uri, "", payload_hash, now)
    }

    pub fn sign_v4_headers_with_query(
        &self,
        method: &str,
        canonical_uri: &str,
        canonical_query: &str,
        payload_hash: &str,
        now: DateTime<Utc>,
    ) -> (String, String) {
        let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
        let date_stamp = now.format("%Y%m%d").to_string();

        let canonical_headers = format!(
            "host:{}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n",
            self.host_header
        );
        let signed_headers = "host;x-amz-content-sha256;x-amz-date";
        let canonical_request = format!(
            "{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
        );
        let scope = format!("{date_stamp}/{}/s3/aws4_request", self.region);
        let string_to_sign = format!(
            "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
            sha256_hex(canonical_request.as_bytes())
        );

        let k_date = hmac_sha256_bytes(
            format!("AWS4{}", self.secret_access_key).as_bytes(),
            date_stamp.as_bytes(),
        );
        let k_region = hmac_sha256_bytes(&k_date, self.region.as_bytes());
        let k_service = hmac_sha256_bytes(&k_region, b"s3");
        let k_signing = hmac_sha256_bytes(&k_service, b"aws4_request");
        let signature = hex_encode(&hmac_sha256_bytes(&k_signing, string_to_sign.as_bytes()));

        let authorization = format!(
            "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
            self.access_key_id
        );
        (amz_date, authorization)
    }

    async fn send_signed(
        &self,
        method: Method,
        tenant_id: Uuid,
        key: &str,
        body: Vec<u8>,
    ) -> Result<reqwest::Response> {
        let uri = self.canonical_uri(tenant_id, key)?;
        let payload_hash = sha256_hex(&body);
        let (amz_date, auth) =
            self.sign_v4_headers(method.as_str(), &uri, &payload_hash, Utc::now());
        let url = format!("{}{uri}", self.endpoint);
        let req = self
            .client
            .request(method, &url)
            .header("host", &self.host_header)
            .header("x-amz-date", amz_date)
            .header("x-amz-content-sha256", payload_hash)
            .header("authorization", auth)
            .body(body);
        req.send()
            .await
            .map_err(|e| EngineError::Internal(format!("S3 request failed: {e}")))
    }
}

#[async_trait]
impl BlobStore for S3BlobStore {
    async fn put(&self, tenant_id: Uuid, key: &str, bytes: Vec<u8>) -> Result<()> {
        let resp = self.send_signed(Method::PUT, tenant_id, key, bytes).await?;
        if resp.status().is_success() {
            Ok(())
        } else {
            Err(EngineError::Internal(format!(
                "S3 PUT failed with HTTP {}",
                resp.status()
            )))
        }
    }

    async fn get(&self, tenant_id: Uuid, key: &str) -> Result<Vec<u8>> {
        let resp = self
            .send_signed(Method::GET, tenant_id, key, Vec::new())
            .await?;
        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(EngineError::NotFound);
        }
        if !resp.status().is_success() {
            return Err(EngineError::Internal(format!(
                "S3 GET failed with HTTP {}",
                resp.status()
            )));
        }
        resp.bytes()
            .await
            .map(|b| b.to_vec())
            .map_err(|e| EngineError::Internal(format!("S3 body read failed: {e}")))
    }

    async fn delete(&self, tenant_id: Uuid, key: &str) -> Result<()> {
        let resp = self
            .send_signed(Method::DELETE, tenant_id, key, Vec::new())
            .await?;
        if resp.status().is_success() || resp.status() == reqwest::StatusCode::NOT_FOUND {
            Ok(())
        } else {
            Err(EngineError::Internal(format!(
                "S3 DELETE failed with HTTP {}",
                resp.status()
            )))
        }
    }

    async fn list_keys(&self, tenant_id: Uuid) -> Result<Vec<String>> {
        let canonical_uri = format!("/{}", self.bucket);
        let canonical_query = format!("list-type=2&prefix={tenant_id}%2F");
        let payload_hash = sha256_hex(b"");
        let (amz_date, auth) = self.sign_v4_headers_with_query(
            "GET",
            &canonical_uri,
            &canonical_query,
            &payload_hash,
            Utc::now(),
        );
        let url = format!("{}{canonical_uri}?{canonical_query}", self.endpoint);
        let resp = self
            .client
            .get(&url)
            .header("host", &self.host_header)
            .header("x-amz-date", amz_date)
            .header("x-amz-content-sha256", payload_hash)
            .header("authorization", auth)
            .send()
            .await
            .map_err(|e| EngineError::Internal(format!("S3 ListObjectsV2 failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(EngineError::Internal(format!(
                "S3 ListObjectsV2 failed with HTTP {}",
                resp.status()
            )));
        }
        let xml = resp
            .text()
            .await
            .map_err(|e| EngineError::Internal(format!("S3 list body read failed: {e}")))?;
        Ok(extract_s3_list_keys(&xml, tenant_id))
    }
}

pub(crate) fn extract_s3_list_keys(xml: &str, tenant_id: Uuid) -> Vec<String> {
    let prefix = format!("{tenant_id}/");
    let mut keys = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find("<Key>") {
        let after_start = &rest[start + 5..];
        let Some(end) = after_start.find("</Key>") else {
            break;
        };
        let raw_key = &after_start[..end];
        if let Some(stripped) = raw_key.strip_prefix(&prefix) {
            if validate_storage_key(stripped).is_ok() {
                keys.push(stripped.to_string());
            }
        }
        rest = &after_start[end + 6..];
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filename_and_content_type_sanitization() {
        assert_eq!(
            sanitize_filename("invoice-2026.pdf").unwrap(),
            "invoice-2026.pdf"
        );
        assert!(sanitize_filename("../etc/passwd").is_err());
        assert!(sanitize_filename("a/b.txt").is_err());
        assert!(sanitize_filename("a\\b.txt").is_err());
        assert!(sanitize_filename("   ").is_err());

        assert_eq!(
            sanitize_content_type(Some("application/pdf; charset=utf-8")),
            "application/pdf"
        );
        assert_eq!(
            sanitize_content_type(Some("bad header\r\n")),
            "application/octet-stream"
        );
        assert_eq!(sanitize_content_type(None), "application/octet-stream");
        assert_eq!(sha256_hex(b"hello").len(), 64);
    }

    #[test]
    fn s3_sigv4_signing_and_tenant_partitioning() {
        let store = S3BlobStore::new(S3BlobConfig {
            endpoint: "http://minio:9000".into(),
            bucket: "ovf-blobs".into(),
            region: "us-east-1".into(),
            access_key_id: "AKIAEXAMPLE".into(),
            secret_access_key: "SECRETEXAMPLEKEY123456".into(),
        })
        .unwrap();

        let tenant = Uuid::parse_str("11111111-1111-4111-8111-111111111111").unwrap();
        let uri = store.canonical_uri(tenant, "abc_123.bin").unwrap();
        assert_eq!(
            uri,
            "/ovf-blobs/11111111-1111-4111-8111-111111111111/abc_123.bin"
        );
        assert!(store.canonical_uri(tenant, "../escape").is_err());

        let fixed_time = DateTime::parse_from_rfc3339("2026-12-08T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let payload_hash = sha256_hex(b"test-payload");
        let (amz_date, auth) = store.sign_v4_headers("PUT", &uri, &payload_hash, fixed_time);
        assert_eq!(amz_date, "20261208T000000Z");
        assert!(auth.starts_with(
            "AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261208/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        ));
        let sig = auth.rsplit("Signature=").next().unwrap();
        assert_eq!(sig.len(), 64);

        let xml = format!(
            "<ListBucketResult><Contents><Key>{tenant}/file_a.bin</Key></Contents><Contents><Key>other-tenant/file_b.bin</Key></Contents></ListBucketResult>"
        );
        assert_eq!(extract_s3_list_keys(&xml, tenant), vec!["file_a.bin"]);
    }
}
