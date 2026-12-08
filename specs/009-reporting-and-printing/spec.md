# SPEC 009 — Reporting and printing

## Purpose

Reports query authoritative server-side data under the same tenant isolation, Row-Level Security, and Cedar permission boundaries as interactive APIs, providing reproducible operational and analytical outputs in JSON, RFC 4180 CSV, and print-ready views.

## Security and permission invariants

- Every report endpoint requires an authenticated `Principal` and explicit Cedar authorization within the actor's tenant. Cross-tenant reporting is unconditionally forbidden.
- Report queries use parameterized SQL or typed application services; arbitrary user SQL is forbidden.
- CSV exports escape values per RFC 4180 and neutralize spreadsheet formula injection by prefixing non-numeric text cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading single quote (`'`).
- CSV download responses set `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment`.

## Print contract

- Workbench report views support browser print styling (`@media print`) hiding shell chrome (top bar, sidebar, tab strip, status bar, and `.no-print` controls) so reports print cleanly without duplicating UI layout.
- Downstream business applications (such as `OpenViet-ERP`) implement domain-specific financial and operational reports on top of these security, CSV, and print invariants.
