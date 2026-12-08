# SPEC 002 — Rust framework core

## Purpose

`ovf-core` defines the metadata contract, application registry, document payload validation, and document lifecycle state machine shared across server and business modules. Application metadata is a generic framework contract, not an ERP-hardcoded schema.

## Application registry and manifests

- Applications are declared via `AppManifest` with an ASCII identifier (`id`, 1..=100 chars, starting with an ASCII letter, containing only ASCII alphanumerics or `_`), non-empty `label`, positive `version`, declared `dependencies`, and owned `doctypes`.
- `AppRegistry::register` validates manifests atomically with no side effects on rejection:
  - Rejects invalid identifiers, blank labels, or version `0` on applications or DocTypes.
  - Rejects duplicate application IDs, self-dependencies, duplicate dependencies, or dependencies not already registered.
  - Rejects duplicate DocType names within an application and duplicate field names within a DocType.
  - Validates field-type-specific metadata invariants and cross-DocType `link` references against the registering app or its declared dependencies.
- DocTypes are addressed by `(app, name)` as `RegisteredDocType` so independent applications cannot collide on DocType names.

## DocType and field metadata

- A `DocType` declares `name`, `label`, `version`, optional `description`, `is_submittable` (default `false`), and an ordered list of `Field` definitions.
- Supported `FieldType` variants:
  - `text`: single-line string.
  - `textarea`: multi-line string.
  - `integer`: signed 64-bit whole number.
  - `decimal`: exact base-10 numeric string (optional `scale` maximum fractional digits); binary floating-point JSON numbers are rejected.
  - `boolean`: JSON boolean.
  - `date`: strict ISO-8601 calendar date (`YYYY-MM-DD`), validated against real calendar month/day/leap-year rules.
  - `select`: string constrained to a non-empty list of unique non-empty `options`.
  - `link`: non-empty identifier string referencing `target_doctype` (`"DocType"` in the same app or `"app.DocType"` in the same app or a declared dependency).
- Optional field metadata (`description`, `default`, `read_only`, `in_list_view`, `section`) informs UI rendering and metadata inspection without relaxing server validation. If `default` is supplied, it must satisfy the field's type constraints.

## Validation and lifecycle

- `DocType::validate` accepts a JSON value and returns either `Ok(())` or a deterministic list of structured `ValidationError` entries (`field`, `code`, `message`).
- Validation rejects non-object payloads, rejects unknown fields, enforces `required` (rejecting `null`, missing keys, or whitespace-only strings), and checks every present non-null value against its declared `FieldType` and constraints.
- `DocumentState` defines `Draft`, `Submitted`, and `Cancelled` with legal transitions `Draft -> Submitted` and `Submitted -> Cancelled`.

## HTTP metadata boundary

- Development server endpoints expose read-only metadata (`/api/health`, `/api/apps`, `/api/doctypes`, `/api/doctypes/{app}/{name}`) and stateless server-side payload validation (`POST /api/doctypes/{app}/{name}/validate`).
- No persistent write endpoints are exposed until tenant isolation and authorization (SPEC 005) are enforced.
