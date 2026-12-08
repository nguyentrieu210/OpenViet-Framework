# SPEC 005 — Identity and permissions

## Purpose

OpenVietFramework separates identity verification from business authorization. Authenticated requests derive an immutable `Principal` on the server and pass deny-by-default Cedar policy evaluation before accessing or mutating documents.

## Identity verification

- Document endpoints require `Authorization: Bearer <token>`.
- `Principal` carries server-verified `tenant_id` (UUID), `user_id` (1..=200 chars), and `roles` (`viewer`, `editor`, `approver`, `admin`).
- Tenant ID, actor ID, and roles are never accepted from untrusted request bodies or arbitrary headers.
- `TokenVerifier` defines the verification contract:
  - The baseline `Hs256JwtVerifier` validates RFC 7519 HS256 JWT signatures using constant-time comparison against a server-configured secret (`OVF_AUTH_SECRET`, minimum 32 bytes), verifying `iss`, `aud`, `exp`, `sub`, `tenant_id`, and `roles`.
  - Production deployments plug an OIDC/JWKS verifier (such as Rauthy) into the same `TokenVerifier` boundary without changing authorization or engine logic.
- Missing, malformed, expired, or invalid tokens return `401 Unauthorized`.

## Authorization (Cedar Policy)

- Authorization is deny-by-default using Cedar policies (`crates/engine/policies/document.cedar`).
- Cross-tenant requests are unconditionally forbidden (`actor_tenant != resource_tenant`), preventing access even with guessed document UUIDs.
- Role capabilities within the actor's tenant:
  - `viewer`: `list`, `read`.
  - `editor`: `list`, `read`, `create`, `update`, `audit`.
  - `approver`: `list`, `read`, `submit`, `cancel`, `audit`.
  - `admin`: `list`, `read`, `create`, `update`, `submit`, `cancel`, `audit`.
- Unknown actions, unknown roles, or policy evaluation errors deny access (`403 Forbidden`).

## Fail-closed defaults

- No secrets or demo signing keys are stored in source control.
- When `OVF_AUTH_SECRET` or storage is not configured, persistent document routes fail closed (`503 Service Unavailable`) while metadata inspection and stateless validation remain available in development mode.
