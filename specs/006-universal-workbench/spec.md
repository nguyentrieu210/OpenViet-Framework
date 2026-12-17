# SPEC 006 — Universal workbench

## Purpose

The OpenVietFramework web client provides a single, keyboard-accessible, Dockview-based enterprise workbench that discovers applications, DocTypes, and actions dynamically from server metadata and unified registries.

## Single shell and registries

- The client renders one application shell: top header bar, fixed left navigation rail, central Dockview workspace, and status footer. Duplicate shells are forbidden.
- One module/metadata registry stores the loaded `AppManifest` and `RegisteredDocType` catalog fetched from `/api/apps` and `/api/doctypes`.
- One command registry owns all executable workbench actions (focus Overview, open any registered DocType panel, toggle command palette, reset layout). Navigation items and the command palette dispatch through the same command registry.

## Business workspaces

- With co-hosted ERP the Framework launcher, navigation rail and palette open the same managed application. Registered ERP modules share the resized sidebar and keep their document surfaces. Legacy ERP links resolve inside the signed-in shell. Company selection scopes ERP documents, reports and transfers. Framework utilities and other applications keep their own API while hidden panels remain mounted.

- The shell owns the shared navigation rail and Dockview host. Each installed application can declare independent business workspaces with its own panels, document types, initial split positions, toolbar, navigation and state provider.
- Only trusted application bundles register components. Server metadata identifies documents and available applications.
- Each visited workspace keeps its Dockview instance and draft state for the current signed-in session. Switching applications or business areas restores the active tab and split layout. Changing tenant or account discards the mounted workspaces.
- FR-001 Team chat and the assistant share the right edge. An explicit choice of panel, collapsed bubble and its position persist per browser, tenant and account. New messages never open a panel. No message or draft is stored in layout preferences. The shared room is for active internal members only. Named groups are restricted to invited members. Message bodies are plain text, separate from AI and absent from notification previews.
- The signed-in Framework shell keeps one assistant on the right across home, Cloud and application workspaces. It can collapse and becomes a drawer on narrow screens. Table tools remain bound to the active form. The Cloud library and application marketplace are pages within the shell. Opening either retains visited workspaces and does not create utility tabs.
- My Work has one list and inspector on the Framework page and in restored workspaces. Retire legacy detail and recent-work tabs on restore. Keep recently opened items in the list. Preserve other saved panels.
- The personal portal and notification bell share the same inbox and read status. When the inbox is visible, the bell focuses it. Portal-only accounts keep notification access without loading an application workspace.
- Application and Studio overviews share module cards driven by permitted metadata and commands. Studio keeps technical details available without showing internal identity keys in the header.
- A document opens in its owning workspace. Generic app overviews and business documents reclaim the Dockview strip and repeated title. The open-panel menu switches documents, closes secondary panels and reopens a closed draft in the same session. Studio and custom split workspaces retain their own tabs. Rail actions, the command palette and assistant use the same registered destinations.
- Creating a business document from an app overview, its list or the work queue uses one modal over the current surface. Escape retains the draft in memory for this account and tenant. Cancel discards it after confirmation. A successful save closes the modal without replacing the list query or an existing edit. Filter, saved view and column controls float above the grid. Publishing a view stays restricted to administrators.
- A desktop application list opens one linked Dockview detail on its right. Reuse the right group when changing rows. Keep unsaved values in memory per record. Selecting checkboxes or editing inline must not navigate. List imports and trash belong to the list menu. Record tools expose permitted print, copy and delete actions. Assignments, attachments, sharing and a chronological activity feed including available history accompany the editable form. The Framework and generic app use the same detail layout, including when entering via a document link. Reopening an old standalone record moves it to the right with the draft intact. Print settings stay alongside the paper preview and outside the printed output. Studio retains its technical sections.
- Grid edits use one version-checked PATCH per changed draft with only the selected field. The server remains authoritative. Double click or F2 edits a permitted scalar, Enter saves, Escape cancels and Tab saves and moves to another editable cell. Complex and masked values stay in the full editor.
- Selection is limited to visible IDs and versions on the current page. Export selected rows through the authorized export endpoint. A confirmed batch update skips locked, unchanged and unique fields, reports failures by document and never retries conflicts automatically. Column order and density persist on this browser per tenant, user, app and document type.
- Trusted field renderers use field types, layout overrides, workflow, visible fields and document permissions for the grid, filters, editor and actions. A row supports Enter, Shift+F10 and quick preview. Ctrl+Shift+F searches, Alt+N creates and Ctrl+S saves the active editable document. Unsaved data stays in memory and must never be written to layout storage.
- The authenticated assistant uses one input for navigation, scoped read-only work summaries, explicit memory and chat. Only current registered navigation targets may be opened. Model output is text and cannot execute commands. Local lookups and commands stay out of model context and chat archives.
- FR-002 Saved notes and optional recent Cloud chat history are encrypted and isolated by verified account, tenant and member. External API keys cannot access memory. Personal providers never receive Cloud history or notes. Clearing a conversation preserves explicit notes, which can be removed individually.
- Layout persistence is scoped by tenant, user, application and workspace. Draft values stay in memory and are excluded from layout storage.

