# Workbench data and authoring experience

This change extends the existing Workbench. The identity and website shell remains in `ApplicationShell`. Backend authorization remains authoritative for every list, report, import, attachment, activity and metadata request.

## Data access

- Lists use server pagination, search, status and typed AND filters. Sorting and column choices are saved per tenant, user and DocType in browser storage. Named views are local to that browser.
- Metadata fields that collide with record columns are qualified as `data.<field>`. A metadata `status` filter is distinct from the document envelope `status`.
- The current-page CSV action is separate from complete CSV export. Complete export runs the same server query and surfaces resource-limit errors.
- The command palette calls the permission-filtered global search endpoint after two characters. It cancels stale requests, opens exact records, and displays the server's incomplete-scope/more-results indicators.
- Record PATCH requests preserve omitted permission-masked fields. Clearing a visible optional field sends null; clearing a child table sends an empty array.

## Fields and authoring

The form and child-table renderer support text, textarea, integer, decimal, boolean, date, select, link, table, datetime, time, email, url, phone, color, json, rich_text, attach, image and geolocation. Decimal values remain strings; integer inputs beyond JavaScript's safe integer range are never silently rounded. Datetime inputs convert between local controls and ISO instants.

Rich text stores Markdown source and has a small escaped preview. It does not execute HTML. JSON and geolocation are structured values. Image/PDF previews fetch through authenticated attachment endpoints; HTML and SVG are download-only.

The DocType editor preserves the full existing metadata object while editing. Child DocTypes can be authored first and then selected by table fields. Conditions are structured AND rows rather than code. Visibility is presentation only; the backend enforces conditional read-only and required constraints.

Workflow editing includes state identities and flags, transition endpoints and roles, comments, separation of duties, safe conditions and ordered routing rules. A final empty-condition routing row can serve as fallback. Backend validation and runtime execution enforce the saved metadata.

## Import and reports

CSV/XLSX files are parsed by the bounded backend parser; the browser does not implement ZIP/XML parsing. Users choose a sheet, map columns, inspect preview errors and explicitly choose partial import if needed. Apply and retry retain the same immutable batch ID to prevent duplicates. Per-row results can be downloaded.

Reports include selected columns, search, typed filters, multiple aggregates, grouping, pagination and complete export. Saved reports persist advanced query options. The table retains exact backend values; chart scaling alone uses floating-point numbers.

Dashboards support up to eight widgets, personal browser layouts and published team layouts. At most two dashboard report requests execute concurrently. Each query uses the current user's permissions. Published configuration uses optimistic version checks.

## Printing, activity and administration

A saved document has a print-preview dialog with selected visible fields, plain-text letterhead/footer, paper size and orientation. Templates are versioned published site content. Printing uses the browser's print/Save as PDF operation, not a server PDF renderer or arbitrary HTML templates.

Document activity shows server-backed comments and assignments. Notification actions open the exact document. The admin UI edits named roles with capability grants, system/website tenant users, interval schedules and imported backup snapshots. Importing a backup does not automatically restore it.

SSE connections retry with bounded exponential backoff; authentication denial stops retries. Cleanup aborts the active stream and timers.

## Verification

- `pnpm --filter @openviet-framework/workbench typecheck`
- `node --test packages/workbench/tests/field-values.test.mjs`

The pure-value tests cover exact decimal comparisons, structured and datetime round trips, safe integer handling, record/data column collisions, query pagination and CSV formula neutralization. End-to-end coverage must run against the integrated backend; a successful typecheck alone does not validate API behavior.
