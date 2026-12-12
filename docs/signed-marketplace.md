# Signed marketplace and optional billing

## Deployment and trust model

The marketplace distributes actual native metadata packages and optional bounded WASM validation modules. The public API and public /catalog page expose verified releases and downloadable signed package envelopes. An operator provisions packages in OVF_MARKETPLACE_DIR and a separate JSON trust list in OVF_MARKETPLACE_TRUST_FILE. The trust list contains publisher id, RSA SubjectPublicKeyInfo PEM and allowed capabilities. Tenant administrators cannot replace the operator trust list or upload executable server code.

Every package envelope contains publisher_id, payload_base64 and signature_base64. RSA-SHA256 PKCS#1 v1.5 signatures cover the exact decoded payload bytes. The signed payload also contains publisher_id, preventing unsigned identity substitution. Keys must be at least 2048 bits. Payloads include format_version=1, a native AppManifest, license, capabilities, optional binary WASM plugins, requires_subscription and previous_digest. The digest displayed in the catalog is SHA-256 of signed payload bytes.

The included Node utility scripts/marketplace-package.mjs signs or verifies envelopes using a key file. It never prints private key material. Example payload: examples/marketplace/notes-payload.json. Signing usage: **node scripts/marketplace-package.mjs sign --payload payload.json --key /secure/publisher-private.pem --out notes-1.ovpkg.json**. The output file must not already exist. Keep private keys outside the repository and outside public package directories.

Allowed package capabilities are metadata, read_input, emit_log and validate_hook. Each capability must be granted to the publisher by the operator, declared in the signature and explicitly accepted by the installing tenant administrator. A plugin manifest cannot exceed package capabilities. Its document hooks can target only the package's declared application and DocTypes. Wasmtime still enforces its import allowlist, fuel, memory and payload limits; WASI, filesystem and ambient network are unavailable.

A server restart verifies provisioned signatures, dependency order and plugin code before registering runtime modules. Missing/invalid trust, duplicate releases, malformed code or incompatible upgrades fail startup explicitly. At most 100 package files, 8 MiB per envelope and 64 MiB combined are loaded. Files must be regular JSON files. Trust files must be outside the package directory.

## Developer and operator preflight

1. Start with `examples/marketplace/notes-payload.json`. Declare stable app and DocType identifiers, direct application dependencies, all required capabilities, and owned DocTypes for any optional WASM hook.
2. Sign the new release with `scripts/marketplace-package.mjs`. Keep the existing signed release envelope, put its payload digest in `previous_digest`, and advance the application's integer version. Place the public publisher key and authorized capabilities in a separate trust file.
3. Run `ovf-server --check-marketplace` with the same `OVF_MARKETPLACE_DIR`, `OVF_MARKETPLACE_TRUST_FILE`, native module and plugin paths as the target. The command verifies the release set, registers the current native and signed manifests, and loads the supported signed Wasm runtimes using startup validation. It exits with a JSON list of app, version, publisher, digest and `runtime_supported`, without opening an HTTP listener or connecting to the database.
4. Review the verified list before replacing the package directory. A false `runtime_supported` means the historical release is retained in the chain but cannot serve an existing tenant pin with the available schema. The check validates package provisioning. A tenant administrator can preview the target digest in App Manager. Activation requires capability consent, dependencies and any required entitlement.

```sh
OVF_MARKETPLACE_DIR=/srv/ovf-release/packages \
OVF_MARKETPLACE_TRUST_FILE=/srv/ovf-release/trusted-publishers.json \
  ovf-server --check-marketplace
```

## Installation and updates

For the guarded tenant rollout CLI, signed forward recovery and the two-tenant acceptance procedure, see [Nâng và khôi phục module theo tổ chức](marketplace-rollout.md).

Signed applications are unavailable to a tenant until an administrator installs the current version/digest and accepts capabilities. The installer uses authoritative tenant-admin checks, validates dependencies and, for paid packages, checks a current entitlement. The older application installer applies the same package checks, so it is not a bypass.

Marketplace administrators can use **Kiểm tra điều kiện cài đặt** to review a tenant's current installation alongside the exact target version and SHA-256. `POST /api/marketplace/install/preview` accepts the same JSON as installation (`app_id`, `version`, `digest`, `accept_capabilities`) and reports the verified upgrade chain, missing capability consent, entitlement and status of each direct or indirect dependency. The preview performs no installation, billing, permission or business-data writes. App Manager keeps the reported blockers visible and suppresses a repeated activation action for the same running digest. Refresh checks the catalog, tenant status and available runtime again. Installation evaluates the gates using current server-side state.

Provisioning a new package does not switch existing tenant pins. A prior signed release stays active when the latest package has identical DocType definitions, dependency declarations and subscription requirements. Its original manifest version and release-specific Wasm modules remain in use. The new package may change its own signed Wasm modules without changing hooks for earlier tenant pins. An incompatible runtime schema leaves the old installation recorded and its existing data stored. The tenant reviews and installs the newer release to resume data operations.

