# Workbench data and authoring experience

This change extends the existing Workbench. The identity and website shell remains in `ApplicationShell`. Backend authorization remains authoritative for every list, report, import, attachment, activity and metadata request.

## Data access

- Lists use server pagination, search, status and typed AND filters. Sorting and column choices are saved per tenant, user and DocType in browser storage. Named views are local to that browser.
- Metadata fields that collide with record columns are qualified as `data.<field>`. A metadata `status` filter is distinct from the document envelope `status`.
- The current-page CSV action is separate from complete CSV export. Complete export uses the same permitted query; a synchronous capacity refusal can carry that exact query into a durable background operation.
- The command palette calls the permission-filtered global search endpoint after two characters. It cancels stale requests, opens exact records, and displays the server's incomplete-scope/more-results indicators.
- Record PATCH requests preserve omitted permission-masked fields. Clearing a visible optional field sends null; clearing a child table sends an empty array.

## Fields and authoring

The form and child-table renderer support text, textarea, integer, decimal, boolean, date, select, link, table, datetime, time, email, url, phone, color, json, rich_text, attach, image and geolocation. Decimal values remain strings; integer inputs beyond JavaScript's safe integer range are never silently rounded. Datetime inputs convert between local controls and ISO instants.

Rich text stores Markdown source and has a small escaped preview. It does not execute HTML. JSON and geolocation are structured values. Image/PDF previews fetch through authenticated attachment endpoints; HTML and SVG are download-only.

The DocType editor preserves the full existing metadata object while editing. Child DocTypes can be authored first and then selected by table fields. Conditions are structured AND rows rather than code. Visibility is presentation only; the backend enforces conditional read-only and required constraints.

Workflow editing includes state identities and flags, transition endpoints and roles, comments, separation of duties, safe conditions and ordered routing rules. A final empty-condition routing row can serve as fallback. Backend validation and runtime execution enforce the saved metadata.

## Import and reports

In **Phân quyền RBAC**, administrators can configure **Import**, **Export**, **Print**, and **Report** independently for each DocType and role. Select **Kế thừa quyền hiện tại** to use the existing underlying permission, **Cho phép thao tác** to let that role contribute to the operation, or **Từ chối thao tác** to exclude that role. The usual Cedar, application activation, tenant, field and row checks still apply. For a user with multiple roles, the operation uses only the scopes contributed by the roles that allow it. An administrator retains the existing administrative authority.

Import authorization covers file parsing, preview, apply, and durable jobs. Print covers the Workbench preview and the native PDF endpoint. Export covers the current-page CSV and full export, whether synchronous or durable. A grouped or aggregated CSV requires both Report and Export from the same qualifying role. A report job can show its authorized result rows with Report permission. Its downloadable CSV additionally requires an equivalent Export scope. Job admission, execution and result access respect current permissions and existing authority fingerprints. A changed rule can invalidate an older job snapshot.

Migration `0023_doctype_operation_permissions.sql` makes existing rows inherit the previous policy. Permission API updates may send `operation_permissions: {"import": false, "export": true}`. Absent keys within that object inherit, an empty object resets the overrides, and omitting the whole property preserves saved overrides for older clients. Saving explicit overrides or deleting a rule with overrides writes its administrative audit event in the same transaction.

The current-page export endpoint accepts up to 100 distinct document UUIDs and returns ordered `DocumentRecord` values under Export permissions. The print source endpoint returns a fresh record under Print permissions with the same field masks used for native PDF. Application-controlled export and print checks cover those tools. Authorized records remain available through ordinary reads for the user's browser and other authorized clients.

CSV/XLSX files are parsed by bounded backend parsers; the browser does not implement ZIP/XML parsing. The interactive path supports sheet selection, mapping, preview and explicit partial import. Large inputs open the background operation panel, upload in immutable chunks and expose worksheet/mapping preview, progress, paged row outcomes, cancellation and resume. Stable row identities prevent retry duplicates. Successful rows remain after cancellation. See [large-data-operations.md](large-data-operations.md) for format-specific quotas and durable contracts.

Reports include selected columns, search, typed filters, multiple aggregates, grouping, pagination and complete export. Saved reports persist advanced query options. The background report path captures an immutable authorized source, processes every admitted row, and only publishes completed totals/artifacts. Authority is rechecked during execution and download. The table retains exact backend values; chart scaling alone uses floating-point numbers.

Dashboards support up to 24 widgets, personal browser layouts and published team layouts. At most two dashboard report requests execute concurrently. Each query uses the current user's permissions. Published configuration uses optimistic version checks.

## Configured views and shared application experience

Administrators can publish **Không gian theo vai trò** from **Website & Portal**. Set a title, select one or more tenant roles, and add up to 16 standalone DocType shortcuts in the intended order. Save to draft, publish explicitly, or withdraw. A draft edit preserves the currently published arrangement. Members find their published workspaces on **Ứng dụng của bạn**.

Each shortcut stores just the registered app and DocType identifiers. The server checks active membership, assigned roles, application activation and the same document-list authority used by the Workbench. Shortcuts whose permissions change disappear from the next workspace response. Opening a shortcut focuses its ordinary Workbench panel. The Document API evaluates current row and field permissions on every access, and each user retains their existing Dockview layout and open drafts.

