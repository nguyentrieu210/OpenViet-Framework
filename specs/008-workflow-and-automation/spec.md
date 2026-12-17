# SPEC 008 — Workflow and automation

## Purpose

OpenVietFramework supports metadata-declared document workflows with server-enforced state machines, separation of duties, versioned GoRules ZEN routing decisions, immutable audit comments, and transactional outbox events.

## Workflow metadata contract

- A non-child `DocType` may declare an optional `workflow: WorkflowSpec` with:
  - `version`: positive integer.
  - `states`: non-empty list of unique `WorkflowStateSpec` definitions (`name`, `label`, `doc_status` mapped to `draft | submitted | cancelled`, `is_initial`, `is_terminal`). Exactly one state must be `is_initial == true` and map to `draft`.
  - `transitions`: non-empty list of `WorkflowTransitionSpec` definitions (`action`, `label`, `from_state`, `to_state`, `allowed_roles`, `forbid_creator`, `enforce_required_role`, `require_comment`). Every `from_state` and `to_state` must reference a declared state; `from_state` cannot be terminal; state `doc_status` changes must respect `DocumentState` invariants (no transitioning a `submitted` or `cancelled` document back to `draft`).
  - Each transition accepts optional typed `after_actions`. `["notify_creator"]` creates one in-app notification for the stored record creator even when the creator performs the transition. An explicit empty list turns the notification off. An omitted list retains legacy behavior, including configured email eligibility when another user acts. Unknown and duplicate actions fail validation.
  - Optional `routing_rule`: identifier of a versioned JDM decision rule evaluated via GoRules ZEN when entering a review state.

## Runtime execution invariants

- Publishing a custom workflow uses the DocType revision precondition from SPEC 003. An active document's named state must remain valid for its stored lifecycle status, with its initial and terminal flags and existing outgoing action authority preserved. Renaming a state with active documents, removing it, changing an outgoing action's target or weakening its guards requires those affected documents to finish or an explicit migration. Display labels and unrelated transitions can evolve.
- Adding a workflow to a DocType with active records that have no workflow state requires a separate migration. A schema-only edit retains the workflow version. A publication that changes workflow metadata advances its version server-side.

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

### Cross-application intake

- Each source binding pairs one source application and organization with one Framework tenant and a distinct HMAC credential. Verify the original request bytes before parsing an event. A publisher cannot choose the receiving tenant.
- Record only typed event metadata. The same event ID with the same normalized payload is a successful replay. Reusing an event ID or a resource revision for different data is a conflict. A late older revision is retained without changing newer history.
- Receipt diagnostics require current tenant outbox authority and expose event IDs and receipt timestamps. A receipt does not grant access to source records.

- FR-001 Configured GIS completion forwarding commits the immutable receipt and pending ERP delivery in the same PostgreSQL transaction. Each source has an operator-configured destination and distinct outbound HMAC key. Retry preserves signed event identity, refreshes the transport timestamp and claims work with a crash-recoverable lease. A replaced lease cannot settle a newer attempt. The receiving app owns idempotent business effects.
- A survey workspace link assigns a source stream to one active system user in the mapped tenant. Current membership and assignee checks protect each task and timeline. Older revisions remain in history. Linking or reassigning work is revisioned and audited and never grants GIS project access. Logical tenant restore does not recreate transport state or workspace assignment grants.

- Only registered typed jobs are accepted: `outbox.dispatch`, `blobs.reconcile`, `report.snapshot` and `backup.snapshot`. Jobs never execute arbitrary SQL, shell commands or user scripts.
- Workers claim one ready job at a time with a unique fenced lease (300 seconds). Each execution is bounded to 240 seconds. Failure from payload parsing or an awaited service operation is recorded on that job and does not bypass completion bookkeeping.
- Failed attempts requeue with bounded exponential delay until `max_attempts`; exhausted jobs become failed. Expired running leases can be reclaimed after a worker crash, and a stale lease cannot finish a newer attempt. Delivery is at least once, so durable side effects require idempotency.
- Tenant administrators can create revisioned interval schedules with an allowed job type, bounded object payload, enabled flag, next run time and interval between 60 seconds and one year. Enqueueing the due job and advancing its schedule commit atomically. Missed intervals produce one new run from the current time, not an unbounded catch-up storm.
- The background worker rediscovers tenants and enqueues due schedules before processing jobs. Schedules do not accept cron expressions.
- Business jobs execute with the current authoritative directory, membership and role-profile permissions of their recorded creator. Worker identity supplies execution capacity only. A missing, suspended, deleted or revoked creator, a website-only creator, or a creator that no longer has the job administration capability cannot enqueue or execute privileged work.
- A previously unmanaged authenticated administrator can be materialized as a directory-backed job creator once, using an atomic insert that cannot overwrite concurrent directory updates or revive a previously deleted creator. Subsequent jobs rely on this directory entry, not stored JWT privileges.
- Due schedules with unavailable creator authority are disabled with a new revision and immutable security audit in the same transaction. A current administrator may review and explicitly save the schedule under an authorized creator. Service schedules use explicit active directory service accounts with the required capability.
- Scheduled backups enqueue the chunked archive operation and return its identifier/status. Scheduled reports use the bounded synchronous result where appropriate or return a resumable report-operation reference for larger work; a queued operation is never presented as a completed export.

## Document activity and assignment

- Comments are append-only records bound to a document and visible only after document read authorization. Comment text is bounded to 4,000 bytes.
- Assignment additionally requires update authorization and an active tenant directory recipient who can already read the document. Assignment does not grant document access.
- The activity entry and recipient notification commit atomically; notification details contain the document reference and assignment actor without copying document values.


## Notification email delivery

- When SMTP is configured, eligible business notifications enqueue an internal typed `notification.email` job atomically with their notification row. Assignment activity and workflow transition notifications are part of their respective write transactions.
- The typed `notify_creator` action writes the notification alongside the transition, its audit and outbox event. It contains a document reference and a generic notice. The recipient comes from the stored creator, and the action does not enqueue email. Rejections, stale transitions and transaction rollbacks leave no notice.
- Public job enqueue and interval schedules do not accept the internal email job type. It references a tenant notification UUID, not a client-selected SMTP endpoint, address or message.
- Delivery checks active directory membership, current email address and current access to any referenced document. SMTP requires certificate-verified TLS or STARTTLS, uses bounded network timeouts and obtains credentials from server configuration only.
- Failed deliveries use the existing durable retry and lease fencing policy. Stable Message-ID values permit relay-side deduplication when supported; delivery remains at least once. A successful job records SMTP acceptance, not guaranteed inbox delivery.
- FR-002 Operators may provide a private root certificate in OVF_SMTP_CA_FILE (PEM). It is scoped to the SMTP transport. Server name verification and TLS remain mandatory. An unreadable or invalid trust file prevents startup.
