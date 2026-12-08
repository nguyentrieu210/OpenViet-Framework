//! Server-side identity verification. Never accept tenant or role claims from untrusted JSON bodies.
use crate::error::{EngineError, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::collections::BTreeSet;
use subtle::ConstantTimeEq;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

pub const MIN_SECRET_BYTES: usize = 32;
pub const DEFAULT_ISSUER: &str = "openviet-framework";
pub const DEFAULT_AUDIENCE: &str = "ovf-api";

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
        match raw.trim() {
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
            return Err(EngineError::Unauthorized("at least one valid role is required".into()));
        }
        Ok(Self {
            tenant_id,
            user_id: trimmed.to_string(),
            roles,
        })
    }

    pub fn tenant_id(&self) -> Uuid {
        self.tenant_id
    }

    pub fn user_id(&self) -> &str {
        &self.user_id
    }

    pub fn role_names(&self) -> Vec<&'static str> {
        self.roles.iter().map(|r| r.as_str()).collect()
    }
}

pub trait TokenVerifier: Send + Sync {
    fn verify_bearer(&self, token: &str) -> Result<Principal>;
}

#[derive(Debug, Serialize, Deserialize)]
struct JwtHeader {
    alg: String,
    #[serde(default)]
    typ: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct JwtClaims {
    iss: String,
    aud: String,
    sub: String,
    tenant_id: String,
    roles: Vec<String>,
    iat: i64,
    exp: i64,
}

/// RFC 7519 HS256 JWT verifier backed by a server-side secret (`OVF_AUTH_SECRET`).
/// Production deployments may implement `TokenVerifier` with OIDC/Rauthy asymmetric JWKS.
#[derive(Clone)]
pub struct Hs256JwtVerifier {
    secret: Vec<u8>,
    issuer: String,
    audience: String,
}

impl Hs256JwtVerifier {
    pub fn new(secret: impl Into<Vec<u8>>, issuer: impl Into<String>, audience: impl Into<String>) -> Result<Self> {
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
            return Err(EngineError::BadRequest("ttl_secs must be between 1 and 2592000".into()));
        }
        let now = Utc::now().timestamp();
        let header = JwtHeader {
            alg: "HS256".into(),
            typ: Some("JWT".into()),
        };
        let claims = JwtClaims {
            iss: self.issuer.clone(),
            aud: self.audience.clone(),
            sub: principal.user_id().to_string(),
            tenant_id: principal.tenant_id().to_string(),
            roles: principal.role_names().into_iter().map(str::to_string).collect(),
            iat: now,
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

impl TokenVerifier for Hs256JwtVerifier {
    fn verify_bearer(&self, token: &str) -> Result<Principal> {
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
            return Err(EngineError::Unauthorized("unsupported JWT algorithm".into()));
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

        if claims.iss != self.issuer || claims.aud != self.audience {
            return Err(EngineError::Unauthorized("JWT issuer or audience mismatch".into()));
        }
        let now = Utc::now().timestamp();
        if claims.exp <= now {
            return Err(EngineError::Unauthorized("JWT expired".into()));
        }
        let tenant_id = Uuid::parse_str(&claims.tenant_id)
            .map_err(|_| EngineError::Unauthorized("invalid tenant_id claim".into()))?;

        let mut parsed_roles = Vec::with_capacity(claims.roles.len());
        for raw_role in &claims.roles {
            let Some(role) = Role::parse(raw_role) else {
                return Err(EngineError::Unauthorized(format!("unknown role: {raw_role}")));
            };
            parsed_roles.push(role);
        }

        Principal::from_verified(tenant_id, claims.sub, parsed_roles)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_SECRET: &[u8] = b"0123456789abcdef0123456789abcdef";

    #[test]
    fn issue_and_verify_valid_jwt() {
        let verifier = Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let tenant = Uuid::new_v4();
        let principal = Principal::from_verified(tenant, "alice".into(), [Role::Editor]).unwrap();
        let token = verifier.issue_token(&principal, 300).unwrap();
        let verified = verifier.verify_bearer(&token).unwrap();
        assert_eq!(verified, principal);
    }

    #[test]
    fn reject_tampered_secret_or_short_secret() {
        assert!(Hs256JwtVerifier::new(b"too-short", DEFAULT_ISSUER, DEFAULT_AUDIENCE).is_err());

        let verifier = Hs256JwtVerifier::new(TEST_SECRET, DEFAULT_ISSUER, DEFAULT_AUDIENCE).unwrap();
        let other = Hs256JwtVerifier::new(
            b"fedcba9876543210fedcba9876543210",
            DEFAULT_ISSUER,
            DEFAULT_AUDIENCE,
        )
        .unwrap();
        let principal = Principal::from_verified(Uuid::new_v4(), "alice".into(), [Role::Admin]).unwrap();
        let token = verifier.issue_token(&principal, 300).unwrap();

        assert!(other.verify_bearer(&token).is_err());

        let mut tampered = token.clone();
        tampered.push('x');
        assert!(verifier.verify_bearer(&tampered).is_err());
    }
}
