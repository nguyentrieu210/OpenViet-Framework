# SPEC 001 — Platform architecture

## Purpose

OpenViet-Framework is a domain-neutral, metadata-driven application framework in Rust and React, inspired by Frappe Framework. Downstream business suites (such as `OpenViet-ERP`) build domain modules on top of this framework via `AppManifest` definitions, typed Rust crates (`ovf-core`, `ovf-engine`, `ovf-plugins`, `ovf-server`), and sandboxed Wasmtime plugins.

## Platform contract

- A tenant is an isolation boundary. All persistent records carry an explicit tenant context enforced by PostgreSQL `FORCE ROW LEVEL SECURITY`. Cross-tenant access is forbidden even for guessed identifiers.
- DocType metadata has a stable `(app, name)` identifier and version; it declares fields, constraints, relations, child tables, naming series, display rules, document lifecycle, and declarative workflows. Existing records are never silently discarded.
- Document writes are atomic, validated, and authorized server-side. Draft, submitted, and cancelled are distinct states. Submission is transactional and cannot be undone by editing a posted record; corrections use authorized workflows or reversal records.
- Row-level and field-level permissions apply consistently to forms, bulk actions, APIs, exports, reports, and plugin calls. Authorization is deny-by-default (Cedar). Rauthy / OIDC provides identity; the framework owns business authorization.
- PostgreSQL is the transactional source of truth; SQLx provides database access. Valkey is disposable cache, not authoritative storage. Monetary or exact-precision fields use decimal strings and exact decimal arithmetic.
- Workbench exposes apps, commands, and document panels dynamically from registries. Opening the same document focuses its existing tab. Tabs close independently; left navigation remains fixed. Resizing does not unmount document content. Layout persists by user and workspace; keyboard access and responsive layout are required.
- Forms, lists, and filters are generated from metadata; downstream apps can mount specialized panels alongside framework panels. Client-side constraints improve UX but never replace server validation.
- Applications compose via `AppRegistry` with topological dependency loading and cycle detection. Transactional outbox and idempotency keys prevent duplicated side effects.
- Reports obey tenant isolation and permission boundaries. Document history, approvals, configuration changes, and security-sensitive actions are attributable and auditable.
- Plugin execution is isolated through capability-limited Wasmtime interfaces with explicit fuel/memory limits and zero ambient access to files, network, or database.

## Technology

Rust, Axum, Tokio, SQLx, PostgreSQL, Valkey, Rauthy (OIDC JWKS), Cedar, GoRules ZEN, Wasmtime, React, TypeScript, Arco Design, Dockview, Vite. Cargo and pnpm workspaces organize the framework repository.
