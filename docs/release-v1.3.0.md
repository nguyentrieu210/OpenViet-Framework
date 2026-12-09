# OpenViet Framework 1.3 — Identity, Website and Application Experience

This release extends the common Framework runtime and Workbench. GIS, ERP and other domain applications remain separate repositories. The launcher may link to those applications; an application link does not migrate its backend, transfer a bearer token, or grant access to its data.

## Implemented scope

| Area | Behavior in this release |
| --- | --- |
| Entry and identity | Public home, login, provider registration/recovery/verification entry points, OIDC authorization code with PKCE, account view, application launcher and pending-access screen. Passwords, Google federation and identity verification remain the configured provider's responsibility. |
| Website | Tenant-owned page blocks, ordered content, escaped preview, explicit publish/withdraw, optimistic revisions and immutable history. Public requests never return drafts. |
| Web Forms | Explicit target and field allowlist, metadata validation, optional anonymous draft creation, retry idempotency and bounded request rates. Published forms are pinned to reviewed schema versions and require republication after schema changes. |
| Portal | Published collections with server-authorized records, search and paging. Website users require explicit read grants and do not enter Workbench/Studio. Ownership, read shares, masks and Link scopes remain authoritative. |
| Application catalog | Manage registered application activation/version metadata; explicit disabling blocks document access, search and attachment IDs. Re-enabling retains documents. External application links are role-filtered. |
| Metadata | Twenty field types, child tables, exact decimal strings, typed visibility/required/read-only conditions, workflow conditions and ordered role routing. |
| Data experience | Server search/filter/sort/pagination, saved browser views, exact-record navigation, complete CSV export, copy/amend with source provenance and optimistic version checks. |
| Import | Bounded CSV/XLSX parsing, sheet choice, column mapping, preview, per-row apply and safe retries. |
| Reports and dashboards | Multiple aggregates, complete-scope totals, paged results, persistent report definitions, personal/team dashboard layouts and bounded concurrent widget requests. |
| Print | Safe field-based templates, selected columns, letterhead/footer, paper/orientation and browser print/Save as PDF. |
| Authorization | Authoritative active/suspended tenant directory, named roles mapped to Cedar capabilities, field masks, owner rules, mandatory Link-value scopes and expiring/revocable read shares. |
| Collaboration | Immutable comments and assignments, permission-checked recipients, exact-record notifications. |
| Jobs and email | Durable interval schedules, fenced leases, reclaim/retry/backoff, execution deadlines and optional TLS SMTP delivery of trusted notifications. |
| Backup | Full tenant snapshot including business records, configuration, audit, attachments and published/draft website content; checksums, validation and insert-only restoration. Blob operations are serialized against reconciliation. |
| Extensions | Operator-provisioned WASM document validation bindings for create/update/submit/workflow, with capability/fuel/memory boundaries and no ambient filesystem/network access. |

The twenty field types are text, textarea, integer, decimal, boolean, date, datetime, time, email, url, phone, color, json, rich_text, attach, image, geolocation, select, link and table. Rich text is Markdown source with escaped rendering. Password fields imported from Frappe are rejected instead of being converted into visible text.

## Data and security contracts

List filters, owner checks, shares and trusted scopes execute before counts and pagination. A share relaxes the ownership condition only; it does not add a missing DocType grant, remove field masks, override scopes or permit writes. Tenant directory changes are resolved on every authenticated request, so an old token cannot keep a suspended or revoked directory role.

System-user role capabilities retain the framework's existing fallback on DocTypes without configured permission rules. A custom role mapped to Editor is therefore not automatically restricted to only the DocTypes listed in its explicit rules. Configure the full permission matrix and Link scopes for business roles. Website users require explicit permissions and retain own-record/read-share restrictions.

Decimal values remain strings from metadata through browser editing, queries and aggregate responses. Sum/min/max use arbitrary precision; averages round once to 18 fractional places using ties-to-even. Datetime storage accepts timezone-qualified values with PostgreSQL microsecond precision. PATCH preserves omitted values; explicit null or an empty child array clears a value.

Attach/Image UUIDs must resolve to tenant-owned attachment metadata and a parent record the caller can currently read. Image fields additionally require image MIME metadata. Stored MIME checks do not constitute image decoding or antivirus scanning.

