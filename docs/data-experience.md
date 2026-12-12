# Typed query, reports and import contracts

## Document lists and lookup

GET /api/docs/{app}/{doctype} accepts status, limit (1–100), offset, q, sort_by, sort_dir (asc or desc), and filters encoded as a JSON array.

Example filter: [{"field":"amount","op":"gte","value":"1000"}].

Filters combine with AND. Operators: eq, ne, gt, gte, lt, lte, contains, starts_with, in, is_null, is_not_null. A query supports at most 20 predicates; in accepts 1–100 scalar values. Search accepts at most 200 characters and searches only visible text fields, id and doc_no. Percent/underscore are literal search characters. Unknown field names and invalid operators/values fail validation. Hidden filter/sort fields are forbidden.

Use data.status to address a metadata field that collides with an envelope property such as status, id, version or created_at. Unqualified envelope names retain their existing meaning.

The response is {items,total,limit,offset}. Owner restrictions and every predicate apply before both the count and page. PostgreSQL count and rows share a repeatable-read snapshot. Ordering has a UUID tie-breaker and nulls last. Numeric comparisons use arbitrary-precision BigDecimal/PostgreSQL numeric values. Plain decimal thresholds are bounded to 128 characters; exponent notation is rejected.

PATCH preserves omitted fields. Send an explicit value or null to change/clear a field. This allows a masked form to update a visible field without losing hidden values; explicit prohibited changes are rejected.

## Per-user scopes and read sharing

Directory-derived record scopes are mandatory AND constraints on Link-field values. They apply to all actors carrying them, including administrators, and are appended independently of caller filters. Missing persisted Link values fail closed; a newly introduced metadata default does not grant access to an old row.

A read share only adds a document ID to the ownership condition: (owner OR shared ID) AND every data scope. It cannot grant a missing DocType permission, expose a hidden field, bypass a data scope or allow update/workflow/submit/cancel. List counts, paging, reports, CSV and global search apply the same conditions. Create and PATCH check the resulting validated document against every scope before committing. Sharing revocation takes effect after resolving the next authenticated request.

Datetime predicates normalize RFC3339 offsets to UTC; time predicates normalize HH:MM to HH:MM:SS. Date/time projections and sorting use the same normalized values in the memory and PostgreSQL stores.

## Global search and MCP

GET /api/search accepts q (2–200 characters), limit (default 20, maximum 50), optional app and doctype (doctype requires app). Results are {items:[{app,doctype,id,doc_no?,title}],has_more,complete,scanned_doctypes}. Search reads at most 64 standalone DocTypes, includes only permitted/owned records, and searches visible text fields. Results sort by most recently updated document; titles are also field-masked. complete=false explicitly indicates an incomplete metadata scope; has_more indicates extra records or unscanned types. Narrow app/doctype scope or refine q when either flag indicates more work.

MCP list_documents exposes the same typed predicates, sorting and q, rejecting invalid argument types rather than ignoring them. MCP search_documents delegates the same global search service. Neither accepts tenant IDs, caller roles or SQL.

## Reports and CSV

POST /api/reports/run retains legacy report fields and accepts q, filters, sort_by, sort_dir, offset, and aggregates:
[{field:"amount",op:"sum",alias:"revenue"},{op:"count",alias:"count"}].

Supported operations: count, sum, avg, min, max. Non-count operations require a numeric field. Aliases are unique ASCII identifiers, at most 64 characters. Do not combine aggregates with legacy aggregate_field/aggregate_op. With group_by, count is always the group record count; without group_by an explicit aggregate produces a global summary row. Null values are excluded from numeric aggregation; a numeric aggregate with no values returns null. Sum/min/max use arbitrary precision and preserve all 38 schema-supported digits. Average uses exact integer quotient/remainder and rounds once to 18 decimal places with ties-to-even; output remains an exact decimal string.

Every matching permitted record contributes to aggregates and charts. limit (default 500, maximum 1000) and offset only page response rows. Results include total_records, total_rows, offset, limit, has_more and aggregates_complete=true. Grouped rows are deterministic by group key; source sort_by does not sort aggregate aliases.

