# SPEC 003 — DocType and document engine

## Purpose

The document engine (`ovf-engine`) manages persistent, tenant-scoped records for any `DocType` registered in `ovf-core::AppRegistry`, enforcing schema validation, lifecycle transitions, optimistic concurrency, idempotency, audit logging, and transactional outbox emission on the server.

## Document envelope

Each stored document carries:

- Composite identity `(tenant_id, id)` where both are UUIDs.
- Optional server-assigned `doc_no` generated atomically from `DocType.naming_series` (monotonic per tenant and series period).
- Type coordinates `(app, doctype, doctype_version)` matching a registered non-child `DocType`.
- `data`: validated JSON object containing only fields declared by the `DocType`, including validated child-table row arrays.
- `status`: `DocumentState` (`draft`, `submitted`, or `cancelled`).
- `version`: strictly positive monotonic integer (`>= 1`).
- Attribution and timestamps: `created_by`, `updated_by`, `created_at`, `updated_at`, optional `submitted_at`, optional `cancelled_at`.
- Optional `idempotency_key` scoped to `(tenant_id, app, doctype)`.

## Write and lifecycle invariants

- **Create**: Validates `data` (including all child-table rows) via `AppRegistry::validate_document`. Rejects standalone operations on `is_child` DocTypes. Starts in `draft` with `version = 1`. Atomically assigns `doc_no` when `naming_series` is configured, and enforces tenant-scoped uniqueness for all `unique: true` fields (`Conflict` on duplicates). When an `idempotency_key` is provided, an identical retry (same `data` and `actor`) returns the existing document; a conflicting payload returns `Conflict`.
- **Update**: Allowed only when `status == draft`. Requires `expected_version == current_version` (otherwise `Conflict`). Re-validates full `data` including child rows, updates unique field indexes atomically, preserves `doc_no`, and increments `version`. Submitted and cancelled records cannot be edited through `update`.
- **Submit**: Allowed only when `DocType.is_submittable == true`, `status == draft`, and `expected_version == current_version`. Re-validates `data`, transitions to `submitted`, stamps `submitted_at`, and increments `version`.
- **Cancel**: Allowed only when `DocType.is_submittable == true`, `status == submitted`, and `expected_version == current_version`. Transitions to `cancelled`, releases unique field reservations so cancelled records do not permanently block business identifiers, stamps `cancelled_at`, and increments `version`.
- **Atomicity**: Every mutation commits the document change, unique index updates, sequence allocation, an immutable audit entry `(tenant_id, document_id, version, actor_id, action, data_snapshot)`, and an outbox event `(tenant_id, document_id, event_type, version, payload)` in a single transaction.

### Unique Link identity

For a top-level static Link with `unique: true`, a document number, UUID or public unique value pointing to the same live target must contend for one reservation within the tenant, source app, DocType and field. An ambiguous alias fails with a conflict. The submitted representation stays in the document for display and export. Internal reservations are never lookup aliases.

Writes recheck the target and reserve its identity in the same transaction as the document. A conflicting text-only reservation from an older version also blocks a write if its alias still resolves to the target. Operators should reconcile pre-existing duplicates and obsolete aliases before upgrading all writers. The engine does not merge historical records automatically. Composite keys retain their existing value-based semantics.

### Create retries

The normalized request, actor and copy/amend provenance must match the immutable version-one creation audit. Missing or incompatible creation evidence fails closed. Editing or restoring a draft retains the original key and does not change what it identifies. The response to an authorized retry identifies the same document. A later revision is subject to current read permissions before its fields can be returned. Deleted drafts remain unavailable for replay until restored.

Only the writer that inserted a document publishes the live creation event. A repeated request, including a concurrent retry or replayed import row, contributes no extra creation audit, outbox event or live notification. A checkpoint that contains only replayed rows does not signal a refresh.

## Querying and HTTP boundary

- `list` returns tenant-scoped documents for `(app, doctype)` with optional `status` filter, deterministic ordering (`updated_at DESC, id DESC`), and bounded pagination (`limit` 1..=100, `offset >= 0`).
- `lookup` returns up to 20 lightweight `LinkOption` records (`id`, `value`, `label`, `status`) filtered by case-insensitive substring query across `doc_no`, `title_field`, and list-view fields within the authenticated tenant scope (governed by Cedar `list` permission).
- `read` and `audit` return a single document or its ordered audit history only within the authenticated tenant scope.
- Authenticated HTTP routes (`/api/docs/{app}/{doctype}`, `/api/docs/{app}/{doctype}/lookup`, `/api/docs/{app}/{doctype}/{id}`, `.../submit`, `.../cancel`, `.../audit`, `/api/custom-doctypes`) expose the engine only when both authentication and storage are configured.

## Dynamic tenant-scoped custom DocTypes

