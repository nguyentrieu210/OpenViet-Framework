# P0 development runtime

Native dependencies: SQLx/PostgreSQL, rust_decimal, Cedar Policy, GoRules ZEN, optional Temporal Rust SDK. All rule and actor values are synthetic; the approval threshold is a demonstration, not a real business policy.

## Local use (isolated database)
Start the development PostgreSQL and Temporal services using deploy/dev/compose.yaml, providing POSTGRES_ADMIN_PASSWORD in the shell. In the dedicated database create a non-superuser NOBYPASSRLS login with a locally generated password and grant it CREATE on the openvieterp database (development migration owner). Set DATABASE_URL to that role, not postgres. No real secrets belong in Git. Production needs separate migration/operation roles and append-only audit grants.

Set ERP_P0_DEMO=1 for local CLI use only. Run:
```sh
cargo run -p ov-erp-enterprise --bin demo -- migrate
cargo run -p ov-erp-enterprise --bin demo -- submit 11111111-1111-4111-8111-111111111111 22222222-2222-4222-8222-222222222222 10000000
cargo run -p ov-erp-enterprise --features temporal --bin erp-p0-workflow -- worker
cargo run -p ov-erp-enterprise --features temporal --bin erp-p0-workflow -- dispatch 11111111-1111-4111-8111-111111111111
cargo run -p ov-erp-enterprise --bin demo -- approve 11111111-1111-4111-8111-111111111111 22222222-2222-4222-8222-222222222222 1 director
```
Worker and dispatch run in separate terminals. The worker observes the final state at the next durable timer. Dispatch is a one-shot drain, not a production scheduler. Never expose demo identities to HTTP. The existing Axum server still exposes metadata only. Do not point this demonstration at an existing production database.

References: https://docs.cedarpolicy.com/auth/authorization.html ; https://gorules.io/open-source/rust-rules-engine ; https://docs.temporal.io/develop/rust/workers/worker-process ; https://docs.temporal.io/develop/rust/workflows/basics .
