//! Signed first-party apps. The HTTP server has no container socket or command runner.
//! The operator mounts bindings read-only. A separate host reconciler consumes leases.
use crate::{authenticate, require_runtime, ApiError, AppState, DocumentService};
use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub(crate) const IDS: [&str; 5] = ["openviet_erp", "openviet_gis", "openviet_cad", "openviet_3d", "openviet_gis_server"];

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Binding {
    tenant: Uuid,
    app: String,
    digest: String,
    origin: String,
}

impl Binding {
    fn key(&self) -> String {
        format!("{}-{}", self.tenant, self.app)
    }
}

struct Config {
    dir: PathBuf,
    bindings: Vec<Binding>,
}

impl Config {
    fn new(dir: PathBuf, bindings: Vec<Binding>) -> Result<Self, String> {
        let mut keys = HashSet::new();
        let mut hosts = HashSet::new();
        if bindings.is_empty() || bindings.len() > 128 * IDS.len() {
            return Err("expected 1 to 640 service app bindings".into());
        }
        for b in &bindings {
            let u = url::Url::parse(&b.origin).map_err(|_| "invalid service origin")?;
            if !IDS.contains(&b.app.as_str())
                || b.tenant.is_nil()
                || b.digest.len() != 64
                || !b.digest.bytes().all(|c| c.is_ascii_hexdigit())
                || u.scheme() != "https"
                || u.origin().ascii_serialization() != b.origin
                || !keys.insert(b.key())
                || !hosts.insert(b.origin.clone())
            {
                return Err("invalid or duplicate service app binding".into());
            }
        }
        Ok(Self { dir, bindings })
    }

    fn find(&self, tenant: Uuid, app: &str) -> Option<&Binding> {
        self.bindings
            .iter()
            .find(|b| b.tenant == tenant && b.app == app)
    }
}

static CONFIG: OnceLock<Config> = OnceLock::new();

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[derive(Serialize)]
struct Lease<'a> {
    digest: &'a str,
    enabled: bool,
    revision: Option<i64>,
    issued_at: u64,
}

fn publish(file: &Path, lease: &Lease<'_>) -> std::io::Result<()> {
    let tmp = file.with_extension("tmp");
    fs::write(&tmp, serde_json::to_vec(lease)?)?;
    fs::rename(tmp, file)
}

#[derive(Deserialize)]
struct Receipt {
    digest: String,
    revision: Option<i64>,
    status: String,
    at: u64,
}

fn status(dir: &Path, b: &Binding, revision: Option<i64>, at: u64) -> &'static str {
    let file = dir.join("status").join(b.key());
    let Some(report) = fs::read(file)
        .ok()
        .and_then(|s| serde_json::from_slice::<Receipt>(&s).ok())
    else {
        return "pending";
    };
    if report.digest != b.digest
        || report.revision != revision
        || report.at > at + 5
        || at.saturating_sub(report.at) > 45
    {
        return "pending";
    }
    match report.status.as_str() {
        "ready" => "ready",
        "setup" if matches!(b.app.as_str(), "openviet_gis" | "openviet_gis_server") => "setup",
        "starting" => "starting",
        "failed" => "failed",
        "stopped" => "stopped",
        _ => "pending",
    }
}

pub fn start_service_apps(service: Option<Arc<DocumentService>>) -> Result<(), String> {
    let Some(root) = std::env::var_os("OVF_SERVICE_APPS_DIR") else {
        return Ok(());
    };
    let service = service.ok_or("service apps require a document runtime")?;
    let dir = PathBuf::from(root);
    let bytes = fs::read(dir.join("bindings.json")).map_err(|e| e.to_string())?;
    let bindings = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let config = Config::new(dir, bindings)?;
    for b in &config.bindings {
        if !service
            .marketplace
            .current(&b.app)
            .is_some_and(|pkg| pkg.digest == b.digest)
        {
            return Err(format!(
                "service app {} requires its exact signed release",
                b.app
            ));
        }
    }
    let leases = config.dir.join("desired");
    if !leases.is_dir() || !config.dir.join("status").is_dir() {
        return Err("service app exchange directories missing".into());
    }
    CONFIG
        .set(config)
        .map_err(|_| "service apps already started")?;
    tokio::spawn(async move {
        let config = CONFIG.get().expect("initialized");
        loop {
            for b in &config.bindings {
                // An unavailable authority cannot renew the lease.
                let Ok(revision) = service
                    .activation_revision(b.tenant, &b.app, &b.digest)
                    .await
                else {
                    continue;
                };
                let lease = Lease {
                    enabled: revision.is_some(),
                    revision,
                    digest: &b.digest,
                    issued_at: now(),
                };
                if let Err(e) = publish(&leases.join(b.key()), &lease) {
                    eprintln!("service app lease write failed: {e}");
                }
            }
            tokio::time::sleep(Duration::from_secs(4)).await;
        }
    });
    Ok(())
}

