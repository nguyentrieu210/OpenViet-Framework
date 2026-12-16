//! Server-side identity verification (Production OIDC RS256 JWKS & Development HS256 JWT).
//! Never accept tenant or role claims from untrusted JSON bodies or arbitrary headers.
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Utc;
use hmac::{Hmac, Mac};
use rsa::{
    pkcs1v15::{Signature as RsaSignature, VerifyingKey},
    signature::Verifier,
    BigUint, RsaPublicKey,
};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::{
    collections::{BTreeSet, HashMap},
    sync::Arc,
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tokio::sync::RwLock;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

pub const MIN_SECRET_BYTES: usize = 32;
pub const DEFAULT_ISSUER: &str = "openviet-framework";
pub const DEFAULT_AUDIENCE: &str = "ovf-api";
const CLOCK_SKEW_SECS: i64 = 30;
const JWKS_TTL: Duration = Duration::from_secs(300);
const JWKS_MIN_REFRESH_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Viewer,
    Editor,
    Approver,
    Admin,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Viewer => "viewer",
            Self::Editor => "editor",
            Self::Approver => "approver",
            Self::Admin => "admin",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "viewer" => Some(Self::Viewer),
            "editor" => Some(Self::Editor),
            "approver" => Some(Self::Approver),
            "admin" => Some(Self::Admin),
            _ => None,
        }
    }
}

/// Verified actor claims constructed strictly by a `TokenVerifier` or trusted adapter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Principal {
    tenant_id: Uuid,
    user_id: String,
    roles: BTreeSet<Role>,
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    business_roles: BTreeSet<String>,
    user_type: String,
    #[serde(skip)]
    record_scopes: Vec<crate::platform::RecordScope>,
    #[serde(skip)]
    shared_read_document_ids: BTreeSet<Uuid>,
    #[serde(skip)]
    pub(crate) approval_rules: Vec<crate::approval::ApprovalRule>,
}

impl Principal {
    pub fn from_verified(
        tenant_id: Uuid,
        user_id: String,
        roles: impl IntoIterator<Item = Role>,
    ) -> Result<Self> {
        let trimmed = user_id.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 200 {
            return Err(EngineError::Unauthorized("invalid subject claim".into()));
        }
        let roles: BTreeSet<Role> = roles.into_iter().collect();
        if roles.is_empty() {
            return Err(EngineError::Unauthorized(
                "at least one valid role is required".into(),
            ));
        }
        Ok(Self {
            tenant_id,
            user_id: trimmed.to_string(),
            roles,
            business_roles: BTreeSet::new(),
            user_type: "system".into(),
            record_scopes: Vec::new(),
            shared_read_document_ids: BTreeSet::new(),
            approval_rules: Vec::new(),
        })
    }

    pub fn tenant_id(&self) -> Uuid {
        self.tenant_id
    }

    /// Apply a trusted product storage partition after authenticating the organization.
    /// Preserve user restrictions. Never carry document shares into another partition.
    pub fn in_document_space(mut self, storage: Uuid, ceiling: Option<Role>) -> Result<Self> {
        if !self.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        if storage != self.tenant_id {
            self.shared_read_document_ids.clear();
            self.tenant_id = storage;
        }
        if let Some(role) = ceiling {
            self.roles.retain(|r| *r == Role::Viewer || *r == role);
            // Keep directory roles for payroll gates, field masks and operation rules.
            if self.roles.is_empty() {
                self.roles.insert(Role::Viewer);
            }
        }
        Ok(self)
    }

    pub fn user_id(&self) -> &str {
        &self.user_id
    }

    pub fn role_names(&self) -> Vec<&str> {
        self.roles
            .iter()
            .map(|r| r.as_str())
            .chain(self.business_roles.iter().map(String::as_str))
            .collect()
    }

