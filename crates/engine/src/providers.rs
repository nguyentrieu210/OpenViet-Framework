//! Stable placement for document blobs. Bare keys always address the original store.
use crate::{
    blob::BlobStore,
    error::{EngineError, Result},
};
use async_trait::async_trait;
use std::{collections::BTreeMap, sync::Arc};
use uuid::Uuid;

#[derive(Clone, serde::Serialize)]
pub struct Provider {
    pub id: String,
    pub label: String,
    pub kind: &'static str,
    pub default: bool,
}

impl Provider {
    pub fn primary(kind: &'static str) -> Self {
        Self {
            id: "primary".into(),
            label: "Kho chính".into(),
            kind,
            default: true,
        }
    }
}
struct Entry {
    info: Provider,
    tenants: Vec<Uuid>,
    backend: Arc<dyn BlobStore>,
}
impl Entry {
    fn allows(&self, tenant: Uuid) -> bool {
        self.info.id == "primary" || self.tenants.contains(&tenant)
    }
}

pub struct Providers {
    entries: BTreeMap<String, Entry>,
    defaults: BTreeMap<(Uuid, String), String>,
}
fn invalid() -> EngineError {
    EngineError::BadRequest("invalid or unavailable Cloud provider".into())
}
fn valid(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 32
        && id != "primary"
        && id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}
pub fn provider_id(key: &str) -> &str {
    key.strip_prefix("p-")
        .and_then(|rest| rest.split_once('_'))
        .map_or("primary", |(id, _)| id)
}
pub(crate) fn matches_key(key: &str, expected: &str) -> bool {
    key == expected
        || key
            .strip_prefix("p-")
            .and_then(|s| s.split_once('_'))
            .is_some_and(|(id, tail)| valid(id) && tail == expected)
}
pub fn select(id: &str, base: &str) -> Result<String> {
    match id {
        "primary" => Ok(base.to_owned()),
        id if valid(id) => Ok(format!("p-{id}_{base}")),
        _ => Err(invalid()),
    }
}
impl Providers {
    pub fn new(backend: Arc<dyn BlobStore>, kind: &'static str) -> Self {
        let primary = Entry {
            info: Provider::primary(kind),
            tenants: vec![],
            backend,
        };
        Self {
            entries: BTreeMap::from([("primary".into(), primary)]),
            defaults: BTreeMap::new(),
        }
    }
    pub fn add(
        &mut self,
        id: String,
        label: String,
        kind: &'static str,
        tenants: Vec<Uuid>,
        backend: Arc<dyn BlobStore>,
    ) -> Result<()> {
        if !valid(&id)
            || label.trim().is_empty()
            || label.len() > 160
            || tenants.is_empty()
            || tenants.iter().any(Uuid::is_nil)
            || self.entries.contains_key(&id)
        {
            return Err(invalid());
        }
        let info = Provider {
            id: id.clone(),
            label,
            kind,
            default: false,
        };
        self.entries.insert(
            id,
            Entry {
                info,
                tenants,
                backend,
            },
        );
        Ok(())
    }
    pub fn set_default(&mut self, tenant: Uuid, app: String, id: String) -> Result<()> {
        self.entry(tenant, &id)?;
        if tenant.is_nil()
            || app.trim().is_empty()
            || self.defaults.contains_key(&(tenant, app.clone()))
        {
            return Err(invalid());
        }
        self.defaults.insert((tenant, app), id);
        Ok(())
    }
    fn entry(&self, tenant: Uuid, id: &str) -> Result<&Entry> {
        self.entries
            .get(id)
            .filter(|e| e.allows(tenant))
            .ok_or_else(invalid)
    }
    fn store(&self, tenant: Uuid, key: &str) -> Result<&dyn BlobStore> {
        let id = provider_id(key);
        if key.starts_with("p-") && !valid(id) {
            return Err(invalid());
        }
        Ok(self.entry(tenant, id)?.backend.as_ref())
    }
    fn default_for(&self, tenant: Uuid, app: &str) -> &str {
        self.defaults
            .get(&(tenant, app.into()))
            .or_else(|| self.defaults.get(&(tenant, "*".into())))
            .map_or("primary", String::as_str)
    }
}
#[async_trait]
impl BlobStore for Providers {
    fn providers(&self, tenant: Uuid) -> Vec<Provider> {
        self.entries
            .values()
            .filter(|e| e.allows(tenant))
            .map(|e| {
                let mut info = e.info.clone();
                info.default = info.id == self.default_for(tenant, "*");
                info
            })
            .collect()
    }
    fn upload_key(
        &self,
        tenant: Uuid,
        app: &str,
        requested: Option<&str>,
        base: &str,
    ) -> Result<String> {
        let id = requested.unwrap_or_else(|| self.default_for(tenant, app));
        self.entry(tenant, id)?;
        select(id, base)
    }
    async fn put(&self, t: Uuid, k: &str, b: Vec<u8>) -> Result<()> {
        self.store(t, k)?.put(t, k, b).await
    }
    async fn get(&self, t: Uuid, k: &str) -> Result<Vec<u8>> {
        self.store(t, k)?.get(t, k).await
    }
    async fn delete(&self, t: Uuid, k: &str) -> Result<()> {
        self.store(t, k)?.delete(t, k).await
    }
    async fn list_keys(&self, t: Uuid) -> Result<Vec<String>> {
        let mut keys = vec![];
        for (id, e) in &self.entries {
            if e.allows(t) {
                keys.extend(
                    e.backend
                        .list_keys(t)
                        .await?
                        .into_iter()
                        .filter(|k| provider_id(k) == id),
                );
            }
        }
        Ok(keys)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::blob::MemoryBlobStore;

    #[tokio::test]
    async fn routes_preserve_legacy_keys_and_isolate_tenants() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let legacy = Arc::new(MemoryBlobStore::new());
        let second = Arc::new(MemoryBlobStore::new());
        let mut router = Providers::new(legacy.clone(), "local");
        router
            .add("nas".into(), "NAS".into(), "local", vec![a], second.clone())
            .unwrap();
        router.set_default(a, "gis".into(), "nas".into()).unwrap();
        let key = format!("{}_{}", Uuid::new_v4(), "a".repeat(64));
        let routed = router.upload_key(a, "gis", None, &key).unwrap();
        assert_eq!(router.upload_key(a, "erp", None, &key).unwrap(), key);
        assert_eq!(
            router.upload_key(a, "erp", Some("nas"), &key).unwrap(),
            routed
        );
        assert!(router.upload_key(b, "gis", Some("nas"), &key).is_err());
        assert!(router.upload_key(a, "gis", Some("absent"), &key).is_err());
        assert_eq!(router.providers(b).len(), 1);
        legacy.put(a, &key, vec![1]).await.unwrap();
        router.put(a, &routed, vec![2]).await.unwrap();
        assert_eq!(second.get(a, &routed).await.unwrap(), vec![2]);
        assert_eq!(router.get(a, &key).await.unwrap(), vec![1]);
        assert_eq!(router.get(a, &routed).await.unwrap(), vec![2]);
        assert!(router.get(b, &routed).await.is_err());
        assert!(router.get(a, "p-unknown_key").await.is_err());
        assert_eq!(router.list_keys(a).await.unwrap().len(), 2);
        assert!(matches_key(&routed, &key));
        assert!(!matches_key("p-primary_key", "key"));
        router.delete(a, &routed).await.unwrap();
        assert_eq!(router.list_keys(a).await.unwrap(), vec![key]);
    }
}
