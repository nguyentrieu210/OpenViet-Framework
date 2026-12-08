# SPEC 006 — Universal workbench

## Purpose

The OpenVietFramework web client provides a single, keyboard-accessible, Dockview-based enterprise workbench that discovers applications, DocTypes, and actions dynamically from server metadata and unified registries.

## Single shell and registries

- The client renders one application shell: top header bar, fixed left navigation rail, central Dockview workspace, and status footer. Duplicate shells are forbidden.
- One module/metadata registry stores the loaded `AppManifest` and `RegisteredDocType` catalog fetched from `/api/apps` and `/api/doctypes`.
- One command registry owns all executable workbench actions (focus Overview, open any registered DocType panel, toggle command palette, reset layout). Navigation items and the command palette dispatch through the same command registry.

## Panel and tab invariants

- Panel IDs are deterministic: `overview` for the workbench overview and `doctype:<app>:<name>` for DocType panels.
- Opening a panel that is already open focuses its existing tab instead of opening a duplicate tab.
- Tabs close independently; closing tabs never removes or resets the fixed left navigation rail.
- Resizing the viewport or Dockview splitters does not unmount open panel components or discard unsaved form draft state.

## Layout persistence

- Dockview layout state persists in client storage scoped by workspace and user identifier inside a versioned payload.
- On startup, persisted layout is restored only if valid and compatible with registered panel types; corrupt, unknown, or empty layouts fall back cleanly to the default Overview tab without crashing.
- Users can explicitly reset the workspace layout to its default state via the command registry.

## Keyboard navigation and responsiveness

- `Ctrl+K` / `Cmd+K` opens a modal command palette filtered by title, app, or keyword, supporting `ArrowUp`, `ArrowDown`, `Enter`, and `Escape` navigation and restoring focus cleanly on close.
- Sidebar navigation, tabs, and controls remain operable via keyboard.
- Narrow viewports adapt the navigation rail cleanly without obstructing the Dockview workspace.

## Reusable workbench package and DocType Builder

- `@openviet-framework/workbench` exports the reusable Dockview shell (`WorkbenchApp`), registries, and standard panels (`OverviewPanel`, `DocTypePanel`, `DocTypeBuilderPanel`, `OutboxPanel`, `CommandPalette`, `SessionDialog`) with typed extension hooks (`brandName`, `extraPanels`, `extraNavItems`, `extraCommands`) so downstream application suites (such as `OpenViet-ERP`) mount domain panels without duplicating workbench shell code.
- The built-in `DocTypeBuilderPanel` enables authenticated tenant administrators to define and register custom DocTypes (`POST /api/custom-doctypes`) and immediately open them in the Workbench.