    pub fn capability_role_names(&self) -> Vec<&'static str> {
        self.roles.iter().map(|r| r.as_str()).collect()
    }

    /// An embedding service may add restrictions but cannot erase directory restrictions.
    pub fn with_product_rules(mut self, scopes: Vec<crate::platform::RecordScope>, rules: Vec<crate::approval::ApprovalRule>) -> Self {
        self.record_scopes.extend(scopes);
        self.approval_rules = rules;
        self
    }

    pub fn record_scopes(&self) -> &[crate::platform::RecordScope] {
        &self.record_scopes
    }
    pub fn shared_read_document_ids(&self) -> &BTreeSet<Uuid> {
        &self.shared_read_document_ids
    }
    pub fn check_record_scopes(
        &self,
        app: &str,
        doctype: &str,
        data: &serde_json::Value,
    ) -> Result<()> {
        for scope in self
            .record_scopes
            .iter()
            .filter(|s| s.app == app && s.doctype == doctype)
        {
            let value = data
                .get(&scope.field)
                .and_then(serde_json::Value::as_str)
                .ok_or(EngineError::Denied)?;
            if !scope.allowed_values.iter().any(|allowed| allowed == value) {
                return Err(EngineError::Denied);
            }
        }
        Ok(())
    }
    pub(crate) fn with_record_security(
        mut self,
        scopes: Vec<crate::platform::RecordScope>,
        shares: BTreeSet<Uuid>,
    ) -> Self {
        self.record_scopes = scopes;
        self.shared_read_document_ids = shares;
        self
    }

    pub fn can_access_workbench(&self) -> bool {
        self.user_type == "system"
    }
    pub fn user_type(&self) -> &str {
        &self.user_type
    }

    pub(crate) fn with_directory(mut self, names: BTreeSet<String>, user_type: String) -> Self {
        self.business_roles = names;
        self.user_type = user_type;
        self
    }

    fn identity_candidate(tenant_id: Uuid, user_id: String) -> Self {
        Self {
            tenant_id,
            user_id,
            roles: BTreeSet::new(),
            business_roles: BTreeSet::new(),
            user_type: "system".into(),
            record_scopes: Vec::new(),
            shared_read_document_ids: BTreeSet::new(),
            approval_rules: Vec::new(),
        }
    }
}

include!("auth_identity.rs");
include!("auth_userinfo.rs");
#[cfg(test)]
#[path = "auth_userinfo_tests.rs"]
mod userinfo_tests;

