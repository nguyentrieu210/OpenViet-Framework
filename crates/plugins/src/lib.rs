//! SPEC 019 — Capability-limited Wasmtime plugin runtime.
//! Plugins receive zero ambient filesystem, network, clock, or database access.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use wasmtime::{
    Caller, Config, Engine, Linker, Module, Store, StoreLimits, StoreLimitsBuilder, Trap,
};

pub const DEFAULT_FUEL_LIMIT: u64 = 200_000;
pub const MAX_FUEL_LIMIT: u64 = 2_000_000;
pub const DEFAULT_MEMORY_LIMIT: usize = 4 * 1024 * 1024;
pub const MAX_MEMORY_LIMIT: usize = 16 * 1024 * 1024;
pub const MAX_PAYLOAD_BYTES: usize = 64 * 1024;
pub const MAX_LOG_ENTRIES: usize = 32;
pub const MAX_LOG_LINE_BYTES: usize = 512;

pub type Result<T> = std::result::Result<T, PluginError>;

#[derive(Debug, thiserror::Error)]
pub enum PluginError {
    #[error("invalid plugin manifest: {0}")]
    InvalidManifest(String),
    #[error("plugin capability denied: {0}")]
    CapabilityDenied(String),
    #[error("plugin not found: {0}")]
    NotFound(String),
    #[error("payload exceeds limit ({MAX_PAYLOAD_BYTES} bytes)")]
    PayloadTooLarge,
    #[error("plugin CPU fuel exhausted")]
    FuelExhausted,
    #[error("plugin execution failed: {0}")]
    Execution(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Capability {
    ReadInput,
    EmitLog,
    ValidateHook,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PluginManifest {
    pub id: String,
    pub label: String,
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub capabilities: BTreeSet<Capability>,
    #[serde(default)]
    pub hooks: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fuel_limit: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_limit_bytes: Option<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub document_hooks: Vec<DocumentHookBinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DocumentHookBinding {
    pub app: String,
    pub doctype: String,
    pub phases: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PluginValidationIssue {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PluginHookResult {
    pub ok: bool,
    #[serde(default)]
    pub errors: Vec<PluginValidationIssue>,
    #[serde(default)]
    pub metadata: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PluginExecutionReport {
    pub plugin_id: String,
    pub result: PluginHookResult,
    pub logs: Vec<String>,
    pub fuel_consumed: u64,
}

struct RegisteredPlugin {
    manifest: PluginManifest,
    module: Module,
    fuel_limit: u64,
    memory_limit: usize,
}

struct HostState {
    limits: StoreLimits,
    logs: Vec<String>,
}

fn valid_plugin_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub struct PluginRuntime {
    engine: Engine,
    plugins: BTreeMap<String, RegisteredPlugin>,
}

impl PluginRuntime {
    pub fn new() -> Result<Self> {
        let mut config = Config::new();
        config.consume_fuel(true);
        let engine = Engine::new(&config).map_err(|e| PluginError::Execution(e.to_string()))?;
        Ok(Self {
            engine,
            plugins: BTreeMap::new(),
        })
    }

    pub fn register(&mut self, manifest: PluginManifest, wasm_or_wat: &[u8]) -> Result<()> {
        if !valid_plugin_id(&manifest.id)
            || manifest.version == 0
            || manifest.label.trim().is_empty()
        {
            return Err(PluginError::InvalidManifest(
                "invalid plugin id, label, or version".into(),
            ));
        }
        if self.plugins.contains_key(&manifest.id) {
            return Err(PluginError::InvalidManifest(format!(
                "duplicate plugin id: {}",
                manifest.id
            )));
        }
        if manifest.document_hooks.len() > 100 {
            return Err(PluginError::InvalidManifest(
                "at most 100 document hook bindings".into(),
            ));
        }
        for binding in &manifest.document_hooks {
            if !valid_plugin_id(&binding.app)
                || !valid_plugin_id(&binding.doctype)
                || binding.phases.is_empty()
                || binding.phases.iter().any(|phase| {
                    !matches!(phase.as_str(), "create" | "update" | "submit" | "workflow")
                })
            {
                return Err(PluginError::InvalidManifest(
                    "invalid document hook binding".into(),
                ));
            }
            if !manifest.capabilities.contains(&Capability::ValidateHook)
                || !manifest.hooks.iter().any(|hook| hook == "ovf_validate")
            {
                return Err(PluginError::InvalidManifest(
                    "document hooks require validate_hook and ovf_validate".into(),
                ));
            }
        }
        let fuel_limit = manifest.fuel_limit.unwrap_or(DEFAULT_FUEL_LIMIT);
        if fuel_limit == 0 || fuel_limit > MAX_FUEL_LIMIT {
            return Err(PluginError::InvalidManifest(format!(
                "fuel_limit must be in 1..={MAX_FUEL_LIMIT}"
            )));
        }
        let memory_limit = manifest.memory_limit_bytes.unwrap_or(DEFAULT_MEMORY_LIMIT);
        if memory_limit == 0 || memory_limit > MAX_MEMORY_LIMIT {
            return Err(PluginError::InvalidManifest(format!(
                "memory_limit_bytes must be in 1..={MAX_MEMORY_LIMIT}"
            )));
        }

        let module = Module::new(&self.engine, wasm_or_wat)
            .map_err(|e| PluginError::InvalidManifest(format!("invalid wasm module: {e}")))?;

        // Enforce strict import allowlist: reject WASI or any undeclared host capability.
        for import in module.imports() {
            match (import.module(), import.name()) {
                ("env", "ovf_log") => {
                    if !manifest.capabilities.contains(&Capability::EmitLog) {
                        return Err(PluginError::CapabilityDenied(
                            "module imports env::ovf_log without emit_log capability".into(),
                        ));
                    }
                }
                (m, n) => {
                    return Err(PluginError::CapabilityDenied(format!(
                        "unauthorized host import {m}::{n}"
                    )));
                }
            }
        }

        self.plugins.insert(
            manifest.id.clone(),
            RegisteredPlugin {
                manifest,
                module,
                fuel_limit,
                memory_limit,
            },
        );
        Ok(())
    }

    pub fn list_plugins(&self) -> Vec<PluginManifest> {
        self.plugins.values().map(|p| p.manifest.clone()).collect()
    }

    pub fn run_validate_hook(
        &self,
        plugin_id: &str,
        input_json: &Value,
    ) -> Result<PluginExecutionReport> {
        let Some(plugin) = self.plugins.get(plugin_id) else {
            return Err(PluginError::NotFound(plugin_id.into()));
        };
        if !plugin
            .manifest
            .capabilities
            .contains(&Capability::ValidateHook)
            || !plugin
                .manifest
                .capabilities
                .contains(&Capability::ReadInput)
        {
            return Err(PluginError::CapabilityDenied(
                "plugin lacks validate_hook or read_input capability".into(),
            ));
        }

        let input_bytes =
            serde_json::to_vec(input_json).map_err(|e| PluginError::Execution(e.to_string()))?;
        if input_bytes.len() > MAX_PAYLOAD_BYTES {
            return Err(PluginError::PayloadTooLarge);
        }

        let limits = StoreLimitsBuilder::new()
            .memory_size(plugin.memory_limit)
            .instances(1)
            .tables(2)
            .build();
        let mut store = Store::new(
            &self.engine,
            HostState {
                limits,
                logs: Vec::new(),
            },
        );
        store.limiter(|state| &mut state.limits);
        store
            .set_fuel(plugin.fuel_limit)
            .map_err(|e| PluginError::Execution(e.to_string()))?;

        let mut linker: Linker<HostState> = Linker::new(&self.engine);
        if plugin.manifest.capabilities.contains(&Capability::EmitLog) {
            linker
                .func_wrap(
                    "env",
                    "ovf_log",
                    |mut caller: Caller<'_, HostState>, ptr: i32, len: i32| {
                        if ptr < 0 || len < 0 || (len as usize) > MAX_LOG_LINE_BYTES {
                            return;
                        }
                        if caller.data().logs.len() >= MAX_LOG_ENTRIES {
                            return;
                        }
                        let Some(mem) = caller.get_export("memory").and_then(|e| e.into_memory())
                        else {
                            return;
                        };
                        let mut buf = vec![0u8; len as usize];
                        if mem.read(&caller, ptr as usize, &mut buf).is_ok() {
                            if let Ok(line) = String::from_utf8(buf) {
                                caller.data_mut().logs.push(line);
                            }
                        }
                    },
                )
                .map_err(|e| PluginError::Execution(e.to_string()))?;
        }

        let instance = linker
            .instantiate(&mut store, &plugin.module)
            .map_err(|e| PluginError::Execution(e.to_string()))?;

        let memory = instance
            .get_memory(&mut store, "memory")
            .ok_or_else(|| PluginError::Execution("plugin missing exported 'memory'".into()))?;
        let alloc = instance
            .get_typed_func::<i32, i32>(&mut store, "ovf_alloc")
            .map_err(|e| PluginError::Execution(format!("missing ovf_alloc: {e}")))?;
        let validate = instance
            .get_typed_func::<(i32, i32), i64>(&mut store, "ovf_validate")
            .map_err(|e| PluginError::Execution(format!("missing ovf_validate: {e}")))?;

        let in_len = i32::try_from(input_bytes.len()).map_err(|_| PluginError::PayloadTooLarge)?;
        let in_ptr = alloc.call(&mut store, in_len).map_err(map_wasm_trap)?;
        if in_ptr < 0 {
            return Err(PluginError::Execution(
                "ovf_alloc returned negative pointer".into(),
            ));
        }
        memory
            .write(&mut store, in_ptr as usize, &input_bytes)
            .map_err(|e| PluginError::Execution(format!("memory write failed: {e}")))?;

        let packed = validate
            .call(&mut store, (in_ptr, in_len))
            .map_err(map_wasm_trap)?;
        let out_ptr = ((packed as u64) >> 32) as usize;
        let out_len = ((packed as u64) & 0xFFFF_FFFF) as usize;
        if out_len == 0 || out_len > MAX_PAYLOAD_BYTES {
            return Err(PluginError::Execution(format!(
                "invalid plugin output length: {out_len}"
            )));
        }

        let mut out_buf = vec![0u8; out_len];
        memory
            .read(&store, out_ptr, &mut out_buf)
            .map_err(|e| PluginError::Execution(format!("memory read failed: {e}")))?;
        let result: PluginHookResult = serde_json::from_slice(&out_buf)
            .map_err(|e| PluginError::Execution(format!("invalid plugin JSON output: {e}")))?;

        let remaining = store.get_fuel().unwrap_or(0);
        let fuel_consumed = plugin.fuel_limit.saturating_sub(remaining);

        Ok(PluginExecutionReport {
            plugin_id: plugin.manifest.id.clone(),
            result,
            logs: store.into_data().logs,
            fuel_consumed,
        })
    }
}

fn map_wasm_trap(err: wasmtime::Error) -> PluginError {
    if let Some(trap) = err.downcast_ref::<Trap>() {
        if *trap == Trap::OutOfFuel {
            return PluginError::FuelExhausted;
        }
    }
    PluginError::Execution(err.to_string())
}

/// Built-in reference plugin compiled from inline WAT (no ambient WASI imports).
/// Emits a host log and returns a structured validation hook response.
pub const SAMPLE_AUDIT_TAGGER_WAT: &str = r#"
(module
  (import "env" "ovf_log" (func $log (param i32 i32)))
  (memory (export "memory") 1)
  (data (i32.const 1024) "sample-audit-tagger invoked")
  (data (i32.const 2048) "{\"ok\":true,\"errors\":[],\"metadata\":{\"plugin\":\"sample-audit-tagger\",\"verified\":true}}")
  (func (export "ovf_alloc") (param $len i32) (result i32)
    i32.const 4096)
  (func (export "ovf_validate") (param $ptr i32) (param $len i32) (result i64)
    (call $log (i32.const 1024) (i32.const 27))
    ;; return (2048 << 32) | 83
    (i64.or
      (i64.shl (i64.const 2048) (i64.const 32))
      (i64.const 83)))
)
"#;

pub fn sample_plugin_manifest() -> PluginManifest {
    PluginManifest {
        id: "sample-audit-tagger".into(),
        label: "Sample Audit Tagger (Wasmtime)".into(),
        version: 1,
        description: Some(
            "Sandboxed reference WebAssembly hook verifying input payload with zero ambient access."
                .into(),
        ),
        capabilities: [
            Capability::ReadInput,
            Capability::EmitLog,
            Capability::ValidateHook,
        ]
        .into_iter()
        .collect(),
        hooks: vec!["ovf_validate".into()],
        fuel_limit: Some(100_000),
        memory_limit_bytes: Some(2 * 1024 * 1024),
        document_hooks: vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn execute_sandboxed_plugin_and_capture_logs_and_fuel() {
        let mut rt = PluginRuntime::new().unwrap();
        rt.register(sample_plugin_manifest(), SAMPLE_AUDIT_TAGGER_WAT.as_bytes())
            .unwrap();

        let report = rt
            .run_validate_hook("sample-audit-tagger", &json!({"amount_vnd": "1000000"}))
            .unwrap();
        assert!(report.result.ok);
        assert_eq!(report.result.metadata["verified"], true);
        assert_eq!(report.logs, vec!["sample-audit-tagger invoked"]);
        assert!(report.fuel_consumed > 0);
    }

    #[test]
    fn infinite_loop_plugin_terminates_with_fuel_exhausted() {
        let loop_wat = r#"
        (module
          (memory (export "memory") 1)
          (func (export "ovf_alloc") (param i32) (result i32) i32.const 1024)
          (func (export "ovf_validate") (param i32 i32) (result i64)
            (loop $inf (br $inf))
            i64.const 0)
        )
        "#;
        let mut rt = PluginRuntime::new().unwrap();
        let manifest = PluginManifest {
            id: "spin-loop".into(),
            label: "Loop".into(),
            version: 1,
            description: None,
            capabilities: [Capability::ReadInput, Capability::ValidateHook]
                .into_iter()
                .collect(),
            hooks: vec!["ovf_validate".into()],
            fuel_limit: Some(5_000),
            memory_limit_bytes: None,
            document_hooks: vec![],
        };
        rt.register(manifest, loop_wat.as_bytes()).unwrap();
        assert!(matches!(
            rt.run_validate_hook("spin-loop", &json!({})),
            Err(PluginError::FuelExhausted)
        ));
    }

    fn validator(id: &str, memory_limit_bytes: Option<usize>) -> PluginManifest {
        PluginManifest {
            id: id.into(),
            label: id.into(),
            version: 1,
            description: None,
            capabilities: [Capability::ReadInput, Capability::ValidateHook]
                .into_iter()
                .collect(),
            hooks: vec!["ovf_validate".into()],
            fuel_limit: None,
            memory_limit_bytes,
            document_hooks: vec![],
        }
    }

    #[test]
    fn memory_input_and_output_bounds_are_enforced() {
        let mut rt = PluginRuntime::new().unwrap();
        // Four 64 KiB pages exceed the declared one-page limit, so the guest never runs.
        let greedy = r#"(module (memory (export "memory") 4)
          (func (export "ovf_alloc") (param i32) (result i32) i32.const 0)
          (func (export "ovf_validate") (param i32 i32) (result i64) i64.const 1))"#;
        rt.register(validator("greedy", Some(64 * 1024)), greedy.as_bytes())
            .unwrap();
        assert!(matches!(
            rt.run_validate_hook("greedy", &serde_json::json!({})),
            Err(PluginError::Execution(_))
        ));

        // The infinite loop would exhaust fuel if the oversized input reached the guest.
        let spin = r#"(module (memory (export "memory") 1)
          (func (export "ovf_alloc") (param i32) (result i32) i32.const 0)
          (func (export "ovf_validate") (param i32 i32) (result i64) (loop $l (br $l)) i64.const 0))"#;
        rt.register(validator("spin", None), spin.as_bytes()).unwrap();
        let oversized = serde_json::json!({ "blob": "x".repeat(MAX_PAYLOAD_BYTES) });
        assert!(matches!(
            rt.run_validate_hook("spin", &oversized),
            Err(PluginError::PayloadTooLarge)
        ));

        let loud = r#"(module (memory (export "memory") 2)
          (func (export "ovf_alloc") (param i32) (result i32) i32.const 0)
          (func (export "ovf_validate") (param i32 i32) (result i64) i64.const 65537))"#;
        rt.register(validator("loud", None), loud.as_bytes()).unwrap();
        assert!(matches!(
            rt.run_validate_hook("loud", &serde_json::json!({})),
            Err(PluginError::Execution(message)) if message.contains("output length")
        ));
    }

    #[test]
    fn manifest_with_unknown_capability_cannot_be_read() {
        let mut manifest = serde_json::to_value(validator("probe", None)).unwrap();
        assert!(serde_json::from_value::<PluginManifest>(manifest.clone()).is_ok());
        manifest["capabilities"] = serde_json::json!(["read_input", "network"]);
        assert!(serde_json::from_value::<PluginManifest>(manifest).is_err());
    }

    #[test]
    fn reject_undeclared_log_or_wasi_imports() {
        let mut rt = PluginRuntime::new().unwrap();
        let no_log_manifest = PluginManifest {
            id: "no-log".into(),
            label: "No Log".into(),
            version: 1,
            description: None,
            capabilities: [Capability::ReadInput, Capability::ValidateHook]
                .into_iter()
                .collect(),
            hooks: vec!["ovf_validate".into()],
            fuel_limit: None,
            memory_limit_bytes: None,
            document_hooks: vec![],
        };
        assert!(matches!(
            rt.register(no_log_manifest, SAMPLE_AUDIT_TAGGER_WAT.as_bytes()),
            Err(PluginError::CapabilityDenied(_))
        ));

        let wasi_wat = r#"
        (module
          (import "wasi_snapshot_preview1" "fd_read" (func (param i32 i32 i32 i32) (result i32)))
          (memory (export "memory") 1)
        )
        "#;
        let manifest = PluginManifest {
            id: "wasi-escape".into(),
            label: "WASI Escape".into(),
            version: 1,
            description: None,
            capabilities: [Capability::ReadInput, Capability::ValidateHook]
                .into_iter()
                .collect(),
            hooks: vec![],
            fuel_limit: None,
            memory_limit_bytes: None,
            document_hooks: vec![],
        };
        assert!(matches!(
            rt.register(manifest, wasi_wat.as_bytes()),
            Err(PluginError::CapabilityDenied(_))
        ));
    }
}
