#!/usr/bin/env bash
# Run only against disposable GitHub Actions containers and synthetic records.
set -euo pipefail

old_api=ghcr.io/nguyentrieu210/openviet-framework-api@sha256:27ebdd5d526682fadafc88ef9d85a434ec5f9f2df0876417e64d81ecff7ba86a
old_web=ghcr.io/nguyentrieu210/openviet-framework-web@sha256:ffdec8999c91dce7d712d2e18ea7526fcb86ffead4bc662f970846759140ed96
candidate_api=ovf-api:ci
candidate_web=ovf-web:ci
origin=http://127.0.0.1:18082
tenant=18a00000-0000-4000-8000-000000000001
other_tenant=18a00000-0000-4000-8000-000000000002
db_password="$(openssl rand -hex 32)"
app_password="$(openssl rand -hex 32)"
auth_secret="$(openssl rand -hex 32)"
for value in "$db_password" "$app_password" "$auth_secret"; do
  echo "::add-mask::$value"
done

cleanup() {
  local status=$?
  if ((status != 0)); then
    for container in ovf-upgrade-api ovf-upgrade-web ovf-upgrade-db; do
      docker logs "$container" 2>&1 || true
    done
  fi
  docker rm -fv ovf-upgrade-web ovf-upgrade-api ovf-upgrade-db >/dev/null 2>&1 || true
  docker volume rm ovf-upgrade-live-blobs ovf-upgrade-recovery-blobs >/dev/null 2>&1 || true
  docker network rm ovf-upgrade-net >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker pull "$old_api"
docker pull "$old_web"
docker network create ovf-upgrade-net
docker volume create ovf-upgrade-live-blobs
docker volume create ovf-upgrade-recovery-blobs
docker run -d --name ovf-upgrade-db --network ovf-upgrade-net --network-alias db \
  -e POSTGRES_DB=ovf_upgrade -e POSTGRES_PASSWORD="$db_password" -e POSTGRES_APP_PASSWORD="$app_password" \
  -v "$PWD/deploy/prod:/scripts:ro" \
  -v "$PWD/deploy/prod/init-rls-role.sh:/docker-entrypoint-initdb.d/010-rls-role.sh:ro" \
  postgres:17

pg_app() {
  docker exec -e PGPASSWORD="$app_password" ovf-upgrade-db \
    psql -h 127.0.0.1 -U ovf_app -d "$1" -v ON_ERROR_STOP=1 -Atc "$2"
}
for attempt in $(seq 1 45); do
  if pg_app ovf_upgrade 'SELECT 1' >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
test "$(pg_app ovf_upgrade "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user")" = f

start_pair() {
  local api="$1" web="$2" database="$3" blobs="$4"
  docker run -d --name ovf-upgrade-api --network ovf-upgrade-net --network-alias api \
    -e OVF_ENV=production -e OVF_ALLOW_HS256_IN_PROD=1 -e OVF_AUTH_SECRET="$auth_secret" \
    -e OVF_AUTO_MIGRATE=1 -e OVF_OUTBOX_WORKER=1 \
    -e DATABASE_URL="postgres://ovf_app:$app_password@db:5432/$database" \
    -v "$blobs:/var/lib/ovf/blobs" "$api"
  docker run -d --name ovf-upgrade-web --network ovf-upgrade-net -p 127.0.0.1:18082:80 \
    -e OVF_SITE_ADDRESS=:80 "$web"
  for attempt in $(seq 1 45); do
    if curl --max-time 2 -fsS "$origin/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done
  curl --max-time 5 -fsS "$origin/api/health" | jq -e '.status == "ok" and .mode == "production" and .storage_backend == "postgres" and .documents_enabled'
  curl --max-time 5 -fsS "$origin/" -o "$RUNNER_TEMP/ovf-upgrade-web.html"
  grep -q 'id="root"' "$RUNNER_TEMP/ovf-upgrade-web.html"
}
stop_pair() {
  docker stop ovf-upgrade-web ovf-upgrade-api >/dev/null
  docker rm ovf-upgrade-web ovf-upgrade-api >/dev/null
}
assert_database() {
  local database="$1" version="$2"
  test "$(pg_app "$database" 'SELECT max(version) FROM _sqlx_migrations WHERE success')" = "$version"
  test "$(pg_app "$database" "SELECT relforcerowsecurity AND pg_get_userbyid(relowner) = current_user FROM pg_class WHERE oid = 'ovf.document'::regclass")" = t
}
request() {
  curl --max-time 10 -fsS -H "Authorization: Bearer $token" "$@"
}
test_missing() {
  test "$(curl --max-time 5 -sS -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $1" "$2")" = 404
}
check_old_data() {
  request "$doc_url" | jq -e --arg id "$doc_id" '.id == $id and .data.subject == "Pre-upgrade fixture"'
  request "$doc_url/audit" | jq -e 'type == "array" and length > 0'
  request "$origin/api/attachments/$attachment_id/download" -o "$RUNNER_TEMP/ovf-recovered-fixture.txt"
  cmp "$RUNNER_TEMP/ovf-original-fixture.txt" "$RUNNER_TEMP/ovf-recovered-fixture.txt"
  test_missing "$other_token" "$doc_url"
}