## Panel and tab invariants

- Panel IDs are deterministic: `overview` for the workbench overview and `doctype:<app>:<name>` for DocType panels.
- Opening a panel that is already open focuses its existing tab instead of opening a duplicate tab.
- Tabs close independently; closing tabs never removes or resets the fixed left navigation rail.
- Resizing the viewport or Dockview splitters does not unmount open panel components or discard unsaved form draft state.

## Layout persistence

- Dockview layout state persists in client storage scoped by workspace and user identifier inside a versioned payload.
- FR-003 On startup, persisted layout is restored only if valid and compatible with registered panel types; corrupt, unknown, or empty layouts fall back cleanly to the default Overview tab without crashing.
- Users can explicitly reset the workspace layout to its default state via the command registry.

## Keyboard navigation and responsiveness

- `Ctrl+K` / `Cmd+K` opens a modal command palette filtered by title, app, or keyword, supporting `ArrowUp`, `ArrowDown`, `Enter`, and `Escape` navigation and restoring focus cleanly on close.
- Sidebar navigation, tabs, and controls remain operable via keyboard.
- Narrow viewports adapt the navigation rail cleanly without obstructing the Dockview workspace.

## Reusable workbench package and DocType Builder

- `@openviet-framework/workbench` exports the reusable shell (`ApplicationShell`, `WorkbenchApp`), its context, the command and metadata registries, and shared document helpers (creation dialog, lookup and money fields). Standard panels such as the DocType, DocType Builder and Outbox panels stay internal and are opened through registered commands. Downstream application suites (such as `OpenViet-ERP`) mount domain UI through typed `WorkbenchAppProps` hooks (`brandName`, `extensions`, `workspaces`, `applicationWorkspaces`) without duplicating workbench shell code.
- The built-in `DocTypeBuilderPanel` enables authenticated tenant administrators to define and register custom DocTypes (`POST /api/custom-doctypes`) and immediately open them in the Workbench.


## Enterprise chrome and work modes

- Business Workbench is the default presentation: application navigation, business documents, reports and personal notifications. Developer Studio groups metadata, permissions, workflow design, plugins and operational tools for administrators (or metadata-only development mode).
- Work mode changes the visible navigation, palette and panel presentation; it is not an authorization boundary. The server remains authoritative for all access. Switching modes, themes or sidebar width must not reset Dockview or discard an unsaved form.
- A fixed activity rail controls mode and navigation visibility. The adjacent application tree supports collapse/expand, filtering and a keyboard/pointer-adjustable width. On narrow screens it becomes an overlay that closes when a document is selected.
- One semantic token set drives Enterprise, light and dark themes, including the Dockview tab strip. Signed-in OpenViệt ID accounts sync appearance independently of local workspace layout. Guests and standalone deployments use local preferences.
- Dockview uses the common icon-bearing tab renderer and native tab context menu. Maximize/restore and tab closing reuse the Dockview API rather than opening duplicate shells.
- Standard metadata forms adapt column count to the panel's own available width. Child tables and long text span the form width. Business mode hides developer-only schema and payload inspection controls.
- Generic lists allow filtering, sorting, column visibility and CSV export of only the authorized fields and loaded rows displayed on the current page. They must not imply a database-wide search or export; exact decimal sorting avoids binary floating-point conversion, and CSV export neutralizes formula-like text.

## Public application entry and managed sessions

