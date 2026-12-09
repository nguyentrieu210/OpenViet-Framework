# Production deployment guide

This repository ships multi-stage container builds (`Dockerfile`, `Dockerfile.web`) and a complete production Docker Compose stack (`deploy/prod/compose.yaml`) combining:

- **PostgreSQL 17** with automatic `NOSUPERUSER NOBYPASSRLS` application role provisioning (`deploy/prod/init-rls-role.sh`)
- **MinIO** S3-compatible object storage (`ovf-blobs` bucket, signed with AWS SigV4; swap `OVF_S3_ENDPOINT` for AWS S3 or Cloudflare R2 in cloud deployments)
- **Valkey 8** cache
- **`ovf-server`** running as non-root `ovf` (`UID 10001`) with `OVF_AUTO_MIGRATE=1`, `OVF_OUTBOX_WORKER=1`, and graceful `SIGTERM` shutdown
- **Caddy 2** serving the compiled React Workbench SPA, reverse-proxying `/api/*` + SSE `/api/events`, and preserving the optional same-origin `/auth/v1/*` identity API with method-specific custom callback/recovery document routes
- **Optional Rauthy OIDC** (`--profile oidc`) for production RS256 JWKS authentication

## 1. Configure secrets

```sh
cp deploy/prod/.env.example deploy/prod/.env
# Edit deploy/prod/.env and generate unique random passwords/secrets (never commit .env)
```

## 2. Launch stack

```sh
docker compose --env-file deploy/prod/.env -f deploy/prod/compose.yaml up -d --build
```

Verify health:

```sh
curl -fsS http://127.0.0.1:8088/api/health
```

## 3. Mint an initial dev/staging token (when using HS256 staging mode)

```sh
docker compose --env-file deploy/prod/.env -f deploy/prod/compose.yaml exec api \
  ovf-cli mint-token 11111111-1111-4111-8111-111111111111 admin admin
```

For production deployments, remove `OVF_AUTH_SECRET` and configure `OVF_OIDC_JWKS_URL`, `OVF_OIDC_ISSUER`, and `OVF_OIDC_AUDIENCE` pointing to your Rauthy / OIDC identity provider.

## 4. Prebuilt GHCR images

Tagged releases (`v*`) publish multi-stage images to GitHub Container Registry:

- `ghcr.io/nguyentrieu210/openviet-framework-api:<tag>`
- `ghcr.io/nguyentrieu210/openviet-framework-web:<tag>`

Pushes to `main` also publish `sha-<full-commit-SHA>` tags for both images, after both local builds and the API/Web smoke tests succeed. These pushes reuse the exact tested images and do not update `latest`. Pull requests and manual workflow dispatches build and smoke-test only; they never publish images, including a manual dispatch at a release tag.

The Docker workflow summary records immutable `repository@sha256:...` references. Pin both API and Web deployments to those digests and verify their `org.opencontainers.image.revision` and `org.opencontainers.image.source` labels against the approved commit and repository. Main image publication does not deploy a running environment.


## 5. Browser identity and self-service

API token verification and browser login are configured separately. In addition to JWKS, issuer and audience, set the browser client ID, authorization URL and token URL in the API environment. The production Compose files pass these variables through. Optional registration, recovery, account and logout capabilities use explicit provider-owned URLs. The custom same-origin OpenViet identity UI is separately enabled by the three `OVF_RAUTHY_*` adapter settings and a reachable `OVF_RAUTHY_UPSTREAM` for Caddy; leave the adapter settings empty for generic hosted OIDC.

Follow [Identity and application entry](identity.md) for exact variables, Rauthy RS256 and tenant-claim mapping, the fixed `/auth/callback` redirect, SMTP, Google federation, pending-access behavior and session limitations. The existing optional Rauthy profile does not configure a complete production identity service by itself. No production provider settings or user credentials are changed by building the frontend.
