// Configured OIDC profile lookup. This never runs on ordinary data authentication.
#[derive(Deserialize)]
struct UserInfoClaims {
    sub: String,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    email_verified: Option<bool>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    given_name: Option<String>,
    #[serde(default)]
    family_name: Option<String>,
}
impl OidcJwksVerifier {
    pub fn with_userinfo_endpoint(
        mut self,
        endpoint: String,
        allow_development_loopback: bool,
    ) -> Result<Self> {
        use url::{Host, Url};
        let url = Url::parse(&endpoint)
            .map_err(|_| EngineError::Internal("invalid OVF_OIDC_USERINFO_URL".into()))?;
        let issuer = Url::parse(&self.issuer)
            .map_err(|_| EngineError::Internal("invalid OIDC issuer".into()))?;
        let loopback = match url.host() {
            Some(Host::Domain(name)) => name.eq_ignore_ascii_case("localhost"),
            Some(Host::Ipv4(ip)) => ip.is_loopback(),
            Some(Host::Ipv6(ip)) => ip.is_loopback(),
            None => false,
        };
        if url.origin() != issuer.origin()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || !(url.scheme() == "https"
                || (allow_development_loopback && url.scheme() == "http" && loopback))
        {
            return Err(EngineError::Internal("userinfo endpoint must use the issuer's HTTPS origin (explicit development permits loopback HTTP only)".into()));
        }
        self.userinfo_url = Some(url.into());
        Ok(self)
    }

    async fn load_userinfo(
        &self,
        identity: VerifiedIdentity,
        token: &str,
    ) -> Result<VerifiedIdentity> {
        let Some(endpoint) = &self.userinfo_url else {
            return Ok(identity);
        };
        identity.require_live()?;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .map_err(|_| EngineError::Internal("cannot initialize profile client".into()))?;
        let mut response = client
            .get(endpoint)
            .bearer_auth(token)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| {
                EngineError::Unauthorized("identity profile could not be verified".into())
            })?;
        if !response.status().is_success() {
            return Err(EngineError::Unauthorized(
                "identity profile response rejected".into(),
            ));
        }
        const MAX_PROFILE_BYTES: usize = 65_536;
        if response
            .content_length()
            .is_some_and(|size| size > MAX_PROFILE_BYTES as u64)
        {
            return Err(EngineError::Unauthorized(
                "identity profile is too large".into(),
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| EngineError::Unauthorized("identity profile read failed".into()))?
        {
            if bytes.len() + chunk.len() > MAX_PROFILE_BYTES {
                return Err(EngineError::Unauthorized(
                    "identity profile is too large".into(),
                ));
            }
            bytes.extend_from_slice(&chunk);
        }
        let profile: UserInfoClaims = serde_json::from_slice(&bytes)
            .map_err(|_| EngineError::Unauthorized("invalid identity profile claims".into()))?;
        if profile.sub != identity.subject() {
            return Err(EngineError::Unauthorized(
                "identity profile subject mismatch".into(),
            ));
        }
        let name = profile.name.or_else(|| {
            let pieces: Vec<_> = [profile.given_name, profile.family_name]
                .into_iter()
                .flatten()
                .filter(|v| !v.trim().is_empty())
                .collect();
            if pieces.is_empty() {
                None
            } else {
                Some(pieces.join(" "))
            }
        });
        VerifiedIdentity::from_verified(
            identity.issuer,
            identity.subject,
            profile.email,
            profile.email_verified == Some(true),
            name,
            identity.expires_at,
            identity.legacy_principal,
        )
    }
}
