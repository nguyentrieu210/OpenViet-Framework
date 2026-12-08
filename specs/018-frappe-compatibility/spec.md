# SPEC 018 — Frappe compatibility and DocType importer

## Purpose

OpenViet-Framework provides explicit, deterministic, dry-run-first compatibility tooling to import standard Frappe / ERPNext DocType JSON definitions into native `ovf-core` metadata without copying third-party runtime code or silently dropping constraints.

## Mapping and safety invariants

- **Explicit normalization**: Frappe DocType names (which may contain spaces, e.g. `"Support Ticket"`) are deterministically normalized to ASCII identifiers (`SupportTicket`) with a recorded warning in the import report.
- **Deterministic field-type mapping**:
  - `Data`, `Small Text`, `Phone`, `Email`, `Read Only`, `Code`, `Attach`, `Attach Image` map to `text`.
  - `Text`, `Long Text`, `Text Editor`, `Markdown Editor`, `HTML` map to `textarea`.
  - `Int` maps to `integer`.
  - `Currency`, `Float`, `Percent` map to exact `decimal` (`scale: 2`) — binary floats are never accepted.
  - `Check` maps to `boolean`.
  - `Date` maps to `date`; `Datetime` maps to `date` with an explicit narrowing warning.
  - `Select` splits newline-delimited Frappe `options` into deduplicated enum values.
  - `Link` and `Table` resolve normalized target DocTypes against registered applications in `AppRegistry`, reporting missing targets as explicit conflicts.
  - `Section Break` assigns subsequent fields' `section` label; `Column Break` and `Tab Break` are skipped as layout-only hints.
- **Dry-run by default**: `POST /api/import/frappe` defaults to `apply=false`, returning a `FrappeImportReport` (`doctype`, `warnings`, `conflicts`, `dry_run_valid`) with zero side effects.
- **Authorized apply**: `POST /api/import/frappe?apply=true` requires an authenticated `Admin` (`Cedar Action::ManageSchema`), rejects any report with conflicts (`422 Unprocessable Entity`), and registers the normalized DocType inside the caller's tenant-scoped `ovf.custom_doctype` (`FORCE ROW LEVEL SECURITY`).
