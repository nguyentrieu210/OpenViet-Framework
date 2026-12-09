# Published CMS, document views and native PDF

This extension uses OpenViet's existing versioned tenant content and document permission services. It does not copy Frappe implementation code.

## CMS

Administrators manage pages, forms, portal collections, external links, theme, menu and blog posts in Website & Portal. The visual block editor supports headings, paragraphs, images, links, forms, hero sections, nested columns, quotes, separators and spacing. Blocks can be moved by drag/drop or keyboard-accessible move buttons, duplicated and previewed. A layout has at most 100 blocks and three levels of nested sections. There is no raw HTML/CSS/JavaScript execution.

A published theme and menu with key **main** apply to the tenant's public pages and blog. Theme color values are validated six-digit hexadecimal colors; fonts and page widths are presets. Navigation permits HTTPS and local absolute URLs. Public article routes are **/blog/{tenant}** and **/blog/{tenant}/{slug}**. Blog lists support tag, text search and pagination. Public indexes omit block bodies. Posts with a future published_at stay unavailable until that instant, even if the revision is published.

All kinds preserve the existing optimistic version check, immutable history and draft/publication separation. **GET /api/public/{tenant}/site** returns only the published main theme/menu. Blog public APIs are **/api/public/{tenant}/blog** and **/api/public/{tenant}/blog/{key}**. Published public content is intentionally readable without a session; document data is not.

## Document views

Administrators publish **doctype_view** configurations selecting declared metadata fields. Authorized members choose them alongside the existing server-paged table. Supported kinds are calendar, Kanban, Gantt and tree.

Calendar/Gantt distinguish a date from an instant. Dates remain literal calendar days. Datetimes use the configured IANA timezone, including daylight-saving boundaries. Queries include events starting in the displayed month, events spanning its beginning and unscheduled records. All pages are loaded under server permissions before rendering; more than 2,000 matching records produces an explicit refine-filter error, never a successful truncated calendar. End dates are inclusive for visualization. Missing/invalid dates appear in a correction list.

Kanban columns come from metadata select options. Moving a draft card uses the ordinary document PATCH with expected version, so permissions, read-only conditions and workflow invariants are authoritative. Posted or cancelled records open in the document form instead of being changed by drag/drop. Kanban does not map business column values to document workflow states.

Gantt renders real start/end spans and optional 0–100 progress; opening a bar opens the existing record. It is a timeline view, not a dependency-aware project scheduling engine. Tree configurations select a self-Link parent field and either UUID or a declared unique key. Missing permitted parents are shown as roots with a warning; cycles remain visible without recursion loops. Very deep branches stop after 40 visible levels with an explicit notice.

## Server PDF

**POST /api/docs/{app}/{doctype}/{id}/print.pdf** accepts a typed PrintRequest: optional published format key, field selection, title, paper size (A4/A5/Letter), orientation, letterhead/footer and expected document version. It returns application/pdf with no-store and attachment disposition. Workbench print preview has a server download action in addition to browser print.

The service reads the record through ordinary authorization, ownership, sharing, data-scope and recursive field masks. Selected fields must exist in metadata, and hidden values are never read back from storage. A format cannot select a different application, DocType or tenant. A version mismatch returns conflict.

The native Rust renderer accepts text and approved layout options only. It cannot fetch URLs, execute scripts, read user-provided files or interpret HTML. The bundled unmodified DejaVu Sans font supports Vietnamese and is embedded in each output; the upstream Bitstream Vera notice is retained in crates/server/assets/fonts/LICENSE-DejaVu.txt. Font provenance: Debian fonts-dejavu-core, upstream https://dejavu-fonts.github.io/. PDF generation uses the upstream MIT printpdf 0.7 crate with default features disabled; no browser or Python runtime is required.

Rendering is serialized by one permit, capped at 128 KiB source text, 64 pages and 8 MiB output, with a 20-second request deadline. A timed-out task retains its permit until completion. Unsupported glyphs fail explicitly rather than silently dropping text. Strings are normalized to Unicode NFC, measured with embedded font metrics, wrapped and paginated. Child records render as escaped structured text; arbitrary HTML print designs and automatic image fetching are intentionally excluded.

## Verification

- TypeScript checks cover all changed UI modules.
- Node tests verify date-vs-instant behavior, DST month windows, leap days, prior-month spans, unscheduled queries, tree cycles/orphans and stored Link key semantics.
- Engine integration tests cover memory and PostgreSQL publication, theme/menu validation, public blog filtering and scheduling, metadata view validation, print ownership/tenant isolation, hidden fields and stale versions.
- Native PDF tests verify Vietnamese font embedding, multi-page wrapping, text limits and unsupported glyph errors.
- Browser acceptance exercises published CMS content, metadata view configuration, live calendar/Kanban/Gantt/tree data and a real server PDF download. Results are recorded separately after running against the merged QA server.


The Rust PDF regression requires Poppler **pdftotext** (Debian/Ubuntu package **poppler-utils**) in the test environment. CI installs it explicitly. It reads the generated PDF independently, checks Vietnamese searchable text and preserves the embedded-font/multiple-page structural assertions. The lopdf version bundled with printpdf can inspect the page tree but explicitly does not decode Identity-H fonts; it is not used as a Unicode extraction oracle. Poppler is a test dependency only. The API renders PDF natively in Rust without spawning Poppler, Chromium or Python.
