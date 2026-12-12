//! Operator-managed storage connections. Only public descriptors reach the browser.
use crate::{authenticate, require_runtime, ApiError, AppState, ConfiguredBlobStore};
use axum::{extract::State, http::HeaderMap, Json};
use ovf_engine::{
    providers::{Provider, Providers},
    BlobStore, LocalFsBlobStore, S3BlobConfig, S3BlobStore,
};
use serde::Deserialize;
use std::{env, path::PathBuf, sync::Arc};
use uuid::Uuid;
mod drive;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    providers: Vec<Connection>,
    #[serde(default)]
    defaults: Vec<Placement>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Connection {
    id: String,
    label: String,
    tenants: Vec<Uuid>,
    storage: Storage,
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum Storage {
    GoogleDrive {
        config: PathBuf,
        remote: String,
    },
    OneDrive {
        config: PathBuf,
        remote: String,
    },
    Local {
        root: PathBuf,
    },
    S3 {
        endpoint: String,
        bucket: String,
        region: String,
        access_key_env: String,
        secret_key_env: String,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Placement {
    tenant: Uuid,
    app: String,
    provider: String,
}

pub(super) fn configure(
    (base, kind): ConfiguredBlobStore,
    bytes: &[u8],
) -> Result<ConfiguredBlobStore, Box<dyn std::error::Error>> {
    let config: Config = serde_json::from_slice(bytes)?;
    let mut stores = Providers::new(base, kind);
    for c in config.providers {
        let (driver, backend): (&str, Arc<dyn BlobStore>) = match c.storage {
            Storage::GoogleDrive { config, remote } => (
                "google_drive",
                Arc::new(drive::Drive::connect(config, remote, "drive", &c.id)?),
            ),
            Storage::OneDrive { config, remote } => (
                "one_drive",
                Arc::new(drive::Drive::connect(config, remote, "onedrive", &c.id)?),
            ),
            Storage::Local { root } => {
                // A missing mount must never turn into a new directory on the system disk.
                if !root.is_absolute() || !root.is_dir() {
                    return Err("expected mounted absolute Cloud directory".into());
                }
                ("local", Arc::new(LocalFsBlobStore::new(root)))
            }
            Storage::S3 {
                endpoint,
                bucket,
                region,
                access_key_env,
                secret_key_env,
            } => {
                let url = url::Url::parse(&endpoint)?;
                if url.scheme() != "https"
                    || url.origin().ascii_serialization() != endpoint.trim_end_matches('/')
                {
                    return Err("expected HTTPS Cloud storage origin".into());
                }
                (
                    "s3",
                    Arc::new(S3BlobStore::new(S3BlobConfig {
                        endpoint,
                        bucket,
                        region,
                        access_key_id: env::var(access_key_env)?,
                        secret_access_key: env::var(secret_key_env)?,
                    })?),
                )
            }
        };
        stores.add(c.id, c.label, driver, c.tenants, backend)?;
    }
    for p in config.defaults {
        stores.set_default(p.tenant, p.app, p.provider)?;
    }
    // Preserve the primary's durability classification for production checks.
    Ok((Arc::new(stores), kind))
}

pub(super) async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<Provider>>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    Ok(Json(runtime.service.cloud_providers(&actor)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[tokio::test]
    async fn persistent_placement_survives_restart_and_default_change() {
        let t = Uuid::new_v4();
        let dir = env::temp_dir().join(t.to_string());
        std::fs::create_dir(&dir).unwrap();
        let mut cfg = json!({"providers":[{"id":"shared","label":"Disk","tenants":[t],"storage":{"type":"local","root":dir}}],
        "defaults":[{"tenant":t,"app":"*","provider":"shared"}]});
        let load = |cfg: &serde_json::Value| {
            configure(
                (Arc::new(ovf_engine::MemoryBlobStore::new()), "memory"),
                &serde_json::to_vec(cfg).unwrap(),
            )
            .unwrap()
            .0
        };
        let a = load(&cfg);
        assert!(!serde_json::to_string(&a.providers(t))
            .unwrap()
            .contains("root"));
        let key = a.upload_key(t, "notes", None, "test").unwrap();
        assert_eq!(key, "p-shared_test");
        a.put(t, &key, vec![42]).await.unwrap();
        cfg["defaults"] = json!([]);
        let b = load(&cfg);
        assert_eq!(b.upload_key(t, "notes", None, "test").unwrap(), "test");
        assert_eq!(b.get(t, &key).await.unwrap(), vec![42]);
        b.delete(t, &key).await.unwrap();
        std::fs::remove_dir(dir.join(t.to_string())).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
