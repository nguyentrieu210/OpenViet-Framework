# SPEC 027 — Organizations and identity experience

## Goal

Complete onboarding and multi-organization entry without giving an unassigned identity access to an existing tenant. Credential registration and recovery stay in the configured OIDC provider; organization membership and business authority belong to Framework. A trusted Framework host may mount the same-origin adapter described in [identity.md](../../docs/identity.md) to present sign-in, registration and recovery forms; it forwards them to the provider API without persisting credentials, and the provider remains the credential authority.

## Required behavior

- An authenticated identity without tenant claims can create a fresh organization at /setup or accept an addressed invitation. The browser never selects an existing tenant during creation and never supplies owner roles.
- Creation and invitation acceptance are transactional and idempotent under concurrency. A changed creation payload with the same key conflicts.
- Membership binds the exact issuer/subject pair. Email is used only to address an invitation after strict provider verification, never as a persistent identity key.
- The Launcher and Account list allowed memberships. Switching receives a short-lived server-issued opaque bearer, then verifies it via /api/auth/me and remounts the tenant-scoped Workbench.
- Tenant directory roles, profiles, suspension, website/system type, data scopes and document shares are resolved on each request. Revoked membership and missing managed directory records fail closed, including worker re-resolution.
- Administrators create/revoke invitations and edit/revoke existing members. Website invitations cannot receive administrator capabilities. Existing active membership roles are preserved when another invitation is accepted.
- Invitation credentials are returned once, stored by hash and carried in a browser fragment. Organization sessions are stored by hash, expire no later than the original OIDC token, and are revoked on logout. Issuance and revocation serialize so later reactivation cannot revive an earlier session.
- Optional userinfo enrichment uses a server-configured same-origin HTTPS endpoint, exact subject matching, strict boolean email verification, no redirects, a five-second timeout and a 64 KiB limit. It does not run in the business-data authentication path.
- A configured Google upstream provider ID enables an idp_hint button in the existing S256 PKCE flow. No Google secret belongs in frontend configuration.

## Persistence and compatibility

The signed-in shell uses a single account label independent of the selected tenant. Before the first profile edit it uses the earliest active owner name, then the provider's name. Invitation aliases are never adopted as account defaults. Migration 0032 aligns name limits at 200 Unicode code points in profiles, invitations, onboarding and member management. Work queue names come only from active participants of readable records in the current tenant. Stable identifiers remain the authority for routing and access checks.

An account owner can set one display name in Profile without tenant privileges. The name takes precedence over imported and tenant names in all active memberships. Migration 0031 permits only owner writes and projection into active tenant directories. Display names do not identify or authorize users. Photo uploads accept bounded raw JPEG with a revision and retain the existing JSON contract for older clients.

The signed-in account owns one private avatar across organizations, including before first setup. Only the verified issuer/subject may read, replace or remove it. Updates check the previous revision. Only normalized square JPEG pixels are retained. Migration 0030 isolates this data with identity-scoped FORCE RLS outside tenant restores.

Migration 0016 adds FORCE RLS membership, creation-ledger, invitation and session tables. Verified identity, tenant and credential-hash contexts are set only by trusted server code. Existing IdP tenant claims adopt an existing directory user once without overwriting grants. Issuer collisions cannot adopt the same user ID.

Global identity/security tables remain outside tenant logical restore; the organization display profile is a tenant platform record. Infrastructure recovery must preserve global identity authority separately.

## Validation

Engine memory and ignored live PostgreSQL tests cover concurrent retries, invitation recipient checks/replay/revocation, existing-member role preservation, stale-session downgrade/suspension, cross-tenant reads, issuer collisions, logout/reactivation and RLS invisibility. HTTP tests reject caller-provided tenant/role fields and unauthorized organization selection.

Browser protocol fixtures exercise fresh setup with retry, switching, Account context, confidential invitation fragments and website-only Portal entry. Google-button fixtures verify configured hints and S256; they do not certify real external Google or SMTP credentials.

See [organizations.md](../../docs/organizations.md) and [identity.md](../../docs/identity.md) for API contracts, configuration and operational boundaries.
