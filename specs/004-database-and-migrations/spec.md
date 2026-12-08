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

- All tables in `ovf` enable both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
- Tenant policies require `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid` for both `USING` and `WITH CHECK`.
- Every repository transaction sets `SELECT set_config('app.tenant_id', $1, true)` before reading or writing any row.
- `PgDocumentStore::connect` checks `SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user` and rejects connections from roles that can bypass RLS.
