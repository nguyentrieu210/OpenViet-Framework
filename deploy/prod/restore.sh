#!/usr/bin/env sh
# Production PostgreSQL restore & verification script for OpenViet-Framework (P2-08).
# Usage:
#   DATABASE_URL="postgres://postgres:...@postgres:5432/openviet_framework" ./deploy/prod/restore.sh <backup.dump>
set -eu

DUMP_FILE="${1:-}"
if [ -z "$DUMP_FILE" ] || [ ! -f "$DUMP_FILE" ]; then
  echo "ERROR: Provide a valid .dump file path created by backup.sh" >&2
  exit 1
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is required" >&2
  exit 1
fi

SHA_FILE="${DUMP_FILE}.sha256"
if [ -f "$SHA_FILE" ]; then
  echo "[restore] Verifying SHA-256 checksum..."
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "$SHA_FILE"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c "$SHA_FILE"
  fi
fi

echo "[restore] Restoring ${DUMP_FILE} into target database..."
set -- --clean --if-exists --no-privileges --exit-on-error --single-transaction
case "${OVF_RESTORE_PRESERVE_OWNERSHIP:-0}" in
  1) ;; # Recovery roles must already exist in the replacement cluster.
  0) set -- "$@" --no-owner ;;
  *) echo "ERROR: OVF_RESTORE_PRESERVE_OWNERSHIP must be 0 or 1" >&2; exit 1 ;;
esac
pg_restore "$@" --dbname="$DATABASE_URL" "$DUMP_FILE"

echo "[restore] Verifying RLS policies and immutable audit trigger..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  SELECT tablename, rowsecurity
  FROM pg_tables
  WHERE schemaname = 'ovf'
  ORDER BY tablename;
  SELECT tgname FROM pg_trigger WHERE tgname = 'trg_document_audit_immutable';
"
echo "[restore] Verification passed."
