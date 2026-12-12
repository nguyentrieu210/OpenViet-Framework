# Large imports, reports and exports

The synchronous endpoints remain useful for small interactive requests. Their existing 5 MiB / 5,000-row import and 100,000-document / 32 MiB report guards remain in place. Larger work uses a durable operation; increasing the synchronous request buffer is unnecessary.

## Workbench

Use **Tác vụ dữ liệu lớn** in the command palette, **Nhập chạy nền / tệp lớn** in a document's import tab, or **Chạy báo cáo nền / Xuất CSV lớn** in Report Builder. Selecting an oversized file in the existing import panel automatically opens the background flow. A synchronous report/export resource refusal carries the same query into a background operation.

Upload, map columns, inspect/validate the first 20 records and start an import. Unmapped columns are discarded. The history remains available after a page reload. To resume an incomplete upload, select the same named file with the same size; the client resends previously staged chunks so the server compares their bytes before accepting the remainder.

Processing continues on the server. Progress, successful/failed import counts, paged row outcomes, cancellation, resume, and full CSV results/errors are available in the panel. Cancellation does not undo business records already created. Progress is checkpoint-based: a process interruption can occur after a row commit but before its outcome checkpoint. Resuming replays that row's stable key and accounts for the existing document without creating a duplicate.

Use Chrome/Edge on a secure origin for large direct-to-file downloads. The file picker opens before the network request, then the response streams to disk. A short response or authorization failure aborts the selected file. Other browsers may buffer files up to 64 MiB; larger downloads explain the browser capability needed instead of allocating an unbounded Blob.

## API

| Method and path | Contract |
| --- | --- |
| POST /api/data-operations | Create {kind: import/export/report, app, doctype, query?, filename?, format?, file_size?, sheet?, idempotency_key?}. Returns an owner-scoped operation. |
| GET /api/data-operations | Latest 100 operations owned by the current tenant subject. |
| GET /api/data-operations/limits | Operator quotas, fixed upload chunk size and worker enablement. |
| GET /api/data-operations/{id} | Durable status, progress, error and retention deadline. |
| PUT /api/data-operations/{id}/upload/{sequence} | Ordered binary chunks, zero-based sequence; exactly 1 MiB except the final chunk. Identical retries succeed; different bytes conflict. |
| POST /api/data-operations/{id}/preview | At most 20 source records plus headers/sheet names. Mapping validation can use the normal import/preview endpoint on this bounded sample. |
| POST /api/data-operations/{id}/start | {mapping?}. Freeze the mapping/authority and enqueue processing. |
| POST /api/data-operations/{id}/cancel | Cooperatively stop future batches. Already committed imports remain. |
| POST /api/data-operations/{id}/resume | Resume a paused/cancelled operation with unchanged input and matching current authority. |
| GET /api/data-operations/{id}/rows?offset=0&limit=50 | Paged completed report rows or checkpointed import outcomes; at most 100 returned rows. |
| GET /api/data-operations/{id}/download?artifact=result/errors | Current-authenticated CSV byte stream with exact Content-Length. Incomplete reports cannot be downloaded. |
| DELETE /api/data-operations/{id} | Remove staging/artifacts; queued/running operations must first be cancelled. Imported documents are preserved. |

A create idempotency key is scoped to the tenant subject. A changed definition cannot reuse it. Each import row uses data-import:{operation UUID}:{logical source row number}; the file and mapping are immutable once processing starts. An import is intentionally not a single all-or-nothing transaction.

Statuses are uploading, ready, queued, running, paused, cancelled, completed, completed_with_errors and failed. A ready import requires explicit start after mapping. Processing errors retain checkpoints; a malformed file or exceeded processing quota fails visibly. Creating a new operation is required when input or access scope must change.

## Consistency and authorization

Source capture uses PostgreSQL INSERT … SELECT in a repeatable-read transaction. Bound metadata fields, filters, owner/read-share predicates and mandatory Link scopes apply before capture and ordering. Record snapshots and their sequence persist in PostgreSQL, so later writes do not shift pages or alter a report's captured values.

Workers use the initiating subject's current directory authorization, never the system worker administrator. A fingerprint includes current roles, account type, scopes, shares, DocType rules and metadata. Changing those definitions pauses the operation and prevents an old artifact from being downloaded. Restoring the exact original authorization permits an explicit resume; otherwise create a new operation.

Current source-row access is checked before each source batch and before completed data is returned. Detail downloads recheck the rows represented by each chunk; aggregate downloads recheck the contributing source scope. These checks can add database scan work to very large, high-cardinality exports, but they prevent a stored artifact from becoming an alternate permission path.

