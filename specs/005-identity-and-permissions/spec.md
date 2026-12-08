# SPEC 005 — Identity and permissions

## Purpose

OpenVietFramework separates identity verification from business authorization. Authenticated requests derive an immutable `Principal` on the server and pass deny-by-default Cedar policy evaluation before accessing or mutating documents.

## Identity verification

- Document endpoints require `Authorization: Bearer <token>`.
- `Principal` carries server-verified `tenant_id` (UUID), `user_id` (1..=200 chars), and `roles` (`viewer`, `editor`, `approver`, `admin`).
- Tenant ID, actor ID, and roles are never accepted from untrusted request bodies or arbitrary headers.
- `TokenVerifier` defines the asynchronous verification contract:
  - **Production OIDC (`OidcJwksVerifier`)**: verifies asymmetric RFC 7519 `RS256` (RSASSA-PKCS1-v1_5 + SHA-256) JWT signatures against an OIDC provider's JWKS endpoint (such as Rauthy `OVF_OIDC_JWKS_URL`), matching `kid`, caching parsed RSA public keys with TTL and rate-limited refresh on unknown `kid`, verifying `iss`, `aud` (string or array), `exp`, `nbf`, `sub`, `tenant_id`, and `roles` (or mapped `groups`).
  - **Development HS256 (`Hs256JwtVerifier`)**: validates `HS256` JWT signatures using constant-time comparison against `OVF_AUTH_SECRET` (minimum 32 bytes) when OIDC JWKS is not configured.
- Missing, malformed, expired, not-yet-valid, or invalid tokens return `401 Unauthorized`.

## Authorization (Cedar Policy)

- Authorization is deny-by-default using Cedar policies (`crates/engine/policies/document.cedar`).
- Cross-tenant requests are unconditionally forbidden (`actor_tenant != resource_tenant`), preventing access even with guessed document UUIDs.
- Role capabilities within the actor's tenant:
  - `viewer`: `list`, `read`.
  - `editor`: `list`, `read`, `create`, `update`, `audit`.
  - `approver`: `list`, `read`, `submit`, `cancel`, `audit`.
  - `admin`: `list`, `read`, `create`, `update`, `submit`, `cancel`, `audit`.
- Unknown actions, unknown roles, or policy evaluation errors deny access (`403 Forbidden`).

## Tenant-scoped DocType and field-level permissions

- Tenant administrators (`Role::Admin`, authorized by Cedar `manage_schema`) may configure per-`(app, doctype, role)` permission rules in `ovf.doctype_permission` (`FORCE ROW LEVEL SECURITY`) specifying `allow_read`, `allow_create`, `allow_update`, `allow_submit`, `allow_cancel`, `hidden_fields`, and `readonly_fields`.
- Server-side `DocumentService` enforces configured rules on all interactive REST and MCP operations: `hidden_fields` are stripped from `read` and `list` responses for restricted non-admin roles, and attempts to set or modify `hidden_fields` or `readonly_fields` fail with `403 Forbidden`.

## Fail-closed defaults

- No secrets or demo signing keys are stored in source control.
- When `OVF_AUTH_SECRET` or storage is not configured, persistent document routes fail closed (`503 Service Unavailable`) while metadata inspection and stateless validation remain available in development mode.
