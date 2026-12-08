# OpenViet-Framework

An independent metadata-driven enterprise platform in Rust and React, inspired by Frappe Framework, ERPNext and Frappe HR.

**Early development — not production ERP.** The platform baseline includes an `AppRegistry` with app-namespaced typed `DocType` metadata (8 field types including exact `decimal` strings, ISO `date`, `select` and cross-DocType `link`), stateless server-side validation (`/api/doctypes/{app}/{name}/validate`), and a dynamic Dockview Workbench with command palette (`Ctrl+K`) and persisted layout. The P0 development runtime adds a PostgreSQL-backed approval service, Cedar policy, decimal money and versioned ZEN decisions, with an optional Temporal worker. No production identity, public persistent write API, payroll or accounting is implemented. See [P0 runtime](docs/p0-runtime.md).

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

See [SPEC 001](specs/001-platform-architecture/spec.md), [SPEC 002](specs/002-rust-framework-core/spec.md), [SPEC 006](specs/006-universal-workbench/spec.md), [SPEC 007](specs/007-metadata-driven-ui/spec.md), [scope](specs/README.md), [AGENTS.md](AGENTS.md) and [upstream references](docs/upstream.md).

Public repository; licensing decision pending. No third-party ERP source has been copied into this initial baseline. Public visibility does not itself grant an open-source license.
