# SPEC 019 — Plugin SDK and marketplace

## Purpose

`ovf-plugins` provides a capability-limited WebAssembly (`Wasmtime`) plugin runtime for extending document validation, computed metadata, and domain hooks without exposing ambient filesystem, network, environment, or database access.

## Sandbox and resource limits

- Plugins execute inside an isolated `wasmtime::Engine` and per-invocation `wasmtime::Store` with no WASI filesystem, socket, clock, or environment capabilities granted by default.
- Every execution enforces deterministic execution bounds:
  - **CPU fuel budget**: `consume_fuel(true)` with bounded fuel per call (default `200_000`, configurable max `2_000_000`), terminating infinite loops safely with `FuelExhausted`.
  - **Memory cap**: linear memory bounded via `StoreLimitsBuilder` (default 4 MiB per invocation).
  - **Payload cap**: JSON input/output payloads bounded to 64 KiB.

## Capability manifest and host ABI

- Every plugin declares a `PluginManifest` (`id`, `label`, `version`, `capabilities`, `hooks`) validated on registration.
- Supported baseline capabilities: `read_input`, `emit_log`, `validate_hook`. Plugins requesting undeclared or unknown capabilities are rejected at registration.
- Guest module ABI (pure WebAssembly memory interface, zero WASI requirement):
  - Exports `memory`, `ovf_alloc(len: i32) -> i32`, and hook entrypoints such as `ovf_validate(ptr: i32, len: i32) -> i64` returning packed `(out_ptr << 32) | out_len` pointing to a UTF-8 JSON `PluginHookResult { ok: bool, errors: Vec<PluginValidationIssue>, metadata: Value }`.
  - Optional host import `env::ovf_log(ptr: i32, len: i32)` is wired only when `emit_log` capability is granted and appends bounded log entries to the invocation trace.
- Plugin execution never bypasses tenant isolation, Cedar authorization, or core `DocType::validate` invariants.

## Signed marketplace distribution

Native metadata/WASM packages are signed over exact payload bytes by an operator-trusted publisher. Publisher identity is covered by the signature. Packages declare bounded capabilities, which must be allowed by operator trust and accepted by a tenant administrator. WASM hooks may target only the package's own declared DocTypes. No package changes the global trust policy.

Public catalog/download endpoints expose verified releases. Operator provisioning loads code; tenant installation activates a reviewed version/digest. A package application is denied before installation, after disable, on version mismatch or without a required current entitlement. The legacy installer must enforce the same checks. Compatible updates preserve data; release chains, schema compatibility and anti-downgrade checks apply.

Tenant administrators can preview installation for an exact reviewed release without modifying tenant state. Preview and installation share the installed-release verification, accepted capability, entitlement and dependency checks. Direct and transitive dependencies are checked against authoritative tenant installation state and the registered runtime. Disabling a signed installation retains its installed version and digest.

## Optional commerce

Checkout prices, payment endpoints and return URLs are server configuration. Browser redirects never grant application access. Signed raw-body subscription webhooks update a tenant-scoped entitlement transactionally with an immutable replay identity. Duplicate, older or conflicting events cannot revive revoked access. A new verified subscription can restore access to preserved data.

Billing entitlements and replay/security records are not restorable business data. Logical backup/restore cannot regrant a revoked license. Test adapters never represent completed real payments.
