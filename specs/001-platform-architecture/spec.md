# SPEC 001 — Enterprise platform architecture

## Purpose

OpenVietFramework is a metadata-driven enterprise application framework and ERP suite, with independently implemented behavior compatible where specified with the Frappe ecosystem. It is a modular monolith with a Rust server and a React workbench.

## Platform contract

- A tenant is an isolation boundary; a company is a legal and accounting boundary within a tenant. All persistent records carry an explicit tenant context, and company-scoped records carry a company reference. Cross-tenant access is forbidden even for guessed identifiers.
- DocType metadata has a stable identifier and version; it declares fields, constraints, relations, child tables, indexes, display rules and document lifecycle. Metadata migrations are explicit and reversible where possible. Existing records are never silently discarded.
- Document writes are atomic, validated and authorized server-side. Draft, submitted and cancelled are distinct states. Submission is transactional and cannot be undone by editing a posted record. Corrections use authorized reversal/amendment.
- Row-level and field-level permissions apply consistently to forms, bulk actions, APIs, exports, reports and plugin calls. Authorization is deny-by-default. Rauthy provides OIDC identity; the platform owns business authorization.
- PostgreSQL is the transactional source of truth; SQLx provides database access. Valkey is disposable cache, not authoritative business storage. Files use tenant-scoped object storage. Monetary calculations use exact decimal arithmetic with explicit currency and rounding rules.
- Workbench exposes modules, commands and document panels from registries. Opening the same document focuses its existing tab. Tabs close independently; left navigation remains fixed. Resizing does not unmount document content. Layout persists by user and workspace; keyboard access and responsive layout are required.
- Forms, lists and filters are generated from metadata; modules can provide specialized views. Client-side constraints improve UX but never replace server validation.
- Business modules are isolated by public typed service contracts. Journal posting is balanced and immutable, inventory valuation is reproducible and payroll rules are versioned. Transactional outbox and idempotency prevent duplicated effects.
- Reports obey record and field permissions. Document history, approvals, configuration changes and security-sensitive actions are attributable and auditable.
- Plugin execution is isolated through capability-limited Wasmtime interfaces; no ambient access to files, network or database. MCP tools use the same permissions and audit boundaries as human actions.
- Compatibility imports use explicit mapping, dry-run validation, conflict reporting and reconciliation. Compatibility claims require equivalent business outcomes on versioned fixtures, not merely matching field names.

## Initial baseline boundary

A local development slice exposes sample Employee metadata and displays a preview form. The core supports required fields, basic types, unknown-field rejection and lifecycle transition validation. No persistent write endpoint is exposed before tenant isolation and authorization exist. This baseline is not an ERP deployment.

## Technology

Rust, Axum, Tokio, SQLx, PostgreSQL, Valkey, Rauthy, React, TypeScript, Arco Design, Dockview, Vite, Wasmtime, Tauri, Flutter, S3-compatible storage, OpenAPI, WebSocket, MCP. Cargo and pnpm workspaces organize the monorepo.
