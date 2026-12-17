# SPEC 007 — Metadata-driven UI

## Purpose

Metadata-driven views generate DocType inspection and form experiences directly from `RegisteredDocType` definitions returned by the Rust server, eliminating per-DocType hardcoded pages for standard documents.

## Dynamic generation

- Selecting any DocType `(app, name)` opens a generic metadata-driven panel that loads authoritative metadata from `/api/doctypes/{app}/{name}` (using cached catalog metadata only as initial display context).
- Every registered `FieldType` maps deterministically to an accessible form control:
  - `text`: single-line text input
  - `textarea`: multi-line text input
  - `integer`: integer number input (whole numbers only)
  - `decimal`: exact decimal string input (`inputMode="decimal"`) that preserves exact string representation without floating-point conversion
  - `boolean`: checkbox control
  - `date`: native ISO date input (`YYYY-MM-DD`)
  - `select`: single-select dropdown populated strictly from metadata `options`
  - `link`: reference text input annotated with its `target_doctype`, backed by `/api/docs/{app}/{doctype}/lookup` suggestions in an accessible combobox when authenticated, and quick jump to open the linked DocType when registered
  - `table`: editable child-table grid generated from the referenced `child_doctype` fields, supporting row add/remove, indexed row-level validation error highlighting, and read-only locking when the parent record is submitted or cancelled
- Child DocTypes (`is_child == true`) are embedded within parent forms rather than opened as standalone document entries in primary navigation.
- Fields honor `section` grouping (rendered in declaration order), `description` helper text, `default` initial values, `read_only`, and `required` indicators.
- DocType views also expose a read-only schema/metadata summary (app, version, lifecycle mode `submittable` vs standard, field types, and constraints).

## Authoritative validation boundary

- Client-side validation cues assist usability, never replace server validation.
- FR-001 Submitting the preview form invokes `POST /api/doctypes/{app}/{name}/validate` with typed JSON values (sending `decimal` values as strings, omitting blank optional fields unless explicitly set) and displays structured server-side `ValidationError` feedback mapped to both the affected field and a summary banner.
- Without configured storage and authentication the UI offers only validation and never simulates persistence. With them, saves use the persistent document API (SPEC 003, SPEC 005).

Studio offers required child Tables and their required numeric columns for totals. Calculations can be chained in declaration order. The child editor offers conditional row rejection. The server rechecks all rules on persistence.
