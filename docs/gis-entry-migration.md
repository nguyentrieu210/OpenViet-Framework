# GIS entry interface in Framework

## Scope

Framework owns the shared public landing, Vietnamese account forms, and the route
into its application Desk. This change adapts OpenVietGIS's existing public design
and Rauthy account protocol rather than creating another credential store.

The source is pinned to OpenVietGIS commit
`51d946f33139bf3a9ef512c3bc01957c0feb75a8`.
The donor remains unchanged. GIS map/CAD tools stay in the GIS application;
Framework's business Workbench, server app registry, permissions, and tenant
boundaries remain authoritative.

## User journey

- `/`: the adapted GIS layout presents the OpenViet ecosystem, real GIS screenshots,
  responsive navigation, and a light/dark display preference for the public entry.
- `/login`, `/signup`, `/forgot-password`: a Vietnamese account dialog overlays the
  landing. Registration and password recovery appear only when the server advertises
  their capability. Closing a dialog cancels pending work and restores focus.
- Password, Google popup, passkey and additional OTP verification use the configured
  Rauthy service. The configured **Framework** OIDC client and S256 PKCE transaction
  are used; GIS cookies, client IDs, bearer tokens, and membership are not imported.
- The Framework API validates the resulting access token at `/api/auth/me` before
  accepting a session. A verified account without Framework membership reaches
  `/setup`; it does not gain access to application data.
- Verified members reach the safe requested Framework route, normally `/apps`.
  The Desk reads actual application availability from the server.
- Recovery links open Framework's translated password/passkey screen. Google
  returns through a small dedicated page. Both retain the provider's CSRF and
  session requirements; see the ingress rules in [identity.md](identity.md).
- Generic OIDC providers retain their existing hosted sign-in path. The embedded
  adapter is enabled explicitly for the pinned Rauthy version and same-origin
  routes; it is not guessed from a provider name.

## Source mapping

| Framework area | GIS source |
| --- | --- |
| Landing layout and styles | `apps/frontend/src/LandingPage.tsx`, `LandingHeader.tsx`, `landing.css` |
| Login/register/reset form | `apps/frontend/src/AccountForm.tsx`, `AccountVerification.tsx`, `account-dialog.css` |
| Password and passkey recovery | `apps/frontend/src/RecoveryPage.tsx`, `recovery.css`, `recovery-api.ts` |
| Provider adapter and Google popup | `apps/frontend/src/account-api.ts`, `google-popup.ts`, `GoogleReturn.tsx` |
| Logo and screenshots | `packages/workbench/src/entry/assets/README.md` |

Framework-specific integration lives in `ApplicationShell.tsx`,
`identity/IdentityContext.tsx`, and `oidc.ts`. It preserves the single mounted
Workbench for an authenticated principal so Desk/account navigation does not
discard open work.

## Enablement

Use the public capability and ingress settings documented in [identity.md](identity.md).
This source change does not alter a running deployment, enable registration,
create users, grant roles, or change the production Rauthy version.
A provider upgrade must verify its embedded endpoints and PoW worker before
changing the explicit adapter version.

## Provenance

The adapted source and assets retain **AGPL-3.0-or-later** notices.
See [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and
`LICENSES/AGPL-3.0-or-later.txt`. The preexisting independent Framework core keeps
its Apache-2.0 license.

## Preview

These screenshots come from the built Framework frontend with synthetic browser
fixtures. They contain no real account or tenant data.

- [Desktop landing](images/gis-entry/landing-desktop.jpg)
- [Mobile sign-in](images/gis-entry/login-mobile.jpg)
- [Dark sign-in](images/gis-entry/login-desktop-dark.jpg)

## Verification

CI now runs the protocol regression and Caddy routing fixture. Its browser preview
enables the embedded callback routes so the new UI cases run alongside existing
Workbench tests.

Validated on the isolated migration branch:

| Check | Result |
| --- | --- |
| Workbench and web TypeScript checks | Passed |
| Production Vite web build | Passed; existing large-chunk warning remains |
| Embedded protocol regression | Passed |
| Browser entry + generic identity suites | 27 passed, 3 live-API cases skipped |
| Final dark/mobile/short-viewport visual regression | 2 passed |
| Server identity unit tests | 5 passed |
| Real Caddy routing with mock upstream | 28 cases passed (embedded + generic) |

Reproduce after installing the repository dependencies and Playwright:

```sh
pnpm typecheck
pnpm build
node --test e2e/embedded-auth-protocol.mjs
cargo test --locked -p ovf-server identity::tests
OVF_CADDY_TEST_IMAGE=caddy:2-alpine python3 e2e/auth-ingress-check.py
```

Start the built web preview with `OVF_RAUTHY_EMBEDDED_VERSION=0.38`, then run
`e2e/identity.spec.mjs` and `e2e/embedded-entry.spec.mjs` using
`e2e/playwright.config.mjs` and `OVF_E2E_BASE_URL` pointing to that preview.
The Caddy image must already be cached; the routing fixture does not pull it.

The browser and protocol fixtures use synthetic provider responses, a synthetic
PoW worker and unsigned test tokens. They check the client/session boundary,
protocol wiring and UI, and do not claim a live Google sign-in, email delivery or
hardware passkey test. The three existing live-API cases require an isolated API
and `OVF_E2E_TOKEN` and were skipped in this run. Production authentication and
rollout remain separate from this source migration.
