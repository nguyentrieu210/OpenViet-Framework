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
