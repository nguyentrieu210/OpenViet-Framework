# SPEC 003 — DocType and document engine

## Purpose

The document engine (`ovf-engine`) manages persistent, tenant-scoped records for any `DocType` registered in `ovf-core::AppRegistry`, enforcing schema validation, lifecycle transitions, optimistic concurrency, idempotency, audit logging, and transactional outbox emission on the server.

## Document envelope

Each stored document carries:

- Composite identity `(tenant_id, id)` where both are UUIDs.
- Type coordinates `(app, doctype, doctype_version)` matching a registered `DocType`.
- `data`: validated JSON object containing only fields declared by the `DocType`.
- `status`: `DocumentState` (`draft`, `submitted`, or `cancelled`).
- `version`: strictly positive monotonic integer (`>= 1`).
- Attribution and timestamps: `created_by`, `updated_by`, `created_at`, `updated_at`, optional `submitted_at`, optional `cancelled_at`.
- Optional `idempotency_key` scoped to `(tenant_id, app, doctype)`.

## Write and lifecycle invariants

- **Create**: Validates `data` with `DocType::validate`. Starts in `draft` with `version = 1`. When an `idempotency_key` is provided, an identical retry (same `data` and `actor`) returns the existing document; a conflicting payload returns `Conflict`.
- **Update**: Allowed only when `status == draft`. Requires `expected_version == current_version` (otherwise `Conflict`). Re-validates full `data` with `DocType::validate` and increments `version`. Submitted and cancelled records cannot be edited through `update`.
- **Submit**: Allowed only when `DocType.is_submittable == true`, `status == draft`, and `expected_version == current_version`. Re-validates `data`, transitions to `submitted`, stamps `submitted_at`, and increments `version`.
- **Cancel**: Allowed only when `DocType.is_submittable == true`, `status == submitted`, and `expected_version == current_version`. Transitions to `cancelled`, stamps `cancelled_at`, and increments `version`.
- **Atomicity**: Every mutation commits the document change, an immutable audit entry `(tenant_id, document_id, version, actor_id, action, data_snapshot)`, and an outbox event `(tenant_id, document_id, event_type, version, payload)` in a single transaction.

## Querying and HTTP boundary

- `list` returns tenant-scoped documents for `(app, doctype)` with optional `status` filter, deterministic ordering (`updated_at DESC, id DESC`), and bounded pagination (`limit` 1..=100, `offset >= 0`).
- `read` and `audit` return a single document or its ordered audit history only within the authenticated tenant scope.
- Authenticated HTTP routes (`/api/docs/{app}/{doctype}`, `/api/docs/{app}/{doctype}/{id}`, `.../submit`, `.../cancel`, `.../audit`) expose the engine only when both authentication and storage are configured.
