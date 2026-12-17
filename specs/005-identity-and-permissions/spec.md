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
- A cryptographically verified OIDC identity without a tenant receives `403` with stable code `identity_access_pending`. With a verified tenant but no built-in capabilities, the verifier may construct an internal zero-capability candidate; the API must immediately resolve it against the authoritative tenant directory before any endpoint executes. An unprovisioned candidate receives `identity_access_pending`. Invalid signatures, identity claims and ID tokens are unauthorized, never pending membership.
- API credentials are access tokens. A Rauthy payload `typ=Id` is rejected; an ID token may be retained by the browser only for provider logout, never sent as an API bearer token.

## Browser identity experience

- The verified identity owns one private theme and palette across organizations. The profile returns the revisioned appearance. Updates accept only supported values and the expected revision. Replaying the same choice is idempotent, while stale conflicting changes require a fresh profile.

- The public entry experience presents login, registration, password recovery, email-verification guidance and account management separately from the business Workbench. An unauthenticated visitor cannot open a business workspace through a client-side route.
- Authentication uses a public OIDC client with authorization code and S256 PKCE. Passwords, passkeys, Google federation, registration, email delivery and recovery belong to the configured identity provider; the framework does not implement a second credential database.
- `GET /api/auth/config` exposes only public capabilities: provider label, client ID, issuer, authorization/token endpoints, scopes, optional registration/recovery/account/end-session URLs, and whether development-token login is available. OIDC is usable only with an active OIDC verifier and complete valid browser configuration.
- Public service URLs must be absolute HTTPS without embedded credentials or fragments. Loopback HTTP is permitted only in explicit development mode. Missing or unsafe optional URLs make the corresponding capability unavailable.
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


## Authoritative directory and business roles

- Authentication resolves the verified subject against its tenant directory on every request. An existing directory row overrides token capabilities; suspension, account type and role/profile changes apply to already-issued JWTs on the next request. Removing access retains a suspended row so that an old token cannot fall back to its original grants.
- When no directory row exists, only built-in capabilities already asserted by the configured trusted identity provider are accepted for bootstrap. Unrecognized role names never become capabilities.
- Tenant administrators manage versioned business role profiles with identifier, label, enabled status and an explicit set of built-in capability roles. Business role names participate in document/workflow rules; Cedar receives only their server-expanded capabilities. Profile writes use optimistic revisions and append immutable security history.
- FR-001 Directory changes append security history in the same transaction. A current administrator cannot suspend, remove or demote their own administrator membership through the directory API.
- A directory member is either `system` or `website`. Website members cannot obtain Workbench access or administrator capabilities, require explicit document permission grants, and are restricted to their own records. Identity registration does not create a system membership.

## Row scope and capability composition

- A permission rule may set `owner_only`; ownership is the server-stamped `created_by`. Every record access, workflow, attachment and audit path must enforce row scope. Lists, lookup and report stores filter authorized rows before counts, aggregation, ordering or pagination.
- Only rules granting the requested action contribute field permissions. A role denied read must not unhide another role's fields, and a role denied update must not relax another role's write restrictions.
- When a principal has both owner-only and unrestricted grants, field projection and writable fields use conservative restrictions across those scopes, preventing an owner-only role from revealing fields on unowned records.
- Write responses obey read projection. If an actor may create/update but may not read, a successful mutation returns empty document data instead of leaking fields or throwing an authorization error after commit.


## Explicit read sharing and user data scopes

- Administrators may create a versioned, revocable read-only share for a specific document and active tenant member with an existing explicit DocType read grant. Shares may expire. A share relaxes only `created_by` ownership for Read/List/Audit; ordinary Cedar, field masking, data scopes and all mutation checks remain in effect.
- Per-user data scopes reference current metadata Link fields and a nonempty set of at most 100 allowed stored string values. Multiple field scopes are combined with AND, including for an administrator who has an assigned scope. Missing or non-string stored values deny access; schema defaults do not fill access-control fields implicitly.
- The server loads and validates current scopes and shares on every authenticated request. Unknown/deleted/non-Link scoped fields and malformed persisted definitions fail closed.
- Scope predicates apply before list counts, pagination, lookup and report aggregation; read/audit/attachments/workflow enforce them on records, and create/update enforce them on the final normalized document data. Sharing never bypasses a data scope.
- Definitions and revocations use optimistic revisions and append immutable security history. Disabled definitions remain auditable; authorization never trusts caller-supplied share IDs or scope values.

