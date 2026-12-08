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
DATABASE_URL="postgres://postgres:${POSTGRES_ADMIN_PASSWORD}@127.0.0.1:5432/openviet_framework" \
  ./deploy/prod/restore.sh ./backups/ovf-20261208T000000Z.dump
```

The CI `Live PostgreSQL 17 RLS Integration` workflow executes an automated `pg_dump` -> `pg_restore` round-trip into a fresh database on every push to `main`.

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
cp .env.example .env
# Replace placeholder secrets and set OVF_SITE_ADDRESS (e.g. app.example.com)
docker compose -f compose.ghcr.yaml --profile backup up -d
```

- `compose.ghcr.yaml` pulls `ghcr.io/nguyentrieu210/openviet-framework-api:${OVF_IMAGE_TAG}` and `ghcr.io/nguyentrieu210/openviet-framework-web:${OVF_IMAGE_TAG}`.
- Enabling `--profile backup` runs `backup.sh` periodically into the `ovf-backups` volume with SHA-256 verification and automatic retention pruning (`OVF_BACKUP_RETENTION_DAYS`).
- In addition to full PostgreSQL dumps, tenant admins can capture, download, and SHA-256-verify restore logical tenant snapshots (custom DocTypes, RBAC permissions, saved reports, tenant users, installed apps) via `/api/admin/backups` or the Workbench **Quản trị nền tảng** panel.
