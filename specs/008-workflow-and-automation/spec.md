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


## Durable jobs and interval scheduling

- Only registered typed jobs are accepted: `outbox.dispatch`, `blobs.reconcile`, `report.snapshot` and `backup.snapshot`. Jobs never execute arbitrary SQL, shell commands or user scripts.
- Workers claim one ready job at a time with a unique fenced lease (300 seconds). Each execution is bounded to 240 seconds. Failure from payload parsing or an awaited service operation is recorded on that job and does not bypass completion bookkeeping.
- Failed attempts requeue with bounded exponential delay until `max_attempts`; exhausted jobs become failed. Expired running leases can be reclaimed after a worker crash, and a stale lease cannot finish a newer attempt. Delivery is at least once, so durable side effects require idempotency.
- Tenant administrators can create revisioned interval schedules with an allowed job type, bounded object payload, enabled flag, next run time and interval between 60 seconds and one year. Enqueueing the due job and advancing its schedule commit atomically. Missed intervals produce one new run from the current time, not an unbounded catch-up storm.
- The background worker rediscovers tenants and enqueues due schedules before processing jobs. Schedules do not accept cron expressions.

## Document activity and assignment

- Comments are append-only records bound to a document and visible only after document read authorization. Comment text is bounded to 4,000 bytes.
- Assignment additionally requires update authorization and an active tenant directory recipient who can already read the document. Assignment does not grant document access.
- The activity entry and recipient notification commit atomically; notification details contain the document reference and assignment actor without copying document values.


## Notification email delivery

- When SMTP is configured, eligible business notifications enqueue an internal typed `notification.email` job atomically with their notification row. Assignment activity and workflow transition notifications are part of their respective write transactions.
- Public job enqueue and interval schedules do not accept the internal email job type. It references a tenant notification UUID, not a client-selected SMTP endpoint, address or message.
- Delivery checks active directory membership, current email address and current access to any referenced document. SMTP requires certificate-verified TLS or STARTTLS, uses bounded network timeouts and obtains credentials from server configuration only.
- Failed deliveries use the existing durable retry and lease fencing policy. Stable Message-ID values permit relay-side deduplication when supported; delivery remains at least once. A successful job records SMTP acceptance, not guaranteed inbox delivery.
