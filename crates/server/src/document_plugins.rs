use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use ovf_core::ValidationError;
use ovf_engine::{
    hooks::{DocumentHookContext, DocumentValidationHooks},
    marketplace::MarketplaceCatalog,
    EngineError, Result,
};
use ovf_plugins::{PluginError, PluginManifest, PluginRuntime};
use std::{
    collections::BTreeMap,
    path::Path,
    sync::{Arc, OnceLock},
};

#[derive(Default)]
pub(crate) struct SignedPluginRuntimes(BTreeMap<String, Option<Arc<PluginRuntime>>>);

impl SignedPluginRuntimes {
    fn load(catalog: &MarketplaceCatalog) -> std::result::Result<Self, Box<dyn std::error::Error>> {
        let mut runtimes = BTreeMap::new();
        for package in catalog
            .packages
            .values()
            .flatten()
            .filter(|package| catalog.shares_runtime_schema(package))
        {
            let runtime = if package.payload.plugins.is_empty() {
                None
            } else {
                let mut runtime = PluginRuntime::new()?;
                for plugin in &package.payload.plugins {
                    let manifest: PluginManifest = serde_json::from_value(plugin.manifest.clone())?;
                    runtime.register(manifest, &STANDARD.decode(&plugin.wasm_base64)?)?;
                }
                Some(Arc::new(runtime))
            };
            runtimes.insert(package.digest.clone(), runtime);
        }
        Ok(Self(runtimes))
    }

    pub(crate) fn get(&self, digest: &str) -> Result<Option<Arc<PluginRuntime>>> {
        self.0.get(digest).cloned().ok_or_else(|| {
            EngineError::Conflict("the exact signed plugin runtime is unavailable".into())
        })
    }
}

static SIGNED_RUNTIMES: OnceLock<std::result::Result<Arc<SignedPluginRuntimes>, String>> =
    OnceLock::new();

pub(crate) fn configured_signed_runtimes(
) -> std::result::Result<Arc<SignedPluginRuntimes>, Box<dyn std::error::Error>> {
    SIGNED_RUNTIMES
        .get_or_init(|| {
            let catalog =
                crate::marketplace::configured_catalog().map_err(|error| error.to_string())?;
            SignedPluginRuntimes::load(&catalog)
                .map(Arc::new)
                .map_err(|error| error.to_string())
        })
        .clone()
        .map_err(|message| std::io::Error::other(message).into())
}

pub(crate) struct WasmDocumentHooks {
    pub operator: Arc<PluginRuntime>,
    pub signed: Arc<SignedPluginRuntimes>,
}

#[async_trait]
impl DocumentValidationHooks for WasmDocumentHooks {
    async fn validate(&self, context: DocumentHookContext) -> Result<()> {
        let signed = match &context.marketplace_digest {
            Some(digest) => self.signed.get(digest)?,
            None => None,
        };
        let mut hooks = Vec::new();
        for runtime in std::iter::once(self.operator.clone()).chain(signed) {
            for plugin in runtime.list_plugins() {
                if plugin.document_hooks.iter().any(|binding| {
                    binding.app == context.app
                        && binding.doctype == context.doctype
                        && binding.phases.contains(&context.phase)
                }) {
                    hooks.push((runtime.clone(), plugin.id));
                }
            }
        }
        if hooks.is_empty() {
            return Ok(());
        }
        let input =
            serde_json::to_value(context).map_err(|e| EngineError::Internal(e.to_string()))?;
        tokio::task::spawn_blocking(move || {
            for (runtime, id) in hooks {
                let report = runtime.run_validate_hook(&id, &input).map_err(|e| {
                    EngineError::BadRequest(format!("document validation plugin {id}: {e}"))
                })?;
                if !report.result.ok || !report.result.errors.is_empty() {
                    let mut errors = report
                        .result
                        .errors
                        .into_iter()
                        .map(|e| ValidationError {
                            field: e.field,
                            code: e.code,
                            message: e.message,
                        })
                        .collect::<Vec<_>>();
                    if errors.is_empty() {
                        errors.push(ValidationError {
                            field: None,
                            code: "plugin_validation".into(),
                            message: format!("document rejected by validation plugin {id}"),
                        });
                    }
                    return Err(EngineError::Validation(errors));
                }
            }
            Ok(())
        })
        .await
        .map_err(|e| EngineError::Internal(e.to_string()))?
    }
}