pub(crate) fn require_binding(tenant: Uuid, app: &str, digest: &str) -> Result<(), ApiError> {
    let app = app.trim();
    if IDS.contains(&app)
        && !CONFIG
            .get()
            .and_then(|c| c.find(tenant, app))
            .is_some_and(|b| b.digest == digest)
    {
        return Err(ApiError(
            StatusCode::CONFLICT,
            json!({"message":"Máy chủ chưa cấu hình bản phát hành này cho tổ chức."}),
        ));
    }
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct SetupQuery {
    app: Option<String>,
}

// Only a current tenant administrator may authorize the first GIS owner.
// A short lived grant is scoped to the configured installation. The GIS bootstrap
// secret stays inside its own deployment and never passes through the browser.
pub(crate) async fn setup(
    State(state): State<AppState>,
    axum::extract::Query(query): axum::extract::Query<SetupQuery>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    rt.service.marketplace_status(&actor).await?;
    let refused = || {
        ApiError(
            StatusCode::CONFLICT,
            json!({"message":"GIS chưa ở trạng thái khởi tạo."}),
        )
    };
    let config = CONFIG.get().ok_or_else(refused)?;
    let app = query.app.as_deref().unwrap_or("openviet_gis");
    if !matches!(app, "openviet_gis" | "openviet_gis_server") {
        return Err(refused());
    }
    let b = config
        .find(actor.tenant_id(), app)
        .ok_or_else(refused)?;
    let revision = rt
        .service
        .activation_revision(b.tenant, &b.app, &b.digest)
        .await?
        .ok_or_else(refused)?;
    if !actor.can_access_workbench()
        || !actor.capability_role_names().contains(&"admin")
        || status(&config.dir, b, Some(revision), now()) != "setup"
    {
        return Err(refused());
    }
    let ticket = Uuid::new_v4().to_string();
    let file = config
        .dir
        .join("desired")
        .join(format!("{}.setup", b.key()));
    let tmp = file.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let grant = json!({"ticket":ticket,"digest":b.digest,"issued_at":now(),"revision":revision});
    fs::write(&tmp, grant.to_string())
        .and_then(|_| fs::rename(&tmp, &file))
        .map_err(|_| refused())?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"url":format!("{}/__ovf/setup#{}",b.origin,ticket)})),
    ))
}

pub(crate) async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let mut rows = Vec::new();
    if actor.can_access_workbench() {
        if let Some(config) = CONFIG.get() {
            for b in config
                .bindings
                .iter()
                .filter(|b| b.tenant == actor.tenant_id())
            {
                let revision = rt
                    .service
                    .activation_revision(b.tenant, &b.app, &b.digest)
                    .await?;
                let enabled = revision.is_some();
                let reported = status(&config.dir, b, revision, now());
                let phase = if enabled && reported == "stopped" {
                    "pending"
                } else if enabled {
                    reported
                } else if reported == "stopped" {
                    "stopped"
                } else if reported == "failed" {
                    "failed"
                } else {
                    "stopping"
                };
                let origin = (enabled && phase == "ready").then_some(&b.origin);
                rows.push(json!({"app_id":b.app,"enabled":enabled,"status":phase,"origin":origin,"digest":b.digest}));
            }
        }
    }
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(rows)))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Binding {
        Binding {
            tenant: Uuid::from_u128(1),
            app: IDS[0].into(),
            digest: "a".repeat(64),
            origin: "https://erp.example.test".into(),
        }
    }

    #[test]
    fn tenant_and_release_scope() {
        let b = sample();
        let c = Config::new(".".into(), vec![b.clone()]).unwrap();
        assert!(c.find(b.tenant, &b.app).is_some());
        assert!(c.find(Uuid::from_u128(2), &b.app).is_none());
        assert!(c.find(b.tenant, IDS[1]).is_none());
        assert!(Config::new(".".into(), vec![b.clone(), b.clone()]).is_err());
        for origin in [
            "https://erp.example.test/app",
            "http://erp.example.test",
            "https://x@erp.example.test",
        ] {
            assert!(Config::new(
                ".".into(),
                vec![Binding {
                    origin: origin.into(),
                    ..b.clone()
                }]
            )
            .is_err());
        }
        for app in IDS {
            assert!(require_binding(b.tenant, app, &b.digest).is_err());
            let binding = Binding { app: app.into(), ..b.clone() };
            assert!(Config::new(".".into(), vec![binding]).is_ok());
        }
        assert!(require_binding(b.tenant, "notes", "unrelated").is_ok());
    }

    #[test]
    fn readiness_requires_recent_matching_receipt() {
        let dir = std::env::temp_dir().join(format!("ovf-service-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("status")).unwrap();
        let mut b = sample();
        let path = dir.join("status").join(b.key());
        fs::write(
            &path,
            json!({"at":100,"status":"ready","digest":b.digest,"revision":7}).to_string(),
        )
        .unwrap();
        assert_eq!(status(&dir, &b, Some(7), 110), "ready");
        assert_eq!(status(&dir, &b, Some(8), 110), "pending");
        assert_eq!(status(&dir, &b, Some(7), 160), "pending");
        b.digest = "b".repeat(64);
        assert_eq!(status(&dir, &b, Some(7), 110), "pending");
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir.join("status")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
