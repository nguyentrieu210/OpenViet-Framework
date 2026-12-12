# OpenViet Framework 1.3 — Identity, Website and Application Experience

This release extends the shared Rust runtime and React Workbench with organization onboarding, published CMS content, configured document views, native PDF generation, background data transfers, large backup archives and signed application distribution. GIS, ERP and other domain applications keep their own repositories and backends. A launcher link does not migrate an application, forward a bearer token or grant access to its business data.

This document describes implemented code and its contracts. Passing tests, live provider activation and production deployment are separate evidence. Record the exact tested revision and deployment checks in the [release handoff checklist](release-readiness.md). The [Frappe feature matrix](frappe-feature-matrix.md) describes corresponding capabilities and explicit compatibility limits.

## Implemented scope

| Area | Behavior in this release |
| --- | --- |
| Entry and identity | Public home, provider-backed registration/recovery/verification entry points, authorization code with S256 PKCE, configured Google upstream hint, verified identity/profile, account and launcher. Credentials and identity email remain the provider's responsibility. |
| Organizations | An authenticated identity can create a fresh organization or accept an addressed invitation. Transactional idempotency, issuer/subject membership binding, member administration, tenant switching and revocable server sessions are persisted. |
| CMS | Visual page blocks and nested columns, theme presets, navigation menus, blog index/articles, escaped preview, draft/published revisions and immutable history. Future-dated posts remain private until their publication instant. |
| Web Forms | Explicit target/field allowlists, metadata validation, optional anonymous draft creation, retry idempotency and bounded request rates. Publication pins the reviewed schema version; changes require review and republication. |
| Portal | Published collections with server-authorized search and pagination. Website members enter Portal and require explicit read grants; ownership, read shares, field masks and Link scopes remain authoritative. |
| Application distribution | Public signed-package catalog/download, operator publisher trust and capability allowlists, administrator capability acceptance, compatible version-chain updates, disable/re-enable with data preservation and role-filtered external links. |
| Optional commerce | Stripe-hosted checkout and customer-portal adapters use fixed server price mappings. Signed webhooks update durable expiring entitlements with replay, order and terminal-revocation checks. Real provider credentials and commerce activation are deployment work. |
| Metadata | Twenty typed fields, child tables, exact decimals, typed visibility/required/read-only conditions, workflow transitions/conditions and ordered role routing. |
| Lists and navigation | Server search, filters, stable sorting/pagination, browser-saved list preferences, exact-record links, permission-filtered global search and copy/amend provenance. |
| Visual document views | Published metadata configurations for Calendar, Kanban, Gantt and Tree alongside the table. Date windows, unscheduled records, real PATCH operations, parent links and server permissions drive the views. |
| Import | Interactive bounded CSV/XLSX parsing and per-row preview/apply; a separate durable background path uploads chunks, previews mappings, tracks progress/errors and resumes without repeating successful document writes. |
| Reports and dashboards | Multiple exact aggregates, complete-scope totals, paged interactive results, saved definitions and personal/team dashboards. Background report/export tasks persist a complete permitted snapshot and downloadable artifacts under explicit quotas. |
| Print | Safe versioned field templates, letterhead/footer, paper/orientation, browser print and native server PDF with embedded Vietnamese font, wrapping and pagination. |
| Authorization | Current directory and membership resolution, named roles mapped to Cedar capabilities, field masks, owner rules, mandatory Link-value scopes and expiring/revocable read shares. |
| Collaboration | Immutable comments/assignments, permission-checked recipients, exact-record notifications and reconnecting SSE. |
| Jobs and email | Durable schedules, fenced leases/retries/backoff and optional TLS SMTP for trusted business notifications. Data and archive executors run separately from notification/outbox work. |
| Recovery | Existing bounded snapshots plus chunked background tenant archives containing allowed business/configuration/audit rows and attachment bytes. Hash/tenant/schema checks and insert-only restoration preserve conflicting live records. |
| Extensions | Operator-provisioned native metadata and WASM validation bindings, with signed package trust where used, capability/fuel/memory boundaries and no ambient filesystem or network access. |

