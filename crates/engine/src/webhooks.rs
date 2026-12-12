//! HMAC-SHA256 signed webhook delivery and SSRF-hardened URL/IP validation (SPEC 008).
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use hmac::{Hmac, Mac};
use reqwest::{redirect::Policy, Client};
use sha2::Sha256;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;
use tokio::sync::RwLock;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

fn is_forbidden_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
        // CGNAT 100.64.0.0/10
        || (o[0] == 100 && (o[1] & 0b1100_0000) == 64)
        // Reserved / benchmarking 198.18.0.0/15
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        // Future use 240.0.0.0/4
        || o[0] >= 240
}

fn is_forbidden_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_forbidden_ipv4(v4);
    }
    let seg = ip.segments();
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        // Unique Local Addresses fc00::/7
        || (seg[0] & 0xfe00) == 0xfc00
        // Link-local unicast fe80::/10
        || (seg[0] & 0xffc0) == 0xfe80
}

pub fn is_forbidden_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_ipv4(v4),
        IpAddr::V6(v6) => is_forbidden_ipv6(v6),
    }
}

fn extract_host_and_port(url: &str) -> Result<(String, u16)> {
    let (default_port, rest) = if let Some(r) = url.strip_prefix("https://") {
        (443u16, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (80u16, r)
    } else {
        return Err(EngineError::BadRequest(
            "webhook target_url must use http:// or https://".into(),
        ));
    };
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(EngineError::BadRequest(
            "webhook target_url authority is invalid or contains embedded credentials".into(),
        ));
    }
    if let Some(bracket_rest) = authority.strip_prefix('[') {
        let Some((ipv6_host, after)) = bracket_rest.split_once(']') else {
            return Err(EngineError::BadRequest(
                "invalid IPv6 host in target_url".into(),
            ));
        };
        let port = if let Some(p) = after.strip_prefix(':') {
            p.parse::<u16>()
                .map_err(|_| EngineError::BadRequest("invalid port in target_url".into()))?
        } else if after.is_empty() {
            default_port
        } else {
            return Err(EngineError::BadRequest(
                "invalid authority in target_url".into(),
            ));
        };
        return Ok((ipv6_host.to_ascii_lowercase(), port));
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (
            h,
            p.parse::<u16>()
                .map_err(|_| EngineError::BadRequest("invalid port in target_url".into()))?,
        ),
        None => (authority, default_port),
    };
    if host.is_empty() {
        return Err(EngineError::BadRequest("missing host in target_url".into()));
    }
    Ok((host.to_ascii_lowercase(), port))
}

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
    let (host, _port) = extract_host_and_port(trimmed)?;
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host == "metadata"
        || host == "metadata.google.internal"
    {
        return Err(EngineError::BadRequest(
            "webhook target_url host is forbidden".into(),
        ));
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_forbidden_ip(ip) {
            return Err(EngineError::BadRequest(
                "webhook target_url IP address is private, loopback, or link-local".into(),
            ));
        }
    }
    Ok(trimmed.to_string())
}

/// Resolves DNS right before outbound delivery and rejects any private/loopback/link-local IP
/// to prevent DNS rebinding and internal network SSRF.
pub async fn verify_resolved_host_public(url: &str) -> std::result::Result<(), String> {
    let (host, port) = extract_host_and_port(url).map_err(|e| e.to_string())?;
    let addrs = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|e| format!("DNS resolution failed for {host}: {e}"))?;
    let mut resolved_any = false;
    for sock in addrs {
        resolved_any = true;
        if is_forbidden_ip(sock.ip()) {
            return Err(format!(
                "SSRF blocked: {host} resolved to forbidden IP {}",
                sock.ip()
            ));
        }
    }
    if !resolved_any {
        return Err(format!("DNS resolution returned no addresses for {host}"));
    }
    Ok(())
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

pub fn verify_webhook_signature(secret: &str, body: &[u8], signature: &str) -> bool {
    let Some(hex) = signature.strip_prefix("sha256=") else {
        return false;
    };
    if hex.len() != 64 || !hex.as_bytes().iter().all(u8::is_ascii_hexdigit) {
        return false;
    }
    let mut tag = [0; 32];
    for (index, byte) in tag.iter_mut().enumerate() {
        let offset = index * 2;
        let Ok(decoded) = u8::from_str_radix(&hex[offset..offset + 2], 16) else {
            return false;
        };
        *byte = decoded;
    }
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts arbitrary key length");
    mac.update(body);
    mac.verify_slice(&tag).is_ok()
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
        validate_webhook_url(url).map_err(|e| e.to_string())?;
        verify_resolved_host_public(url).await?;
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
    fail_next: RwLock<usize>,
}

impl MockWebhookSender {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn set_fail_next(&self, count: usize) {
        *self.fail_next.write().await = count;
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
        let mut fail_guard = self.fail_next.write().await;
        if *fail_guard > 0 {
            *fail_guard -= 1;
            return Err("simulated downstream 503".into());
        }
        Ok(200)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webhook_url_blocks_ssrf_private_loopback_and_ipv6_ranges() {
        assert!(validate_webhook_url("https://hooks.example.com/ovf").is_ok());
        for bad in [
            "ftp://hooks.example.com/ovf",
            "http://localhost:8080/hook",
            "http://api.localhost/hook",
            "http://127.0.0.1:8080/hook",
            "http://10.0.0.5/internal",
            "http://172.16.0.10/internal",
            "http://192.168.1.1/router",
            "http://100.64.0.1/cgnat",
            "http://169.254.169.254/latest/meta-data",
            "http://metadata.google.internal/computeMetadata",
            "http://[::1]:8080/hook",
            "http://[fe80::1]/hook",
            "http://[fd00::1]/hook",
            "http://[::ffff:127.0.0.1]/hook",
            "https://user:pass@hooks.example.com/ovf",
        ] {
            assert!(
                validate_webhook_url(bad).is_err(),
                "expected SSRF rejection for {bad}"
            );
        }

        let sig = sign_webhook_payload("super-secret-key-1234", b"{\"ok\":true}");
        assert!(sig.starts_with("sha256="));
        assert_eq!(sig.len(), 7 + 64);
    }
}
