//! Strict allowlist CORS middleware enabling Tauri 2 Desktop shells (Windows/macOS/Linux)
//! and configured external web origins to talk to `ovf-server` without wildcarding `*`.
use axum::{
    extract::{Request, State},
    http::{header, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::{collections::BTreeSet, env, sync::Arc};

const DEFAULT_DESKTOP_ORIGINS: [&str; 6] = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
];

#[derive(Clone)]
pub struct CorsConfig {
    allowed_origins: Arc<BTreeSet<String>>,
}

impl CorsConfig {
    pub fn new(origins: impl IntoIterator<Item = String>) -> Self {
        let mut set = BTreeSet::new();
        for origin in origins {
            let trimmed = origin.trim().trim_end_matches('/').to_string();
            if !trimmed.is_empty() {
                set.insert(trimmed);
            }
        }
        Self {
            allowed_origins: Arc::new(set),
        }
    }

    pub fn from_env() -> Self {
        let mut origins = Vec::new();
        if env::var("OVF_CORS_ALLOW_DESKTOP").as_deref() != Ok("0") {
            origins.extend(DEFAULT_DESKTOP_ORIGINS.iter().map(|s| (*s).to_string()));
        }
        if let Ok(raw) = env::var("OVF_CORS_ORIGINS") {
            for item in raw.split(',') {
                let trimmed = item.trim().trim_end_matches('/');
                if !trimmed.is_empty() {
                    origins.push(trimmed.to_string());
                }
            }
        }
        Self::new(origins)
    }

    fn is_allowed(&self, origin: &str) -> bool {
        let normalized = origin.trim().trim_end_matches('/');
        self.allowed_origins.contains(normalized)
    }
}

fn attach_cors_headers(headers: &mut axum::http::HeaderMap, origin: &HeaderValue) {
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, PUT, PATCH, DELETE, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Authorization, Content-Type, Idempotency-Key, x-filename, x-filename-utf8, x-cloud-provider, x-ovf-company"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Disposition, Retry-After"),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("600"),
    );
}

pub async fn cors_middleware(State(cors): State<CorsConfig>, req: Request, next: Next) -> Response {
    let origin_header = req.headers().get(header::ORIGIN).cloned();
    let allowed_origin = origin_header
        .as_ref()
        .and_then(|v| v.to_str().ok())
        .filter(|s| cors.is_allowed(s))
        .and_then(|s| HeaderValue::from_str(s.trim().trim_end_matches('/')).ok());

    if req.method() == Method::OPTIONS {
        let mut resp = if allowed_origin.is_some() {
            StatusCode::NO_CONTENT.into_response()
        } else {
            StatusCode::FORBIDDEN.into_response()
        };
        if let Some(origin) = allowed_origin {
            attach_cors_headers(resp.headers_mut(), &origin);
        }
        return resp;
    }

    let mut resp = next.run(req).await;
    if let Some(origin) = allowed_origin {
        attach_cors_headers(resp.headers_mut(), &origin);
    }
    resp
}