The twenty fields are text, textarea, integer, decimal, boolean, date, datetime, time, email, url, phone, color, json, rich_text, attach, image, geolocation, select, link and table. Rich text is Markdown/plain source with escaped rendering. Frappe Password fields produce a blocking import conflict. File URLs and HTML need explicit conversion during a Frappe metadata migration.

## Data and authority

Record predicates, owner/share rules and mandatory scopes execute before counts, paging, reports and export. A share relaxes only the ownership condition; it cannot create a missing DocType grant, expose hidden fields, bypass scopes or authorize writes. Each authenticated request resolves current membership/directory authority.

System-user capability roles retain the existing fallback on DocTypes without configured permission rules. Mapping a custom role to Editor does not restrict that role to only the DocTypes named in some explicit rules. Configure the complete permission matrix and Link scopes for each business role. Website members require explicit access and retain ownership/read-share restrictions.

Organization creation never accepts a browser-selected tenant or administrator grant. Invitations are recipient-bound, expiring and stored by hash. Organization sessions expire no later than one hour or the source identity token, are stored by hash and are revocable. Switching tenant remounts the Workbench; it does not reuse unsaved forms from another tenant. OAuth refresh-token storage and provider back-channel logout are outside this session implementation.

Decimals remain strings through forms, filters and result tables. Exact aggregate sums/min/max use arbitrary precision; average rounds once to 18 fractional places with ties-to-even. Datetimes require timezone-qualified values. PATCH preserves omitted fields; explicit null or an empty child array clears a value.

Attach/Image values reference tenant attachment UUIDs and readable parent documents. An image MIME check is metadata validation, not image decoding or antivirus scanning. PDF uses the already-authorized record and recursively masked fields; it cannot read a hidden value by bypassing the document service.

Organization identities, membership/invitation/session authority and commerce entitlement/replay ledgers remain outside tenant logical restore. Restoring business data cannot revive a revoked membership or paid entitlement. Infrastructure recovery must preserve those authorities separately.

## Operating bounds

The limits below are admission/working-set bounds, not a claim that the largest possible workload has been benchmarked on every deployment.

| Path | Default or fixed bound |
| --- | --- |
| List / interactive report page | 100 documents / 1,000 result rows. |
| Interactive report or complete CSV | 100,000 source documents or 32 MiB estimated source data. Exceeding the bound fails explicitly; use the background operation path. |
| Interactive import | 5 MiB upload, 5,000 rows, 100 columns and 64 KiB per cell; XLSX expansion is capped at 32 MiB. |
| Background data operations | Operator-configurable defaults: 5,000,000 rows, 512 MiB upload/artifact, 1 GiB source snapshot, 2 GiB staged data per tenant, 250,000 groups, four active operations and 24-hour retention. Upload chunks are at most 1 MiB. |
| Background XLSX | 16 MiB compressed and 128 MiB expanded by default. Use CSV for a large streaming import; increasing quotas does not turn a workbook parser into an unbounded stream. |
| Visual views | All pages are fetched before drawing, up to 2,000 matching records. More data produces an explicit request to narrow the filter/month. |
| Global search | At most 64 DocTypes per request; completeness and more-results indicators are returned. |
| CMS | At most 100 page blocks and three nested section levels; colors/fonts/widths and navigation URLs are validated presets. |
| Native PDF | 128 KiB text, 64 pages, 8 MiB output, one rendering permit and a 20-second request deadline. A timed-out render retains its permit until it finishes. |
| Logical recovery | Bounded snapshots retain the 64 MiB/50,000-row path. Background archives use bounded chunks and an operator byte quota, default 10 GiB per archive, with no old 50,000-row ceiling. |
| Browser downloads | Supported desktop browsers stream into a selected file. The compatibility fallback buffers at most 64 MiB and explicitly rejects larger downloads. |
| Public forms | 60 submissions per form/minute/process. Cluster-wide admission requires a shared or edge limiter. |

The PostgreSQL-backed background paths persist work and bound per-step memory. The in-memory backend remains a development/test store and materializes tenant data; it is not a durable large-volume deployment. Retention, storage quotas and database/object-store capacity need deployment-specific values.

Import commits each successful row independently. Cancellation does not undo completed imports. A restore adds missing matching records and rejects changed existing records; it is not an overwrite rollback of a live tenant. Blob-operation contention can return Conflict. Interrupted pre-commit blob writes may leave original-content orphan blobs for reconciliation.