- Tenant administrators (`Role::Admin`, authorized by Cedar `manage_schema`) may register dynamic custom DocTypes at runtime (`POST /api/custom-doctypes`) persisted in `ovf.custom_doctype` with `FORCE ROW LEVEL SECURITY` scoped to `(tenant_id, name)`.
- Custom DocTypes live under the `custom` app namespace, pass full `AppRegistry::with_custom_doctypes` schema validation prior to storage, and are immediately usable for document CRUD, validation, naming series, unique constraints, and audit within the owning tenant only. Cross-tenant discovery or usage is unconditionally forbidden.
- Updating a custom DocType (`PUT /api/custom-doctypes/{name}`) requires a positive `expected_version` matching the editor's original revision. Legacy clients may supply that revision in `doctype.version` instead. A stale request or replay returns `409 Conflict` without altering the catalog or creating another history row. A successful write increments the schema version and appends an immutable snapshot to `ovf.custom_doctype_history` under the same transaction.
- Deleting a custom DocType (`DELETE /api/custom-doctypes/{name}?expected_version=N`) requires that exact revision and returns `409 Conflict` if documents exist or another custom DocType still refers to it in a Link or child-table field. Recreating a deleted name uses a higher version, so a prior delete cannot remove the replacement.
- Catalog mutation serializes within a tenant and validates the resulting live catalog. A document evaluated against an outdated custom DocType revision cannot commit after a competing publication. The version check makes retries safe and leaves the unsent edit for review against current metadata.

## Tenant-scoped document attachments

- A tenant may use multiple operator-provisioned storage connections. The authenticated actor selects an authorized destination at upload, otherwise the server resolves the app default, tenant default, then the original store. An unknown or unauthorized selection fails closed. No caller supplies credentials, server paths or endpoints.
- The attachment identity pins the destination across changes to defaults. Legacy identities resolve to the original store. Downloads, deletes, reconciliation, backup and restore preserve both the provider and the tenant boundary.


- FR-001 OpenVietCloud has separate personal storage and an application attachment library. Personal files and folders are scoped by tenant and owner, private by default and independent of documents. Only owners can modify or trash them. File grants allow read access to individual active members or the organization. Trashing revokes all grants. PostgreSQL enforces forced RLS on personal metadata, upload sessions and legacy content. Private object storage supports resumable, integrity-checked uploads with account and tenant quotas. Incomplete uploads are invisible to readers. Personal files are separate from document exports and restores. The application library is a shared view of the organization’s document attachments. File search applies the download permission to every result before pagination. Files remain attached to their source documents. Upload requires update on that document, and disabling its application or revoking read access also removes the file from search.

- Files attached to a document are recorded in `ovf.attachment` with `FORCE ROW LEVEL SECURITY` and a composite foreign key `(tenant_id, document_id)` to `ovf.document`, while binary bytes live in a pluggable `BlobStore` (`MemoryBlobStore`, `LocalFsBlobStore`, or S3-compatible adapter) partitioned by `tenant_id`.
- Uploads sanitize filenames (rejecting path separators and control characters), enforce bounded byte size (5 MiB max), compute a SHA-256 hex digest, and require Cedar `update` permission on the target document.
- Downloads require Cedar `read` permission and return `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` so stored bytes cannot execute active content in the browser.

## Draft deletion

FR-002 DELETE /api/docs/{app}/{doctype}/{id}?expected_version=N is an administrator-only logical deletion for an authorized readable native draft at its initial workflow state. A stale version, attachments or any declared incoming Link (including self-links, dynamic and child links) prevent deletion. Signed marketplace apps remain excluded. The transaction releases unique reservations, retains the original idempotency key and records a delete audit and document.deleted outbox event. Ordinary reads, queries, link resolution and new operational snapshots exclude removed drafts. Backup retains tombstones. A retry must not recreate a deleted draft or duplicate its event.

## Restore a deleted draft

GET /api/docs/{app}/{doctype}/trash lists authorized tombstone identifiers, deletion time and versions, in pages of 25 with an optional after UUID cursor. It excludes business fields. POST /api/docs/{app}/{doctype}/{id}/restore requires the deleted expected_version, schema administration plus current read and update access, and the original schema version. The server validates the stored draft with current rules. The write restores the original ID and number, reacquires unique values, increments the version and records one restore audit entry and document.restored event atomically. Conflicts leave the tombstone intact. A second restoration must not write again.

## Aggregate formulas

A mandatory Table may supply a sum of one mandatory numeric child column (sum) or a sum of per-row products (sum_product). The left operand is the Table field name. The right operand is a single child field name or two names separated by one comma, respectively. There is no expression evaluator. Registration resolves the exact child schema and rejects references outside that child, optional columns and nonnumeric inputs. The server calculates in exact decimal arithmetic and validates the read-only Decimal result. Later formulas may reference earlier outputs. Hiding the parent Table hides dependent totals through permission-rule projection. A child schema may declare reject rules, evaluated on each row with indexed errors. It cannot allocate naming series or declare formulas.

### Native related-record checks

FR-003 A store may opt in to additional trusted native rules. They resolve active tenant-local targets by unique value, UUID or document number and evaluate related records before committing a new draft, draft change, restore or workflow action. A matching creation retry still returns the existing record. Sibling writes and a protected parent's cancellation serialize on the same parent. At most 10,000 peers per related check. Ambiguous links, excessive groups and unsupported isolation fail closed. No peer payload is returned. This supplements the value-based composite keys and does not reinterpret other applications' metadata.

FR-004 Contextual draft actions open the standard editor with a source-scoped draft, prefilled links and a fresh version check on save. The application service remains authoritative for permissions and invariants.
