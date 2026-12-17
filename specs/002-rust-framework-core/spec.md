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

- A `DocType` declares `name`, `label`, `version`, optional `description`, `is_submittable` (default `false`), `is_child` (default `false`), optional `naming_series`, optional `title_field`, and an ordered list of `Field` definitions.
- Child DocTypes (`is_child == true`) cannot be submittable, cannot declare `naming_series`, and cannot contain nested `table` fields.
- `naming_series`, when set, follows `<PREFIX><optional .YYYY. / .MM.>.<3..8 # digits>` (for example `EXP-.YYYY.-.####`) and is validated at registration.
- `title_field`, when set, must reference a declared non-table field of the same DocType.
- Supported `FieldType` variants:
  - `text`: single-line string.
  - `textarea` and `rich_text`: multi-line string.
  - `integer`: signed 64-bit whole number.
  - `decimal`: exact base-10 numeric string (optional `scale` maximum fractional digits); binary floating-point JSON numbers are rejected.
  - `boolean`: JSON boolean.
  - `date`: strict ISO-8601 calendar date (`YYYY-MM-DD`), validated against real calendar month/day/leap-year rules.
  - `datetime`: RFC 3339 timestamp with a timezone and at most microsecond precision.
  - `time`: `HH:MM` or `HH:MM:SS`.
  - `email`: one `local@domain.tld` address of at most 254 characters without whitespace or control characters.
  - `url`: absolute `http` or `https` URL with a host and without embedded credentials.
  - `phone`: 3..=40 characters of digits, spaces and `+ - ( ) .`, containing at least one digit.
  - `color`: `#RRGGBB`.
  - `json`: JSON object or array.
  - `attach` and `image`: non-nil UUID of an uploaded attachment.
  - `geolocation`: object with exactly `lat` (-90..=90) and `lon` (-180..=180).
  - `select`: string constrained to a non-empty list of unique non-empty `options`.
  - `link`: non-empty identifier string referencing `target_doctype` (`"DocType"` in the same app or `"app.DocType"` in the same app or a declared dependency).
  - `table`: ordered JSON array of child row objects referencing `child_doctype` (a registered DocType with `is_child == true`). Row errors report indexed field paths such as `items[0].amount_vnd`.
- Optional field metadata (`description`, `default`, `read_only`, `in_list_view`, `unique`, `section`) informs UI rendering, uniqueness enforcement, and metadata inspection without relaxing server validation. `unique` is allowed only on `text`, `integer`, `date`, `datetime`, `time`, `email`, `phone` and `link` fields. If `default` is supplied, it must satisfy the field's type constraints.

## Validation and lifecycle

- `DocType::validate` accepts a JSON value and returns either `Ok(())` or a deterministic list of structured `ValidationError` entries (`field`, `code`, `message`).
- Validation rejects non-object payloads, rejects unknown fields, enforces `required` (rejecting `null`, missing keys, or whitespace-only strings), and checks every present non-null value against its declared `FieldType` and constraints.
- `DocumentState` defines `Draft`, `Submitted`, and `Cancelled` with legal transitions `Draft -> Submitted` and `Submitted -> Cancelled`.

## HTTP metadata boundary

- Development server endpoints expose read-only metadata (`/api/health`, `/api/apps`, `/api/doctypes`, `/api/doctypes/{app}/{name}`, `/api/openapi.json`) and stateless server-side payload validation (`POST /api/doctypes/{app}/{name}/validate`).
- `AppRegistry::with_custom_doctypes` overlays validated tenant-scoped custom DocTypes under the `custom` app namespace with access to all registered base apps as dependencies, without mutating shared base metadata.
- Persistent write endpoints exist only behind authentication, tenant isolation and authorization (SPEC 003 and SPEC 005).
