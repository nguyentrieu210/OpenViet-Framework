# SPEC 009 — Reporting and printing

## Purpose

Reports query authoritative server-side data under the same tenant isolation, Row-Level Security, and Cedar permission boundaries as interactive APIs, providing reproducible operational and analytical outputs in JSON, RFC 4180 CSV, and print-ready views.

## Security and permission invariants

- Every report endpoint requires an authenticated `Principal` and explicit Cedar authorization within the actor's tenant. Cross-tenant reporting is unconditionally forbidden.
- Report queries use parameterized SQL or typed application services; arbitrary user SQL is forbidden.
- FR-001 CSV exports escape values per RFC 4180 and neutralize spreadsheet formula injection by prefixing non-numeric text cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading single quote (`'`).
- FR-002 CSV download responses set `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment`.

## Print contract

- FR-003 Workbench report views support browser print styling (`@media print`) hiding shell chrome (top bar, sidebar, tab strip, status bar, and `.no-print` controls) so reports print cleanly without duplicating UI layout.
- Downstream business applications (such as `OpenViet-ERP`) implement domain-specific financial and operational reports on top of these security, CSV, and print invariants.

## Native server PDF

An authenticated document PDF request reads the document through the authoritative service before rendering. Tenant, ownership, shares, data scopes, field masks and expected document versions apply. A published print format can select only its declared application and DocType; request options select declared fields and typed paper/text layout.

The native renderer embeds a redistributable Unicode font, normalizes Vietnamese text, measures line widths and paginates without executing HTML/JavaScript, fetching network assets or reading caller-supplied paths. Output is bounded in text size, pages, bytes and concurrent render tasks. An unsupported glyph or exceeded bound is an explicit error, never silent omission. A cancelled/expired HTTP request cannot release its render permit while native processing continues.
