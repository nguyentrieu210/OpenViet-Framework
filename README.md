# OpenViet-Framework

An independent metadata-driven enterprise platform in Rust and React, inspired by Frappe Framework, ERPNext and Frappe HR.

**Early development — not production ERP.** The platform baseline includes:
- `ovf-core`: `AppRegistry` with app-namespaced typed `DocType` metadata (8 field types including exact `decimal` strings, ISO `date`, `select` and cross-DocType `link`) and document lifecycle validation.
- `ovf-engine`: PostgreSQL-backed Document Engine with `FORCE ROW LEVEL SECURITY` per tenant, optimistic concurrency (`version`), idempotency keys, immutable audit trail, transactional outbox, HS256 JWT verification (`TokenVerifier` trait for OIDC/Rauthy) and deny-by-default Cedar authorization.
- `ovf-server` & `@openviet-framework/web`: dynamic Dockview Workbench with `Ctrl+K` Command Palette, persisted layout, dynamic List View, CRUD/Submit/Cancel forms and Audit Trail viewer.
- `ovf-enterprise`: P0 approval runtime with GoRules ZEN decisions and optional Temporal worker. See [P0 runtime](docs/p0-runtime.md).

No production OIDC provider, payroll or accounting module is deployed yet. Document APIs fail closed (`503`) unless `OVF_AUTH_SECRET` and `DATABASE_URL` (or `OVF_DEV_MEMORY_STORE=1` for ephemeral local testing) are configured.

## Stack

Rust / Axum / Tokio; React / TypeScript / Arco Design / Dockview / Vite. Planned infrastructure: PostgreSQL / SQLx, Valkey, Rauthy, S3, Wasmtime, Tauri, Flutter, OpenAPI, WebSocket and MCP. No Python backend or Tailwind.

## Local development

```sh
cargo test --workspace
cargo run -p ovf-server
corepack pnpm install
corepack pnpm dev
```

API: http://127.0.0.1:8080 ; Web: http://127.0.0.1:5173. Vite proxies /api. Both are loopback-only development services.

## Architecture and contribution

See [SPEC 001](specs/001-platform-architecture/spec.md), [SPEC 002](specs/002-rust-framework-core/spec.md), [SPEC 003](specs/003-doctype-document-engine/spec.md), [SPEC 004](specs/004-database-and-migrations/spec.md), [SPEC 005](specs/005-identity-and-permissions/spec.md), [SPEC 006](specs/006-universal-workbench/spec.md), [SPEC 007](specs/007-metadata-driven-ui/spec.md), [SPEC 008](specs/008-workflow-and-automation/spec.md), [scope](specs/README.md), [AGENTS.md](AGENTS.md) and [upstream references](docs/upstream.md).

Public repository; licensing decision pending. No third-party ERP source has been copied into this initial baseline. Public visibility does not itself grant an open-source license.
