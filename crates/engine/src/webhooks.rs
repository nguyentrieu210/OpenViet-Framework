//! HMAC-SHA256 signed webhook delivery and SSRF-hardened URL validation (SPEC 008).
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use hmac::{Hmac, Mac};
use reqwest::{redirect::Policy, Client};
use sha2::Sha256;
use std::time::Duration;
use tokio::sync::RwLock;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

pub fn validate_webhook_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.len() < 8 || trimmed.len() > 1000 {
        return Err(EngineError::BadRequest(
            "webhook target_url must be 8..=1000 characters".into(),
        ));
    }
    if trimmed.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return Err(EngineError::BadRequest(
            "webhook target_url must not contain whitespace or control characters".into(),
        ));
    }
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .ok_or_else(|| {
            EngineError::BadRequest("webhook target_url must use http:// or https://".into())
        })?;
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(EngineError::BadRequest(
            "webhook target_url authority is invalid or contains embedded credentials".into(),
        ));
    }
    let host_lower = authority
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if host_lower.is_empty()
        || host_lower == "169.254.169.254"
        || host_lower.starts_with("169.254.")
        || host_lower == "metadata.google.internal"
        || host_lower == "metadata"
        || host_lower.starts_with("[fe80:")
        || host_lower == "0.0.0.0"
    {
        return Err(EngineError::BadRequest(
            "webhook target_url host is forbidden".into(),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn sign_webhook_payload(secret: &str, body: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts arbitrary key length");
    mac.update(body);
    let bytes = mac.finalize().into_bytes();
    let mut out = String::with_capacity(7 + 64);
    out.push_str("sha256=");
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

#[async_trait]
pub trait WebhookSender: Send + Sync {
    async fn send(
        &self,
        url: &str,
        signature: &str,
        event_type: &str,
        event_id: Uuid,
        body: Vec<u8>,
    ) -> std::result::Result<u16, String>;
}

pub struct HttpWebhookSender {
    client: Client,
}

impl HttpWebhookSender {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(Policy::none())
            .build()
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(Self { client })
    }
}

#[async_trait]
impl WebhookSender for HttpWebhookSender {
    async fn send(
        &self,
        url: &str,
        signature: &str,
        event_type: &str,
        event_id: Uuid,
        body: Vec<u8>,
    ) -> std::result::Result<u16, String> {
        let resp = self
            .client
            .post(url)
            .header("content-type", "application/json")
            .header("x-ovf-signature", signature)
            .header("x-ovf-event", event_type)
            .header("x-ovf-delivery", event_id.to_string())
            .body(body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        if (200..300).contains(&status) {
            Ok(status)
        } else {
            Err(format!("HTTP {status}"))
        }
    }
}

#[derive(Debug, Clone)]
pub struct RecordedWebhookCall {
    pub url: String,
    pub signature: String,
    pub event_type: String,
    pub event_id: Uuid,
    pub body: Vec<u8>,
}

/// Deterministic in-memory sender for automated tests without external network calls.
#[derive(Default)]
pub struct MockWebhookSender {
    calls: RwLock<Vec<RecordedWebhookCall>>,
}

impl MockWebhookSender {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn calls(&self) -> Vec<RecordedWebhookCall> {
        self.calls.read().await.clone()
    }
}

#[async_trait]
impl WebhookSender for MockWebhookSender {
    async fn send(
        &self,
        url: &str,
        signature: &str,
        event_type: &str,
        event_id: Uuid,
        body: Vec<u8>,
    ) -> std::result::Result<u16, String> {
        self.calls.write().await.push(RecordedWebhookCall {
            url: url.to_string(),
            signature: signature.to_string(),
            event_type: event_type.to_string(),
            event_id,
            body,
        });
        Ok(200)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webhook_url_validation_and_hmac_signing() {
        assert!(validate_webhook_url("https://hooks.example.com/ovf").is_ok());
        assert!(validate_webhook_url("ftp://hooks.example.com/ovf").is_err());
        assert!(validate_webhook_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_webhook_url("http://metadata.google.internal/computeMetadata").is_err());
        assert!(validate_webhook_url("https://user:pass@hooks.example.com/ovf").is_err());

        let sig = sign_webhook_payload("super-secret-key-1234", b"{\"ok\":true}");
        assert!(sig.starts_with("sha256="));
        assert_eq!(sig.len(), 7 + 64);
        assert_eq!(sig, sign_webhook_payload("super-secret-key-1234", b"{\"ok\":true}"));
    }
}
