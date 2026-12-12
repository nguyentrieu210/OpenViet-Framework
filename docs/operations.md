# Operations, Security, Backup & Restore Runbook

This runbook covers day-2 production operations for `OpenViet-Framework` (`ovf-server` + PostgreSQL 17 RLS + S3/MinIO + Caddy 2).

## 1. Production Safety Guardrails (`OVF_ENV=production`)

When `OVF_ENV=production` is set, `ovf-server` fails closed at startup if any insecure development fallback is enabled:

- `OVF_DEV_MEMORY_STORE=1` is rejected (`DATABASE_URL` is mandatory).
- `MemoryBlobStore` is rejected (`OVF_S3_ENDPOINT` or `OVF_BLOB_DIR` is mandatory).
- `OVF_AUTH_SECRET` (HS256 dev tokens) is rejected unless staging explicitly sets `OVF_ALLOW_HS256_IN_PROD=1`. Configure `OVF_OIDC_JWKS_URL`, `OVF_OIDC_ISSUER`, and `OVF_OIDC_AUDIENCE` for production RS256 OIDC.
- `PgDocumentStore::connect` rejects any PostgreSQL role with `SUPERUSER` or `BYPASSRLS`.

## 2. Rate Limiting & Resource Controls

- Configure `OVF_RATE_LIMIT_PER_MIN` (default: `300` requests/minute per authenticated token or client IP; `0` disables).
- `/api/health` bypasses rate limiting for container and load-balancer probes.
- Requests exceeding the quota receive `429 Too Many Requests` with `Retry-After: 60`.

## 3. Backup & Disaster Recovery

### Create a verified backup

```sh
DATABASE_URL="postgres://postgres:${POSTGRES_ADMIN_PASSWORD}@127.0.0.1:5432/openviet_framework" \
  ./deploy/prod/backup.sh ./backups
```

This creates a compressed custom-format dump (`ovf-<timestamp>.dump`) alongside a `.sha256` checksum file and prunes backups older than `OVF_BACKUP_RETENTION_DAYS` (default: 14 days).

### Restore and verify RLS + immutable audit trigger

```sh
OVF_RESTORE_PRESERVE_OWNERSHIP=1 DATABASE_URL="postgres://postgres:${POSTGRES_ADMIN_PASSWORD}@127.0.0.1:5432/openviet_framework" \
  ./deploy/prod/restore.sh ./backups/ovf-20261208T000000Z.dump
```

The PostgreSQL 17 CI job checks a fresh-database dump and restore. The Docker workflow also rehearses restoration with ownership preserved and starts the prior API as the original app role.

## 4. Transactional Outbox & Dead-Letter Recovery

- Outbox events use `FOR UPDATE SKIP LOCKED` leases (`locked_until`), exponential retry backoff (`next_retry_at`), and transition to `status = 'dead_letter'` after 5 failed delivery attempts.
- The background worker (`OVF_OUTBOX_WORKER=1`) automatically rediscovers all active tenants across restarts via `ovf.tenant_index`.
- Inspect pending/failed/dead-letter events in the Workbench **Outbox Events** panel or via `GET /api/outbox` and `GET /api/outbox/deliveries`.

## 5. Orphan Blob Reconciliation

If an attachment deletion encounters a transient object storage outage, run tenant-scoped orphan reconciliation as an `admin`:

```sh
curl -fsS -X POST https://api.example.com/api/admin/blobs/reconcile \
  -H "Authorization: Bearer ${ADMIN_JWT}"
```

## 6. Concurrency & Load Verification

Run the multi-tenant concurrency and optimistic locking contention benchmark via Cargo:

```sh
cargo test -p ovf-server --test load_concurrency -- --nocapture
```

## 7. Production Deployment via Prebuilt GHCR Images (`v1.2.0+`)

Deploy directly from GitHub Container Registry without compiling Rust or Node on production hosts:

```sh
cd deploy/prod
cp -n .env.example .env
chmod 600 .env
# Replace placeholder secrets, choose an existing reviewed OVF_IMAGE_TAG and set OVF_SITE_ADDRESS.
# The GHCR stack requires a published tag explicitly.
docker compose -f compose.ghcr.yaml --profile backup up -d
```

- `compose.ghcr.yaml` pulls `ghcr.io/nguyentrieu210/openviet-framework-api:${OVF_IMAGE_TAG}` and `ghcr.io/nguyentrieu210/openviet-framework-web:${OVF_IMAGE_TAG}`. The tag must identify a reviewed image already published by main/release CI; there is no implicit fallback to an older release. [Production deployment configuration](../deploy/prod/README.md) documents quota settings and the optional read-only Marketplace overlay.
- Enabling `--profile backup` runs `backup.sh` periodically into the `ovf-backups` volume with SHA-256 verification and automatic retention pruning (`OVF_BACKUP_RETENTION_DAYS`).
- Tenant admins can capture and download format `2.0.0` snapshots through `/api/admin/backups`. These include business documents, immutable audits, naming and unique reservations, custom schemas, configuration, tenant users, permissions, jobs, schedules, activity and attachment bytes. Downloaded artifacts contain private tenant data and webhook configuration and require protected storage.
- Legacy synchronous format-2 snapshots remain limited to 64 MiB of JSON and 50,000 total rows. Larger tenants use the durable format-3 archive flow described in [large-backups.md](large-backups.md), with an explicit per-archive byte quota. The PostgreSQL dump script covers database contents; independently back up the configured S3 bucket or local blob directory and retain deployment/identity-provider configuration.
- To recover a downloaded artifact, import its `payload` and `checksum_sha256` through `POST /api/admin/backups/import`, then restore the returned snapshot ID. The verified administrator and every imported row must have the same tenant UUID. Prefer an empty datastore with the matching schema; restore refuses changed existing rows rather than rolling business history backward.
- Identical restores are idempotent. A checksum, tenant, attachment inventory, byte count, storage identity or conflicting-row error aborts restore. Legacy metadata-only snapshot restore remains available for old artifacts; it cannot reconstruct absent documents or file bytes.
- SHA-256 verifies artifact integrity, not the sender's identity. Import only trusted artifacts through an authorized administrator session.


