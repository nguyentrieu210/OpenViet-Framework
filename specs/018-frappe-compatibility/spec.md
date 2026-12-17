# SPEC 018 — Frappe compatibility and DocType importer

## Purpose

OpenViet-Framework provides explicit, deterministic, dry-run-first compatibility tooling to import standard Frappe / ERPNext DocType JSON definitions into native `ovf-core` metadata without copying third-party runtime code or silently dropping constraints.

## Mapping and safety invariants

- **Explicit normalization**: Frappe DocType names (which may contain spaces, e.g. `"Support Ticket"`) are deterministically normalized to ASCII identifiers (`SupportTicket`) with a recorded warning in the import report.
- **Explicit field-type mapping**:
  - Data, Small Text, Read Only, Code, Barcode and Rating map to text. Phone, Email, Color and JSON map to their typed native counterparts.
  - Text and Long Text map to textarea. Markdown Editor maps to rich_text. Text Editor, HTML Editor and HTML map to rich_text with a warning requiring explicit HTML-to-Markdown/plain-text conversion.
  - Attach and Attach Image map to attach/image with a warning: migrate bytes and replace Frappe URLs with authorized tenant attachment UUIDs.
  - Outside the reviewed DocPerm conversion below, a field with a nonzero permlevel, enabled mask, or malformed protection flags blocks import and is excluded from preview metadata. Native role and field policies require separate review. Unsupported unique constraints also block apply.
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

## Reviewed DocPerm conversion

An administrator can opt into a bounded import of the DocType's permissions array by supplying openviet_role_map. Each source role maps to a distinct viewer, editor, approver or reviewed tenant profile. The importer cannot assign users, create directory roles or target admin. The mapping covers every source role exactly once. For each mapped role, provide one level 0 row for document access and at most one row at each applicable higher field level. The level model follows the [Frappe role permission reference](https://docs.frappe.io/erpnext/role-based-permissions). OpenViet continues to enforce Cedar, tenant boundaries and record policies.

```json
{
  "doctype": "DocType",
  "name": "Survey Review",
  "openviet_role_map": {"Inspector": "editor", "Reader": "viewer"},
  "permissions": [
    {"role": "Inspector", "read": 1, "write": 1, "create": 1, "if_owner": 1, "print": 1},
    {"role": "Inspector", "permlevel": 1, "read": 1},
    {"role": "Reader", "read": 1}
  ],
  "fields": [
    {"fieldname": "title", "fieldtype": "Data", "reqd": 1},
    {"fieldname": "private_note", "fieldtype": "Data", "permlevel": 1}
  ]
}
```

- Level 0 handles read, write, create, submit, cancel, if_owner, print, report, export and import within native capabilities. Missing flags are false. Copy, amend and share are disabled for imported non-admin rules. Enabled select-only, delete, email, share and amend grants, duplicate rows and unknown attributes block apply. Each grant requires read at that level.
- Levels 1–9 support read and write for optional, non-unique scalar fields without defaults or a title binding. Supported types are Data, Small Text, Int, Float, Currency, Percent and Date. Missing level read hides the field. Read without write makes it read-only. The reviewed extensions below cover masking, parent Table fields and Single DocTypes. A field protected by both mask and permlevel is always blocked.
- The optional permission_plan in the dry-run report specifies the three built-in non-admin roles and any reviewed named profiles. Unmapped roles receive explicit deny rules to prevent legacy fallback access. Administrators retain native administrative access. The plan uses current native role composition and cannot account for individual assignments, shares or future policy changes. Deleting a rule later can restore legacy defaults.
- FR-001 The server recomputes the plan on apply. It creates the DocType, schema history, three permission rows and operation audits in one PostgreSQL transaction or under one memory write lock. Existing role rules for a removed schema block recreation with a plan. A store without atomic support must reject this operation. No other installed DocType is changed. When both maps are present, every workflow source role must resolve to the same target in both maps. Each transition requires read and sufficient native write, submit or cancel permissions for its destination. The runtime still checks ownership, self-approval and the current policy at execution time.
- Without openviet_role_map the metadata-only importer retains its previous behavior. It warns about source permissions, creates no permission rules and rejects protected fields. Review the effective native access policy before entering data.

## Reviewed named profiles, masking and typed rules

- FR-002 openviet_role_profiles maps native profile names to a single expected capability such as editor. The profile must be enabled in the caller's tenant with exactly that capability. Targets must be distinct, lowercase and non-administrative. A mapped named role cannot coexist with a grant to its own built-in capability in the same import. The API checks the profile at preview and apply, and verifies its revision under the schema transaction lock before writing any rules. Up to 32 named profiles are supported. Assigning users and changing a profile later remain separate tenant administration actions.
- A Single DocType can use the same reviewed DocPerm conversion. Its native single-record invariant remains in force. An optional Table field at levels 1–9 uses the parent permission plan. Access applies to the entire collection, including all child rows. Independent grants on a child DocType or column-level permissions inside a table are not inferred.
- For an explicitly masked, optional level-0 Data field, openviet_masks may map the source field name to suffix (1–4) and roles (explicit target role names). The field cannot have a default, uniqueness or title binding. All imported non-admin policies hide the underlying field. A user with an eligible role can request GET /api/docs/{app}/{doctype}/{id}/masked-values for a record they can read. The API rechecks owner scope and only projects eligible hidden fields. Each preview contains four bullets plus the configured trailing characters. Values shorter than the suffix plus four characters have no visible suffix. The Workbench displays a matching record revision only. Never put hints in editable data, filters or stored values. The native hidden-field policy controls access to raw data. Removing or changing that policy later is an explicit administrative change in access.
- openviet_logic accepts up to 32 native formulas and up to 32 business_rules with at most 16 typed conditions each. Source expressions must be reviewed and replaced with OpenViet field names, exact arithmetic, reject rules or conditional naming series. No unrestricted code or runtime evaluation is supported. Logic referencing a masked or higher-level field is rejected. Native catalog validation enforces types and dependency order.

The sample [SupplyCheck](../../examples/toolroom/SupplyCheck.json) and [browser acceptance](../../e2e/frappe-extended.spec.mjs) cover these extensions.
