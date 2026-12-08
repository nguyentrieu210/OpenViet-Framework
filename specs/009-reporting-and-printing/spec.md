# SPEC 009 — Reporting and printing

## Purpose

Reports query authoritative server-side data under the same tenant isolation, Row-Level Security, and Cedar permission boundaries as interactive APIs, providing reproducible financial and operational outputs in JSON, RFC 4180 CSV, and print-ready views.

## Security and permission invariants

- Every report endpoint requires an authenticated `Principal` and Cedar `report` authorization within the actor's tenant. Cross-tenant reporting is unconditionally forbidden.
- Report queries use parameterized SQL or typed application services; arbitrary user SQL is forbidden.
- CSV exports escape values per RFC 4180 and neutralize spreadsheet formula injection by prefixing non-numeric text cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading single quote (`'`).

## Baseline financial reports

- **Trial Balance (`GET /api/accounting/reports/trial-balance`)**: aggregates exact decimal `total_debit`, `total_credit`, and `net_balance` per account for a `(tenant_id, company_code)` up to an optional `as_of` ISO date (`YYYY-MM-DD`) from immutable posted GL entries, asserting global `grand_debit == grand_credit`.
- **Account Ledger (`GET /api/accounting/reports/ledger`)**: returns chronologically ordered posted GL entries for a specific `(company_code, account_code)` within an optional `[from, to]` date window, computing exact decimal `running_balance` per line.
- Both endpoints accept `format=json` (default) or `format=csv` (`text/csv; charset=utf-8` with `Content-Disposition: attachment`).
- Workbench report views support browser print styling (`@media print`) hiding shell chrome so reports print cleanly.

