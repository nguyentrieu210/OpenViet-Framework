# SPEC 019 — Plugin SDK and marketplace

## Purpose

`ovf-plugins` provides a capability-limited WebAssembly (`Wasmtime`) plugin runtime for extending document validation, computed metadata, and domain hooks without exposing ambient filesystem, network, environment, or database access.

## Sandbox and resource limits

- Plugins execute inside an isolated `wasmtime::Engine` and per-invocation `wasmtime::Store` with no WASI filesystem, socket, clock, or environment capabilities granted by default.
- FR-001 Every execution enforces deterministic execution bounds:
  - **CPU fuel budget**: `consume_fuel(true)` with bounded fuel per call (default `200_000`, configurable max `2_000_000`), terminating infinite loops safely with `FuelExhausted`.
  - **Memory cap**: linear memory bounded via `StoreLimitsBuilder` (default 4 MiB per invocation).
  - **Payload cap**: JSON input/output payloads bounded to 64 KiB.

## Capability manifest and host ABI

- Every plugin declares a `PluginManifest` (`id`, `label`, `version`, `capabilities`, `hooks`) validated on registration.
- FR-002 Supported baseline capabilities: `read_input`, `emit_log`, `validate_hook`. Plugins requesting undeclared or unknown capabilities are rejected at registration.
- Guest module ABI (pure WebAssembly memory interface, zero WASI requirement):
  - Exports `memory`, `ovf_alloc(len: i32) -> i32`, and hook entrypoints such as `ovf_validate(ptr: i32, len: i32) -> i64` returning packed `(out_ptr << 32) | out_len` pointing to a UTF-8 JSON `PluginHookResult { ok: bool, errors: Vec<PluginValidationIssue>, metadata: Value }`.
  - Optional host import `env::ovf_log(ptr: i32, len: i32)` is wired only when `emit_log` capability is granted and appends bounded log entries to the invocation trace.
- Plugin execution never bypasses tenant isolation, Cedar authorization, or core `DocType::validate` invariants.

## Signed marketplace distribution

OpenViet GIS Server is an optional signed service application with its own installation, data, readiness, activation and owner confirmation. It requires neither ERP nor the GIS Workbench. A Cloud export requires permission to download the source and explicit consent to copy it to a ready GIS Server. The destination independently authenticates the user and checks project permissions before publishing.


FR-003 Native metadata/WASM packages are signed over exact payload bytes by an operator-trusted publisher. Publisher identity is covered by the signature. Packages declare bounded capabilities, which must be allowed by operator trust and accepted by a tenant administrator. WASM hooks may target only the package's own declared DocTypes. No package changes the global trust policy.

Public catalog/download endpoints expose verified releases. Operator provisioning loads code, and tenant installation activates a reviewed version and digest. A retained installation can continue running if its entire DocType definitions, dependency declarations and subscription requirement match the latest verified runtime schema. Tenant metadata advertises the installed release. A change to those runtime schema contracts requires the tenant to review the newer release before its data routes can resume. Missing pins, revoked consent or paid access, disabled applications and unavailable dependencies deny access.

Each supported signed release has its own validation plugin runtime selected from the authenticated tenant's installed digest. Operator-provisioned hooks remain independently registered. Ordinary document writes lock and recheck the written app's exact installation and any required entitlement after validation. Dependencies are checked during release selection, and changes to them apply on subsequent requests. The legacy installer enforces the same signed release and anti-downgrade checks.

Tenant administrators can preview installation for an exact reviewed release without modifying tenant state. Preview and installation share the installed-release verification, accepted capability, entitlement and dependency checks. Direct and transitive dependencies are checked against authoritative tenant installation state and the registered runtime. Disabling a signed installation retains its installed version and digest.

Operators can preflight a proposed package directory and publisher trust file using the same signature, registration and supported Wasm checks as server startup. This reports the verified identity and digest of each release and whether its runtime schema is supported. Preflight does not open an HTTP listener, connect to a database or activate an installation.

## Guarded tenant rollouts

An administrator can review a newer signed release of an active module with the same DocTypes, dependencies and subscription requirement. Planning is read-only. A reviewed plan identifies the tenant, publisher, exact source and target versions and payload digests, release chain, dependency graph, installation revisions and required capabilities. Applying it requires explicit consent. A stale or cross-tenant plan cannot change the installation. The transaction rechecks installation and dependency state and required entitlements, updates the single tenant pin and records the transition in the security audit. It preserves unrelated settings and business data.

Recovery requires a newer signed release whose parsed payload equals an earlier verified release of the same app apart from app version and previous digest. This preserves monotonic version checks. Service deployments, schema changes and data patches are outside this operation.

## Optional commerce

Checkout prices, payment endpoints and return URLs are server configuration. Browser redirects never grant application access. Signed raw-body subscription webhooks update a tenant-scoped entitlement transactionally with an immutable replay identity. Duplicate, older or conflicting events cannot revive revoked access. A new verified subscription can restore access to preserved data.

Billing entitlements and replay/security records are not restorable business data. Logical backup/restore cannot regrant a revoked license. Test adapters never represent completed real payments.
