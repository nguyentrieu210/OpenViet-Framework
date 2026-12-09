# Identity and application entry

OpenViet separates the public entry screens from the Workbench. Login uses an OIDC authorization-code flow with S256 PKCE. Registration, passwords, passkeys, email verification, recovery and upstream Google sign-in remain owned by the identity provider. An explicitly configured Rauthy 0.38 adapter can present those actions through the OpenViet entry UI on the same origin; generic OIDC providers retain their hosted flow. The framework owns tenant isolation and business authorization.

## Public configuration

The API exposes public capabilities at `GET /api/auth/config`. Both production Compose files pass the following environment variables through to the API:

| Variable | Purpose |
| --- | --- |
| `OVF_OIDC_JWKS_URL` | Signature verification keys used by the API |
| `OVF_OIDC_ISSUER` | Exact expected token issuer |
| `OVF_OIDC_AUDIENCE` | Expected access-token audience |
| `OVF_OIDC_CLIENT_ID` | Public browser client ID; never a client secret |
| `OVF_OIDC_AUTHORIZE_URL` | Browser authorization endpoint |
| `OVF_OIDC_TOKEN_URL` | Code-exchange endpoint with permitted frontend origin |
| `OVF_OIDC_SCOPES` | Requested scopes; default `openid profile email` |
| `OVF_IDENTITY_PROVIDER_NAME` | Display name, default `OpenViet ID` |
| `OVF_OIDC_REGISTRATION_URL` | Optional provider registration page |
| `OVF_OIDC_PASSWORD_RESET_URL` | Optional provider recovery page |
| `OVF_OIDC_ACCOUNT_URL` | Optional provider account and security settings |
| `OVF_OIDC_END_SESSION_URL` | Optional provider end-session endpoint |
| `OVF_RAUTHY_EMBEDDED_VERSION` | Explicit opt-in to the tested `0.38` frontend adapter |
| `OVF_RAUTHY_BASE_URL` | Same-origin public Rauthy base, ending in `/auth/v1` or `/auth/v1/` |
| `OVF_RAUTHY_POW_WORKER_URL` | Exact tested provider proof-of-work worker URL |

The response includes `provider_name`, `registration_url`, `password_reset_url`, `account_url`, `end_session_url`, and `allow_developer_login` alongside the original OIDC fields. An omitted optional URL is `null`. No email sender credentials, client secrets or signing secrets are returned.

Browser endpoints must use HTTPS without embedded username/password, fragments, backslashes or control characters. Exact loopback HTTP endpoints are accepted only when `OVF_ENV=development`. A similarly named host such as `localhost.example.com` is not loopback. The API advertises `oidc_pkce_enabled=true` only when its actual authentication mode is `oidc_jwks` and client ID, issuer, authorization URL and token URL are all usable. Optional self-service URLs are unavailable until that condition is met.

Manual JWT login is available only with `OVF_ENV=development` and the HS256 verifier. Setting `OVF_ALLOW_HS256_IN_PROD=1` for a staging API does not turn the developer-token form on in production mode.

## Custom OpenViet identity screens

The custom entry screens are adapted from the existing OpenVietGIS UI. They do not copy the GIS application session or its confidential OIDC client into Framework. Framework continues to own its public client, its PKCE transaction, `/auth/callback`, access-token validation and business authorization. Rauthy remains the only authority for credentials, MFA, registration, verification and recovery.

The public response contains `rauthy_embedded: null` unless all three adapter settings are explicitly configured, OIDC is usable, the base has the expected `/auth/v1` path, and issuer, authorization URL, token URL and worker URL share that origin and the expected endpoint paths. The browser additionally checks its own origin before activating the adapter. The value is then:

```json
{
  "version": "0.38",
  "base_url": "https://app.example.com/auth/v1",
  "pow_worker_url": "https://app.example.com/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js"
}
```