/// Only operator-provisioned directories can supply executable plugin packages.
pub(crate) fn load_packages(
    runtime: &mut PluginRuntime,
    root: &Path,
) -> std::result::Result<(), PluginError> {
    let mut dirs = std::fs::read_dir(root)
        .map_err(|e| PluginError::InvalidManifest(e.to_string()))?
        .map(|entry| entry.map(|e| e.path()))
        .collect::<std::io::Result<Vec<_>>>()
        .map_err(|e| PluginError::InvalidManifest(e.to_string()))?;
    dirs.sort();
    if dirs.len() > 100 {
        return Err(PluginError::InvalidManifest(
            "at most 100 plugin directories".into(),
        ));
    }
    for dir in dirs.into_iter().filter(|p| p.is_dir()) {
        let manifest_path = dir.join("manifest.json");
        let wasm_path = dir.join("plugin.wasm");
        if std::fs::metadata(&manifest_path)
            .map_err(|e| PluginError::InvalidManifest(e.to_string()))?
            .len()
            > 64 * 1024
            || std::fs::metadata(&wasm_path)
                .map_err(|e| PluginError::InvalidManifest(e.to_string()))?
                .len()
                > 16 * 1024 * 1024
        {
            return Err(PluginError::InvalidManifest(
                "plugin package exceeds size limits".into(),
            ));
        }
        let manifest: PluginManifest = serde_json::from_slice(
            &std::fs::read(manifest_path)
                .map_err(|e| PluginError::InvalidManifest(e.to_string()))?,
        )
        .map_err(|e| PluginError::InvalidManifest(e.to_string()))?;
        let wasm =
            std::fs::read(wasm_path).map_err(|e| PluginError::InvalidManifest(e.to_string()))?;
        runtime.register(manifest, &wasm)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{to_bytes, Body},
        http::{header, Request, StatusCode},
    };
    use ovf_core::{AppManifest, AppRegistry};
    use ovf_engine::{
        marketplace::{MarketplaceInstall, PackagePayload, PackagePlugin, VerifiedPackage},
        CedarAuthorizer, DocumentService, Hs256JwtVerifier, MemoryDocumentStore, Principal, Role,
        DEFAULT_AUDIENCE, DEFAULT_ISSUER,
    };
    use ovf_plugins::{sample_plugin_manifest, DocumentHookBinding};
    use serde_json::json;
    use tower::ServiceExt;
    use uuid::Uuid;

    #[tokio::test]
    async fn retained_tenant_uses_its_exact_signed_wasm_and_advertises_its_installed_version() {
        let app: AppManifest = serde_json::from_value(json!({
            "id": "market_notes", "label": "Notes v1", "version": 1,
            "doctypes": [{ "name": "Note", "label": "Note", "version": 1,
                "fields": [{ "name": "title", "label": "Title", "field_type": "text", "required": true } ]
            }]
        })).unwrap();
        let mut plugin = sample_plugin_manifest();
        plugin.document_hooks = vec![DocumentHookBinding {
            app: "market_notes".into(),
            doctype: "Note".into(),
            phases: vec!["create".into()],
        }];
        let first = fixture_release(
            app,
            plugin.clone(),
            "first-digest",
            None,
            json!({"ok":true,"errors":[],"metadata":{}}),
        );
        let mut app = first.payload.app.clone();
        app.version = 2;
        app.label = "Notes v2".into();
        plugin.version = 2;
        let second = fixture_release(
            app,
            plugin,
            "second-digest",
            Some(first.digest.clone()),
            json!({
                "ok":false,"errors":[{"field":"title","code":"version_two_rule","message":"Version 2 rejects this fixture"}],"metadata":{}
            }),
        );
        let store = Arc::new(MemoryDocumentStore::new());
        let authorizer = Arc::new(CedarAuthorizer::new().unwrap());
        let first_tenant =
            Principal::from_verified(Uuid::new_v4(), "first".into(), [Role::Admin]).unwrap();
        let second_tenant =
            Principal::from_verified(Uuid::new_v4(), "second".into(), [Role::Admin]).unwrap();
        let mut registry = AppRegistry::default();
        registry.register(first.payload.app.clone()).unwrap();
        DocumentService::new(Arc::new(registry), authorizer.clone(), store.clone())
            .with_marketplace(
                Arc::new(MarketplaceCatalog::from_packages(vec![first.clone()]).unwrap()),
                None,
            )
            .install_marketplace_package(&first_tenant, install_input(&first))
            .await
            .unwrap();
        let mut registry = AppRegistry::default();
        registry.register(second.payload.app.clone()).unwrap();
        let registry = Arc::new(registry);
        let catalog = Arc::new(
            MarketplaceCatalog::from_packages(vec![first.clone(), second.clone()]).unwrap(),
        );
        let operator = Arc::new(PluginRuntime::new().unwrap());
        let hooks = Arc::new(WasmDocumentHooks {
            operator: operator.clone(),
            signed: Arc::new(SignedPluginRuntimes::load(&catalog).unwrap()),
        });
        let service = Arc::new(
            DocumentService::new(registry.clone(), authorizer, store)
                .with_marketplace(catalog, None)
                .with_validation_hooks(hooks),
        );
        service
            .install_marketplace_package(&second_tenant, install_input(&second))
            .await
            .unwrap();
        assert!(service
            .create(
                &first_tenant,
                "market_notes",
                "Note",
                json!({"title":"Allowed under v1"}),
                None
            )
            .await
            .is_ok());
        assert!(
            matches!(service.create(&second_tenant, "market_notes", "Note", json!({"title":"Rejected under v2"}), None).await,
            Err(EngineError::Validation(errors)) if errors[0].code == "version_two_rule")
        );

        let verifier = Hs256JwtVerifier::new(
            b"tenant-release-fixture-0123456789abcdef",
            DEFAULT_ISSUER,
            DEFAULT_AUDIENCE,
        )
        .unwrap();
        let router = crate::build_router_with_rate_limit(
            crate::AppState {
                platform: "test",
                registry,
                plugins: operator,
                documents: Some(crate::DocumentRuntime {
                    service,
                    verifier: Arc::new(verifier.clone()),
                    backend: "memory",
                    auth_mode: "hs256_dev",
                }),
            },
            0,
        );
        for (actor, version, label) in [
            (first_tenant, 1, "Notes v1"),
            (second_tenant, 2, "Notes v2"),
        ] {
            let token = verifier.issue_token(&actor, 300).unwrap();
            let response = router
                .clone()
                .oneshot(
                    Request::get("/api/apps")
                        .header(header::AUTHORIZATION, format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            let bytes = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
            let apps: Vec<AppManifest> = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(apps.len(), 1);
            assert_eq!(apps[0].version, version);
            assert_eq!(apps[0].label, label);
        }
    }

    fn install_input(package: &VerifiedPackage) -> MarketplaceInstall {
        MarketplaceInstall {
            app_id: package.payload.app.id.clone(),
            version: package.payload.app.version,
            digest: package.digest.clone(),
            accept_capabilities: package.payload.capabilities.clone(),
        }
    }

    fn fixture_release(
        app: AppManifest,
        plugin: PluginManifest,
        digest: &str,
        previous_digest: Option<String>,
        output: serde_json::Value,
    ) -> VerifiedPackage {
        let output = output.to_string();
        let escaped = output
            .bytes()
            .map(|byte| format!("\\{byte:02x}"))
            .collect::<String>();
        let wat = format!(
            r#"(module (memory (export "memory") 1)(data(i32.const 1024)"{escaped}")(func(export "ovf_alloc")(param i32)(result i32)i32.const 4096)(func(export "ovf_validate")(param i32 i32)(result i64)i64.const {}))"#,
            (1024u64 << 32) | output.len() as u64,
        );
        VerifiedPackage {
            publisher_id: "fixture".into(),
            digest: digest.into(),
            envelope: Vec::new(),
            payload: PackagePayload {
                publisher_id: "fixture".into(),
                format_version: 1,
                app,
                license: "Apache-2.0".into(),
                homepage: String::new(),
                capabilities: vec![
                    "metadata".into(),
                    "read_input".into(),
                    "validate_hook".into(),
                    "emit_log".into(),
                ],
                plugins: vec![PackagePlugin {
                    manifest: serde_json::to_value(plugin).unwrap(),
                    wasm_base64: STANDARD.encode(wat),
                }],
                previous_digest,
                requires_subscription: false,
            },
        }
    }

    #[tokio::test]
    async fn rejected_wasm_validation_never_writes_document_audit_or_outbox() {
        let response = r#"{"ok":false,"errors":[{"field":"title","code":"rejected","message":"Blocked by policy"}],"metadata":{}}"#;
        let escaped = response
            .bytes()
            .map(|b| format!("\\{b:02x}"))
            .collect::<String>();
        let wat = format!(
            r#"(module (memory (export "memory") 1)(data(i32.const 1024)"{escaped}")(func(export "ovf_alloc")(param i32)(result i32)i32.const 4096)(func(export "ovf_validate")(param i32 i32)(result i64)i64.const {}))"#,
            (1024u64 << 32) | response.len() as u64
        );
        let mut plugins = PluginRuntime::new().unwrap();
        let mut manifest = sample_plugin_manifest();
        manifest.document_hooks = vec![DocumentHookBinding {
            app: "test".into(),
            doctype: "Request".into(),
            phases: vec!["create".into()],
        }];
        plugins.register(manifest, wat.as_bytes()).unwrap();
        let mut registry = AppRegistry::default();
        registry.register(serde_json::from_value::<AppManifest>(json!({"id":"test","label":"Test","version":1,"doctypes":[{"name":"Request","label":"Request","version":1,"fields":[{"name":"title","label":"Title","field_type":"text"}]}]})).unwrap()).unwrap();
        let store = Arc::new(MemoryDocumentStore::new());
        let service = DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            store.clone(),
        )
        .with_validation_hooks(Arc::new(WasmDocumentHooks {
            operator: Arc::new(plugins),
            signed: Arc::new(SignedPluginRuntimes::default()),
        }));
        let tenant = Uuid::new_v4();
        let actor = Principal::from_verified(tenant, "editor".into(), [Role::Editor]).unwrap();
        assert!(matches!(
            service
                .create(&actor, "test", "Request", json!({"title":"Example"}), None)
                .await,
            Err(EngineError::Validation(_))
        ));
        assert!(store.outbox_events(tenant).await.is_empty());
        assert_eq!(
            service
                .list(
                    &actor,
                    "test",
                    "Request",
                    ovf_engine::ListQuery::bounded(None, None, None)
                )
                .await
                .unwrap()
                .total,
            0
        );
    }
}
