# SPEC 025 — Durable large-data operations

## Required behavior

A tenant member may stage an import or request a complete export/report through authenticated application services. The worker executes as the initiating subject resolved against current directory membership and business capabilities. A system worker's administrator capability must never authorize the source query.

Operations have durable input chunks, immutable source snapshots, progress checkpoints, result chunks and group accumulators. Ownership is tenant and subject scoped. Upload chunks are ordered and immutable: an identical replay succeeds; changed content at a stored sequence conflicts. The browser verifies previously staged chunks when a selected file is resumed.

CSV parsing consumes bounded windows and checkpoints only completed record boundaries, including quoted newlines and split UTF-8 characters. XLSX is a bounded workbook format: actual decompressed bytes, members, rows, columns and cells are validated before conversion; cached cell values stream through a bounded channel into normalized CSV chunks. No workbook macro, formula or external link executes.

Imports validate through ordinary document preparation and transactional store constraints. The operation ID plus logical source row number is its stable idempotency key. Writes commit per row; a crash before the next checkpoint replays those keys without creating duplicate records. Cancellation is cooperative and does not undo committed documents. Progress represents committed checkpoints; a resumed batch accounts for writes committed immediately before interruption.

A large report/export captures all matching authorized source records and deterministic source order in one repeatable-read transaction. Source capture is all-or-nothing. Presentation paging must never truncate source aggregation. Bounded batches aggregate exact decimal strings and persist complete accumulators atomically with the processing cursor. Sums/minima/maxima retain arbitrary precision; averages use exact quotient/remainder rounding once at 18 fractional places, ties to even. High-cardinality groups are persisted and ordered before result emission.

A result is downloadable only after the whole operation completes. Resource refusal, a pause, cancellation, a lost lease or an incomplete source cannot publish a successful partial business report. Configured quotas remain enforced; this is scalable bounded processing, not unlimited storage or execution.

## Authorization and lifecycle

The authority fingerprint includes current principal capabilities/business roles, account type, Link scopes, read shares, DocType permission rules and metadata. Workers re-resolve it before every batch and during long conversion/import batches. A changed fingerprint pauses processing. Existing source rows must still satisfy current row authorization before they are processed, and before results are exposed.

FR-001 Every artifact request uses bearer/session authentication, tenant ownership, current authority and source-row checks. Streamed chunks recheck authentication and authorization. Known Content-Length allows the browser to detect an interrupted response and abort a partial selected file. No public download token or bearer token in a URL is permitted.

Leases have unique fencing tokens and expiry. Checkpoint transactions verify revision, lease token, status and expiry before writing results/aggregate state. A stale worker cannot finalize an operation reclaimed or cancelled by another request. Expired leases can be reclaimed after restart; paused or cancelled work may explicitly resume if authorization still matches.

FR-002 Transfer staging and artifacts are regenerable, expire under a retention policy and are deliberately excluded from tenant recovery backups. Removing a data operation removes only its staging/results, never imported business records. Quotas and expiry must be visible in operational documentation.

## Application experience

Large files selected in the existing import panel automatically open the shared Data Operations panel. Sync report/export resource refusals offer or start the durable path with the same query. The shared panel exposes upload/resume, mapping, a validated sample, progress, cancellation, row errors and complete authenticated downloads.

Bounded spreadsheet updates require an existing draft ID and its expected document version on each row. Preview evaluates stored unique reservations and models successful updates in row order, including a reservation released by an earlier successful row. Preview performs no writes and reserves no values. Apply enforces the current version, state and uniqueness in each document's update transaction.

FR-003 The File System Access API streams large downloads directly to a user-selected file. Browsers without that capability may buffer only a documented bounded size and must explain when a larger download needs a supported browser. Admission throttling respects Retry-After and cancellation; uncertain committed writes are not retried blindly.