The worker filename belongs to the tested provider build. A provider upgrade that changes this contract requires a reviewed adapter update and registration/recovery/MFA checks. An arbitrary script URL is not accepted. Unsupported or incomplete configuration retains the generic hosted OIDC flow. Registration and recovery remain separately gated by their existing optional capability URLs, which must match the adapter's `/users/register` and `/users/password_reset` endpoints; the custom UI does not enable self-registration or email delivery on the provider.

### Same-origin ingress

Set `OVF_RAUTHY_UPSTREAM` on the web service to an internal, reachable Rauthy upstream, such as `rauthy:8080` on a shared private container network. It is a reverse-proxy target, not a public issuer. The existing optional Compose `oidc` profile is a legacy 0.28.4 starter and must not be mistaken for the tested 0.38 identity deployment. This repository does not upgrade a provider or provision its private settings.

Only with `OVF_RAUTHY_EMBEDDED_VERSION=0.38` does the production Caddyfile or development/preview proxy split these routes. With that setting empty, all provider routes retain their hosted behavior:

| Request | Destination |
| --- | --- |
| `GET`/`HEAD /auth/v1/providers/callback` | Framework SPA Google return screen |
| The same callback with `ovf_provider_ui=legacy` | Rauthy hosted callback; the proxy removes only this marker |
| `GET`/`HEAD /auth/v1/users/<user-id>/reset/<64-character-token>` with `Accept: text/html` | Framework SPA recovery screen |
| The same recovery `GET` with `Accept: application/json` | Rauthy; returns provider recovery state |
| Every other `/auth/v1` request, including authorize `GET`, callback `POST`, registration `POST`, recovery `PUT`, discovery and worker assets | Rauthy with the complete path, method, headers and body preserved |

Do not strip `/auth/v1` at the reverse proxy, serve `index.html` for its POST requests, or redirect the JSON recovery request to the SPA. The authorization HTML remains with Rauthy because the adapter uses its server-issued CSRF value. The two custom HTML responses and proxied identity responses use `Cache-Control: no-store` and `Referrer-Policy: no-referrer` in production, so recovery URLs are not sent as resource referrers.

Rauthy must be configured for the actual public HTTPS hostname, issuer and proxy behavior. Preserve the discovery issuer exactly, including its trailing slash. Moving an existing issuer to another hostname would affect token validation, existing clients, host-scoped cookies and passkey RP IDs; a UI migration does not authorize that identity migration. Prefer hosting the Framework entry UI on the identity service's already intended public origin, or provision a separately reviewed identity deployment. Never rewrite cookie domains to share sessions with unrelated hosts.

Google's authorized upstream redirect is the public `https://app.example.com/auth/v1/providers/callback`; the Framework OIDC redirect remains `https://app.example.com/auth/callback`. They serve different transactions. Keep Google's credentials and provider configuration in Rauthy. The browser handles the upstream Google callback using its one-use state/PKCE context and submits the result back to Rauthy. A stock provider flow, such as linking Google from the provider account dashboard, may return to the provider callback UI only after the adapter verifies the provider's stored transaction context and a same-origin, allowlisted initiating page; it adds a routing marker without copying storage secrets into the URL. The marker only selects a document handler and grants no authentication or access. A malformed custom transaction is rejected rather than converted to a hosted flow. The app accepts the final identity only after its own PKCE completion and API validation. Recovery links likewise keep the provider's original path, token and CSRF checks.

For development/preview, set `OVF_RAUTHY_EMBEDDED_VERSION=0.38` on the Vite process for the custom callback/recovery documents. `OVF_DEV_RAUTHY_UPSTREAM` selects the provider target (default `https://localhost:18443`). Use a disposable provider whose public endpoints match the browser origin. The proxy retains TLS certificate verification; use a trusted local CA for an HTTPS development provider. Do not disable TLS checks or point a local rehearsal at production credentials.

## Rauthy client setup

Use a dedicated OpenViet Framework client on the chosen identity service. Do not repurpose the existing OpenVietGIS client or change GIS users, roles, attributes or databases.

