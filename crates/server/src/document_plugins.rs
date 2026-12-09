use async_trait::async_trait;
use ovf_core::ValidationError;
use ovf_engine::{
    hooks::{DocumentHookContext, DocumentValidationHooks},
    EngineError, Result,
};
use ovf_plugins::{PluginError, PluginManifest, PluginRuntime};
use std::{path::Path, sync::Arc};

pub(crate) struct WasmDocumentHooks(pub Arc<PluginRuntime>);
#[async_trait]
impl DocumentValidationHooks for WasmDocumentHooks {
    async fn validate(&self, context: DocumentHookContext) -> Result<()> {
        let ids = self
            .0
            .list_plugins()
            .into_iter()
            .filter(|plugin| {
                plugin.document_hooks.iter().any(|binding| {
                    binding.app == context.app
                        && binding.doctype == context.doctype
                        && binding.phases.contains(&context.phase)
                })
            })
            .map(|p| p.id)
            .collect::<Vec<_>>();
        if ids.is_empty() {
            return Ok(());
        }
        let runtime = self.0.clone();
        let input =
            serde_json::to_value(context).map_err(|e| EngineError::Internal(e.to_string()))?;
        tokio::task::spawn_blocking(move || {
            for id in ids {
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
    use ovf_core::{AppManifest, AppRegistry};
    use ovf_engine::{CedarAuthorizer, DocumentService, MemoryDocumentStore, Principal, Role};
    use ovf_plugins::{sample_plugin_manifest, DocumentHookBinding};
    use serde_json::json;
    use uuid::Uuid;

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
        .with_validation_hooks(Arc::new(WasmDocumentHooks(Arc::new(plugins))));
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
