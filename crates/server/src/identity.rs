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
    let google_provider_id = if oidc_pkce_enabled {
        env("OVF_OIDC_GOOGLE_PROVIDER_ID").filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        })
    } else {
        None
    };
    let profile_lookup_configured =
        oidc_pkce_enabled && public_url(env("OVF_OIDC_USERINFO_URL"), development).is_some();
    let diagnostics = json!([
        {"code":"oidc_access_verifier","ready":auth_mode=="oidc_jwks","message":"API verifies RS256 access tokens with configured issuer and audience."},
        {"code":"browser_pkce","ready":oidc_pkce_enabled,"message":"Public browser client and authorization/token endpoints are configured."},
        {"code":"verified_profile","ready":profile_lookup_configured,"message":"Optional server userinfo lookup is configured; otherwise verified profile claims must be present in the access token."},
        {"code":"registration_link","ready":service_url("OVF_OIDC_REGISTRATION_URL").is_some(),"message":"Registration URL is configured. Email delivery must be verified separately at the identity provider."},
        {"code":"google_button","ready":google_provider_id.is_some(),"message":"An upstream provider ID is configured for the Google button. Provider credentials and callback must be configured in Rauthy."}
    ]);

    json!({
        "auth_mode": auth_mode,
        "oidc_pkce_enabled": oidc_pkce_enabled,
        "organizations_enabled": matches!(auth_mode, "oidc_jwks" | "hs256_dev"),
        "issuer": issuer,
        "client_id": client_id,
        "authorize_url": authorize_url,
        "token_url": token_url,
        "scopes": scopes,
        "google_provider_id": google_provider_id,
        "profile_lookup_configured": profile_lookup_configured,
        "diagnostics": diagnostics,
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