1. Create a **public** OIDC client, for example `ovf-web`. Enable `authorization_code` and S256 PKCE. The browser must not contain a client secret.
2. Register the exact redirect URI `https://app.example.com/auth/callback`. Register the appropriate origin `https://app.example.com` for the browser token exchange. Development callback origins and ports must be registered separately; avoid wildcard redirects.
3. Configure **RS256** access-token signing. Rauthy's default algorithm may differ; the Framework verifier currently supports RS256.
4. Read the issuer, authorization, token, JWKS and end-session URLs from that provider's discovery document and configure the corresponding variables. Rauthy 0.38.0 returns an issuer with a trailing slash, for example `https://auth.example.com/auth/v1/`; copy the exact discovery value rather than normalizing it.
5. Configure `OVF_OIDC_AUDIENCE` to match the actual access-token `aud`. Rauthy commonly uses the client ID as the audience, so an `ovf-web` client may need `OVF_OIDC_AUDIENCE=ovf-web`. Do not assume that naming the backend `ovf-api` changes the provider's tokens.
6. Allow the required scopes. For a custom tenant scope named `ovf_access`, a typical request is `openid profile email groups ovf_access`.

The API accepts the access token only. Rauthy ID tokens carry `typ=Id` and are rejected as API bearer credentials. The browser may retain the returned ID token solely as the provider's logout hint.

### Tenant and role assignment

Create an administrator-managed user attribute named `tenant_id`. Keep it noneditable by end users and map it into the **access token**, not only the ID token, through a custom scope allowed for this client. Assign a valid tenant UUID and one or more Framework roles to each authorized user.

Accepted business claims are:

```json
{
  "sub": "provider-user-id",
  "custom": {
    "tenant_id": "11111111-1111-4111-8111-111111111111"
  },
  "roles": ["viewer"]
}
```

This is a claim-shape illustration, not a signed token or a predefined tenant. Provision real memberships in the identity provider.

The framework also supports the existing root `tenant_id` claim. If root and nested tenant claims are both present, they must parse as the same UUID. Invalid or conflicting tenant claims are rejected.

Only `viewer`, `editor`, `approver` and `admin` grant Framework capabilities. Unrelated OIDC roles are ignored; `rauthy_admin` never grants Framework administrator access. A nonempty `roles` claim takes precedence over `groups`, even if it contains only unrelated roles. When explicit roles are absent or empty, recognized `groups` can supply the business roles. Ensure these familiar role names are assigned for OpenViet deliberately; do not propagate another application's generic `admin` role into this client.

Signing in proves identity. It does not create a company, give the user a default tenant, or grant administrator rights. A verified identity that has no assigned tenant or business role receives:

```json
{
  "error": "identity_access_pending",
  "message": "Identity verified; ask your administrator for workspace access."
}
```

The status is `403`. No principal is created and protected document, report, attachment and administration endpoints remain inaccessible. Invalid signatures, issuer, audience, expiry, subject or ambiguous tenant claims receive `401` instead.

The existing tenant user directory is a business profile/RBAC directory. Creating a directory record does not create a provider password, provision an OIDC account or update signed token claims. This release supports the single active tenant verified in the access token; it does not implement self-service company creation or a multi-company membership selector.

## Registration, email and Google

Set `OVF_OIDC_REGISTRATION_URL` only when self-registration is enabled at the provider. Current Rauthy uses `/auth/v1/users/register`; the relevant open-registration setting is `OPEN_USER_REG` (or the equivalent setting for the installed version). For invitation-only operation, leave the URL empty.

Configure and verify the provider's email delivery before offering registration and recovery to real users. Registration completion, email validation and password-reset magic links are validated by Rauthy; the configured custom UI can render the supported recovery flow without taking over that validation. OpenViet's email-verification page gives guidance and a route back to login; it never marks an address as verified merely because someone visits that route.

Current Rauthy provides a recovery form at `/auth/v1/users/password_reset` and an account dashboard at `/auth/v1/account`. Verify that these paths exist on the installed version before setting the corresponding URLs. If a version only exposes recovery from its authorization screen, keep the separate recovery URL unset and use the provider's login flow.

