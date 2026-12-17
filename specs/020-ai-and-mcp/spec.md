# SPEC 020 — AI and MCP gateway

## Purpose

OpenViet-Framework exposes a Model Context Protocol (MCP) JSON-RPC 2.0 endpoint (`POST /api/mcp`) so AI agents and external orchestrators can inspect metadata and operate on documents under the exact same authentication, tenant isolation, Cedar authorization, validation, and immutable audit boundaries as interactive human users.

## Security and audit invariants

- FR-001 Every `POST /api/mcp` request requires a verified `Authorization: Bearer <JWT>` token resolving to a `Principal` (`tenant_id`, `user_id`, `roles`). Unauthenticated requests are rejected with `401 Unauthorized`; when the document engine is disabled, requests fail closed with `503 Service Unavailable`.
- FR-002 Every tool call executes through `DocumentService` with the caller's `Principal`. Cross-tenant access, unauthorized writes, and schema violations fail identically to REST endpoints, and all mutations record the caller's `user_id` in `ovf.document_audit` and `ovf.document_outbox`.
- MCP never exposes arbitrary SQL, raw filesystem access, or bypasses around Cedar policies.

## JSON-RPC 2.0 protocol surface

- `initialize`: returns protocol version `2025-03-26`, tool capabilities, and `serverInfo`.
- FR-003 `tools/list`: returns typed JSON Schemas for framework tools:
  - `list_doctypes`: lists base + tenant custom DocTypes.
  - `list_documents`: queries tenant documents for `(app, doctype)` with optional `status`, `limit`, `offset`.
  - `get_document`: reads a single document by `(app, doctype, id)`.
  - `create_document`: validates and creates a draft document for `(app, doctype)`.
  - `execute_workflow`: executes a workflow transition (`action`, `expected_version`, optional `comment`).
- FR-004 `tools/call`: dispatches the named tool and returns structured MCP `content` (`type: "text"`) with `isError: true` on application/permission errors so callers receive deterministic feedback without leaking internal traces.