POST /api/reports/export-csv applies the same permissions/filter definitions and exports all result rows, ignoring response offset/limit. It escapes RFC4180 cells and neutralizes spreadsheet formula prefixes.

An explicit guard rejects a report exceeding 100,000 matching documents or an estimated 32 MiB (JSON data plus 1 KiB per envelope). It never presents truncated totals as complete. Aggregates currently execute in Rust over one complete, bounded database snapshot; this is not a streaming analytics/warehouse engine.

Saved reports persist q, filters, sort_by, sort_dir and aggregates inside query_options. Columns, group_by, status_filter and the legacy aggregate fields remain at the top level. Definitions are validated when saved and permissions are reevaluated when run.

## Import

POST /api/docs/{app}/{doctype}/import/preview and /import/apply accept:
{batch_id:"UUID",rows:[{...}],mapping:{"source column":"field_name"}}.

Maximum 5000 rows and 100 source columns per row; HTTP body limit is 5 MiB. When mapping is supplied, unmapped source columns are discarded. Blank mapping targets are ignored. Without mapping, keys are field names. String CSV values are converted for integers/booleans/structured JSON; exact decimal values remain strings.

Both paths enforce Create authorization, metadata defaults, readonly/hidden field restrictions, schema validation, link references, existing unique constraints and duplicate unique values within the batch. Preview is read-only and does not reserve values. Apply rechecks transactional constraints.

Each row commits independently, with the key import:{batch_id}:{one-based-row-number}. Retrying an unchanged batch returns the same documents; reusing a row key with different content or actor returns a conflict. A batch is not an all-or-nothing transaction and must keep its row order on retry.

Result fields: batch_id, mode, total_rows, valid_rows, applied_rows, failed_rows, rows, warnings. Each row contains its one-based row number, status (valid/invalid/applied), permitted normalized data, optional document_id/doc_no and errors [{field?,code,message}]. Create-only accounts receive outcome metadata with an empty data object.

Raw CSV/XLSX parsing is implemented separately at the server boundary; it calls check_import_access and passes JSON rows into this contract.

## Attachment and image references

Create, PATCH, submit and workflow transitions verify every Attach/Image UUID, including child tables, against current tenant attachment metadata and the caller's normal Read access to its parent record. Image fields also require an image/* MIME type. Missing, cross-tenant and inaccessible attachment IDs return the same field-level invalid_attachment error. Parent ownership, read shares and per-user scopes are checked by the ordinary read service. Reference checks reuse metadata/parent lookups within the request and do not load whole blob contents.

MIME validation checks stored metadata, not image decoding or antivirus scanning. A document is limited to 1000 file references and 16 child nesting levels. Blob download permissions remain enforced separately; storing an attachment ID never grants access to its bytes.

## Copy and amendment

POST /api/docs/{app}/{doctype}/{id}/copy and /amend accept {data:{overrides},expected_source_version?} and an optional Idempotency-Key header (1–150 characters).

Both require normal source Read and target Create permission. The service copies only permitted source fields, clears unique/readonly values, then applies overrides and normal create validation. Required unique values therefore need replacements. Amendment only accepts cancelled sources. Every result is a new draft with its own identity and workflow start state.

The store verifies source version/state under the write transaction lock and records JSON provenance (operation, source_document_id, source_version) in the immutable create audit comment and outbox. Source documents remain unchanged. This is explicit amendment lineage, not a full Frappe amendment numbering policy.

Draft deletion remains unavailable: a safe implementation must preserve immutable audit/attachment references and prevent races with incoming Link creation. No unsafe physical delete endpoint has been added.

## Verification

crates/engine/tests/data_experience.rs covers 1205-record reports and complete export, numeric paging/filtering, owner totals, hidden predicate/search rejection, business-field collisions, import preview/partial failure/retry isolation, create-only responses, masked PATCH preservation, saved options and copy/amend provenance. Its live PostgreSQL counterpart is explicitly ignored unless run against a disposable NOBYPASSRLS database; memory tests alone do not validate SQL behavior.
