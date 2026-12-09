# Local development guide

## 1. Metadata-only mode (zero infrastructure)

Runs `ovf-server` with bundled `examples/demo-app/app.json` + all `<dir>/app.json` manifests inside `modules/` (override directory with `OVF_MODULES_DIR`). Document write APIs fail closed (`503`).

```sh
cargo run -p ovf-server
corepack pnpm install
corepack pnpm dev
```

## 2. Ephemeral dev mode (JWT + Cedar + Workflow + Outbox in memory)

Set a local >= 32-byte signing secret outside Git, enable ephemeral memory storage, and mint a signed JWT via `ovf-cli`:

```sh
# Generate a local secret (>= 32 bytes) in your shell — never commit secrets.
export OVF_AUTH_SECRET="replace-with-a-local-random-32-byte-secret"
export OVF_DEV_MEMORY_STORE=1

cargo run -p ovf-engine --bin ovf-cli -- mint-token \
  11111111-1111-4111-8111-111111111111 alice admin

cargo run -p ovf-server
```

Open `/login` and use the development-token form to validate the minted Bearer JWT. This form is available only when the API reports explicit development mode with HS256 authentication. The verified session leads to the application launcher before the Workbench.

## 3. PostgreSQL 17 with Row-Level Security

Start the isolated local stack (PostgreSQL `127.0.0.1:55432`, Valkey `127.0.0.1:56379`):

```sh
POSTGRES_ADMIN_PASSWORD="<local-password>" docker compose -f deploy/dev/compose.yaml up -d
```

Create a non-superuser `NOBYPASSRLS` login role (`PgDocumentStore::connect` rejects superusers and `BYPASSRLS` roles):

```sql
CREATE ROLE ovf_app LOGIN PASSWORD '<local-app-password>' NOSUPERUSER NOBYPASSRLS;
GRANT CREATE ON DATABASE openviet_framework TO ovf_app;
GRANT USAGE, CREATE ON SCHEMA public TO ovf_app;
```

Run migrations and start the server:

```sh
export DATABASE_URL="postgres://ovf_app:<local-app-password>@127.0.0.1:55432/openviet_framework"
export OVF_AUTH_SECRET="replace-with-a-local-random-32-byte-secret"

cargo run -p ovf-engine --bin ovf-cli -- migrate
cargo test -p ovf-engine --test postgres_rls -- --ignored
cargo run -p ovf-server
```

## 4. Production OIDC (Rauthy RS256 JWKS)

Set the OIDC provider JWKS URL, issuer, and audience to enable asymmetric RS256 verification instead of HS256 dev tokens:

```sh
export OVF_OIDC_JWKS_URL="https://auth.example.com/auth/v1/oidc/certs"
export OVF_OIDC_ISSUER="https://auth.example.com/auth/v1/"
export OVF_OIDC_AUDIENCE="ovf-api"
export DATABASE_URL="postgres://ovf_app:<password>@127.0.0.1:55432/openviet_framework"

cargo run -p ovf-server
```


For browser login, signup, recovery and account pages, also configure the public OIDC client endpoints described in [Identity and application entry](identity.md). JWKS settings alone enable API verification but do not configure a browser sign-in flow.


## 5. Test prerequisites and integrated acceptance

The server renders PDF natively in Rust. Its Unicode regression additionally requires the independent Poppler **pdftotext** command in the test environment. On Debian/Ubuntu, install **poppler-utils** before running the full Rust workspace tests. A missing tool fails that test explicitly; it is not silently skipped. CI installs this test dependency. It is not required in the deployed API image.

For full PostgreSQL acceptance, use a disposable NOSUPERUSER NOBYPASSRLS database and run the ignored integration cases sequentially. The memory store is useful for functional development but does not certify RLS, durable resume or large-volume behavior. Enable **OVF_OUTBOX_WORKER=1** when testing scheduled jobs, background data operations and archives.

Before starting the API for Marketplace browser tests, run **node e2e/provision-marketplace-fixture.mjs /tmp/ovf-marketplace-qa** and load its three environment values into the API/test processes. The generated private key is kept in memory only. See [signed Marketplace](signed-marketplace.md), [release verification commands](release-v1.3.0.md) and the [handoff checklist](release-readiness.md) for matching API/web, fixtures and provider-activation boundaries.
