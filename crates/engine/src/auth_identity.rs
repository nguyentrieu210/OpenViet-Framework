// Included by auth.rs so constructors remain inside the verified-authentication boundary.
#[derive(Debug, Clone, Serialize)]
pub struct VerifiedIdentity {
    issuer: String,
    subject: String,
    identity_key: String,
    email: Option<String>,
    email_verified: bool,
    display_name: Option<String>,
    expires_at: chrono::DateTime<Utc>,
    #[serde(skip)]
    legacy_principal: Option<Principal>,
}
impl VerifiedIdentity {
    /// Trusted verifier boundary only. HTTP request bodies never deserialize this type.
    pub fn from_verified(
        issuer: String,
        subject: String,
        email: Option<String>,
        email_verified: bool,
        display_name: Option<String>,
        expires_at: chrono::DateTime<Utc>,
        legacy_principal: Option<Principal>,
    ) -> Result<Self> {
        if issuer.is_empty()
            || issuer.len() > 2048
            || issuer.chars().any(char::is_control)
            || subject.trim() != subject
            || subject.is_empty()
            || subject.chars().count() > 200
            || subject.chars().any(char::is_control)
        {
            return Err(EngineError::Unauthorized(
                "invalid verified identity".into(),
            ));
        }
        let email = email.filter(|v| {
            v.len() <= 320
                && v.contains('@')
                && !v.chars().any(|c| c.is_whitespace() || c.is_control())
        });
        let display_name = display_name
            .filter(|v| !v.trim().is_empty() && v.len() <= 200 && !v.chars().any(char::is_control));
        let identity_key = crate::organizations::credential_hash(
            &serde_json::to_string(&(&issuer, &subject))
                .map_err(|e| EngineError::Internal(e.to_string()))?,
        );
        Ok(Self {
            issuer,
            subject,
            identity_key,
            email,
            email_verified,
            display_name,
            expires_at,
            legacy_principal,
        })
    }
    pub fn issuer(&self) -> &str {
        &self.issuer
    }
    pub fn subject(&self) -> &str {
        &self.subject
    }
    pub fn identity_key(&self) -> &str {
        &self.identity_key
    }
    pub fn email(&self) -> Option<&str> {
        self.email.as_deref()
    }
    pub fn email_verified(&self) -> bool {
        self.email_verified && self.email.is_some()
    }
    pub fn display_name(&self) -> Option<&str> {
        self.display_name.as_deref()
    }
    pub fn expires_at(&self) -> chrono::DateTime<Utc> {
        self.expires_at
    }
    pub fn legacy_principal(&self) -> Option<&Principal> {
        self.legacy_principal.as_ref()
    }
    pub fn directory_user_id(&self) -> String {
        format!("identity:{}", self.identity_key)
    }
    pub fn require_live(&self) -> Result<()> {
        if self.expires_at <= Utc::now() {
            Err(EngineError::Unauthorized(
                "identity token expired; sign in again".into(),
            ))
        } else {
            Ok(())
        }
    }
}

fn validate_identity_claims(
    claims: JwtClaims,
    expected_issuer: &str,
    expected_audience: &str,
    mode: ClaimMode,
) -> Result<VerifiedIdentity> {
    let legacy = match validate_claims(claims.clone(), expected_issuer, expected_audience, mode) {
        Ok(principal) => Some(principal),
        Err(EngineError::IdentityAccessPending) if mode == ClaimMode::Oidc => None,
        Err(error) => return Err(error),
    };
    let expires_at = chrono::DateTime::from_timestamp(claims.exp, 0)
        .ok_or_else(|| EngineError::Unauthorized("invalid expiry claim".into()))?;
    VerifiedIdentity::from_verified(
        claims.iss,
        claims.sub,
        claims.email,
        claims.email_verified == Some(true),
        claims.name,
        expires_at,
        legacy,
    )
}
