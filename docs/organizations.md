# Organizations, membership and identity sessions

## User journey

Normal sign-in returns to the Framework home at `/`. A new identity can browse the Store and open the organization dialog from the header. With multiple active memberships the user selects the organization. On fresh sign-in with exactly one active membership, Framework requests a server session and verifies the tenant and user with `/api/auth/me` before opening that organization. Invitation links remain explicit. A revoked session never silently selects another tenant.

The library, account, organization setup, invitation, portal, website editor and marketplace keep their deep links but open as Store dialogs. Internal navigation between tools reuses the dialog history entry. Closing a tool opened from home restores the current Store search. Creating, joining or switching organizations returns to home unless an approved workspace link was requested. Portal-only members open their personal portal. Published sites, forms, articles and dedicated workspaces retain their own views.

A successful OIDC login proves an identity identified by the exact pair `issuer` and `sub`. An identity without a tenant can open `/setup`, create a new organization, accept an addressed invitation, and inspect its own organization memberships. It cannot call tenant data APIs until the server resolves an active membership.

`/setup` collects an organization name and the creator's display name. The server generates a fresh tenant UUID; the browser cannot supply a tenant, owner user ID, role or tenant grant. The newly created tenant receives one system administrator. The operation requires an identity-scoped idempotency key and returns the same tenant for concurrent identical retries. Reusing that key with different details produces Conflict. A single identity may create up to 20 organizations; invited memberships are separate.

The Launcher and Account screens list the organizations the authenticated identity has actually joined. A suspended or revoked membership is shown as unavailable. Selecting a tenant is a request to the server; it does not itself establish a tenant context. The server checks membership and directory authority before issuing a fresh opaque session.

The Workbench identity key includes both tenant and user ID. A switch remounts the Workbench and loads that tenant/user's saved workspace. Requests thereafter carry the newly issued session. The previous organization session is revoked when the UI completes a switch.

## Invitations and directory management

An organization administrator creates an invitation bound to the same identity issuer and either:

- An email address that the identity provider attests as verified.
- An exact provider subject, copied from the recipient's Account screen.
- Both, in which case both must match.

An invitation includes its explicit role names, system/website user type and an expiry of 1–168 hours. The server validates role profiles and prohibits administrator capabilities on website members. The creator must still be an active administrator when an unused invitation is accepted.

The invitation token has 244 random bits from two independently generated UUIDv4 values. Only its SHA-256 hash is stored. The raw credential appears once in the create response, protected with `Cache-Control: no-store`; listing invitations never returns the token or its hash. The UI produces a fragment link such as `/invite#token=...`. It removes the fragment on entry and keeps the pending invitation only in browser session storage while authentication completes. The credential never enters the OIDC return URI or a request URL.

The application does not automatically email invitation credentials. The administrator copies the link and sends it through the chosen channel.

Acceptance is transactional, locks the invitation and identity, and binds the accepted invitation permanently to that issuer/subject identity. Concurrent identical acceptance returns the existing membership. Another subject cannot reuse the same invitation, even if it later owns the same email address. Accepting another invitation into an already-active membership does not overwrite its roles. Revoked or suspended memberships are never silently reactivated by an old invitation.

New memberships use an internal, stable directory ID derived from the issuer/subject digest. Email is a recipient check, never the durable membership identity. Changing an email does not transfer organization membership to another account.

Account → Members lets administrators edit existing members' display names, role names, status and user type. Setting an existing member active explicitly reauthorizes a revoked membership; previously revoked session credentials remain revoked. New identities are added through invitations rather than by a browser-chosen subject/tenant grant.

Revocation soft-suspends the directory entry, marks the membership revoked and invalidates its organization sessions. The current administrator cannot revoke or demote themselves. Organization mutations and managed directory changes serialize on the same tenant advisory lock and recheck the administrator, preventing two stale administrators from concurrently removing each other's authority.

## Server sessions and revocation

The token returned by setup, acceptance or switching begins with `ovf_session_` and has 244 random bits. The database stores its hash, verified issuer/subject binding, target membership and expiry. It does not store the original OIDC bearer token.

A session expires at the earlier of one hour and the source access token's exact expiry. Token decoding in the browser only schedules reauthentication; it grants no authority. Each protected server request resolves the durable membership, active directory entry, role profiles, field scopes and document shares again. Membership revocation, directory suspension, role downgrade and disabled profiles therefore affect already-open sessions.

`POST /api/auth/session/logout` revokes the supplied opaque session. The UI also clears local credentials and can invoke the configured provider logout. An offline OIDC JWT remains valid according to its own signature/expiry unless tenant directory or membership authority denies it. Provider back-channel logout and OAuth refresh-token storage are not implemented by these session endpoints.