`GET /api/apps` and `GET /api/doctypes` with a tenant bearer expose that tenant’s enabled manifest versions and definitions. The public catalog and unauthenticated metadata continue to describe the available release. Signed plugin discovery with a bearer and direct plugin validation use the tenant's active digest. Document create, edit, submit, cancel and workflow transitions hold a write-transaction lock on the document app's installation and recheck its own entitlement if required. Dependencies are checked when selecting the release. A dependency upgrade, disable or entitlement change after that check is picked up by subsequent requests. Restart all serving replicas on the same supported release catalog before administering upgrades.

A release chain retains preceding package files and references the preceding digest. Changing publisher identity, removing DocTypes or fields, changing field types or key relationships, narrowing select values and introducing required fields without defaults are rejected. Existing workflow contracts remain unchanged in this update format. Installations only advance to later versions. A published version's signed bytes remain immutable.

Disabling/uninstalling retains the installed release pin on an inactive record and preserves documents. Reactivation and compatible upgrades retain stored record identifiers and data. Public package downloads do not carry tenant data, credentials or install authority.

## Optional Stripe configuration

Billing is disabled unless OVF_STRIPE_API_KEY, OVF_STRIPE_WEBHOOK_SECRET, OVF_STRIPE_PRICE_MAP and OVF_MARKETPLACE_RETURN_URL are configured. The return URL must be HTTPS. The price map is an operator-controlled JSON mapping of application ids to existing recurring Stripe price ids; clients cannot submit price ids or amounts.

Checkout is a Stripe-hosted subscription session. The request uses a tenant/application/request UUID idempotency key and propagates verified tenant/application metadata onto the subscription. API calls use the fixed HTTPS api.stripe.com endpoint, no redirects, bounded response size and a timeout. Browser redirects are accepted only for checkout.stripe.com or billing.stripe.com. The customer portal uses the customer id from the tenant's verified entitlement; a caller cannot choose another customer's account.

The adapter pins Stripe-Version: 2025-03-31.basil and reads subscription item current_period_end. Configure the webhook endpoint to that API version and subscription created/updated/deleted events. Endpoint: **POST /api/marketplace/billing/webhook**.

Webhooks validate raw body HMAC-SHA256, timestamp tolerance of five minutes, event mode, mapped price, quantity, tenant/app metadata and subscription period. Checkout return/completion does not grant access. Only verified subscription state updates the durable tenant entitlement. Duplicate event ids are acknowledged without reapplying; a changed body reusing an id is a conflict. Older events do not overwrite newer state, canceled subscriptions cannot revive, and cancellation for an older subscription cannot revoke a newer purchase. Expired/revoked entitlements deny application operations without deleting data.

Commerce entitlements and webhook replay records are outside logical tenant backup/restore; restoring business data cannot restore a revoked paid license. Operator trust and signing keys are also outside business backups.

No provider credentials are included. Local acceptance uses generated test signing keys and a fake HTTP provider. Real checkout, prices, taxes, payouts, card processing and customer email have not been activated by this code change. Operators configure those with their payment provider before enabling production commerce.

## Official protocol references

- Stripe Checkout creation: https://docs.stripe.com/api/checkout/sessions/create
- Subscription item periods: https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end
- Webhook verification and delivery: https://docs.stripe.com/events/manage-webhook-endpoints
- Stripe customer portal sessions: https://docs.stripe.com/api/customer_portal/sessions/create

## Verification coverage

Signing-tool tests exercise real RSA signatures, payload tampering and publisher identity. Engine tests cover trusted capabilities, release chains, schema compatibility, tenant authorization, missing installation, old-installer bypass, updates, rollback rejection and data preservation. Memory and PostgreSQL entitlement tests cover duplicate events, changed replay payloads, out-of-order events, terminal revocation and renewed subscriptions. Provider tests use a loopback HTTP fixture to verify fixed server prices, tenant metadata and idempotency without external payments.


### Browser acceptance fixture

The Chromium CI job runs **node e2e/provision-marketplace-fixture.mjs "$RUNNER_TEMP/ovf-marketplace"** before starting the API. Its three environment outputs configure the package directory, public publisher trust file and expected QA application id for the following steps. The fixture generates a fresh 2048-bit key in memory, writes only its public trust entry and signed package, then discards private key material. No Stripe configuration or external provider request is needed.

The complete-experience browser suite downloads the package, verifies its payload digest, installs its real native metadata, creates a document, disables access, and re-enables the app while asserting the original document survives. The suite fails if this provisioning step or runtime configuration is absent; it does not turn a missing package into a skipped acceptance case.

For a separate local QA process, save the fixture output to a private environment file and source it before starting both the API and browser tests. The API user must be able to read the generated package and trust files. Package configuration is captured during startup, so provisioning after the API has already started requires a restart of that disposable QA process.
