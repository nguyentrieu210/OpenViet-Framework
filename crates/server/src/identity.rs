//! Public browser identity capabilities. Never expose secrets or infer provider routes.
use serde_json::{json, Value};
use url::{Host, Url};

fn public_url(raw: Option<String>, development: bool) -> Option<String> {
    let raw = raw?;
    let value = raw.trim();
    if value.is_empty() || value.chars().any(char::is_control) || value.contains('\\') {
        return None;
    }
    let parsed = Url::parse(value).ok()?;
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.fragment().is_some() {
        return None;
    }
    let loopback = match parsed.host()? {
        Host::Domain(name) => name.eq_ignore_ascii_case("localhost"),
        Host::Ipv4(ip) => ip.is_loopback(),
        Host::Ipv6(ip) => ip.is_loopback(),
    };
    if parsed.scheme() == "https" || (development && parsed.scheme() == "http" && loopback) {
        Some(value.to_string())
    } else {
        None
    }
}

fn embedded_rauthy_config(
    oidc_enabled: bool,
    development: bool,
    issuer: Option<&str>,
    authorize_url: Option<&str>,
    token_url: Option<&str>,
    env: &impl Fn(&str) -> Option<String>,
) -> Option<Value> {
    if !oidc_enabled || env("OVF_RAUTHY_EMBEDDED_VERSION").as_deref() != Some("0.38") {
        return None;
    }
    let base_url = public_url(env("OVF_RAUTHY_BASE_URL"), development)?;
    let base = Url::parse(&base_url).ok()?;
    if !matches!(base.path(), "/auth/v1" | "/auth/v1/") || base.query().is_some() {
        return None;
    }
    let provider_url = |raw: Option<&str>, expected_path: &str| {
        raw.and_then(|value| Url::parse(value).ok())
            .is_some_and(|url| {
                url.origin() == base.origin()
                    && url.query().is_none()
                    && (url.path() == expected_path
                        || (expected_path == "/auth/v1" && url.path() == "/auth/v1/"))
            })
    };
    if !provider_url(issuer, "/auth/v1")
        || !provider_url(authorize_url, "/auth/v1/oidc/authorize")
        || !provider_url(token_url, "/auth/v1/oidc/token")
    {
        return None;
    }
    let pow_worker_url = public_url(env("OVF_RAUTHY_POW_WORKER_URL"), development)?;
    let worker = Url::parse(&pow_worker_url).ok()?;
    if worker.origin() != base.origin()
        || worker.query().is_some()
        || worker.path() != "/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js"
    {
        return None;
    }
    Some(json!({
        "version": "0.38",
        "base_url": base_url.trim_end_matches('/'),
        "pow_worker_url": pow_worker_url,
    }))
}

