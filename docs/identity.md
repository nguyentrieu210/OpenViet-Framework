# Identity and application entry

OpenViet separates the public entry screens from the Workbench. Login uses an OIDC authorization-code flow with S256 PKCE. Registration, passwords, passkeys, email verification, recovery and upstream Google sign-in stay with the identity provider. The framework owns tenant isolation and business authorization.

## Inline sign-in on the local Framework host

The Milion development launcher mounts `openVietLogin` from `apps/web/openviet-login.mjs` before the Vite SPA fallback. The host injects `<meta name="openviet-login" content="inline">` only when that adapter is mounted. A static build by itself continues to use the provider redirect. Configure the trusted Framework origin, provider issuer, public client ID, and scopes on the server. The registered callback must be the Framework origin plus `/auth/callback`. Keep HTTPS validation enabled for the issuer even when using a loopback tunnel.

The form uses the [Rauthy 0.38.0 session and authorization API](https://github.com/sebadob/rauthy/blob/v0.38.0/src/api/src/oidc.rs) with authorization code and S256 PKCE. The local host processes the password transiently. Disable request and response body logging on these routes. The adapter keeps provider cookies out of the browser and keeps pending OTP state in a single process for up to two minutes. The browser verifies state, exchanges the code, then requests the Framework principal. Password and OTP flows are supported. Security-key-only challenges, mandatory profile updates and new consent requirements stop sign-in without granting access. In inline mode, registration and recovery use the [identity API](https://github.com/sebadob/rauthy/blob/v0.38.0/src/api/src/users.rs) from the same host.

### Registration and password recovery in Framework

- Serve the SPA at `/signup`, `/forgot-password` and `/verify-email`. Mount the same-origin adapter for `/__ovf/id/` before the SPA fallback. Leave both account actions disabled until the corresponding identity service and email delivery have been tested for that environment.
- Keep email confirmation enabled. The signup form sends names, email and proof of work. A user sets their first password after following the email link. Registration does not grant organization membership.
- Configure the email template or delivery gateway to point both initial password and recovery links to `https://<framework-host>/verify-email#user=<user_id>&token=<reset_id>`. Preserve the fragment and disable click tracking on those links. Use the correct host for the issuer in each environment. The SPA removes the fragment and waits for a user action before exchanging the link. Do not log the upstream reset URL or any request bodies.
- Pass `accounts: { registration: true, recovery: true }` to `openVietLogin` to enable both features, or enable them individually. The Milion dev launcher reads `OVF_REGISTRATION_READY=true` and `OVF_RECOVERY_READY=true` at startup. These flags only control the adapter. They do not provision mail or change provider settings.
- The adapter keeps the provider binding cookie and password CSRF token for up to ten minutes in one process. Use a single instance or route both requests to the same process. A completed reset invalidates the handle. A provider requirement for an additional security key stops the flow. Validate the email round trip, expiration, reuse and subsequent sign-in with an authorized test account before rollout.

The worker uses the [unmodified spow 0.7.0 browser bindings](https://github.com/sebadob/spow/tree/v0.7.0/prebuilt/browser/wasm) and WebAssembly with the license in `packages/workbench/src/identity/spow/LICENSE`.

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
| `OVF_OIDC_USERINFO_URL` | Optional server-only verified profile lookup at the issuer HTTPS origin |
| `OVF_OIDC_GOOGLE_PROVIDER_ID` | Configured Rauthy upstream provider ID for the branded Google PKCE button |
| `OVF_OIDC_SCOPES` | Requested scopes; default `openid profile email` |
| `OVF_IDENTITY_PROVIDER_NAME` | Display name, default `OpenViet ID` |
| `OVF_OIDC_REGISTRATION_URL` | Optional provider registration page |
| `OVF_OIDC_PASSWORD_RESET_URL` | Optional provider recovery page |
| `OVF_OIDC_ACCOUNT_URL` | Optional provider account and security settings |
| `OVF_OIDC_END_SESSION_URL` | Optional provider end-session endpoint |

The response includes `provider_name`, `registration_url`, `password_reset_url`, `account_url`, `end_session_url`, and `allow_developer_login` alongside the original OIDC fields. An omitted optional URL is `null`. No email sender credentials, client secrets or signing secrets are returned.

Browser endpoints must use HTTPS without embedded username/password, fragments, backslashes or control characters. Exact loopback HTTP endpoints are accepted only when `OVF_ENV=development`. A similarly named host such as `localhost.example.com` is not loopback. The API advertises `oidc_pkce_enabled=true` only when its actual authentication mode is `oidc_jwks` and client ID, issuer, authorization URL and token URL are all usable. Optional self-service URLs are unavailable until that condition is met.

Manual JWT login is available only with `OVF_ENV=development` and the HS256 verifier. Setting `OVF_ALLOW_HS256_IN_PROD=1` for a staging API does not turn the developer-token form on in production mode.

## Rauthy client setup

Use a dedicated OpenViet Framework client on the chosen identity service. Do not repurpose the existing OpenVietGIS client or change GIS users, roles, attributes or databases.

1. Create a **public** OIDC client, for example `ovf-web`. Enable `authorization_code` and S256 PKCE. The browser must not contain a client secret.
2. Register the exact redirect URI `https://app.example.com/auth/callback`. Register the appropriate origin `https://app.example.com` for the browser token exchange. Development callback origins and ports must be registered separately; avoid wildcard redirects.
3. Configure **RS256** access-token signing. Rauthy's default algorithm may differ; the Framework verifier currently supports RS256.
4. Read the issuer, authorization, token, JWKS and end-session URLs from that provider's discovery document and configure the corresponding variables. Rauthy 0.38.0 returns an issuer with a trailing slash, for example `https://auth.example.com/auth/v1/`; copy the exact discovery value rather than normalizing it.
5. Configure `OVF_OIDC_AUDIENCE` to match the actual access-token `aud`. Rauthy commonly uses the client ID as the audience, so an `ovf-web` client may need `OVF_OIDC_AUDIENCE=ovf-web`. Do not assume that naming the backend `ovf-api` changes the provider's tokens.
6. Allow the required scopes. For a custom tenant scope named `ovf_access`, a typical request is `openid profile email groups ovf_access`.

The API accepts the access token only. Rauthy ID tokens carry `typ=Id` and are rejected as API bearer credentials. The browser may retain the returned ID token solely as the provider's logout hint.

### Legacy tenant and role assignment

Normal onboarding now uses [organization setup and invitations](organizations.md). The claim mapping below remains supported for existing tenants and trusted bootstrap; new users do not need a tenant attribute before creating their own organization or accepting an invitation.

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

The existing tenant user directory is a business profile/RBAC directory. Creating a directory record does not create a provider password, provision an OIDC account or update signed token claims. The organization layer now supports self-service creation of fresh tenants, addressed invitations and an authoritative membership selector. It issues expiring opaque organization sessions after server validation; the browser never receives authority merely by choosing a tenant UUID. See [organizations.md](organizations.md) for migration, revocation and backup boundaries.

## Registration, email and Google

Set `OVF_OIDC_REGISTRATION_URL` only when self-registration is enabled at the provider. Current Rauthy uses `/auth/v1/users/register`; the relevant open-registration setting is `OPEN_USER_REG` (or the equivalent setting for the installed version). For invitation-only operation, leave the URL empty.

Configure and verify the provider's email delivery before offering registration and recovery to real users. Registration completion, email validation and password-reset magic links are processed by Rauthy. OpenViet's email-verification page gives guidance and a route back to login; it never marks an address as verified merely because someone visits that route.

Current Rauthy provides a recovery form at `/auth/v1/users/password_reset` and an account dashboard at `/auth/v1/account`. Verify that these paths exist on the installed version before setting the corresponding URLs. If a version only exposes recovery from its authorization screen, keep the separate recovery URL unset and use the provider's login flow.

For Google sign-in, configure Google as an upstream provider in Rauthy. The Google OAuth credentials and Google-to-Rauthy callback belong to Rauthy; they are not stored in Framework frontend configuration. Rauthy's sign-in page displays enabled providers. A Google identity must explicitly create a new organization or accept an addressed invitation before entering an existing Workbench. Set `OVF_OIDC_GOOGLE_PROVIDER_ID` to the configured provider ID to expose the branded Google button. It adds the Rauthy `idp_hint` to the same S256 PKCE flow; it does not exchange Google credentials in the Framework.

Do not enable open registration by modifying a production identity service as part of a frontend build. The site's owner chooses whether accounts are invitation-only or self-service.

## Session lifecycle

The fixed browser callback is `/auth/callback`. The browser binds it to a one-time PKCE transaction, checks state and transaction age, exchanges the code once, and validates the returned access token with `/api/auth/me`. Application return destinations are restricted to recognized same-site routes.

After setup, invitation acceptance or organization switching, the browser uses a short-lived server-issued organization session. Its expiry never exceeds the source OIDC access token expiry; server logout revokes that organization session. The directory and membership are resolved on every data request, so role changes and suspension affect existing sessions.

Inline hosts can opt in to silent reauthorization with `renew: true` on `openVietLogin`. Forward only the `ovf_renew` cookie on the adapter path. Keep the adapter single-process or use session affinity. The provider cookie and CSRF value stay in memory for at most ten hours (4096 bindings per process). Restarting the adapter or signing in again in the same browser can require another interactive login. Existing sessions without a binding need one new login. Do not log bodies or cookies.

The tab keeps a random binding in session storage. Two minutes before expiry it combines that binding with its Secure HttpOnly same-site cookie and requests a fresh authorization code with new state and S256 PKCE. The provider checks the original session and any reauthentication requirements. The client checks the original organization and member against the new identity directory, obtains a new organization session and checks the issued principal before switching. A transient failure retries while the old session is valid. Provider refusal, a changed membership, or expiry without successful renewal requires interactive authentication. No refresh token or password is retained. The host without this option retains its existing expiry behavior.

Local logout clears browser credentials and returns to the public entry experience. Provider logout is a separate capability. With Rauthy, an `id_token_hint` lets the provider identify the client and validate `post_logout_redirect_uri`; `client_id` alone is not a substitute. Register the exact post-logout target used by the frontend, for example `https://app.example.com/login`. Without an ID token hint, the provider can show its own logout confirmation and may return to its own account page.

The API currently verifies JWTs offline against cached signing keys. Clearing the browser session or the provider session does not by itself make an already-issued access token fail cryptographic verification before its expiry. Use appropriately short access-token lifetimes. Back-channel logout, online revocation checks and immediate global token invalidation are not implemented in this change.

## Deployment checks

`deploy/prod/.env.example` contains public endpoint examples and intentionally empty optional self-service settings. Copy those settings into the deployment's protected environment configuration, configure the provider and restart the API through the normal deployment process.

The existing optional `oidc` Compose profile is a legacy provider starter, not a complete configured production identity deployment. It does not provision a Framework client, SMTP, persistent identity storage or TLS by itself. This change passes Framework browser configuration through to the API; it does not upgrade or mutate an existing Rauthy service.

Before enabling a real site, check:

- The public config reports a usable OIDC client and only intended self-service capabilities.
- Login returns through the registered callback and the API accepts the access token's issuer, audience, RS256 signature, tenant and role claims.
- A new unassigned account reaches organization setup, can create a fresh tenant or accept an addressed invitation, and cannot select another tenant or call its data APIs.
- Assigned viewer and editor users retain their existing server-enforced permission boundaries.
- Registration and recovery email arrive through the configured provider; verification links open Framework in inline mode and the provider in redirect mode.
- Logout clears the local session and the optional provider logout returns to an allowed destination.
- Google sign-in appears only when configured at the provider.

## Upstream references

These references describe provider behavior; no upstream implementation was copied.

- [Rauthy custom scopes and attributes](https://sebadob.github.io/rauthy/work/custom_scopes_attributes.html)
- [Rauthy reference configuration](https://sebadob.github.io/rauthy/config/config.html)
- [Rauthy first-start and email setup](https://sebadob.github.io/rauthy/getting_started/first_start.html)
- [Rauthy session behavior](https://sebadob.github.io/rauthy/config/sessions.html)
- [Rauthy RP-initiated logout implementation](https://github.com/sebadob/rauthy/blob/main/src/service/src/oidc/logout.rs)
- [OIDC RP-initiated logout specification](https://openid.net/specs/openid-connect-rpinitiated-1_0.html)


## Verified email and userinfo

Some access tokens omit profile fields even when the provider supports them. Set `OVF_OIDC_USERINFO_URL` to the exact discovery `userinfo_endpoint` to permit a server-side profile lookup for identity/setup/invitation operations. For the observed Framework deployment, that endpoint is `https://framework.openvietgis.cloud/auth/v1/oidc/userinfo` and its issuer is `https://framework.openvietgis.cloud/auth/v1/`.

The verifier first validates the access-token signature, issuer, audience and time claims. The optional profile request sends the token only in the Authorization header, follows no redirect, has a five-second timeout and reads at most 64 KiB. The configured URL must share the issuer's HTTPS origin, without credentials, query or fragment. Only explicit development permits exact loopback HTTP. The returned `sub` must exactly match the verified access-token subject. `email_verified` must be the JSON boolean `true`; the string `"true"`, a missing email or an unverified email cannot authorize an email-addressed invitation. Profile lookup never runs on ordinary document/report/attachment authentication.

If no userinfo endpoint is configured, the signed access token can supply `email` and boolean `email_verified` directly. An invitation bound to an exact issuer/subject remains usable without sharing email. No browser-supplied email or ID token is used for membership authorization.

## Google upstream and email activation

Rauthy 0.38 exposes a Google provider type. Configure its Google OAuth client in Rauthy's administration UI. The upstream callback for the observed Framework domain is `https://framework.openvietgis.cloud/auth/v1/providers/callback`. The Framework browser callback remains `https://framework.openvietgis.cloud/auth/callback`. These are different OAuth clients and callbacks. Register the exact Google callback in the Google Cloud OAuth web-client settings and keep the Google client secret in Rauthy's protected configuration/storage. Then configure the returned Rauthy provider ID as `OVF_OIDC_GOOGLE_PROVIDER_ID`; do not place the Google secret in the frontend or public auth config.

Configure SMTP in Rauthy for its registration verification and recovery messages, including the actual provider's host, port, TLS mode, sender and credentials. Business notification SMTP (`OVF_SMTP_*`) is a separate service and does not configure Rauthy email. Do not disable email verification or enable immediate unverified account activation to work around missing mail delivery.

The read-only metadata inspection on 9 December 2026 found the Framework IdP discovery operational with S256 and email/email_verified claims advertised. Its public provider list was empty, so no Google button was publicly offered. The inspected Framework IdP configuration had self-registration enabled and immediate activation disabled. Its SMTP host, port, TLS mode, sender and credentials were present through protected environment configuration; only the presence of those values was inspected. GIS has a separately configured IdP. No credentials were copied, email sent or production configuration changed. These observations do not claim a successful real Google or email-delivery test.

## Read-only diagnostics

`GET /api/auth/config` includes safe configuration diagnostics. A ready flag means the corresponding URL/ID is configured; it does not certify live SMTP delivery or external OAuth credentials.

Run `node tools/identity-diagnostics.mjs --base-url https://framework.openvietgis.cloud` to check the live public config, issuer discovery, supported PKCE methods and public provider list. The script performs bounded GET requests only and does not accept or print credentials. Identity-provider registration, Google login and mail delivery require separate end-to-end checks with authorized test accounts after the actual external credentials are configured.

Provider references: [Rauthy upstream providers and idp_hint](https://sebadob.github.io/rauthy/auth_providers/index.html), [Rauthy 0.38 provider types](https://github.com/sebadob/rauthy/blob/v0.38.0/src/api_types/src/auth_providers.rs), [Rauthy 0.38 access claims](https://github.com/sebadob/rauthy/blob/v0.38.0/src/jwt/src/claims.rs), [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect).
