# OpenViet-Framework

A domain-neutral, metadata-driven application framework in Rust and React, inspired by Frappe Framework.

Downstream business suites (such as `OpenViet-ERP` for Accounting, HRM, and enterprise modules) build on top of `OpenViet-Framework` without modifying framework core.

## Crates & Packages

- `crates/framework` (`ovf-core`): `AppRegistry` with topological multi-app loading (`modules/`), `with_custom_doctypes` runtime overlay, SPEC 018 Frappe DocType JSON importer (`dry_run_frappe_import`), typed `DocType` metadata (20 field types including exact `decimal` strings, child `table`, `unique`, `naming_series`, `link`, and `WorkflowSpec`).
- `crates/engine` (`ovf-engine`): PostgreSQL-backed Document Engine with `FORCE ROW LEVEL SECURITY`, tenant-scoped dynamic custom DocTypes (`ovf.custom_doctype`), tenant-scoped file attachments (`ovf.attachment` + pluggable `BlobStore`), HMAC-SHA256 webhook subscriptions & `FOR UPDATE SKIP LOCKED` outbox dispatcher, tenant-scoped realtime event broadcast, optimistic concurrency, idempotency keys, GoRules ZEN threshold routing, immutable audit trail, production OIDC RS256 JWKS verification (`OidcJwksVerifier` for Rauthy/OIDC) + dev HS256 verifier, deny-by-default Cedar authorization (`manage_schema` Admin RBAC), and `ovf-cli`.
- `crates/plugins` (`ovf-plugins`): capability-limited Wasmtime plugin sandbox (fuel & memory limits, zero ambient WASI/FS/network access).
- `crates/server` (`ovf-server`): reusable Axum framework router library (`/api/openapi.json`, `/api/mcp` SPEC 020 JSON-RPC 2.0, `/api/import/frappe` SPEC 018, `/api/events` SSE realtime stream, `/api/custom-doctypes`, `/api/docs/*`, `/api/attachments/*`, `/api/webhooks`, `/api/outbox/dispatch`, `/api/plugins/*`) and standalone dev server loading bundled `examples/demo-app/app.json` plus any manifests in `modules/` or `OVF_MODULES_DIR`.
- `packages/workbench` (`@openviet-framework/workbench`) & `apps/web` (`@openviet-framework/web`): reusable, extensible Dockview Workbench package with Business/Developer Studio modes, responsive navigation and Enterprise/light/dark themes (`WorkbenchApp` with `extensions` API & live SSE auto-refresh), `Ctrl+K` Command Palette, persisted layout, List/CRUD/Workflow/Audit/Attachments panels, live **DocType Builder & Frappe Importer** UI (create/edit/version-history/safe-delete), **RBAC & Field-Level Permissions** editor, and **Outbox & Webhooks** panel.
- `apps/desktop` (`ovf-desktop`): minimal-capability Tauri 2 desktop shell wrapping `@openviet-framework/web` for Windows, macOS, and Linux.

Document write APIs fail closed (`503`) unless `OVF_OIDC_JWKS_URL` (or `OVF_AUTH_SECRET`) and `DATABASE_URL` (or `OVF_DEV_MEMORY_STORE=1`) are configured.

## Stack

Rust / Axum / Tokio / SQLx / PostgreSQL / Cedar / GoRules ZEN / Wasmtime; React / TypeScript / Arco Design / Dockview / Vite. No Python server runtime or Tailwind CSS.

## Local development

```sh
cargo test --workspace
cargo run -p ovf-server
corepack pnpm install
corepack pnpm dev
```

API: http://127.0.0.1:8080 ; Web: http://127.0.0.1:5173. Vite proxies `/api`. See [Local development](docs/local-dev.md) for PostgreSQL RLS and OIDC setup, [Production deployment](docs/production-deploy.md) for Docker Compose (Postgres 17 + MinIO S3 + Valkey + Caddy + optional Rauthy OIDC), and [Operations & Backup/Restore](docs/operations.md) for production guardrails, backup/restore, and load testing.

## User entry and shared identity

The web client now starts at a public OpenViet entry page. `ApplicationShell` provides the account journey and mounts the existing `WorkbenchApp` only after the API verifies workspace access. Downstream suites can import `ApplicationShell` with the same brand and extension props; direct `WorkbenchApp` embedding remains supported, including metadata-only development previews. The standard protected entry does not grant an anonymous Workbench session.

| Route | Behavior |
| --- | --- |
| `/` | Public home with login and registration entry points |
| `/login` | Authorization-code login with S256 PKCE and a fixed callback |
| `/signup` | Registration through the configured identity provider |
| `/forgot-password`, `/verify-email` | Provider recovery and verification guidance |
| `/auth/callback` | One-use code exchange and API identity verification |
| `/setup` | Verified identity awaiting administrator-assigned workspace access |
| `/apps` | Searchable catalog of applications registered by the server |
| `/app`, `/studio` | Shared Workbench; Studio entry requires an administrator |
| `/account` | Verified account/workspace details, provider account settings and logout |
| `/portal` | Customer collections with ownership, sharing, field masks and data scopes, plus personal notifications |
| `/website` | Website, Web Form, portal collection and external application authoring |
| `/site/{tenant}/{slug}`, `/forms/{tenant}/{slug}` | Explicitly published pages and forms |
| `/marketplace`, `/admin` | Registered application management and system administration |

The launcher and account pages retain the mounted Workbench for the same verified user, preserving unsaved forms during in-app navigation. Signing out or changing user/tenant discards that mounted session. A developer-token form is available only when the server advertises development HS256 authentication.

See [Identity setup](docs/identity.md) for Rauthy/OIDC client configuration, SMTP and Google provider setup, tenant claims, session behavior and the required deployment settings. Registration does not grant business data access. Optional identity actions clearly report when the provider is not configured; the frontend does not emulate password handling or email delivery. Self-service company creation and multi-company membership selection remain outside this release. Website, Web Form and portal engines are now included; their published configurations never grant data access by themselves.

## Version 1.3 capabilities

See [Release scope and operating limits](docs/release-v1.3.0.md), [Data contracts](docs/data-experience.md), [Workbench experience](docs/workbench-experience.md), [Website and Portal specification](specs/023-website-portal/spec.md), and [Typed data experience specification](specs/024-data-experience/spec.md). The shared entry belongs to Framework; GIS and ERP retain separate repositories and domain backends.

## Architecture and specifications

See [SPEC 001](specs/001-platform-architecture/spec.md), [SPEC 002](specs/002-rust-framework-core/spec.md), [SPEC 003](specs/003-doctype-document-engine/spec.md), [SPEC 004](specs/004-database-and-migrations/spec.md), [SPEC 005](specs/005-identity-and-permissions/spec.md), [SPEC 006](specs/006-universal-workbench/spec.md), [SPEC 007](specs/007-metadata-driven-ui/spec.md), [SPEC 008](specs/008-workflow-and-automation/spec.md), [SPEC 009](specs/009-reporting-and-printing/spec.md), [SPEC 018](specs/018-frappe-compatibility/spec.md), [SPEC 019](specs/019-plugin-sdk-and-marketplace/spec.md), [SPEC 020](specs/020-ai-and-mcp/spec.md), [SPEC 022](specs/022-app-registry/spec.md), [scope](specs/README.md), [AGENTS.md](AGENTS.md), and [upstream references](docs/upstream.md).

Licensed under the [Apache License 2.0](LICENSE).