Gantt is a start/end/progress visualization, without dependency-based schedule calculation. Tree is a self-Link hierarchy, with explicit cycle/orphan handling, rather than an implementation of Frappe's nested-set storage. Kanban changes a configured select value through ordinary draft PATCH; it does not manufacture workflow transitions.

## Build and activation handoff

1. Build API and web from the same reviewed revision. Apply migrations with the NOSUPERUSER NOBYPASSRLS application role. Migrations 0010–0024 add data operations, archives, organizations, CMS, commerce, role workspaces, form layout, restore journaling, operation permissions and ecosystem event intake.
2. Rehearse moving the running v1.2.1 service to the 1.3 image pair and recovering to v1.2.1. Use the [upgrade and rollback procedure](operations.md#framework-v121-to-v13-upgrade-and-rollback). Configure and verify PostgreSQL and object storage. Keep infrastructure backups independently of logical tenant archives. Follow the maintained [operations procedures](operations.md).
3. Set OVF_OUTBOX_WORKER=1 for schedules, notification delivery, data operations and archive workers. Check queue progress and operator quotas; a visible job screen does not prove a worker is enabled.
4. Follow [identity.md](identity.md) and [organizations.md](organizations.md) for issuer/audience/JWKS, exact callbacks, optional same-origin userinfo, organization authority and legacy account adoption. Google requires a provider-side OAuth client and configured upstream provider ID.
5. Verify identity registration/recovery/verification mail at the identity provider. Business OVF_SMTP_* settings configure a separate notification channel. Never use a frontend success page as evidence of delivery.
6. Provision signed application files and publisher trust outside tenant control. Restart the API to verify/register a release; each tenant administrator then reviews the current digest/version/capabilities before enabling it. Follow [signed-marketplace.md](signed-marketplace.md).
7. Enable commerce only after configuring the server API key, webhook secret, exact recurring price map and HTTPS return URL. Configure the expected Stripe API version/events and complete provider test-mode acceptance. The code includes no production credentials or automatically activated subscription business.
8. Review roles/scopes, website-member access, published forms and CMS content before exposing real customers. Use the [handoff checklist](release-readiness.md) to record evidence and outstanding deployment tasks.

## Verification

The repository contains unit, memory-store, live PostgreSQL and browser tests. Execute the applicable gates against the exact proposed release revision:

~~~sh
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
DATABASE_URL=... cargo test -p ovf-engine -- --ignored --test-threads=1
corepack pnpm typecheck
corepack pnpm build
node --test packages/workbench/tests/*.test.mjs
# With disposable QA principals, a running integrated API/web and signed QA package:
playwright test --config=e2e/playwright.config.mjs --retries=0
~~~

Coverage includes complete reports beyond the synchronous bound, resumable imports, archive roundtrip/conflict/cancellation checks, identity and organization protocol fixtures, website publication/Portal isolation, date-window views, server PDF, and a real signed native package installation. The PDF unit test parses its page tree and extracts Vietnamese text rather than counting byte strings. Archive tests pause attachment I/O while cancellation, lease replacement or administrator revocation occurs.

The CI Marketplace fixture generates a fresh signing key in memory, stores only public trust plus a signed package and activates no payment provider. Live Google/Rauthy account journeys, external SMTP acceptance, Stripe test-mode sessions/webhooks and a production rollout are separate evidence. Test source existence and protocol mocks do not certify those integrations.

## Deliberate compatibility boundaries

OpenViet is a native application platform with corresponding features in several Frappe areas. It does not execute Frappe Python applications, Bench migrations/backups, tenant-authored Python/JavaScript, arbitrary SQL or Jinja/HTML templates. Its importer converts reviewed DocType metadata with warnings/conflicts; it is not an ERPNext or HRMS installer.

Generic draft deletion remains withheld until reference races and immutable retention have an explicit policy. Advanced dependency scheduling, arbitrary visual chart designers, a native mobile/offline application, and provider back-channel logout/refresh-token storage are not claimed here. Domain ERP/GIS functionality and application migrations remain in their respective repositories.