Aggregate state is persisted per group. Checkpoint transactions commit the cursor, exact accumulator states and output chunks under a fenced lease. Sum/min/max use BigDecimal; average retains the existing exact ties-to-even result at 18 fractional places. There is no f64 conversion for money.

PostgreSQL is required for durable restarts and production scale. The memory adapter implements the same functional contracts for tests/development but cannot survive process exit.

## Defaults and operator configuration

Enable **OVF_OUTBOX_WORKER=1**. Data processing has a separate worker so snapshot capture does not block the notification/outbox loop. Durable tenant discovery resumes queued operations after a restart. One processing slot per service instance and store leases prevent stale workers from committing over another instance.

| Limit | Default | Configuration |
| --- | --- | --- |
| Logical input/source records | 5,000,000 | OVF_DATA_MAX_ROWS |
| CSV upload / normalized XLSX CSV | 512 MiB | OVF_DATA_MAX_UPLOAD_BYTES |
| Immutable report source | 1 GiB | OVF_DATA_MAX_SNAPSHOT_BYTES |
| Result CSV + errors + paged result storage | 512 MiB | OVF_DATA_MAX_ARTIFACT_BYTES |
| Combined stored operation bytes per tenant | 2 GiB | OVF_DATA_MAX_TENANT_BYTES |
| Aggregate groups | 250,000 | OVF_DATA_MAX_GROUPS |
| Compressed XLSX workbook | 16 MiB | OVF_DATA_XLSX_COMPRESSED_BYTES |
| Actual expanded XLSX content | 128 MiB | OVF_DATA_XLSX_EXPANDED_BYTES |
| Retention | 24 hours | OVF_DATA_RETENTION_HOURS (1–720) |
| Concurrent active operations per tenant | 4 | Application-service configuration |
| Records per processing batch | 500, also bounded by 8 MiB | Application-service configuration |
| Retained operation count per tenant | 200 | Fixed admission guard |
| Upload request size | 1 MiB | Fixed chunk protocol |
| Columns / cell / CSV record | 100 / 64 KiB / 8 MiB | Fixed parser guards |
| SQL source-capture timeout | 120 seconds | Fixed execution guard |
| Worker step deadline / lease | 180 / 300 seconds | Fixed recovery guard |

A quota failure never marks a truncated export/report complete. Provision database space for source, results, indexes/WAL and concurrent operations before raising limits. Live snapshots and artifacts reside in FORCE-RLS tables from migration 0014; they are not public blob-store URLs. Expiry cleanup deletes bounded groups of operations and cascades their staging chunks.

Transfer records, source snapshots and result chunks are intentionally excluded from tenant recovery archives. They can be recreated from authoritative business data. Infrastructure PostgreSQL backups still include those tables unless the infrastructure operator explicitly excludes them.

The existing API admission limiter remains enabled. Frontend chunk transfers retry only HTTP 429 using Retry-After (bounded attempts and AbortSignal). Network/write failures are surfaced; an explicit resume replays immutable chunks or stable row keys safely.

## Verification

The regression suite covers a CSV above 5 MiB and 6,001 records, a row committed before its operation checkpoint, cancellation/resumption through a recreated service, byte-conflicting uploads, exact large-decimal aggregates, immutable source capture, hidden fields, revoked membership and quota refusal.

The ignored PostgreSQL test creates 100,001 records in a disposable tenant, verifies the synchronous guard remains in place, completes an exact background aggregate and full ordered CSV, verifies cross-tenant denial, and removes the fixture rows afterwards. Run it only against a disposable NOBYPASSRLS database.

The browser scenario selects an oversized file through the existing import panel, validates its mapping/sample, imports over 5,000 records, creates an export and checks direct-to-file streamed byte completeness.

## Scheduled reports

`report.snapshot` keeps the existing summary response for small reports and adds `complete: true`. When the synchronous resource guard is reached, the job creates and starts a durable report operation with an idempotency key derived from its job ID. Its result explicitly includes `operation_id`, `status` and `complete: false` until that operation finishes; an enqueued job result is not a completed aggregate. Operators/users follow the operation status and authenticated result endpoints. Retries reuse the same operation, and workers use the current authority of the original job creator.

Large imports coalesce browser refresh notifications to one event per committed batch. Each document still has its own immutable audit and durable integration outbox event.

XLSX worksheet selection is available in the mapping preview before starting. `POST /api/data-operations/{id}/sheet` accepts `{ "sheet": "Name" }`, validates the actual workbook/header, and preserves uploaded bytes and the original creation idempotency key. It is frozen once processing starts.