Workspace configuration lives in the existing versioned tenant content and backup tables. Apply migration `0020_role_workspaces.sql` before enabling authoring. `GET /api/member-content/role_workspace` returns the published title, description and ordered shortcuts the member can open. Both the memory and PostgreSQL suites cover publish, tenant isolation, authorization and role revocation. The Chromium suite covers authoring, ordering, the exact DocType route and an unsaved tab across launcher navigation.

Published metadata configurations add Calendar, Kanban, Gantt and Tree beside the table. Calendar/Gantt query the selected date window, include prior-month overlaps and unscheduled rows, and fetch all pages before rendering up to an explicit 2,000-record limit. Kanban moves ordinary draft records with optimistic version checks. Tree uses stored self-Link values and shows cycles/unavailable parents explicitly. These are permission-preserving document views, not a project scheduling engine.

The public shell supports organization setup, addressed invitations, membership switching, account management and website-only Portal entry. Changing the tenant/user remounts Workbench to isolate saved layout and unsaved forms. CMS authoring manages safe visual page blocks, theme/menu presets and blog drafts/publication. Public /catalog exposes signed native packages; private Marketplace performs reviewed activation and optional provider-backed checkout. Details and activation boundaries are in [Organizations](organizations.md), [CMS](cms-views-server-pdf.md) and [Marketplace](signed-marketplace.md).

## Printing, activity and administration

Workflow Designer can enable **Thông báo trong ứng dụng cho người tạo** on a transition. The notification appears after the transition commits and opens the relevant record. This action sends through the in-app inbox only.

A saved document has a print-preview dialog with selected visible fields, plain-text letterhead/footer, paper size and orientation. Templates are versioned published site content. Both browser print and native server PDF download are available. The server rechecks record access, masks, template scope and expected document version, then embeds a Vietnamese font and paginates approved text layout. Arbitrary HTML/Jinja and remote resource fetching are unavailable. See [CMS/views/server PDF](cms-views-server-pdf.md).

Document activity shows server-backed comments and assignments. Notification actions open the exact document. The admin UI edits named roles with capability grants, system/website tenant users, interval schedules and imported backup snapshots. The background archive panel supports chunked authenticated transfer, verification, cancellation/resume and insert-only recovery under current administrative authority. Importing a backup does not automatically restore it.

In **Developer Studio → Thông báo & Jobs → Biên nhận sự kiện**, a tenant administrator can select a registered source and inspect up to 50 of the most recent event IDs and receipt times. **Làm mới biên nhận** reloads the source list and receipts under the current session. Both reads use the tenant-scoped administration API. The source application remains authoritative for its records and permissions. Receipts are for operations staff. The personal inbox continues to show Framework notifications and assignments.

In Permissions, a tenant administrator can select a directory member and a record they can read to check the current Read decision. Each result explains the blocking stage or confirms access and includes an audit reference.

The realtime stream sends change hints only for records the current session can read. The server checks access before each event and rechecks the session every 15 seconds while the stream is idle. Workbench loads record data through the normal document API. Connections retry with bounded exponential backoff, and authentication denial stops retries. Cleanup aborts the active stream and timers.

## Verification

- `pnpm --filter @openviet-framework/workbench typecheck`
- `node --test packages/workbench/tests/*.test.mjs`

The tests cover exact decimal comparisons, structured/datetime round trips, safe integer handling, record/data column collisions, query pagination, CSV formula neutralization, date/DST windows, tree cycles, signed-package tampering and bounded download behavior. End-to-end coverage must run against the integrated backend; a successful typecheck alone does not validate API behavior.

### OpenViet AI và Chợ ứng dụng

Mở **AI** ở cuối thanh bên trái. Trên điện thoại, mở **Menu điều hướng** rồi chọn **AI**. Gõ một câu như “chuyển sang GIS”, “mở sổ cái” hoặc “xem bảng lương nhân viên” rồi nhấn Enter. Shift+Enter xuống dòng. Nút **Chợ** mở trang quản lý ứng dụng cho quản trị viên và danh mục công khai cho người dùng khác.

Trợ lý điều hướng phân loại câu lệnh ngay trong trình duyệt bằng TF-IDF và tìm mẫu gần nhất theo độ tương đồng cosine. Các mẫu gồm tên màn hình trong danh mục của phiên hiện tại và một số câu ví dụ tiếng Việt cho ERP và GIS. Khi kết quả chưa rõ, chọn một gợi ý. Lịch sử lệnh chỉ nằm trong bộ nhớ của bảng AI.

Trợ lý chỉ gọi lệnh điều hướng đã đăng ký. Ứng dụng nội bộ mở phân hệ đầu tiên, giống khi chọn ứng dụng trong danh mục. ERP và GIS do App Manager quản lý chỉ mở trong tab mới nếu dịch vụ được bật, sẵn sàng và có địa chỉ hợp lệ. Từng dịch vụ kiểm tra đăng nhập và quyền truy cập. Trợ lý không tự tạo, sửa hay phê duyệt phiếu.
