# SPEC 026 — Durable tenant archives

## Purpose

Tenant administrators can capture, download, upload, verify and restore complete logical tenant archives larger than the legacy synchronous snapshot envelope. The durable archive format is `ovf-tenant-archive/3`. It is a recovery format for this native storage schema; it does not execute application packages, migrate arbitrary schemas or substitute for infrastructure backup.

## Authority and isolation

Every command and downloaded chunk requires current administrative authority in the selected tenant. A queued worker uses its recorded requester and rechecks authoritative directory and organization membership. Directory-bound requesters cannot fall back to old administrator claims after deletion. A new restore records its initiating administrator separately from the original capture requester.

All archive metadata, descriptors and payload chunks use PostgreSQL FORCE RLS. Every imported row must belong to the exact target tenant and have the allowlisted table's primary keys. Empty table chunks are subject to the same allowlist as populated chunks. Download URLs never carry bearer credentials.

The logical archive includes the declared allowlist of tenant business data, schema history, permissions, users, installed-application settings, jobs, schedules, audit history, site content and attachment bytes. Global identity membership, invitations, organization sessions, identity-provider accounts, environment secrets, billing entitlement/event authority and the archives themselves are excluded. Restoring business records cannot recreate a revoked identity or a paid license.

## Durable processing and bounded memory

Capture and verification run outside the HTTP request. A durable record exposes phase, state, attempt, row/byte/chunk progress and errors. PostgreSQL capture uses one REPEATABLE READ snapshot and bounded cursor batches. Captured table rows are serialized into bounded chunks; attachments are individual bounded content chunks. Live worker instances hold an exclusive archive job guard across each attempt. A timestamp expiry alone cannot steal a live worker's long restore; worker termination releases the guard, and expired work is reclaimable.

The service does not impose the legacy 50,000-row or 64-MiB total archive limit. Deployment policy provides a configurable per-archive byte quota. A single row/chunk and a single attachment remain individually bounded, so a large total archive does not require loading it into RAM. The development memory store is not a large-volume storage backend.

FR-001 Upload accepts sequential chunks and persists checkpoints. Retrying an identical index is idempotent; a changed descriptor or payload at the same index is a conflict. A complete ordered inventory and a SHA-256 chain are verified before an upload becomes restorable. Missing, duplicate, corrupt, cross-tenant, extra and unknown-table content must fail explicitly. Cancellation and loss of the worker lease stop further writes and prevent restore commit. Browser upload checkpoints contain archive identity and checksum, never credentials.

## Recovery invariants

Attachment UUID, tenant, storage key, declared byte count and SHA-256 must agree with document metadata and archive bytes. Blob operations hold the existing tenant guard through corresponding SQL work and failure compensation. Requester, cancellation and lease state are checked before and after asynchronous blob reads and before writes. A restore attempt records keys it observed missing before each write. On failure it checks current attachment references and removes unreferenced keys recorded by that attempt. Existing bytes and repairs to referenced blobs are preserved. Compensation pages through the attempt journal and does not load attachment payloads.

A process exit or unavailable storage can interrupt compensation. Once the worker releases the guard, retry can reuse matching bytes or write missing blobs. Tenant reconciliation can remove residual unreferenced bytes under the same guard. Archive deletion waits for the active worker to release its job guard.

FR-002 Database restore is one insert-only SERIALIZABLE transaction. Existing identical records are accepted; differing primary keys are conflicts. Posted ledgers and append-only audit history are never overwritten. Duplicate primary keys inside the archive are rejected. Completion state and restored rows commit atomically under a final worker fence. PostgreSQL also locks and checks current directory, membership and consulted role profiles before commit; a concurrent revocation rolls back the entire restore.

## Transfer behavior

HTTP download streams the manifest, bounded base64 chunks and final checksum as newline-delimited JSON. Supporting browsers write the stream directly to the selected file. Browsers lacking a streaming file writer have an explicit small-file fallback envelope and show an error for larger downloads. Large transfers respect server rate limits and retry the same chunk after the advertised delay. A missing terminal record or interrupted file is never treated as complete.

## Legacy compatibility

The existing format-2 synchronous snapshot routes retain their explicit safety bounds for existing clients. Workbench's primary complete-backup flow and scheduled complete backups use durable archives. Physical PostgreSQL/object-storage backup remains necessary for host failure, point-in-time recovery, deployment configuration and identity-provider data, regardless of logical archive size.
