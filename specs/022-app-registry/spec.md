# SPEC 022 — App Registry and Dynamic Modules

## 1. Purpose

`ovf_core::AppRegistry` provides deterministic, domain-neutral application and DocType registration so downstream suites (such as `OpenViet-ERP`) can compose multiple business modules on top of `OpenViet-Framework` without modifying framework core.

## 2. Manifest Format (`app.json`)

Each application module ships a declarative `AppManifest`:

- `id`: unique ASCII identifier (e.g. `demo`, `erp-core`, `hrm`)
- `label`: display name
- `version`: positive integer schema version
- `dependencies`: list of required upstream `app.id` values
- `doctypes`: array of `DocType` metadata definitions (standalone or `is_child: true`)

## 3. Topological Loading & Validation

- `AppRegistry::load_manifests_from_dir(dir)` scans `modules/*/app.json` (or `OVF_MODULES_DIR`).
- `AppRegistry::register_all(manifests)` resolves `dependencies` topologically and atomically rejects missing dependencies, duplicate application IDs, duplicate DocType names within an app, and dependency cycles.
- Cross-app `link` fields (`<app>.<DocType>`) and child `table` fields are validated against the registered catalog.

## 4. Tenant-Scoped Custom DocType Overlay

- Tenants can define runtime custom schemas stored in `ovf.custom_doctype` (protected by PostgreSQL `FORCE ROW LEVEL SECURITY` and Cedar `manage_schema`).
- `AppRegistry::with_custom_doctypes(custom_docs)` overlays tenant custom schemas under the reserved `custom` namespace (`CUSTOM_APP_ID`) without mutating the shared base registry.
- Schema updates enforce backward compatibility whenever documents already exist (blocking field removal, type changes, or new required fields without defaults) and record immutable snapshots in `ovf.custom_doctype_history`.
