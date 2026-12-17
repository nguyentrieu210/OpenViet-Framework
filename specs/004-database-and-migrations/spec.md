# SPEC 004 — Database and migrations

## Purpose

PostgreSQL is the authoritative transactional datastore for OpenVietFramework documents, audit logs, and outbox events. Database access uses SQLx with parameterized queries and mandatory tenant isolation via Row-Level Security (RLS).

## Schema and migrations

- SQL migrations live under `crates/engine/migrations/` and are versioned sequentially (`0001_documents.sql`, `0002_document_features.sql`, ...).
- Schema `ovf` contains:
  - `ovf.document`: primary key `(tenant_id, id)`, optional `doc_no` with unique index on `(tenant_id, app, doctype, doc_no) WHERE doc_no IS NOT NULL`, unique idempotency index on `(tenant_id, app, doctype, idempotency_key)` where `idempotency_key IS NOT NULL`, listing index on `(tenant_id, app, doctype, updated_at DESC, id DESC)`, and check constraints for valid status, positive version, and lifecycle timestamps.
  - `ovf.naming_counter`: tenant-scoped monotonic sequence table `(tenant_id, series_key, current_value)` for `naming_series` allocation.
  - `ovf.document_unique`: tenant-scoped unique field reservation table `(tenant_id, app, doctype, field_name, field_value, document_id)` enforcing `Field.unique` transactionally on active documents.
  - `ovf.document_audit`: append-only audit log with primary key `(tenant_id, document_id, version)` and foreign key `(tenant_id, document_id)` referencing `ovf.document(tenant_id, id)`.
  - `ovf.document_outbox`: durable transactional outbox with primary key `(tenant_id, id)` and pending partial index `WHERE dispatched_at IS NULL`.
- Migrations never silently drop existing business records.

## Row-Level Security and runtime privileges

- FR-001 All tables in `ovf` enable both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. The only read exception is `ovf.tenant_index`, which holds nothing but tenant ids and activity times: the background worker reads it without a tenant scope to rediscover tenants, while inserts and updates require the current `app.tenant_id` and no policy allows deletion.
- Tenant policies require `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid` for both `USING` and `WITH CHECK`.
- Every repository transaction sets `SELECT set_config('app.tenant_id', $1, true)` before reading or writing any row.
- FR-002 `PgDocumentStore::connect` checks `SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user` and rejects connections from roles that can bypass RLS.


## Platform security records and logical recovery

- Tenant role profiles, interval schedules, document activity and security history use versioned `ovf.platform_record` rows with FORCE RLS. Activity and security history reject database UPDATE/DELETE as well as service-level replacement.
- Legacy synchronous tenant snapshots use format `2.0.0`, an exact allowlist of tenant tables and attachment bytes. Snapshot capture uses a consistent database transaction; a missing or changed blob aborts capture. A snapshot includes document history, naming/unique reservations, permissions, users, installed apps, jobs, schedules and platform records, not just document counts.
- Each attachment's tenant, document metadata, storage key, byte count and SHA-256 digest must agree with its encoded bytes before restore. Every table row must belong to the target tenant.
- Legacy synchronous restore is bounded to 64 MiB and 50,000 rows, verifies the snapshot checksum, and preflights conflicting primary keys before writing blobs. Database restore is an insert-only serializable transaction and refuses differing existing records; it never overwrites posted documents or audit history. Identical records can be restored repeatedly.
- Blob writes precede restored database metadata. Failure can leave unreferenced original-content blobs for reconciliation, but no committed restored attachment can reference bytes that were not written successfully.
- Logical snapshots are tenant recovery artifacts for the matching storage schema. They do not contain identity-provider accounts, environment secrets or the host deployment. Infrastructure backups must separately preserve PostgreSQL and object storage.


- Attachment upload/deletion, blob reconciliation and snapshot capture/restore hold a tenant-scoped blob-operation guard across file I/O and corresponding metadata transactions. PostgreSQL guards use transaction-level advisory locks from a separate bounded pool; same-tenant contention fails with Conflict and cancellation/drop releases the lock. This prevents reconciliation from deleting restore/upload bytes before their metadata commits.

## Durable tenant archive extension

SPEC 026 defines the primary complete-backup flow using `ovf-tenant-archive/3`. It supports PostgreSQL archives beyond the synchronous envelope through bounded chunks, consistent cursor capture, durable checkpoints, an exclusive live-worker guard and a configurable deployment quota. Restore preserves the insert-only SERIALIZABLE contract and commits completion together with rows. Directory, organization membership and role-profile revocation are fenced at commit. Global identity sessions/invitations/membership and marketplace billing authority remain outside tenant logical restore.

## Bounded forward draft migrations

FR-003 POST /api/docs/{app}/{doctype}/migrate-drafts accepts explicit source_version and target_version plus 1–100 distinct rows containing id, expected_version and a data object. The request requires schema management, read, update and import access on a native DocType. No scripts or SQL are accepted. Signed packages use their own lifecycle. The target must be the current schema and higher than the source. With every draft locked in ID order, source schema and revision must still match. Unique reservations, document updates, migrate audit entries and document.updated outbox events commit or roll back together. A stale replay cannot overwrite subsequent edits. The client re-reads before retrying. This operation does not change the installation pin.

## Version floor for installed native apps

For an already installed native application, an administrator may activate the next compatible release with settings.ovf_write_floor mapping each protected DocType name to its version on that writer. Use the installation API on a writer that already serves the new metadata. The settings must be supplied again on subsequent releases. Unknown, child or mismatched versions and marketplace packages are rejected. Existing floors cannot be removed or lowered through the install API, and the installation version cannot go backwards once a floor exists.

PostgreSQL document writes check the installed settings under a shared row lock in the same transaction. Installing a newer floor locks the same row for update. The memory store checks under its write lock. A writer with an older protected DocType receives a conflict. Draft updates cannot reduce a stored document's schema version. This gate requires all participating binaries to include this enforcement. It does not redirect traffic, rewrite queued jobs, stop direct database writes or make incompatible schemas interoperable. Reads and unlisted DocTypes remain outside the gate.

For a compatible change, route writes to current instances, activate the floor and migrate old drafts in ID order. Use bounded retries on stale rows and verify the remaining set. Each batch stays atomic independently. Installation and the full data migration are not one transaction. Incompatible changes still require their own migration plan.

## Readiness and failover

FR-004 GET /api/ready returns 200 when the configured document store passes its readiness probe within two seconds and 503 on an absent store, failed check or timeout. Responses are not cacheable. PostgreSQL requires a primary, writable session, active row security, document read, insert and update privileges and the soft deletion column. This predicate is a traffic hint. It neither writes tenant data nor certifies all schema migrations, external dependencies or tenant installation floors. The development memory store reports ready while the runtime is configured.

Replica-aware clients can retry reads and creation with the same idempotency key and exact body on a trusted peer after transport failures or HTTP 502, 503 or 504. Each origin is attempted at most once. Permission denials and version conflicts are final. A lost response for other mutations requires explicit reconciliation.