pub(crate) fn public_auth_config(
    auth_mode: &str,
    runtime_mode: &str,
    env: impl Fn(&str) -> Option<String>,
) -> Value {
    let development = runtime_mode.eq_ignore_ascii_case("development");
    let client_id = env("OVF_OIDC_CLIENT_ID")
        .filter(|id| !id.is_empty() && id.len() <= 200 && !id.chars().any(char::is_control));
    let issuer = public_url(env("OVF_OIDC_ISSUER"), development);
    let authorize_url = public_url(env("OVF_OIDC_AUTHORIZE_URL"), development);
    let token_url = public_url(env("OVF_OIDC_TOKEN_URL"), development);
    let oidc_pkce_enabled = auth_mode == "oidc_jwks"
        && issuer.is_some()
        && client_id.is_some()
        && authorize_url.is_some()
        && token_url.is_some();
    let service_url = |key: &str| {
        if oidc_pkce_enabled {
            public_url(env(key), development)
        } else {
            None
        }
    };
    let provider_name = env("OVF_IDENTITY_PROVIDER_NAME")
        .filter(|name| !name.is_empty() && name.chars().count() <= 80)
        .unwrap_or_else(|| "OpenViet ID".into());
    let scopes = env("OVF_OIDC_SCOPES").unwrap_or_else(|| "openid profile email".into());

    let rauthy_embedded = embedded_rauthy_config(
        oidc_pkce_enabled,
        development,
        issuer.as_deref(),
        authorize_url.as_deref(),
        token_url.as_deref(),
        &env,
    );

    json!({
        "rauthy_embedded": rauthy_embedded,
        "auth_mode": auth_mode,
        "oidc_pkce_enabled": oidc_pkce_enabled,
        "issuer": issuer,
        "client_id": client_id,
        "authorize_url": authorize_url,
        "token_url": token_url,
        "scopes": scopes,
        "provider_name": provider_name,
        "registration_url": service_url("OVF_OIDC_REGISTRATION_URL"),
        "password_reset_url": service_url("OVF_OIDC_PASSWORD_RESET_URL"),
        "account_url": service_url("OVF_OIDC_ACCOUNT_URL"),
        "end_session_url": service_url("OVF_OIDC_END_SESSION_URL"),
        "allow_developer_login": development && auth_mode == "hs256_dev"
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ApiError;
    use axum::http::StatusCode;
    use ovf_engine::EngineError;

    fn configured(key: &str) -> Option<String> {
        Some(
            match key {
                "OVF_OIDC_CLIENT_ID" => "ovf-web",
                "OVF_OIDC_ISSUER" => "https://id.example.test/auth/v1",
                "OVF_OIDC_AUTHORIZE_URL" => "https://id.example.test/auth/v1/oidc/authorize",
                "OVF_OIDC_TOKEN_URL" => "https://id.example.test/auth/v1/oidc/token",
                "OVF_OIDC_REGISTRATION_URL" => "https://id.example.test/auth/v1/users/register",
                "OVF_OIDC_PASSWORD_RESET_URL" => {
                    "https://id.example.test/auth/v1/users/password_reset"
                }
                "OVF_OIDC_ACCOUNT_URL" => "https://id.example.test/auth/v1/account",
                "OVF_OIDC_END_SESSION_URL" => "https://id.example.test/auth/v1/oidc/logout",
                _ => return None,
            }
            .to_string(),
        )
    }

    #[test]
    fn browser_urls_reject_credentials_fragments_and_lookalike_loopback_hosts() {
        for value in [
            "javascript:alert(1)",
            "//id.example.test",
            "https://user:password@id.example.test/account",
            "https://id.example.test/account#token",
            "http://localhost.evil.test/auth",
            "http://127.0.0.1.evil.test/auth",
            "http://192.168.1.20/auth",
            "https://id.example.test/\\evil",
            "https://id.example.test/\nauth",
        ] {
            assert!(public_url(Some(value.into()), true).is_none(), "{value}");
        }
        for value in [
            "http://127.0.0.1:8081/auth",
            "http://localhost:8081/auth",
            "http://[::1]:8081/auth",
        ] {
            assert!(public_url(Some(value.into()), true).is_some(), "{value}");
            assert!(public_url(Some(value.into()), false).is_none(), "{value}");
        }
        assert!(public_url(Some("https://id.example.test/auth".into()), false).is_some());
    }

    #[test]
    fn oidc_capabilities_require_working_verifier_and_complete_browser_config() {
        let config = public_auth_config("oidc_jwks", "production", configured);
        assert_eq!(config["oidc_pkce_enabled"], true);
        assert_eq!(config["allow_developer_login"], false);
        assert_eq!(config["provider_name"], "OpenViet ID");
        assert!(config["registration_url"].is_string());
        assert!(config.get("client_secret").is_none());

        for mode in ["disabled", "hs256_dev"] {
            let config = public_auth_config(mode, "production", configured);
            assert_eq!(config["oidc_pkce_enabled"], false);
            assert_eq!(config["allow_developer_login"], false);
            assert!(config["registration_url"].is_null());
        }
        let missing_token = |key: &str| {
            if key == "OVF_OIDC_TOKEN_URL" {
                None
            } else {
                configured(key)
            }
        };
        assert_eq!(
            public_auth_config("oidc_jwks", "production", missing_token)["oidc_pkce_enabled"],
            false
        );
        let unsafe_token = |key: &str| {
            if key == "OVF_OIDC_TOKEN_URL" {
                Some("http://id.example.test/token".into())
            } else {
                configured(key)
            }
        };
        assert_eq!(
            public_auth_config("oidc_jwks", "production", unsafe_token)["oidc_pkce_enabled"],
            false
        );
        assert_eq!(
            public_auth_config("hs256_dev", "development", configured)["allow_developer_login"],
            true
        );
        assert_eq!(
            public_auth_config("hs256_dev", "staging", configured)["allow_developer_login"],
            false
        );
    }

    fn embedded_configured(key: &str) -> Option<String> {
        match key {
            "OVF_RAUTHY_EMBEDDED_VERSION" => Some("0.38".into()),
            "OVF_RAUTHY_BASE_URL" => Some("https://id.example.test/auth/v1/".into()),
            "OVF_RAUTHY_POW_WORKER_URL" => Some(
                "https://id.example.test/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js".into(),
            ),
            _ => configured(key),
        }
    }

    #[test]
    fn embedded_rauthy_is_explicit_and_preserves_generic_oidc() {
        let ordinary = public_auth_config("oidc_jwks", "production", configured);
        assert!(ordinary["rauthy_embedded"].is_null());
        assert_eq!(ordinary["oidc_pkce_enabled"], true);
        let embedded = public_auth_config("oidc_jwks", "production", embedded_configured);
        assert_eq!(embedded["rauthy_embedded"]["version"], "0.38");
        assert_eq!(
            embedded["rauthy_embedded"]["base_url"],
            "https://id.example.test/auth/v1"
        );
        assert_eq!(embedded["issuer"], "https://id.example.test/auth/v1");
        for key in [
            "OVF_RAUTHY_EMBEDDED_VERSION",
            "OVF_RAUTHY_BASE_URL",
            "OVF_RAUTHY_POW_WORKER_URL",
        ] {
            let env = |name: &str| {
                if name == key {
                    None
                } else {
                    embedded_configured(name)
                }
            };
            let config = public_auth_config("oidc_jwks", "production", env);
            assert!(config["rauthy_embedded"].is_null(), "{key}");
            assert_eq!(config["oidc_pkce_enabled"], true);
        }
        for mode in ["disabled", "hs256_dev"] {
            assert!(public_auth_config(mode, "development", embedded_configured)
                ["rauthy_embedded"]
                .is_null());
        }
    }

    #[test]
    fn embedded_rauthy_rejects_mixed_origins_paths_versions_and_worker() {
        for (key, value) in [
            ("OVF_RAUTHY_EMBEDDED_VERSION", "0.28"),
            ("OVF_RAUTHY_BASE_URL", "https://id.example.test/"),
            ("OVF_RAUTHY_BASE_URL", "https://id.example.test/auth/v1/?next=elsewhere"),
            ("OVF_OIDC_ISSUER", "https://other.example.test/auth/v1/"),
            ("OVF_OIDC_AUTHORIZE_URL", "https://other.example.test/auth/v1/oidc/authorize"),
            ("OVF_OIDC_AUTHORIZE_URL", "https://id.example.test/authorize"),
            ("OVF_OIDC_TOKEN_URL", "https://other.example.test/auth/v1/oidc/token"),
            ("OVF_OIDC_TOKEN_URL", "https://id.example.test/auth/v1/oidc/token?next=elsewhere"),
            ("OVF_RAUTHY_POW_WORKER_URL", "https://other.example.test/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js"),
            ("OVF_RAUTHY_POW_WORKER_URL", "https://id.example.test/assets/arbitrary-worker.js"),
            ("OVF_RAUTHY_POW_WORKER_URL", "https://id.example.test/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js?next=elsewhere"),
        ] {
            let env = |name: &str| if name == key { Some(value.into()) } else { embedded_configured(name) };
            assert!(public_auth_config("oidc_jwks", "production", env)["rauthy_embedded"].is_null(), "{key}: {value}");
        }
    }

    #[test]
    fn pending_identity_has_distinct_forbidden_error_without_a_principal() {
        let error = ApiError::from(EngineError::IdentityAccessPending);
        assert_eq!(error.0, StatusCode::FORBIDDEN);
        assert_eq!(error.1["error"], "identity_access_pending");
        assert!(error.1.get("roles").is_none());
        let unauthenticated =
            ApiError::from(EngineError::Unauthorized("invalid JWT signature".into()));
        assert_eq!(unauthenticated.0, StatusCode::UNAUTHORIZED);
    }
}
