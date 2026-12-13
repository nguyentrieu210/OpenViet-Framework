# Release readiness and operational handoff

Use this checklist for the exact commit/image being considered for release. The [release scope](release-v1.3.0.md) and [feature matrix](frappe-feature-matrix.md) describe code; record execution evidence here or in the release/PR record before marking a gate complete. A provider URL, mocked protocol or compiled route is not a delivery, login or payment acceptance result.

## Revision and evidence

| Item | Record at handoff |
| --- | --- |
| Source | Full commit SHA and clean proposed tree. |
| API/web artifacts | Matching source revision and immutable image/build digest. |
| Database | PostgreSQL version, successful migrations through the candidate's latest [migration](../crates/engine/migrations) (currently 0029), application NOSUPERUSER/NOBYPASSRLS verification. |
| Automated results | Commands, date, result artifacts, failed/retried/skipped counts and any unresolved case. |
| Deployment | Target environment, configured services, rollout result and recovery owner. |
| Upgrade and recovery | Prior published API/web digests, preupgrade SQL and blob copies, migration/restore proof with the runtime database role, and cutover window. |
| External integrations | Provider/environment used, accepted test outcome, or explicit not-activated status. |

## Required code acceptance

- [ ] Run Clippy for all workspace targets with warnings denied.
- [ ] Run the complete Rust unit/integration suite. Install Poppler pdftotext for independent Vietnamese PDF extraction; production PDF rendering remains native Rust.
- [ ] Run live PostgreSQL tests with a disposable NOBYPASSRLS role, including current permission/scope/share enforcement, organization/session/invitation concurrency and cross-tenant isolation.
- [ ] Run `unique_link_target`, `spreadsheet_update` and `create_replay` on memory and PostgreSQL. Verify spreadsheet preview and apply agree when an earlier row releases a legacy Link value or fails to release it.
- [ ] Verify the large report path beyond the synchronous 100,000-record guard, complete exact aggregates and durable download rows. Verify upload cancellation/retry without duplicated successful rows.
- [ ] Verify large archive roundtrip beyond old row/byte limits, changed-record conflict rollback, descriptor/hash/tenant validation, live-worker fencing and cancellation/administrator revocation during restore.
- [ ] Run web typecheck, production build and all pure-value/date/tree/signing/download tests.
- [ ] Run the integrated Chromium suite without retries against the production web bundle and matching API. Record actual skips/flakes; do not convert missing fixtures into a passed gate.
- [ ] Include public draft/publish/withdraw, Web Form schema/field boundaries and website-member own/shared/masked Portal access.
- [ ] Include organization setup/switch/invitation protocol fixtures, real server authority tests and existing Workbench regression cases.
- [ ] Include configured Calendar/Kanban/Gantt/Tree navigation, full paged view loading and server PDF download with stale-version rejection.
- [ ] Provision the ephemeral signed QA package before API startup. Include public digest/download, real application install, disabled access and data-preserving reactivation.
- [ ] Retain regression evidence for older list/forms/child rows/workflow/report/import/permissions/backups, not only the newly added screens.

Example commands and quotas are in [release-v1.3.0.md](release-v1.3.0.md). Memory tests do not establish PostgreSQL RLS behavior. Default admission quotas do not constitute a hardware capacity benchmark.

## Provider and operator activation

| Integration | Evidence required before describing it as active |
| --- | --- |
| Rauthy/OIDC | Correct issuer/audience/JWKS and exact callback; an authorized test identity completes code+S256 login and the API resolves the intended memberships. |
| Google upstream | OAuth client/provider configured in the IdP, upstream callback registered and a real authorized Google sign-in succeeds. Framework only receives the configured provider ID/hint. |
| Identity email | Registration verification and recovery are tested through the IdP SMTP configuration using authorized accounts. |
| Business email | Framework OVF_SMTP_* and worker configured; authorized notification is accepted by the SMTP provider. This is separate from IdP email. |
| Organization invitations | An addressed authorized recipient accepts; wrong recipient, expired/replayed/revoked token and revoked membership fail. Copying a link does not send mail automatically. |
| Data/archive workers | OVF_OUTBOX_WORKER=1 and observed durable progress, retention and quotas; restart/resume recovery works. |
| Marketplace | Trusted public publisher key and signed release chain provisioned outside tenant control; startup verification succeeds and administrator reviews current capabilities/digest. |
| Optional Stripe | Server price map/API key/webhook secret/HTTPS return configured, provider test-mode checkout works, signed lifecycle events revoke/expire/regrant only as permitted. No real charge is required for code acceptance. |
| Recovery | An independently retained PostgreSQL/object-store/global identity backup has a tested recovery procedure. Tenant logical restore must not revive identity/session or paid entitlement authority. |

Read-only configuration observations are documented in [identity.md](identity.md). Presence of SMTP variables is not proof of mail delivery. A public Google-provider list with no configured entry does not constitute Google activation. No external credentials or production configuration are created by building this repository.

## Deployment review

- [ ] Keep API and web on the same source revision and retain the previous deployable artifact.
- [ ] Before upgrading writers, run the [unique Link audit](../scripts/audit-unique-link.sql) for each tenant and unique static Link on a disposable restore. Review unresolved, ambiguous and duplicate references with the application owner. The audit performs no repairs.
- [ ] Verify the version check, paired Docker smoke and v1.2.1 PostgreSQL upgrade/recovery on GitHub Actions before creating the release tag. Check each native desktop artifact before promoting the GitHub draft release.
- [ ] Size PostgreSQL/blob storage and background staging/archive quotas for the target environment; define retention and monitoring.
- [ ] Verify tenant roles/scopes, website-member classification and schema-reviewed published forms with representative accounts.
- [ ] Confirm package signing keys, provider credentials and global identity/commerce authority are kept outside tenant backup artifacts and public web configuration.
- [ ] Confirm application-link integrations preserve GIS/ERP ownership, account mappings and each application's authorization. Do not pass access tokens in launcher URLs.
- [ ] Record remaining feature boundaries, external activation tasks and the actual deployment result. Do not replace them with an unqualified “all waves complete” statement.
