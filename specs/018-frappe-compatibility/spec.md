# SPEC 018 — Frappe compatibility and DocType importer

## Purpose

OpenViet-Framework provides explicit, deterministic, dry-run-first compatibility tooling to import standard Frappe / ERPNext DocType JSON definitions into native `ovf-core` metadata without copying third-party runtime code or silently dropping constraints.

## Mapping and safety invariants

- **Explicit normalization**: Frappe DocType names (which may contain spaces, e.g. `"Support Ticket"`) are deterministically normalized to ASCII identifiers (`SupportTicket`) with a recorded warning in the import report.
- **Explicit field-type mapping**:
  - Data, Small Text, Read Only, Code, Barcode and Rating map to text. Phone, Email, Color and JSON map to their typed native counterparts.
  - Text and Long Text map to textarea. Markdown Editor maps to rich_text. Text Editor, HTML Editor and HTML map to rich_text with a warning requiring explicit HTML-to-Markdown/plain-text conversion.
  - Attach and Attach Image map to attach/image with a warning: migrate bytes and replace Frappe URLs with authorized tenant attachment UUIDs.
  - A field with a nonzero permlevel, enabled mask, or malformed protection flags blocks import and is excluded from preview metadata. Native role and field policies require separate review. Unsupported unique constraints also block apply.
  - Password is a blocking conflict; it is never converted to plaintext.
  - Int maps to integer. Currency, Float and Percent map to exact decimal with the explicit integer precision (0–18), accepting JSON numbers and integer strings. Missing or blank precision defaults to scale 2 with a warning. Invalid or excessive precision blocks application. Review source units and rounding. Check maps to boolean.
  - Date maps to date, Datetime to timezone-qualified datetime with a data-conversion warning, and Time to time.
  - Select splits newline-delimited options into deduplicated values.
  - Link and Table resolve normalized target DocTypes and report missing targets as conflicts.
  - Section Break becomes a section hint; Column Break and Tab Break are layout-only skips.
  - Unmapped property names are reported without values. Colliding normalized field names and unsupported fields carrying required or unique constraints block apply. Other unsupported field kinds are reported as warnings and skipped; the dry-run report must be reviewed. No unsupported runtime behavior is silently assumed.
- **Dry-run by default**: `POST /api/import/frappe` defaults to `apply=false`, returning a `FrappeImportReport` (`doctype`, `warnings`, `conflicts`, `dry_run_valid`) with zero side effects.
- **Authorized apply**: `POST /api/import/frappe?apply=true` requires an authenticated `Admin` (`Cedar Action::ManageSchema`), rejects any report with conflicts (`422 Unprocessable Entity`), and registers the normalized DocType inside the caller's tenant-scoped `ovf.custom_doctype` (`FORCE ROW LEVEL SECURITY`).


## Compatibility scope

The importer converts reviewed DocType metadata into native OpenViet definitions. It does not execute Frappe Python applications, controllers, JavaScript customizations, Jinja templates or Bench migrations, and it does not import a Frappe database backup. Permissions, workflow behavior, server hooks, unsupported field properties, file contents and domain business rules require explicit migration design and tests. A structurally valid import report is not evidence of full application compatibility.

The separate signed Marketplace distributes native AppManifest metadata and bounded WASM modules under operator publisher trust. It is not a Frappe app-package installer. See [capability map](../../docs/frappe-feature-matrix.md) and [release readiness](../../docs/release-readiness.md).

## Reviewed workflow extension

An optional OpenViet input property openviet_workflow contains a deliberately reviewed subset of a Frappe Workflow. The document_type must match the original DocType name. Provide initial_state, a role_map from each Frappe transition role to an existing OpenViet role name, states (state and doc_status 0, 1 or 2) and transitions (state, next_state, action, allowed and explicit allow_self_approval 0 or 1). See e2e/metadata-workflow.spec.mjs for the request and the two-user contract.

The importer validates the graph, maps status to draft/submitted/cancelled and maps disallowed self approval to the native creator restriction. Unknown workflow attributes, nonempty conditions, state update expressions, missing role mappings and unreachable states block apply. No role, user assignment, DocPerm rule, per-state field edit policy or notification is created implicitly. Administrators must verify the role map, target directory and edit policies before activation. This extension is separate from the standard DocType export.
