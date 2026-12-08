# SPEC 008 — Workflow and automation

## Purpose

OpenVietFramework supports metadata-declared document workflows with server-enforced state machines, separation of duties, versioned GoRules ZEN routing decisions, immutable audit comments, and transactional outbox events.

## Workflow metadata contract

- A non-child `DocType` may declare an optional `workflow: WorkflowSpec` with:
  - `version`: positive integer.
  - `states`: non-empty list of unique `WorkflowStateSpec` definitions (`name`, `label`, `doc_status` mapped to `draft | submitted | cancelled`, `is_initial`, `is_terminal`). Exactly one state must be `is_initial == true` and map to `draft`.
  - `transitions`: non-empty list of `WorkflowTransitionSpec` definitions (`action`, `label`, `from_state`, `to_state`, `allowed_roles`, `forbid_creator`, `enforce_required_role`, `require_comment`). Every `from_state` and `to_state` must reference a declared state; `from_state` cannot be terminal; state `doc_status` changes must respect `DocumentState` invariants (no transitioning a `submitted` or `cancelled` document back to `draft`).
  - Optional `routing_rule`: identifier of a versioned JDM decision rule evaluated via GoRules ZEN when entering a review state.

## Runtime execution invariants

- Documents whose `DocType` declares a workflow start in the initial workflow state on `create`.
- Direct `update` is permitted only while `status == draft` and `workflow_state` equals the initial state; documents pending approval cannot be silently mutated while under review.
- Every transition executes through `POST /api/docs/{app}/{doctype}/{id}/workflow` with `action`, `expected_version`, and optional `comment`:
  - Authenticated `Principal` is verified on the server and evaluated by Cedar (`Action::Workflow`) within the tenant scope.
  - Optimistic concurrency (`expected_version`) rejects stale transitions with `409 Conflict`.
  - If `forbid_creator == true`, the document creator (`created_by`) is denied (`403 Forbidden`) even if they hold an approver or admin role.
  - Actor must possess a role in `allowed_roles`. If `enforce_required_role == true` and the document carries a snapshotted `required_role`, an `admin` satisfies any tier while other roles must match `required_role`.
  - When `routing_rule` is configured and a transition moves a document out of the initial draft into a review state, the ZEN rule evaluates exact numeric/decimal inputs without floating-point rounding and snapshots `required_role` and `workflow_rule_version` onto the document atomically.
  - If `require_comment == true`, a non-blank comment (up to 500 chars) is required (`400 Bad Request` otherwise) and persisted on the audit entry.
  - Entering `submitted` re-validates the full document (including child tables) and stamps `submitted_at`. Entering `cancelled` stamps `cancelled_at` and releases `document_unique` reservations.
  - Document state, audit entry, and `document.workflow_transitioned` outbox event commit atomically in one transaction.

## Discovery and outbox visibility

- `GET /api/docs/{app}/{doctype}/{id}/actions` returns transitions currently available to the authenticated actor as UI guidance; server-side enforcement on `POST .../workflow` remains authoritative.
- `GET /api/outbox` exposes tenant-scoped outbox events to `admin` actors for operational inspection and reconciliation.

## Webhook subscriptions and outbox dispatch

- Tenant `admin` actors (Cedar `outbox` permission) may register webhook subscriptions (`ovf.webhook_subscription`, `FORCE ROW LEVEL SECURITY`) targeting validated `http://` or `https://` endpoints (rejecting link-local/cloud metadata addresses and non-HTTP schemes) for selected event types.
- `POST /api/outbox/dispatch` claims undispatched tenant outbox events (using `FOR UPDATE SKIP LOCKED` on PostgreSQL), signs each JSON event body with `HMAC-SHA256` in header `X-OVF-Signature: sha256=<hex>`, records delivery status in `ovf.outbox_delivery` (`FORCE ROW LEVEL SECURITY`), and marks `dispatched_at` atomically.
