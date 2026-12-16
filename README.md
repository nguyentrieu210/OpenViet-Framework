# OpenViet-Framework

[Tổng quan OpenViệt và bản đồ mã nguồn](docs/ban-do-ma-nguon.md) · [Giao diện dùng chung](docs/frontend.md) · [Tích hợp ứng dụng](docs/ecosystem-integration.md) · [Workbench](specs/006-universal-workbench/spec.md)

[Nghiệm thu metadata](docs/nghiem-thu-metadata.md) · [Nghiệm thu bổ sung v16](docs/nghiem-thu-metadata-v16.md) · [Nhập DocPerm v16](docs/nghiem-thu-docperm-v16.md) · [Kiểm chứng mở rộng v16](docs/nghiem-thu-mo-rong-v16.md) · [Nghiệm thu 5 nhóm và đối chứng v16.10.0](docs/nghiem-thu-5-nhom-v16.md) · [Mua hàng](examples/procurement/README.md) · [App mẫu Kho dụng cụ](examples/toolroom/README.md)

OpenViet Framework is a metadata-driven application platform built with Rust and React, inspired by Frappe Framework. It provides organization management, document workflows, a shared Workbench and an app catalog. The web build selects a [portal, ERP or GIS entry point](apps/web/src/App.tsx). [ERP](https://github.com/nguyentrieu210/OpenViet-ERP) and [GIS](https://github.com/nguyentrieu210/OpenVietGis) maintain their own domain APIs. [CAD](https://github.com/nguyentrieu210/OpenVietCAD) and the [3D viewer](deploy/service-apps/viewer) are optional services.

Downstream business suites (such as `OpenViet-ERP` for Accounting, HRM, and enterprise modules) build on top of `OpenViet-Framework` without modifying framework core.

## Independent app SDK

Use `ovf-cli app new inventory --doctype Product` outside this repository. Run `ovf-cli app test inventory` and `ovf-cli app dev inventory` with the matching server installed beside the CLI. See the [Vietnamese app SDK guide](docs/app-sdk.md) for separate repositories, generated JavaScript clients, dependency validation, native modules and signed Marketplace releases.

## Crates & Packages

- `crates/framework` (`ovf-core`): `AppRegistry` with topological multi-app loading (`modules/`), `with_custom_doctypes` runtime overlay, SPEC 018 Frappe DocType JSON importer (`dry_run_frappe_import`), typed `DocType` metadata (20 field types including exact `decimal` strings, child `table`, `unique`, `naming_series`, `link`, and `WorkflowSpec`).
- `crates/engine` (`ovf-engine`): PostgreSQL-backed Document Engine with `FORCE ROW LEVEL SECURITY`, tenant-scoped dynamic custom DocTypes (`ovf.custom_doctype`), tenant-scoped file attachments (`ovf.attachment` + pluggable `BlobStore`), HMAC-SHA256 webhook subscriptions & `FOR UPDATE SKIP LOCKED` outbox dispatcher, tenant-scoped realtime event broadcast, optimistic concurrency, idempotency keys, GoRules ZEN threshold routing, immutable audit trail, production OIDC RS256 JWKS verification (`OidcJwksVerifier` for Rauthy/OIDC) + dev HS256 verifier, Cedar authorization with current directory/membership authority and `manage_schema` administrator RBAC, and `ovf-cli`.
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
| `/setup` | Verified identity creates a fresh organization or selects an existing authorized membership |
| `/apps` | Authorized organization switching and searchable application launcher |
| `/app`, `/studio` | Shared Workbench; Studio entry requires an administrator |
| `/account` | Verified profile, organization/membership administration, invitations and revocable session/logout |
| `/invite` | Addressed one-use invitation acceptance after identity verification |
| `/portal` | Customer collections with ownership, sharing, field masks and data scopes, plus personal notifications |
| `/website` | Visual pages, themes, menus, blog, Web Forms, portal collections and external application authoring |
| `/site/{tenant}/{slug}`, `/forms/{tenant}/{slug}` | Explicitly published pages and forms |
| `/blog/{tenant}[/{slug}]` | Published blog index/articles using the tenant theme/menu |
| `/catalog` | Public verified native application catalog and signed package downloads |
| `/marketplace`, `/admin` | Administrator package activation, optional provider-backed commerce and system administration |

The launcher and account pages retain the mounted Workbench for the same verified user, preserving unsaved forms during in-app navigation. Signing out or changing user/tenant discards that mounted session. A developer-token form is available only when the server advertises development HS256 authentication.

See [Identity setup](docs/identity.md) for Rauthy/OIDC client configuration, SMTP and Google provider setup, tenant claims, session behavior and the required deployment settings. Registration does not grant business data access. Optional identity actions clearly report when the provider is not configured; the frontend does not emulate password handling or email delivery. Self-service organization creation, addressed invitations, organization switching and server-issued session revocation are implemented; see [Organizations](docs/organizations.md). Organization membership does not define an ERP Company hierarchy. Website, Web Form and portal engines are now included; their published configurations never grant data access by themselves.

## Version 1.3 capabilities

See [Release scope and operating limits](docs/release-v1.3.0.md), [Frappe capability map](docs/frappe-feature-matrix.md), [release handoff checklist](docs/release-readiness.md), [Data contracts](docs/data-experience.md), [large data operations](docs/large-data-operations.md), [Workbench experience](docs/workbench-experience.md), [CMS/views/native PDF](docs/cms-views-server-pdf.md), [Organizations](docs/organizations.md), and [signed Marketplace](docs/signed-marketplace.md).

The release includes published Calendar/Kanban/Gantt/Tree configurations, a visual CMS, embedded-font server PDF, durable background imports/reports/exports and chunked recovery archives. Signed native metadata/WASM packages require operator trust and tenant administrator activation. Optional Stripe code has a fake-provider test path; live credentials, prices, webhooks and commerce activation remain deployment work. A feature matrix or route list does not establish passing acceptance or production deployment.

The shared entry belongs to Framework; GIS and ERP retain separate repositories and domain backends. Frappe compatibility means reviewed DocType metadata conversion; it does not run Frappe Python apps, Bench backups or ERPNext/HRMS business modules.

## Architecture and specifications

See [SPEC 001](specs/001-platform-architecture/spec.md), [SPEC 002](specs/002-rust-framework-core/spec.md), [SPEC 003](specs/003-doctype-document-engine/spec.md), [SPEC 004](specs/004-database-and-migrations/spec.md), [SPEC 005](specs/005-identity-and-permissions/spec.md), [SPEC 006](specs/006-universal-workbench/spec.md), [SPEC 007](specs/007-metadata-driven-ui/spec.md), [SPEC 008](specs/008-workflow-and-automation/spec.md), [SPEC 009](specs/009-reporting-and-printing/spec.md), [SPEC 018](specs/018-frappe-compatibility/spec.md), [SPEC 019](specs/019-plugin-sdk-and-marketplace/spec.md), [SPEC 020](specs/020-ai-and-mcp/spec.md), [SPEC 022](specs/022-app-registry/spec.md), [SPEC 023](specs/023-website-portal/spec.md), [SPEC 024](specs/024-data-experience/spec.md), [SPEC 025](specs/025-data-operations/spec.md), [SPEC 026](specs/026-tenant-archives/spec.md), [SPEC 027](specs/027-organizations-and-identity/spec.md), [scope](specs/README.md), [AGENTS.md](AGENTS.md), and [upstream references](docs/upstream.md).

Licensed under the [Apache License 2.0](LICENSE).