start_pair "$old_api" "$old_web" ovf_upgrade ovf-upgrade-live-blobs
assert_database ovf_upgrade 9
token="$(docker exec ovf-upgrade-api ovf-cli mint-token "$tenant" upgrade_admin admin 1200)"
other_token="$(docker exec ovf-upgrade-api ovf-cli mint-token "$other_tenant" upgrade_other admin 1200)"
echo "::add-mask::$token"
echo "::add-mask::$other_token"
doc_id="$(request "$origin/api/docs/demo/Task" -H 'Content-Type: application/json' \
  --data '{"data":{"subject":"Pre-upgrade fixture"}}' | jq -er .id)"
doc_url="$origin/api/docs/demo/Task/$doc_id"
printf 'Synthetic v1.2.1 attachment.\n' > "$RUNNER_TEMP/ovf-original-fixture.txt"
attachment_id="$(request "$doc_url/attachments" -H 'Content-Type: text/plain' -H 'x-filename: upgrade-fixture.txt' \
  --data-binary "@$RUNNER_TEMP/ovf-original-fixture.txt" | jq -er .id)"
check_old_data

stop_pair
docker exec -e DATABASE_URL="postgres://postgres:$db_password@127.0.0.1:5432/ovf_upgrade" \
  ovf-upgrade-db sh /scripts/backup.sh /tmp/ovf-upgrade-backup
docker run --rm --user 0 --entrypoint sh \
  -v ovf-upgrade-live-blobs:/source:ro -v ovf-upgrade-recovery-blobs:/recovery "$old_api" \
  -c 'cp -a /source/. /recovery/'
dump="$(docker exec ovf-upgrade-db sh -c 'find /tmp/ovf-upgrade-backup -name "*.dump" -print')"
test -n "$dump"

start_pair "$candidate_api" "$candidate_web" ovf_upgrade ovf-upgrade-live-blobs
assert_database ovf_upgrade 24
check_old_data
new_doc_id="$(request "$origin/api/docs/demo/Task" -H 'Content-Type: application/json' \
  --data '{"data":{"subject":"Post-upgrade fixture"}}' | jq -er .id)"
test "$new_doc_id" != "$doc_id"

uat_tenant=18a00000-0000-4000-8000-000000000003
OVF_TENANT_A_TOKEN="$(docker exec ovf-upgrade-api ovf-cli mint-token "$uat_tenant" uat_admin admin 600)"
OVF_TENANT_B_TOKEN="$(docker exec ovf-upgrade-api ovf-cli mint-token "$other_tenant" uat_other_admin admin 600)"
OVF_VIEWER_TOKEN="$(docker exec ovf-upgrade-api ovf-cli mint-token "$uat_tenant" uat_viewer viewer 600)"
for uat_token in "$OVF_TENANT_A_TOKEN" "$OVF_TENANT_B_TOKEN" "$OVF_VIEWER_TOKEN"; do
  echo "::add-mask::$uat_token"
done
export OVF_TENANT_A_TOKEN OVF_TENANT_B_TOKEN OVF_VIEWER_TOKEN
OVF_STAGING_URL="$origin" node scripts/staging-uat.mjs
stop_pair

docker exec -e PGPASSWORD="$db_password" ovf-upgrade-db \
  psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE ovf_recovery'
docker exec -e PGPASSWORD="$db_password" ovf-upgrade-db \
  psql -h 127.0.0.1 -U postgres -d ovf_recovery -v ON_ERROR_STOP=1 \
  -c 'GRANT CREATE ON DATABASE ovf_recovery TO ovf_app' \
  -c 'GRANT USAGE, CREATE ON SCHEMA public TO ovf_app'
docker exec -e DATABASE_URL="postgres://postgres:$db_password@127.0.0.1:5432/ovf_recovery" \
  -e OVF_RESTORE_PRESERVE_OWNERSHIP=1 ovf-upgrade-db sh /scripts/restore.sh "$dump"
start_pair "$old_api" "$old_web" ovf_recovery ovf-upgrade-recovery-blobs
assert_database ovf_recovery 9
check_old_data
test_missing "$token" "$origin/api/docs/demo/Task/$new_doc_id"

printf '%s\n' \
  'v1.2.1 PostgreSQL 17 upgrade and rollback passed.' \
  'Migration 0009 -> 0024 retained document, audit, attachment bytes and cross-tenant isolation.' \
  'Preupgrade PostgreSQL dump and separate blob copy restored to v1.2.1 with the non-bypass app role.' \
  | tee -a "$GITHUB_STEP_SUMMARY"
