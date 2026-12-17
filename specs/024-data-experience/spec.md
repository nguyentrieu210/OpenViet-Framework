# SPEC 024 — Complete data experience

## Queries and reports

List pagination, search, filters and sorting execute against server-side data. A field identifier must belong to the DocType or an allowlisted envelope field; fields and values are bound safely, never interpreted as SQL. A hidden field cannot be searched, filtered, grouped, sorted or aggregated to infer its contents. Count and row retrieval apply the same tenant and row-permission scope.

FR-001 Report row pagination controls presentation only. Aggregates cover the complete permitted result set; the response distinguishes total matching documents, total result rows and returned page rows. A resource limit must produce an explicit error, never a successful partial business total. CSV export has the same query scope and field permissions and covers the complete supported result. Decimal computations preserve exact values and detect arithmetic overflow.

## Import

FR-002 CSV and XLSX file parsing is separate from data preview and apply. Parsing never executes macros, formulas or links. Uploads are limited to 5 MiB, decompressed XLSX content to 32 MiB, and batches to 5,000 data rows and 100 columns. Duplicate or missing headers, invalid encoding and malformed data fail visibly. Spreadsheet text values preserve identifiers and exact decimals; numeric Excel cells retain only the precision already present in the workbook.

Preview maps named source columns to declared fields and returns per-row validation. Applying repeats authoritative validation and reports per-row success or failure. A stable batch identifier and row identity make retries idempotent; identical replays cannot create duplicate records, and changed payloads cannot silently reuse earlier results. Import does not implicitly submit or approve records.

## Metadata and decisions

Native fields include text, multiline text, exact decimal, integer, boolean, date, timezone-aware datetime, time, email, URL, phone, color, JSON, Markdown/plain rich-text source, attachment/image references, geolocation, select, link and child tables. Attachment references are tenant-scoped uploaded identifiers; they are not arbitrary filesystem paths. Password credentials belong to the identity provider or a dedicated secrets service, not ordinary document text.

Form visibility, conditional required/read-only fields, workflow transition predicates and ordered role-routing rules use typed comparisons over declared fields. They never evaluate code. Conditions on money compare exact decimal strings. Every workflow transition and write condition is enforced on the server, including when called outside the frontend. Visibility alone is not an authorization boundary.

## Printing

Print previews use authorized document data and escape text. They support selected fields, letterhead/footer, paper size and orientation. Browser printing supports the user's installed printer and browser PDF destination. The authenticated server PDF service follows SPEC 009 and uses the same authorized stored record.

## Metadata-configured document views

Table, calendar, Kanban, Gantt and tree views use server-authorized documents. Published configurations select fields declared on the DocType. Calendar/Gantt date windows include records beginning before the month and spanning its boundary; unscheduled records remain visible separately. Date-only values never shift with a timezone. Datetime windows use explicit timezone rules, including daylight-saving transitions.

A visual view loads all pages of its bounded query or fails visibly; no partial success may imply a complete calendar or hierarchy. Kanban writes use normal document version checks and field/workflow permissions. Column values never substitute for document approval states. Tree views preserve visible orphan and cyclic records without infinite recursion or access to hidden parents.