## Bounded behavior

- List pages: at most 100 records. Report response pages: at most 1,000 rows.
- Reports and full export: at most 100,000 matching documents or 32 MiB estimated data; exceeding the limit produces an error, never a successful partial total. Aggregation executes in Rust over a bounded consistent snapshot, not in a data warehouse.
- Raw import: 5 MiB upload, 5,000 rows, 100 columns, 64 KiB per cell; XLSX decompression is capped at 32 MiB. Import commits independently per row and preserves stable batch/row identifiers on retry.
- Global search: at most 64 DocTypes per request with explicit completeness indicators.
- Public form throttle: 60 submissions per form per minute per process. Multi-instance deployments need an edge/shared rate limiter for a cluster-wide quota.
- Full tenant backup: 64 MiB and 50,000 rows. Large installations should use infrastructure PostgreSQL/blob backups. Restoration inserts missing records and rejects changed existing records; it is not an overwrite rollback of a live tenant.
- Blob upload/delete/snapshot/restore/reconciliation share a tenant lock. Concurrent operations may return 409 and should be retried. Direct object-store administration is outside this lock.
- SMTP delivery is at least once. A stable Message-ID assists deduplication; it does not promise exactly-once delivery. Every delivery rechecks active membership and document read access.

## Deployment and migration

1. Back up the target database and object storage using the existing operations procedure.
2. Build the API and web from the same release commit. Do not pair this web bundle with an older API.
3. Apply migrations with the non-superuser NOBYPASSRLS application role. This release adds query options, platform security/jobs state, site content/history and scope/share support through migrations 0010–0013.
4. Configure the identity provider and client redirects using [identity.md](identity.md). Provider registration, Google federation and password recovery need provider-side configuration; frontend routes alone do not enable those services.
5. Enable the worker with OVF_OUTBOX_WORKER=1 when background schedules, outbox delivery or SMTP jobs are needed.
6. Configure SMTP only if notification emails are desired. OVF_SMTP_HOST and OVF_SMTP_FROM must be set together; OVF_SMTP_MODE is starttls (default, port 587) or tls (port 465). OVF_SMTP_USERNAME and OVF_SMTP_PASSWORD are an optional pair. Credentials stay in server deployment secrets, outside tenant backups and browser settings.
7. Optionally set OVF_PLUGINS_DIR to an operator-controlled package directory. Each child directory contains manifest.json and plugin.wasm. A manifest's document_hooks binds exact app/doctype names and phases. Plugin validation rejects a document before persistence; it does not mutate documents or execute arbitrary tenant scripts.
8. Review system/website users, business role capabilities, field rules, data scopes and published forms before exposing customer workflows. Application disabling keeps a persisted disabled override instead of deleting business data.

Use OVF_API_PROXY to point Vite development/preview at an isolated API; the default remains http://127.0.0.1:8080.

## Verification gates

The repository includes memory and live-PostgreSQL equivalents for typed queries, large exact aggregates, import retries, scoped access, read sharing, attachment reference checks, application activation and website publication. The live tests require a disposable DATABASE_URL using a NOBYPASSRLS role:

```sh
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo test --workspace -- --ignored --test-threads=1
corepack pnpm typecheck
corepack pnpm build
node --test packages/workbench/tests/field-values.test.mjs
```

The Playwright suite covers identity browser protocol fixtures separately from real API sessions, the Workbench, a 1,005-record query/import/report journey, website publishing/public submissions and portal isolation. Real identity-provider integration and real SMTP acceptance are distinct deployment checks; unit mocks do not establish those integrations.

## Deliberate boundaries

This is an OpenViet application-platform release, not a claim of full Frappe/ERPNext equivalence. It does not implement self-service organization creation and multi-organization membership switching, general tenant-authored Python/JavaScript scripts, arbitrary HTML templates, a server PDF renderer, full CMS themes/blog/menu tooling, a public third-party marketplace with billing/signature distribution, or Frappe backup/app execution compatibility.

Generic draft deletion is withheld until reference races and immutable retention have a defined policy. Calendar/Kanban/Gantt/tree special-purpose views and advanced chart designers are not part of this release. GIS maps and ERP business modules continue to live in their domain repositories.