- `ApplicationShell` is the standard web entry point and reuses one `WorkbenchApp` for the verified user. Public home and identity pages are distinct routes, not additional Dockview shells.
- The public and signed-in home share one canonical URL, `/`. Signing in without a specific destination or returning from an app opens this same home. The protected application library, personal work queue (/work) and Cloud (/cloud) are Framework pages outside Dockview. The right AI sidebar starts closed and opens by explicit request. Its toggle reflects its visibility and its draft survives page changes. Legacy home links are replaced in history. Valid application and document links survive sign-in, and portal-only accounts retain their own entry point.
- Protected routes (`/apps`, `/app`, `/studio`, `/account`, `/portal`) require a session verified by `/api/auth/me`. A valid OIDC identity without business membership is directed to `/setup`; it cannot mount the Workbench or load business data. Pending identities may inspect provider account settings without receiving a business principal.
- The login callback is `/auth/callback`. The browser uses S256 PKCE, a one-use expiring transaction and state verification. Authorization codes are exchanged once even if React effects repeat. Only access tokens are presented to the API, and post-login return destinations are limited to recognized local application routes.
- Login, registration, recovery and provider account actions reflect public server configuration. Missing capabilities produce an actionable unavailable state, not a fabricated success. Password, registration and email-verification state remain with the identity provider. Manual JWT entry is hidden unless the server explicitly advertises development login.
- The first home visit offers a light or dark appearance and optional desktop installation. Installing or dismissing the browser prompt leaves theme selection open. The palette button reopens appearance and desktop installation settings. Guests keep a browser preference. Signed-in users read and save their palette and theme through the verified account profile. A prior guest choice can initialize an empty profile, but cannot overwrite an existing one. The account-adjacent control changes it without remounting the workspace. The same choice applies to the store, account dialog and managed Workbench.
- Artwork in highlights, ecosystem results and the installed grid opens product details. An explicit launch control opens the registered workspace directly. The installed Framework starts at the same home URL, fetches the current release on navigation and never saves authenticated responses in service worker storage. A guest signs in from a modal over the store, with a validated destination for the selected application or tool. Only ready services for the verified tenant can be opened.
- The application launcher displays registered applications from server metadata and opens the selected application inside the existing Workbench. It does not advertise uninstalled external products or invent business authorization.
- Application, account and personal-notification navigation retain open Workbench panels and unsaved drafts for the same verified principal. Hidden Workbench instances are inert and do not handle global keyboard shortcuts or change the visible page title. Logout and principal changes unmount user-specific panels.
- Tokens are held only in the browser session and bound to the configured API. Expired or rejected tokens return the user to login. Local logout clears credentials; configured provider logout is performed separately with the returned ID token used only as a logout hint.
- `/portal` displays and marks the current user's actual notifications through the existing authorized API; it does not confer new access to documents. Studio presentation remains administrator-only and server permissions remain authoritative.
- This experience represents one verified active tenant. Tenant selection, self-service company creation, public Web Forms and a Website Builder require their own server-backed capabilities and must not be simulated with client-supplied tenant identifiers.

## Managed GIS projects

- A ready, trusted GIS service and an enabled file tool can coexist under a single GIS entry. Keep both workspaces mounted during mode switches. Flycam handoff selects files and never writes to a managed project.
- Save project presentation separately from feature changes. Check the expected revision and operation receipt, retain drafts on conflict and require an explicit save to restore a historical configuration as a new revision.
- A configured owner identity key restricts one-time GIS setup to the active verified OpenViet ID principal matching the exact issuer and subject. Keep the tenant grant, expiration and explicit account confirmation checks.

## Local spatial files

- A file selection uses the pair of layer and feature identifiers. Region selection intersects the current visible layer in rendered coordinates. Point identification covers visible layers. Hidden and removed rows leave the selection. Require one layer and explicit confirmation for deletion.
- The table, inspector and map share the same selection. Attribute calculations preview their scope, reject invalid batches before applying changes and commit one undo step. Selection and calculations on files never write to project services.

- A host with the bundled spatial tools can offer GIS, CAD, 3D and Flycam to authenticated workbench members. A tenant service entry takes precedence, including when it is stopped or awaiting setup. Only enable the local tools after receiving a valid service inventory.
- Files belong to the current browser session and principal. Switching workspaces preserves work in memory. Closing the session discards it. Opening local files never authorizes an upload or access to server projects.
- A user can explicitly open Flycam capture positions as GeoJSON in the local GIS view. The handoff carries coordinates and photo metadata in memory. Publishing an orthophoto remains a separate permissioned Cloud and GIS Server operation.
- Embedded file editors are isolated from Framework storage, credentials and navigation. Only visibility, readiness and the palette shortcut cross the editor boundary.

### Managed GIS processing

- File and project views share vector rendering, map navigation, selection and measurement controls. Rendering falls back to SVG when WebGL is unavailable. Keep geometry processing independent of the rendering engine.
- In a managed project, expose server-advertised vector tools. A project edit requires CSRF, an operation ID and pinned content and schema revisions for every input. Process complete persisted layers, independent of viewport, filters and selection. Check the scope and receipt before showing an output.
- Read history on demand. Keep completion, cancellation and failure distinct. A successful result creates a separate layer. An uncertain response must not cause an automatic retry or change the input.

## Same-origin GIS project mode

FR-004 A tenant opted into hosted PostGIS opens the shared project panels in the existing workbench, with no second app shell or GIS login. A configured service runtime retains precedence even when stopped. The deployment selector is only a UI hint. The session service must validate the Framework principal and the pinned tenant independently on each request and preserve GIS permissions. Activation requires explicit consent from the pre-bound owner. Never fall back to local files on a failed or revoked session.