## 8. Directory revocation and operational jobs

A directory membership is authoritative over JWT roles. Suspend a user to revoke access on the next request; the API retains the suspended record rather than deleting it. Role/profile changes also take effect on the next request. Revocation does not invalidate the token at the external identity provider.

Jobs expose `attempt_count`, `next_attempt_at`, `last_error` and lease state for diagnosis. Workers reclaim expired leases automatically; do not manually mark an active leased job complete. Failed attempts wait before retrying and stop at `max_attempts`.

Interval schedules accept only the four registered maintenance/report/backup jobs. The scheduler enqueues a single due run atomically and advances from current time. Enable the existing background worker to process schedules across service restarts. Cron expressions and arbitrary commands are not accepted.


## 9. Business notification email

SMTP is optional and disabled when its environment variables are empty. Configure `OVF_SMTP_HOST` and `OVF_SMTP_FROM`; set `OVF_SMTP_MODE=starttls` (default port 587) or `tls` (default port 465). `OVF_SMTP_PORT` can override the port. Supply `OVF_SMTP_USERNAME` and `OVF_SMTP_PASSWORD` together when the relay requires authentication. Plaintext and opportunistic TLS modes are not supported, and certificate validation stays enabled.

Eligible notifications for active tenant directory users with a valid email address queue internal `notification.email` jobs in the same database transaction as the notification. Assignment and workflow notification creation is atomic with its activity/transition. The public notification creation API requires tenant administrator capability; clients cannot enqueue arbitrary email addresses through the job API.

The worker rechecks the recipient's current directory status and document read access before SMTP submission. Failed transport attempts use the durable job retry/lease policy. A stable Message-ID identifies retries. SMTP acceptance is recorded as `smtp_accepted`; it does not prove delivery into an inbox. A worker crash after relay acceptance can produce a duplicate because delivery is at least once.

This transport sends business notifications only. Signup verification and password recovery continue to use the external identity provider's configured email service.

## 10. Explicit sharing and link-field access scopes

Administrators may share a specific document for reading with an active directory user who already has an explicit DocType read grant. A share can expire or be disabled. It relaxes the creator-only restriction for that record while retaining tenant, field and data-scope checks; it never grants update, submit, cancel or workflow authority.

Per-user data scopes restrict a specific Link field to an allowed set of stored values. Values within a field are alternatives; multiple scopes are all required. Missing fields are denied, even if later metadata defines a default. Scope and share changes apply on the next authenticated request. A disabled scope is retained for audit, and changes use optimistic revisions.

Use exact stored Link values returned by lookup, not the visible display label. Scopes are bounded to 100 values each and 100 active field scopes per user. Share/definition directories have a 1,000-row per-user bound; excessive or malformed stored definitions fail closed.


### Attachment concurrency during snapshots

Framework attachment upload/deletion, snapshot capture/restore and orphan reconciliation serialize per tenant. PostgreSQL uses a transaction-level advisory guard on a separate lazy connection pool (at most two additional connections per server), so retaining the guard does not exhaust ordinary business-query connections. Concurrent same-tenant blob work receives `409 Conflict` and can be retried after the active operation finishes. Cancellation releases the guard.

This protects Framework-controlled object operations. External bucket lifecycle policies, manual object deletion and infrastructure restores remain outside that guard; coordinate those through a maintenance recovery procedure. Application snapshots do not replace a full infrastructure recovery rehearsal.

## Framework v1.2.1 to v1.3 upgrade and rollback

The previously published v1.2.1 uses PostgreSQL migration 0009. Framework 1.3 applies 0010–0024 through the same NOSUPERUSER NOBYPASSRLS application role. Existing migration files 0001–0009 retain their checksums. The Docker workflow starts both v1.2.1 images by their published digests, writes a synthetic document and attachment, captures PostgreSQL plus the blob bytes, upgrades the same database, then recovers the preupgrade state on v1.2.1 in a separate database. Its checks cover migration level, object ownership, FORCE RLS, audit history, attachment bytes and tenant isolation.

1. Record the deployed API and web digests and the planned matching replacements. Record the database role, migration level, object store and the outage/recovery owner. Verify the upgrade rehearsal for the candidate revision.
2. Stop ingress and all workers that can write tenant data. Take and verify a physical PostgreSQL dump and an independent copy of attachment/object storage from that same write-free window. Retain the provider and deployment configuration needed for recovery.
3. Start the new API with migration enabled and confirm migration 0024. Verify the API and web revision, role and isolation, read representative existing records and download attachments, then resume workers and ingress.
4. If recovery is required, leave ingress stopped. Restore the preupgrade dump to a separate PostgreSQL database as a database administrator. Provision the original application roles and database/schema grants before restoring and use `OVF_RESTORE_PRESERVE_OWNERSHIP=1` to retain object ownership. Restore the matching blob copy. Start the previous API and web digests against the recovered services, verify migration 0009, application login, representative records and attachment bytes, then switch ingress. Writes made after the preupgrade backup need an explicit reconciliation decision.

The restore helper runs `pg_restore` in one transaction. Set `OVF_RESTORE_PRESERVE_OWNERSHIP=1` for a runtime-ready recovery with the original roles present. Its default preserves the historical restore-as-caller behavior for disposable inspection restores. A tenant logical archive has a separate storage-format contract and does not replace the PostgreSQL and blob recovery point.