## Realtime subscriptions

- `GET /api/events` authenticates the bearer at connection time and binds the stream to the verified tenant and subject. For each candidate event in that tenant, the server re-resolves the same credential against current identity authority and authorizes the exact document with the ordinary Read path.
- A record outside current app, DocType, ownership, share or user data-scope access is skipped. Authorization failures and missing records emit no event metadata. Authorized events are change hints with no document fields. Clients fetch record data through the usual Read endpoint.
- A failed session check or a change in resolved tenant or subject closes the stream. An idle stream rechecks at 15-second intervals. Reconnection uses the ordinary API authentication contract.

## Read permission diagnosis

- `POST /api/admin/permissions/read-diagnosis` accepts one `app`, `doctype`, `document_id` and directory `user_id`. The verified caller supplies the tenant, must have tenant administrator authority, and must be able to Read the requested document under their own row scopes.
- The target is resolved against current organization membership, the directory, role profiles, scopes and shares with no token-claim fallback. A user absent from the caller's tenant directory receives the same response regardless of membership elsewhere. The result reflects the ordinary Read decision for the given record and identifies the first blocking stage. An allowed result concerns business authorization for an active identity and grants no session or permission.
- A completed diagnosis appends a tenant security audit entry before returning `allowed`, `reason` and `audit_id`. Audit entries carry the caller, target user, document coordinates, time and decision. Credentials, document fields, and raw scope values are excluded.


## Organization authority and identity-only onboarding

- `VerifiedIdentity` is a server-created result of the same RS256 issuer/audience/signature/time checks. It is never deserialized from an HTTP request. An identity without tenant grants may use setup/list/invitation endpoints while tenant data APIs still require a resolved Principal.
- The issuer and subject pair defines a stable identity digest. Existing trusted tenant claims can adopt their legacy directory user ID once; a different issuer cannot take over the same subject. Fresh members use a stable internal identity-derived user ID.
- Organization creation always generates a new tenant server-side and atomically records its owner, directory, display profile and identity-scoped idempotency ledger. The request cannot choose a tenant, roles or owner ID. Concurrent identical requests return the same tenant; changed payloads with the same key conflict.
- Invitations require the same issuer and an exact subject and/or a provider-verified email, carry explicit validated roles/type and expiry, persist only a credential hash, and are single-use. Concurrent acceptance is idempotent for the accepted identity. A second invitation does not overwrite an existing membership's roles. Suspended/revoked members need explicit administrator reactivation.
- Switching issues a random opaque bearer whose stored authority is a membership reference, not client role claims. Its expiry is no later than the source OIDC expiry and at most one hour. Every request resolves current membership, directory, profiles, scopes and shares. A missing directory for a managed membership denies access, including worker re-resolution.
- Membership/directory mutations serialize at the tenant boundary and recheck managed administrator authority. Revocation invalidates sessions and suspends directory access. Administrators cannot revoke or demote themselves.
- Organization security tables use FORCE RLS with server-derived verified identity, tenant or credential-hash contexts. They are excluded from tenant logical recovery; business restore cannot revive identity grants or session credentials.
- An optional same-origin HTTPS userinfo lookup enriches identity-only/profile operations. It follows no redirects, has a five-second timeout and 64 KiB cap, checks exact sub and strict boolean email_verified, and never accepts an ID token or browser email as business authority. Development loopback is explicit.
- The optional Google entry uses only a configured Rauthy upstream ID via idp_hint in the existing S256 PKCE flow. Real upstream OAuth secrets and IdP email delivery remain provider configuration, never frontend capabilities inferred from a route's existence.

The complete API/storage/recovery contract is maintained in [organizations.md](../../docs/organizations.md).