For Google sign-in, configure Google as an upstream provider in Rauthy. The Google OAuth credentials and Google-to-Rauthy callback belong to Rauthy; they are not stored in Framework frontend configuration. The hosted sign-in page displays enabled providers; the custom OpenViet adapter shows Google only when Rauthy advertises an enabled, visible Google provider. A Google identity still needs deliberate tenant and business-role assignment before entering the Workbench.

Do not enable open registration by modifying a production identity service as part of a frontend build. The site's owner chooses whether accounts are invitation-only or self-service.

## Session lifecycle

The fixed browser callback is `/auth/callback`. The browser binds it to a one-time PKCE transaction, checks state and transaction age, exchanges the code once, and validates the returned access token with `/api/auth/me`. Application return destinations are restricted to recognized same-site routes.

Browser credentials are scoped to the current browser session. This release does not persist refresh tokens or perform background refresh. When the access token expires, the user returns to login. A still-valid provider session can make the next authorization quick without re-entering credentials.

Local logout clears browser credentials and returns to the public entry experience. Provider logout is a separate capability. With Rauthy, an `id_token_hint` lets the provider identify the client and validate `post_logout_redirect_uri`; `client_id` alone is not a substitute. Register the exact post-logout target used by the frontend, for example `https://app.example.com/login`. Without an ID token hint, the provider can show its own logout confirmation and may return to its own account page.

The API currently verifies JWTs offline against cached signing keys. Clearing the browser session or the provider session does not by itself make an already-issued access token fail cryptographic verification before its expiry. Use appropriately short access-token lifetimes. Back-channel logout, online revocation checks and immediate global token invalidation are not implemented in this change.

## Deployment checks

`deploy/prod/.env.example` contains public endpoint examples and intentionally empty optional self-service settings. Copy those settings into the deployment's protected environment configuration, configure the provider and restart the API through the normal deployment process.

The existing optional `oidc` Compose profile is a legacy provider starter, not a complete configured production identity deployment. It does not provision a Framework client, SMTP, persistent identity storage or TLS by itself. This change passes Framework browser configuration through to the API; it does not upgrade or mutate an existing Rauthy service.

Before enabling a real site, check:

- The public config reports a usable OIDC client and only intended self-service capabilities.
- Login returns through the registered callback and the API accepts the access token's issuer, audience, RS256 signature, tenant and role claims.
- A new unassigned account reaches the pending-access state and cannot call protected APIs.
- Assigned viewer and editor users retain their existing server-enforced permission boundaries.
- Registration and recovery email arrive through the configured provider; verification links complete at the provider.
- Logout clears the local session and the optional provider logout returns to an allowed destination.
- Google sign-in appears only when configured at the provider.

## Isolated ingress regression check

On a Linux development host with Docker and an already cached Caddy image, run:

```sh
OVF_CADDY_TEST_IMAGE=caddy:2-alpine python3 e2e/auth-ingress-check.py
```

The standard-library-only fixture runs the committed Caddyfile against a temporary loopback mock and synthetic requests, in both custom and generic modes. It checks HTML/JSON separation, provider callback fallback, unchanged method/body/CSRF/cookies, and no-store/no-referrer response headers. It does not read `.env`, contact an identity service, pull an image or modify a running deployment. A locally built Framework web image can be used in place of `caddy:2-alpine`.

## Upstream references

These references describe provider behavior; no upstream implementation was copied.

- [Rauthy custom scopes and attributes](https://sebadob.github.io/rauthy/work/custom_scopes_attributes.html)
- [Rauthy reference configuration](https://sebadob.github.io/rauthy/config/config.html)
- [Rauthy first-start and email setup](https://sebadob.github.io/rauthy/getting_started/first_start.html)
- [Rauthy session behavior](https://sebadob.github.io/rauthy/config/sessions.html)
- [Rauthy RP-initiated logout implementation](https://github.com/sebadob/rauthy/blob/main/src/service/src/oidc/logout.rs)
- [OIDC RP-initiated logout specification](https://openid.net/specs/openid-connect-rpinitiated-1_0.html)