#[async_trait]
pub trait TokenVerifier: Send + Sync {
    /// Production verifiers bind existing organization sessions to the configured issuer.
    fn expected_issuer(&self) -> Option<&str> {
        None
    }
    async fn verify_bearer(&self, token: &str) -> Result<Principal>;
    /// Verifies the same access-token signature/issuer/audience/time constraints,
    /// while permitting a verified identity that has not joined a tenant yet.
    async fn verify_identity(&self, token: &str) -> Result<VerifiedIdentity>;
    /// Profile enrichment is opt-in for identity UI/invitations, never the data path.
    async fn verify_identity_profile(&self, token: &str) -> Result<VerifiedIdentity> {
        self.verify_identity(token).await
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct JwtHeader {
    alg: String,
    #[serde(default)]
    typ: Option<String>,
    #[serde(default)]
    kid: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum AudienceClaim {
    Single(String),
    Many(Vec<String>),
}

impl AudienceClaim {
    fn contains(&self, expected: &str) -> bool {
        match self {
            Self::Single(s) => s == expected,
            Self::Many(list) => list.iter().any(|s| s == expected),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct JwtClaims {
    iss: String,
    aud: AudienceClaim,
    sub: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    email_verified: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tenant_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    custom: Option<CustomIdentityClaims>,
    #[serde(default, rename = "typ", skip_serializing_if = "Option::is_none")]
    token_type: Option<String>,
    #[serde(default)]
    roles: Vec<String>,
    /// Rauthy and many OIDC providers emit role memberships under `groups`.
    #[serde(default)]
    groups: Vec<String>,
    #[serde(default)]
    iat: Option<i64>,
    #[serde(default)]
    nbf: Option<i64>,
    exp: i64,
}

/// Rauthy maps administrator-managed custom attributes under `custom`.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct CustomIdentityClaims {
    #[serde(default)]
    tenant_id: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ClaimMode {
    Development,
    Oidc,
}

fn validate_claims(
    claims: JwtClaims,
    expected_issuer: &str,
    expected_audience: &str,
    mode: ClaimMode,
) -> Result<Principal> {
    if claims.iss != expected_issuer || !claims.aud.contains(expected_audience) {
        return Err(EngineError::Unauthorized(
            "JWT issuer or audience mismatch".into(),
        ));
    }
    let now = Utc::now().timestamp();
    if claims.exp.saturating_add(CLOCK_SKEW_SECS) <= now {
        return Err(EngineError::Unauthorized("JWT expired".into()));
    }
    if let Some(nbf) = claims.nbf {
        if nbf.saturating_sub(CLOCK_SKEW_SECS) > now {
            return Err(EngineError::Unauthorized("JWT not yet valid".into()));
        }
    }
    let subject = claims.sub.trim();
    if subject.is_empty() || subject.chars().count() > 200 {
        return Err(EngineError::Unauthorized("invalid subject claim".into()));
    }
    // Rauthy labels ID tokens as `Id`. They are never API bearer credentials.
    // Other OIDC providers may omit this nonstandard payload claim.
    if mode == ClaimMode::Oidc
        && claims
            .token_type
            .as_deref()
            .is_some_and(|kind| kind != "Bearer")
    {
        return Err(EngineError::Unauthorized(
            "OIDC access token required".into(),
        ));
    }

    let nested_tenant = if mode == ClaimMode::Oidc {
        claims.custom.and_then(|custom| custom.tenant_id)
    } else {
        None
    };
    let parse_tenant = |value: &str| {
        Uuid::parse_str(value)
            .map_err(|_| EngineError::Unauthorized("invalid tenant_id claim".into()))
    };
    let root_tenant = claims.tenant_id.as_deref().map(parse_tenant).transpose()?;
    let nested_tenant = nested_tenant.as_deref().map(parse_tenant).transpose()?;
    if let (Some(root), Some(nested)) = (root_tenant, nested_tenant) {
        if root != nested {
            return Err(EngineError::Unauthorized(
                "ambiguous tenant_id claims".into(),
            ));
        }
    }
    let tenant_id = root_tenant.or(nested_tenant).ok_or_else(|| {
        if mode == ClaimMode::Oidc {
            EngineError::IdentityAccessPending
        } else {
            EngineError::Unauthorized("missing tenant_id claim".into())
        }
    })?;

    let using_explicit_roles = !claims.roles.is_empty();
    let raw_roles = if using_explicit_roles {
        claims.roles
    } else {
        claims.groups
    };
    let mut parsed_roles = Vec::with_capacity(raw_roles.len());
    for raw_role in &raw_roles {
        if let Some(role) = Role::parse(raw_role) {
            parsed_roles.push(role);
        } else if mode == ClaimMode::Development && using_explicit_roles {
            // Preserve strict dev tokens. OIDC roles may include unrelated IdP roles;
            // none of those grant OpenViet capabilities (including `rauthy_admin`).
            return Err(EngineError::Unauthorized(format!(
                "unknown role: {raw_role}"
            )));
        }
    }
    if mode == ClaimMode::Oidc && parsed_roles.is_empty() {
        return Ok(Principal::identity_candidate(
            tenant_id,
            subject.to_string(),
        ));
    }
    Principal::from_verified(tenant_id, claims.sub, parsed_roles)
}

/// RFC 7519 HS256 JWT verifier backed by a server-side secret (`OVF_AUTH_SECRET`).
/// Intended for local development and automated tests; production uses `OidcJwksVerifier`.
#[derive(Clone)]
pub struct Hs256JwtVerifier {
    secret: Vec<u8>,
    issuer: String,
    audience: String,
}

impl Hs256JwtVerifier {
    pub fn new(
        secret: impl Into<Vec<u8>>,
        issuer: impl Into<String>,
        audience: impl Into<String>,
    ) -> Result<Self> {
        let secret = secret.into();
        if secret.len() < MIN_SECRET_BYTES {
            return Err(EngineError::Internal(format!(
                "OVF_AUTH_SECRET must be at least {MIN_SECRET_BYTES} bytes"
            )));
        }
        Ok(Self {
            secret,
            issuer: issuer.into(),
            audience: audience.into(),
        })
    }

    /// Issue a signed HS256 JWT for CLI tooling and automated tests. Never expose via unauthenticated HTTP.
    pub fn issue_token(&self, principal: &Principal, ttl_secs: i64) -> Result<String> {
        if ttl_secs <= 0 || ttl_secs > 86_400 * 30 {
            return Err(EngineError::BadRequest(
                "ttl_secs must be between 1 and 2592000".into(),
            ));
        }
        let now = Utc::now().timestamp();
        let header = JwtHeader {
            alg: "HS256".into(),
            typ: Some("JWT".into()),
            kid: None,
        };
        let claims = JwtClaims {
            iss: self.issuer.clone(),
            aud: AudienceClaim::Single(self.audience.clone()),
            sub: principal.user_id().to_string(),
            email: None,
            email_verified: None,
            name: None,
            tenant_id: Some(principal.tenant_id().to_string()),
            custom: None,
            token_type: None,
            roles: principal
                .role_names()
                .into_iter()
                .map(str::to_string)
                .collect(),
            groups: Vec::new(),
            iat: Some(now),
            nbf: None,
            exp: now + ttl_secs,
        };
        let encoded_header = URL_SAFE_NO_PAD
            .encode(serde_json::to_vec(&header).map_err(|e| EngineError::Internal(e.to_string()))?);
        let encoded_claims = URL_SAFE_NO_PAD
            .encode(serde_json::to_vec(&claims).map_err(|e| EngineError::Internal(e.to_string()))?);
        let signing_input = format!("{encoded_header}.{encoded_claims}");
        let signature = self.sign(signing_input.as_bytes())?;
        let encoded_sig = URL_SAFE_NO_PAD.encode(signature);
        Ok(format!("{signing_input}.{encoded_sig}"))
    }

    fn sign(&self, input: &[u8]) -> Result<[u8; 32]> {
        let mut mac = HmacSha256::new_from_slice(&self.secret)
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        mac.update(input);
        let result = mac.finalize().into_bytes();
        let mut out = [0u8; 32];
        out.copy_from_slice(&result);
        Ok(out)
    }
}

impl Hs256JwtVerifier {
    async fn verified_claims(&self, token: &str) -> Result<JwtClaims> {
        let mut parts = token.split('.');
        let (Some(header_b64), Some(claims_b64), Some(sig_b64), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(EngineError::Unauthorized("malformed JWT".into()));
        };

        let header_bytes = URL_SAFE_NO_PAD
            .decode(header_b64)
            .map_err(|_| EngineError::Unauthorized("invalid JWT header encoding".into()))?;
        let header: JwtHeader = serde_json::from_slice(&header_bytes)
            .map_err(|_| EngineError::Unauthorized("invalid JWT header".into()))?;
        if header.alg != "HS256" {
            return Err(EngineError::Unauthorized(
                "unsupported JWT algorithm".into(),
            ));
        }

        let provided_sig = URL_SAFE_NO_PAD
            .decode(sig_b64)
            .map_err(|_| EngineError::Unauthorized("invalid JWT signature encoding".into()))?;
        let signing_input = format!("{header_b64}.{claims_b64}");
        let expected_sig = self.sign(signing_input.as_bytes())?;
        if provided_sig.len() != expected_sig.len()
            || !bool::from(provided_sig.as_slice().ct_eq(&expected_sig))
        {
            return Err(EngineError::Unauthorized("invalid JWT signature".into()));
        }

        let claims_bytes = URL_SAFE_NO_PAD
            .decode(claims_b64)
            .map_err(|_| EngineError::Unauthorized("invalid JWT claims encoding".into()))?;
        let claims: JwtClaims = serde_json::from_slice(&claims_bytes)
            .map_err(|_| EngineError::Unauthorized("invalid JWT claims".into()))?;

        Ok(claims)
    }
}

#[async_trait]
impl TokenVerifier for Hs256JwtVerifier {
    fn expected_issuer(&self) -> Option<&str> {
        Some(&self.issuer)
    }
    async fn verify_bearer(&self, token: &str) -> Result<Principal> {
        validate_claims(
            self.verified_claims(token).await?,
            &self.issuer,
            &self.audience,
            ClaimMode::Development,
        )
    }
    async fn verify_identity(&self, token: &str) -> Result<VerifiedIdentity> {
        validate_identity_claims(
            self.verified_claims(token).await?,
            &self.issuer,
            &self.audience,
            ClaimMode::Development,
        )
    }
}

#[derive(Debug, Deserialize)]
struct JwkSet {
    keys: Vec<JwkEntry>,
}

#[derive(Debug, Deserialize)]
struct JwkEntry {
    kty: String,
    #[serde(default)]
    kid: Option<String>,
    #[serde(rename = "use", default)]
    key_use: Option<String>,
    #[serde(default)]
    n: Option<String>,
    #[serde(default)]
    e: Option<String>,
}

struct CachedJwks {
    by_kid: HashMap<String, VerifyingKey<Sha256>>,
    unlabeled: Vec<VerifyingKey<Sha256>>,
    fetched_at: Option<Instant>,
}

fn parse_jwks(raw_json: &str) -> Result<CachedJwks> {
    let set: JwkSet = serde_json::from_str(raw_json)
        .map_err(|e| EngineError::Internal(format!("invalid JWKS JSON: {e}")))?;
    let mut by_kid = HashMap::new();
    let mut unlabeled = Vec::new();

    for key in set.keys {
        if key.kty != "RSA" {
            continue;
        }
        if let Some(ref u) = key.key_use {
            if u != "sig" {
                continue;
            }
        }
        let (Some(n_b64), Some(e_b64)) = (key.n.as_deref(), key.e.as_deref()) else {
            continue;
        };
        let Ok(n_bytes) = URL_SAFE_NO_PAD.decode(n_b64) else {
            continue;
        };
        let Ok(e_bytes) = URL_SAFE_NO_PAD.decode(e_b64) else {
            continue;
        };
        let Ok(pub_key) = RsaPublicKey::new(
            BigUint::from_bytes_be(&n_bytes),
            BigUint::from_bytes_be(&e_bytes),
        ) else {
            continue;
        };
        let verifying = VerifyingKey::<Sha256>::new(pub_key);
        match key.kid {
            Some(kid) if !kid.is_empty() => {
                by_kid.insert(kid, verifying);
            }
            _ => unlabeled.push(verifying),
        }
    }

    Ok(CachedJwks {
        by_kid,
        unlabeled,
        fetched_at: Some(Instant::now()),
    })
}

/// Production OIDC RS256 JWKS verifier (Rauthy / standard OIDC providers).
/// Caches RSA public keys with TTL and rate-limits refreshes on unknown `kid`.
#[derive(Clone)]
pub struct OidcJwksVerifier {
    jwks_url: Option<String>,
    userinfo_url: Option<String>,
    issuer: String,
    audience: String,
    client: reqwest::Client,
    cache: Arc<RwLock<CachedJwks>>,
}

impl OidcJwksVerifier {
    pub fn new(
        jwks_url: impl Into<String>,
        issuer: impl Into<String>,
        audience: impl Into<String>,
    ) -> Result<Self> {
        let jwks_url = jwks_url.into();
        if !jwks_url.starts_with("https://")
            && !jwks_url.starts_with("http://127.0.0.1")
            && !jwks_url.starts_with("http://localhost")
        {
            return Err(EngineError::Internal(
                "OVF_OIDC_JWKS_URL must use https:// (or loopback http:// for local dev)".into(),
            ));
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(Self {
            jwks_url: Some(jwks_url),
            userinfo_url: None,
            issuer: issuer.into(),
            audience: audience.into(),
            client,
            cache: Arc::new(RwLock::new(CachedJwks {
                by_kid: HashMap::new(),
                unlabeled: Vec::new(),
                fetched_at: None,
            })),
        })
    }

    /// Construct a verifier from a static JWKS document (deterministic testing or air-gapped setup).
    pub fn from_jwks_json(
        jwks_json: &str,
        issuer: impl Into<String>,
        audience: impl Into<String>,
    ) -> Result<Self> {
        let parsed = parse_jwks(jwks_json)?;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(Self {
            jwks_url: None,
            userinfo_url: None,
            issuer: issuer.into(),
            audience: audience.into(),
            client,
            cache: Arc::new(RwLock::new(parsed)),
        })
    }

    async fn refresh_if_allowed(&self, force: bool) -> Result<()> {
        let Some(ref url) = self.jwks_url else {
            return Ok(());
        };
        {
            let guard = self.cache.read().await;
            if let Some(ts) = guard.fetched_at {
                let elapsed = ts.elapsed();
                if !force && elapsed < JWKS_TTL {
                    return Ok(());
                }
                if force && elapsed < JWKS_MIN_REFRESH_INTERVAL {
                    return Ok(());
                }
            }
        }
        let resp = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|e| EngineError::Unauthorized(format!("JWKS fetch failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(EngineError::Unauthorized(format!(
                "JWKS endpoint returned HTTP {}",
                resp.status()
            )));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| EngineError::Unauthorized(format!("JWKS read failed: {e}")))?;
        let parsed = parse_jwks(&body)?;
        let mut guard = self.cache.write().await;
        *guard = parsed;
        Ok(())
    }

    async fn resolve_keys(&self, kid: Option<&str>) -> Result<Vec<VerifyingKey<Sha256>>> {
        self.refresh_if_allowed(false).await?;
        let lookup = |guard: &CachedJwks| -> Vec<VerifyingKey<Sha256>> {
            if let Some(k) = kid {
                if let Some(key) = guard.by_kid.get(k) {
                    return vec![key.clone()];
                }
                return Vec::new();
            }
            guard
                .unlabeled
                .iter()
                .chain(guard.by_kid.values())
                .cloned()
                .collect()
        };

        {
            let guard = self.cache.read().await;
            let keys = lookup(&guard);
            if !keys.is_empty() {
                return Ok(keys);
            }
        }

        // Cache miss on kid: try rate-limited JWKS refresh once (handles key rotation safely).
        self.refresh_if_allowed(true).await?;
        let guard = self.cache.read().await;
        Ok(lookup(&guard))
    }
}

impl OidcJwksVerifier {
    async fn verified_claims(&self, token: &str) -> Result<JwtClaims> {
        let mut parts = token.split('.');
        let (Some(header_b64), Some(claims_b64), Some(sig_b64), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(EngineError::Unauthorized("malformed JWT".into()));
        };

        let header_bytes = URL_SAFE_NO_PAD
            .decode(header_b64)
            .map_err(|_| EngineError::Unauthorized("invalid JWT header encoding".into()))?;
        let header: JwtHeader = serde_json::from_slice(&header_bytes)
            .map_err(|_| EngineError::Unauthorized("invalid JWT header".into()))?;
        if header.alg != "RS256" {
            return Err(EngineError::Unauthorized(
                "OIDC verifier requires RS256 algorithm".into(),
            ));
        }

        let sig_bytes = URL_SAFE_NO_PAD
            .decode(sig_b64)
            .map_err(|_| EngineError::Unauthorized("invalid JWT signature encoding".into()))?;
        let signature = RsaSignature::try_from(sig_bytes.as_slice())
            .map_err(|_| EngineError::Unauthorized("invalid RS256 signature bytes".into()))?;
        let signing_input = format!("{header_b64}.{claims_b64}");

        let keys = self.resolve_keys(header.kid.as_deref()).await?;
        if keys.is_empty() {
            return Err(EngineError::Unauthorized(
                "unknown signing key (kid)".into(),
            ));
        }
        let verified = keys
            .iter()
            .any(|k| k.verify(signing_input.as_bytes(), &signature).is_ok());
        if !verified {
            return Err(EngineError::Unauthorized("invalid RS256 signature".into()));
        }

        let claims_bytes = URL_SAFE_NO_PAD
            .decode(claims_b64)
            .map_err(|_| EngineError::Unauthorized("invalid JWT claims encoding".into()))?;
        let claims: JwtClaims = serde_json::from_slice(&claims_bytes)
            .map_err(|_| EngineError::Unauthorized("invalid JWT claims".into()))?;

        Ok(claims)
    }
}

#[async_trait]
impl TokenVerifier for OidcJwksVerifier {
    fn expected_issuer(&self) -> Option<&str> {
        Some(&self.issuer)
    }
    async fn verify_bearer(&self, token: &str) -> Result<Principal> {
        validate_claims(
            self.verified_claims(token).await?,
            &self.issuer,
            &self.audience,
            ClaimMode::Oidc,
        )
    }
    async fn verify_identity(&self, token: &str) -> Result<VerifiedIdentity> {
        validate_identity_claims(
            self.verified_claims(token).await?,
            &self.issuer,
            &self.audience,
            ClaimMode::Oidc,
        )
    }
    async fn verify_identity_profile(&self, token: &str) -> Result<VerifiedIdentity> {
        let identity = self.verify_identity(token).await?;
        self.load_userinfo(identity, token).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::rngs::OsRng;
    use rsa::{
        pkcs1v15::SigningKey,
        signature::{SignatureEncoding, Signer},
        traits::PublicKeyParts,
        RsaPrivateKey,
    };
    use serde_json::json;

    const TEST_SECRET: &[u8] = b"0123456789abcdef0123456789abcdef";

    #[test]
    fn document_partition_limits_roles_and_drops_external_shares() {
        let tenant = Uuid::new_v4();
        let child = Uuid::new_v4();
        let actor = Principal::from_verified(tenant, "alice".into(), [Role::Editor, Role::Approver])
            .unwrap()
            .with_record_security(vec![], BTreeSet::from([Uuid::new_v4()]));
        let editor = actor.clone().in_document_space(child, Some(Role::Editor)).unwrap();
        assert_eq!(editor.tenant_id(), child);
        assert_eq!(editor.capability_role_names(), ["editor"]);
        assert!(editor.shared_read_document_ids().is_empty());
        let reader = editor.in_document_space(child, Some(Role::Approver)).unwrap();
        assert_eq!(reader.capability_role_names(), ["viewer"]);
        assert_eq!(actor.tenant_id(), tenant);
        assert_eq!(actor.shared_read_document_ids().len(), 1);
    }

    #[tokio::test]
    async fn issue_and_verify_valid_hs256_jwt() {
        let verifier =
            Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let tenant = Uuid::new_v4();
        let principal = Principal::from_verified(tenant, "alice".into(), [Role::Editor]).unwrap();
        let token = verifier.issue_token(&principal, 300).unwrap();
        let verified = verifier.verify_bearer(&token).await.unwrap();
        assert_eq!(verified, principal);
    }

    #[tokio::test]
    async fn reject_tampered_secret_or_short_secret() {
        assert!(Hs256JwtVerifier::new(b"too-short", DEFAULT_ISSUER, DEFAULT_AUDIENCE).is_err());

        let verifier =
            Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let other = Hs256JwtVerifier::new(
            b"fedcba9876543210fedcba9876543210",
            DEFAULT_ISSUER,
            DEFAULT_AUDIENCE,
        )
        .unwrap();
        let principal =
            Principal::from_verified(Uuid::new_v4(), "alice".into(), [Role::Admin]).unwrap();
        let token = verifier.issue_token(&principal, 300).unwrap();

        assert!(other.verify_bearer(&token).await.is_err());

        let mut tampered = token.clone();
        tampered.push('x');
        assert!(verifier.verify_bearer(&tampered).await.is_err());
    }

    #[tokio::test]
    async fn verify_oidc_rs256_jwks_and_reject_alg_confusion_and_tampering() {
        let private_key = RsaPrivateKey::new(&mut OsRng, 2048).unwrap();
        let public_key = RsaPublicKey::from(&private_key);
        let jwks = json!({
            "keys": [{
                "kty": "RSA",
                "kid": "rauthy-2026-01",
                "use": "sig",
                "alg": "RS256",
                "n": URL_SAFE_NO_PAD.encode(public_key.n().to_bytes_be()),
                "e": URL_SAFE_NO_PAD.encode(public_key.e().to_bytes_be())
            }]
        })
        .to_string();

        let verifier =
            OidcJwksVerifier::from_jwks_json(&jwks, "https://auth.example.test", "ovf-api")
                .unwrap();

        let tenant = Uuid::new_v4();
        let now = Utc::now().timestamp();
        let header = URL_SAFE_NO_PAD.encode(
            serde_json::to_vec(&json!({"alg": "RS256", "typ": "JWT", "kid": "rauthy-2026-01"}))
                .unwrap(),
        );
        // Rauthy-style token using array `aud` and `groups` claim
        let claims = URL_SAFE_NO_PAD.encode(
            serde_json::to_vec(&json!({
                "iss": "https://auth.example.test",
                "aud": ["ovf-api", "account"],
                "sub": "rauthy-user-42",
                "tenant_id": tenant.to_string(),
                "groups": ["approver", "unrelated-group"],
                "iat": now,
                "exp": now + 600
            }))
            .unwrap(),
        );
        let signing_input = format!("{header}.{claims}");
        let signing_key = SigningKey::<Sha256>::new(private_key);
        let sig = signing_key.sign(signing_input.as_bytes());
        let jwt = format!("{signing_input}.{}", URL_SAFE_NO_PAD.encode(sig.to_bytes()));

        let principal = verifier.verify_bearer(&jwt).await.unwrap();
        assert_eq!(principal.tenant_id(), tenant);
        assert_eq!(principal.user_id(), "rauthy-user-42");
        assert_eq!(principal.role_names(), vec!["approver"]);

        // Reject algorithm confusion (HS256 token presented to OIDC verifier)
        let hs =
            Hs256JwtVerifier::new(TEST_SECRET, "https://auth.example.test", "ovf-api").unwrap();
        let hs_token = hs.issue_token(&principal, 300).unwrap();
        assert!(verifier.verify_bearer(&hs_token).await.is_err());

        // Reject tampered payload
        let mut parts: Vec<&str> = jwt.split('.').collect();
        let forged_claims = URL_SAFE_NO_PAD.encode(
            serde_json::to_vec(&json!({
                "iss": "https://auth.example.test",
                "aud": "ovf-api",
                "sub": "rauthy-user-42",
                "tenant_id": tenant.to_string(),
                "roles": ["admin"],
                "exp": now + 600
            }))
            .unwrap(),
        );
        parts[1] = &forged_claims;
        assert!(verifier.verify_bearer(&parts.join(".")).await.is_err());
    }

    #[tokio::test]
    async fn oidc_custom_tenant_and_pending_access_preserve_security_boundaries() {
        let private_key = RsaPrivateKey::new(&mut OsRng, 2048).unwrap();
        let public_key = RsaPublicKey::from(&private_key);
        let jwks = json!({"keys": [{
            "kty": "RSA", "kid": "identity-test", "use": "sig", "alg": "RS256",
            "n": URL_SAFE_NO_PAD.encode(public_key.n().to_bytes_be()),
            "e": URL_SAFE_NO_PAD.encode(public_key.e().to_bytes_be())
        }]})
        .to_string();
        let verifier =
            OidcJwksVerifier::from_jwks_json(&jwks, "https://id.example.test/auth/v1", "ovf-api")
                .unwrap();
        let key = SigningKey::<Sha256>::new(private_key);
        let header = URL_SAFE_NO_PAD
            .encode(serde_json::to_vec(&json!({"alg": "RS256", "kid": "identity-test"})).unwrap());
        let sign = |claims: &serde_json::Value| {
            let body = URL_SAFE_NO_PAD.encode(serde_json::to_vec(claims).unwrap());
            let input = format!("{header}.{body}");
            let signature = key.sign(input.as_bytes());
            format!("{input}.{}", URL_SAFE_NO_PAD.encode(signature.to_bytes()))
        };
        let tenant = Uuid::new_v4();
        let now = Utc::now().timestamp();
        let claims = json!({
            "iss": "https://id.example.test/auth/v1", "aud": "ovf-api", "sub": "new-user",
            "typ": "Bearer", "exp": now + 300,
            "custom": {"tenant_id": tenant.to_string()},
            "roles": ["editor", "rauthy_admin", "unrelated-role"]
        });
        let principal = verifier.verify_bearer(&sign(&claims)).await.unwrap();
        assert_eq!(principal.tenant_id(), tenant);
        assert_eq!(principal.role_names(), vec!["editor"]);

        let mut identical = claims.clone();
        identical["tenant_id"] = json!(tenant.to_string());
        assert_eq!(
            verifier.verify_bearer(&sign(&identical)).await.unwrap(),
            principal
        );

        let mut no_tenant = claims.clone();
        no_tenant.as_object_mut().unwrap().remove("custom");
        let mut verified_email = no_tenant.clone();
        verified_email["email"] = json!("verified@example.test");
        verified_email["email_verified"] = json!(true);
        let identity = verifier
            .verify_identity(&sign(&verified_email))
            .await
            .unwrap();
        assert!(identity.legacy_principal().is_none());
        assert!(identity.email_verified());
        assert_eq!(identity.subject(), "new-user");
        assert_eq!(identity.email(), Some("verified@example.test"));
        verified_email["email_verified"] = json!("true");
        assert!(verifier
            .verify_identity(&sign(&verified_email))
            .await
            .is_err());
        verified_email["email_verified"] = json!(false);
        assert!(!verifier
            .verify_identity(&sign(&verified_email))
            .await
            .unwrap()
            .email_verified());
        verified_email["typ"] = json!("Id");
        assert!(verifier
            .verify_identity(&sign(&verified_email))
            .await
            .is_err());
        verified_email["typ"] = json!("Bearer");
        verified_email["aud"] = json!("another-client");
        assert!(verifier
            .verify_identity(&sign(&verified_email))
            .await
            .is_err());
        let mut no_roles = claims.clone();
        no_roles["roles"] = json!(["rauthy_admin"]);
        // An explicit unrelated role must not fall back to a more privileged group.
        no_roles["groups"] = json!(["admin"]);
        let mut empty_roles = claims.clone();
        empty_roles["roles"] = json!([]);
        for pending in [&no_tenant] {
            assert!(matches!(
                verifier.verify_bearer(&sign(pending)).await,
                Err(EngineError::IdentityAccessPending)
            ));
        }

        for candidate in [&no_roles, &empty_roles] {
            let candidate = verifier.verify_bearer(&sign(candidate)).await.unwrap();
            assert!(candidate.capability_role_names().is_empty());
            assert!(!candidate.role_names().contains(&"admin"));
        }
        let mut groups_only = claims.clone();
        groups_only.as_object_mut().unwrap().remove("roles");
        groups_only["groups"] = json!(["viewer", "rauthy_admin"]);
        assert_eq!(
            verifier
                .verify_bearer(&sign(&groups_only))
                .await
                .unwrap()
                .role_names(),
            vec!["viewer"]
        );

        let mut invalids = Vec::new();
        for (field, value) in [
            ("tenant_id", json!(Uuid::new_v4().to_string())),
            ("tenant_id", json!("not-a-uuid")),
            ("iss", json!("https://untrusted.example.test")),
            ("aud", json!("another-app")),
            ("exp", json!(now - 60)),
            ("nbf", json!(now + 60)),
            ("sub", json!("  ")),
            ("typ", json!("Id")),
        ] {
            let mut invalid = claims.clone();
            invalid[field] = value;
            invalids.push(invalid);
        }
        // Missing workspace claims must never hide invalid issuer, expiry, or subject.
        for (field, value) in [
            ("iss", json!("https://untrusted.example.test")),
            ("aud", json!("another-app")),
            ("exp", json!(now - 60)),
            ("sub", json!("")),
        ] {
            let mut invalid = no_tenant.clone();
            invalid[field] = value;
            invalids.push(invalid);
        }
        for invalid in invalids {
            assert!(
                matches!(
                    verifier.verify_bearer(&sign(&invalid)).await,
                    Err(EngineError::Unauthorized(_))
                ),
                "{invalid}"
            );
        }
        // No verified signature => no access-pending response.
        let signed = sign(&claims);
        let mut parts: Vec<_> = signed.split('.').collect();
        let forged = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&no_tenant).unwrap());
        parts[1] = &forged;
        assert!(matches!(
            verifier.verify_bearer(&parts.join(".")).await,
            Err(EngineError::Unauthorized(_))
        ));
    }

    #[test]
    fn development_claims_stay_strict_and_do_not_use_custom_tenant() {
        let base = json!({
            "iss": DEFAULT_ISSUER, "aud": DEFAULT_AUDIENCE, "sub": "dev-user",
            "exp": Utc::now().timestamp() + 300,
            "tenant_id": Uuid::new_v4().to_string(), "roles": ["editor", "typo"]
        });
        let verify = |value| {
            validate_claims(
                serde_json::from_value(value).unwrap(),
                DEFAULT_ISSUER,
                DEFAULT_AUDIENCE,
                ClaimMode::Development,
            )
        };
        assert!(matches!(
            verify(base.clone()),
            Err(EngineError::Unauthorized(_))
        ));
        let mut nested = base;
        nested["custom"] = json!({"tenant_id": nested["tenant_id"]});
        nested["roles"] = json!(["admin"]);
        nested.as_object_mut().unwrap().remove("tenant_id");
        assert!(matches!(verify(nested), Err(EngineError::Unauthorized(_))));
    }
}
