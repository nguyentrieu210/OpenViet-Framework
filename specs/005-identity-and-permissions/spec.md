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
- OIDC business membership may be represented by a root `tenant_id` or Rauthy's administrator-managed `custom.tenant_id`. Both must be valid UUIDs; when both exist, they must identify the same tenant. An invalid or conflicting value is unauthorized.
- OIDC role mapping accepts only `viewer`, `editor`, `approver`, and `admin`. Unrelated provider roles never grant capabilities; in particular `rauthy_admin` does not imply framework `admin`. Nonempty explicit `roles` take precedence over `groups`, including when all explicit roles are unrelated. Development HS256 claims remain strict.
- A cryptographically verified OIDC identity with valid issuer, audience, lifetime and subject but without a tenant or recognized role receives `403` with stable code `identity_access_pending`. It does not produce a `Principal` or gain access to documents. Invalid signatures, identity claims and ID tokens must not be reported as pending membership.
- API credentials are access tokens. A Rauthy payload `typ=Id` is rejected; an ID token may be retained by the browser only for provider logout, never sent as an API bearer token.

## Browser identity experience

- The public entry experience presents login, registration, password recovery, email-verification guidance and account management separately from the business Workbench. An unauthenticated visitor cannot open a business workspace through a client-side route.
- Authentication uses a public OIDC client with authorization code and S256 PKCE. Passwords, passkeys, Google federation, registration, email delivery and recovery belong to the configured identity provider; the framework does not implement a second credential database.
- `GET /api/auth/config` exposes only public capabilities: provider label, client ID, issuer, authorization/token endpoints, scopes, optional registration/recovery/account/end-session URLs, and whether development-token login is available. OIDC is usable only with an active OIDC verifier and complete valid browser configuration.
- Public service URLs must be absolute HTTPS without embedded credentials or fragments. Loopback HTTP is permitted only in explicit development mode. Missing or unsafe optional URLs make the corresponding capability unavailable.
- An explicitly configured Rauthy `0.38` adapter may render the OpenViet login, Google federation, MFA, registration and recovery UI on the provider's public origin. It keeps Rauthy as credential authority and uses Framework's public-client PKCE flow, never the GIS confidential client, GIS callback or GIS application session.
- The optional `rauthy_embedded` capability is disabled unless version, base and pinned proof-of-work worker are explicitly configured and compatible with the active OIDC issuer, authorization and token endpoints. The browser additionally verifies same origin. A missing, unsafe or unsupported adapter configuration retains ordinary hosted OIDC. Separate registration/recovery capability gates remain effective.
- Custom identity ingress is explicitly enabled for the supported adapter; generic hosted-provider routes remain available when disabled. A validated stock-provider Google transaction can return to the hosted callback without treating an invalid custom transaction as valid. The custom ingress serves only the Google callback document and HTML recovery document through the Framework SPA. Their provider POST/PUT operations and JSON recovery GET remain at Rauthy. Authorize HTML, discovery, cookies, CSRF checks and proof-of-work assets retain provider semantics; a proxy must not strip the `/auth/v1` prefix or convert those operations into SPA documents.
- Manual JWT login is a developer capability enabled only in explicit development mode with the HS256 verifier. It is not presented in production.
- The PKCE callback is bound to the initiating transaction and its exact redirect URI; expired, replayed or state-mismatched callbacks cannot create a session. Return destinations are limited to trusted application routes.
- The browser validates the access token with the API before displaying assigned company and role data. Client-side token parsing is used only for session expiry, not authorization.
- Self-registration creates an identity only. Workspace membership, business roles and tenant ownership remain administrator-controlled. The user cannot grant themselves a tenant or business role through signup, company selection or an arbitrary request field.
- Session logout removes browser credentials and private workspace state. When configured, provider logout is offered through the provider's validated end-session endpoint; the browser never claims that clearing its own session revokes every outstanding JWT.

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