The browser keeps its original OIDC access token in session storage alongside the selected organization token. It uses that identity credential only for identity, setup, invitation acceptance and organization-selection requests. Business APIs use the active organization token. Both are cleared on sign-out or server change. No browser client secret is introduced.

## Existing tenants

Existing RS256 tenant claims remain supported. On the first organization listing, a currently authorized legacy tenant claim may bind its raw provider subject to that tenant. The existing tenant directory is retained and never overwritten. When no directory entry exists, trusted administrator-managed IdP grants are materialized once for compatibility.

A stored issuer/subject binding cannot be taken over by a different issuer with the same subject. For a directory-managed membership, deletion of its directory row fails closed; saved worker capabilities or stale JWT roles cannot restore access. Existing business records keep their original user IDs.

## Storage and recovery

Migration 0016 adds four FORCE RLS tables:

| Table | Authority and scope |
| --- | --- |
| `identity_membership` | Verified identity key or tenant context; immutable issuer/subject binding |
| `organization_creation` | Verified identity key; idempotency ledger |
| `organization_invitation` | Tenant or credential hash for lookup; tenant-only writes |
| `organization_session` | Credential hash for lookup; identity+tenant for issuance |

The context values are supplied by trusted server code after cryptographic or opaque-credential verification. There is no HTTP endpoint that accepts an identity key or grants by a tenant header. PostgreSQL connections must remain NOSUPERUSER NOBYPASSRLS.

Organization display names live in the tenant's `platform_record` with kind `organization_profile`. Tenant logical backups include that profile and ordinary tenant directory/business data. **They intentionally exclude all four global security tables.** Restoring tenant business data cannot restore a revoked membership, reuse an invitation, or revive a session. Disaster recovery must preserve the identity authority and IdP databases separately with infrastructure backups.

The in-memory store follows the same transaction and identity rules for tests/development. It is not durable across process restarts.

## HTTP contracts

All endpoints require a verified OIDC access token or a live server-issued organization session. Identity endpoints accept a verified account that has no tenant yet. JSON create/accept request types reject unknown fields.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/identity` | Verified profile plus permitted memberships |
| `GET /api/organizations` | Membership list, including unavailable states |
| `POST /api/organizations` | Fresh tenant; name, display_name, idempotency_key |
| `POST /api/organizations/{tenant}/session` | Switch after active membership resolution |
| `GET/POST /api/organization/invitations` | Administrator list/create |
| `DELETE /api/organization/invitations/{id}` | Revoke unused invitation |
| `POST /api/invitations/accept` | Addressed invitation token; atomic acceptance |
| `GET/PUT /api/organization/members` | Administrator list/update existing directory member |
| `DELETE /api/organization/members/{user}` | Revoke membership and sessions |
| `POST /api/auth/session/logout` | Revoke the supplied organization session |

Session responses contain `token`, `expires_at`, `organization` and an effective `principal`. The UI verifies the new bearer via `/api/auth/me` before adopting it.

## Verification

The memory and live PostgreSQL suites exercise concurrent setup and acceptance, addressed email verification, same-email/different-subject replay rejection, issuer collisions, cross-tenant reads, stale session downgrade/suspension, explicit reactivation, invitation revocation, logout and directory deletion. The PostgreSQL case checks that every security table is invisible without a server-derived RLS context.

Browser protocol fixtures cover pending-account setup, retry idempotency, Launcher switching, Account tenant display, fragment invitation acceptance into a website-only portal, and the configured Google PKCE hint. They are protocol tests, not proof that live Google credentials or SMTP delivery are configured.


## Background automation accounts

Business jobs and interval schedules retain their creator user ID and re-resolve current directory, membership and role-profile authority before execution. Suspending or revoking a creator, removing its administrative capability, or deleting its directory entry prevents previously queued privileged work from running under the worker's privileges. Due schedules whose creator is unavailable are disabled and receive a security audit; an administrator must review and explicitly save them to resume.

Use an explicit active system directory account for long-lived service schedules. A user ID beginning with `system:` grants no special authority. A legacy authenticated administrator without a directory is materialized atomically at its first job/schedule submission; this never overwrites an existing suspension or restores a deleted identity. Internal notification delivery remains a separate typed path whose recipient and document access are checked at delivery.

If an organization session expires or is revoked while the original OIDC identity remains valid, the browser verifies that source identity again and returns to organization selection with no tenant principal. Another organization requires a newly issued server-validated session. An invalid source credential still clears the browser session and requires sign-in.
