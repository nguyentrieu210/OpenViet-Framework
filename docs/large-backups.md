# Complete tenant backup and recovery

The primary Workbench backup flow uses durable `ovf-tenant-archive/3` archives. A tenant can exceed 50,000 rows and 64 MiB without using the legacy synchronous snapshot request or holding the full archive in application/browser memory.

## Administrator workflow

1. Open Administration → Backups and create a complete archive with a descriptive label.
2. Watch its capture/verification phase and durable row, byte and chunk counts. The background worker continues after navigation or a browser disconnect.
3. Download the ready `.ovfb` file. Chromium-based browsers with the File System Access API stream to a chosen file. If the browser lacks this API, only downloads up to 64 MiB can use the in-memory fallback; use a supported browser or an authenticated streaming HTTP client for larger files.
4. To recover, select the matching tenant and choose the `.ovfb` file. Upload sends bounded sequential chunks. If interrupted, select the same file again; the browser checkpoint and durable server count resume accepted chunks.
5. Verification reconstructs the complete inventory and checksum chain. Only a verified archive exposes Restore.
6. Restore adds missing records in one database transaction and accepts identical existing records. It refuses any differing existing row. Review a conflict before attempting recovery; this operation never silently rolls back live business edits.

Cancel is available for queued/running/uploading work. Failed or cancelled attempts can be resumed when their cause has been corrected. Cancel a queued/running archive before deleting it. Archive records can be listed in pages and old archives can be deleted explicitly after export.

If a durable restore fails after writing attachments, the worker removes only unreferenced blobs that were missing before that attempt. Existing blobs and blobs repaired for existing attachment records are preserved. An interrupted worker or storage outage can leave residual unreferenced blobs. After the worker stops, resume the archive or run tenant blob reconciliation through `POST /api/admin/blobs/reconcile`. Reconciliation uses the same tenant guard and preserves referenced files. A cancelled archive can be deleted once its worker releases the job guard.

## Deployment settings

| Setting | Default / behavior |
|---|---|
| `OVF_OUTBOX_WORKER=1` | Starts independent outbox, data-operation and archive workers. The archive worker does not block email delivery or ordinary job dispatch. |
| `OVF_ARCHIVE_MAX_BYTES` | 10 GiB per logical archive; operator-configurable. Exceeding it is an explicit failed operation, never a partial ready archive. |
| SQL cursor fetch | 8 rows per fetch; bounded chunks are persisted as capture progresses. |
| Typical table chunk | Up to 256 rows or about 2 MiB. |
| Maximum single row/chunk | 8 MiB. A larger individual record fails explicitly. |
| Attachment | Existing per-attachment 5 MiB upload limit applies; total archive attachment bytes can exceed 64 MiB. |
| Worker lease | 15-minute reclaim timestamp plus a database advisory guard for live work. A restore can run longer without a second live replica taking over. |
| Retention | Explicit administrator deletion. Configure operational retention and available database storage for aggregate archive volume. |

The scalable path requires PostgreSQL. The in-memory store remains a test/development implementation and materializes its synthetic tenant data in RAM. Store archive chunks in the database volume's capacity plan. A per-archive quota is not a quota for the sum of every tenant's retained archives.

## API

All routes below require a current administrative bearer/session principal, scoped to its tenant.

| Method and route | Behavior |
|---|---|
| `GET /api/backup-archives?offset=0&limit=30` | List current tenant archive records. |
| `POST /api/backup-archives` | Queue capture with `{ "label": "..." }`; supply `import_manifest` to create an upload record. |
| `GET /api/backup-archives/{id}` | Current status, phase, counts, error and verified manifest. |
| `GET /api/backup-archives/{id}/chunks` | Paginated chunk descriptors. |
| `PUT /api/backup-archives/{id}/chunks/{index}` | Submit a descriptor and `data_base64`; identical retry is accepted. |
| `POST /api/backup-archives/{id}/actions/{action}` | `cancel`, `resume`, `finalize`, or `restore`. Finalize queues complete verification. |
| `GET /api/backup-archives/{id}/download` | Stream ready/restored archive as newline-delimited JSON. |
| `POST /api/backup-archives/run` | Trigger one queued attempt immediately for manual/development use; responds asynchronously. |
| `DELETE /api/backup-archives/{id}` | Delete a non-running archive and its chunks. |

Do not embed bearer credentials in a download URL. The stream reauthorizes each chunk; a later permission failure aborts the download, so the client must discard an incomplete file.

## Data included and excluded

The exact versioned allowlist lives in `crates/engine/src/backup.rs`. It includes business documents, immutable history, metadata, permissions, local users, application settings, schedules/jobs, published/draft site content and original attachment bytes. Global organization membership/session/invitation authority and marketplace billing entitlements/events are intentionally outside tenant recovery. Imported bytes cannot reactivate a revoked external identity or subscription.

The archive is for matching Framework storage schemas. It contains neither Rauthy accounts nor deployment secrets, executable packages, a PostgreSQL server installation or object-store configuration. Continue infrastructure PostgreSQL/object-storage/identity backups for disaster recovery and point-in-time recovery. Infrastructure backup is complementary protection, not a workaround for the old 64-MiB logical snapshot limit.

Legacy `/api/admin/backups` format-2 snapshot APIs remain available to existing clients with their synchronous 64-MiB/50,000-row envelope. The complete Workbench flow and scheduled backups use the durable path.

## Verification

Regression tests cover checksums, tenant/viewer isolation, identical chunk retries, incomplete inventory, empty unknown descriptors, attachment validation, failure compensation and retry, cancellation, worker replacement and permission revocation. Live PostgreSQL tests capture more than 50,000 rows and 64 MiB, restore a missing row, reject an edited row, prove live-worker exclusion across separate store instances, and revoke the requester while restore is waiting at its commit fence to confirm database rollback and blob compensation.
