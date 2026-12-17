# SPEC 023 — Website, Portal and Web Forms

## Content and publication

Website pages, forms, portal collections, external application links, print formats and dashboard layouts are versioned, tenant-owned content. Only a tenant administrator may author or publish them. Writes require the expected current version, preserve immutable content history and commit within the tenant's PostgreSQL RLS boundary.

Saving a draft preserves the previous published revision. Publishing explicitly replaces the public revision. Withdrawal removes public availability. Public endpoints never return private drafts, editor identity, fixed form values, user directories or arbitrary documents.

Pages consist of typed headings, paragraphs, images, links and published form references. Renderers escape text and do not execute HTML, JavaScript, SQL or templates supplied by users. Links permit HTTPS or local absolute paths without credentials, protocol-relative destinations or backslashes.

## Forms

A published form selects one registered standalone DocType, an explicit field allowlist and optional administrator-controlled fixed values. The allowed fields must be unique and distinct from fixed fields. Required fields must be provided by the form, a fixed value or a metadata default. Read-only fields cannot be overridden.

Forms require authentication by default. Anonymous submission is enabled per form, uses a constrained trusted create adapter and creates draft records only. Anonymous callers cannot use that adapter to select a tenant, application, DocType, role, status or fields outside the published form. They receive an acknowledgement and document identifier, not a document read capability. Authenticated submissions preserve the verified actor and normal server permissions. Cross-tenant authenticated submissions are forbidden.

FR-001 Submission identifiers provide retry idempotency. The server revalidates all values, links, conditions and unique constraints. Public submission traffic is rate limited; file size, field count, page block count and text length are bounded. Public forms do not currently expose child-table or attachment upload controls; these require authenticated document editing.

## Portal and applications

A website user does not gain access to Workbench or Studio through account creation. Portal collections expose only records granted by server-side document permissions, including ownership and data-scope restrictions. A portal configuration never grants data access by itself.

FR-002 The application launcher may display tenant-published external application links filtered by the verified user's roles. The destination application performs its own OIDC session establishment and authorization. Tokens are never placed in URLs or transferred to an external application by the launcher.

FR-003 Dashboard widgets reference existing saved reports in the same tenant. Viewing a dashboard does not bypass each report's permissions or change its completeness guarantees.

## Theme, menu, blog and visual layout

FR-004 Tenant administrators may version and publish a theme, a two-level navigation menu and blog posts. Public pages and blog routes use only published main theme/menu revisions. Theme values are typed color/font/width presets, never executable CSS. Nested page sections, hero blocks, quotes and separators obey an aggregate 100-block limit and three levels of section nesting. Text is escaped at every depth.

Blog summaries expose only published posts whose display instant has arrived. Tag/search filtering and paging operate before response slicing; unpublished and future posts do not appear in counts. Draft edits preserve the previously published article. Public indexes omit full block trees.
