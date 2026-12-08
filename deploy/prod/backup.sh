#!/usr/bin/env sh
# Production PostgreSQL backup script for OpenViet-Framework (P2-08).
# Usage:
#   DATABASE_URL="postgres://postgres:...@postgres:5432/openviet_framework" ./deploy/prod/backup.sh [output_dir]
set -eu

OUT_DIR="${1:-./backups}"
RETENTION_DAYS="${OVF_BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is required (use an admin/backup role with read access to ovf schema)" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
DUMP_FILE="${OUT_DIR}/ovf-${TIMESTAMP}.dump"
SHA_FILE="${DUMP_FILE}.sha256"

echo "[backup] Dumping PostgreSQL database to ${DUMP_FILE}..."
pg_dump \
  --format=custom \
  --compress=6 \
  --no-owner \
  --no-privileges \
  --file="$DUMP_FILE" \
  "$DATABASE_URL"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$DUMP_FILE" > "$SHA_FILE"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$DUMP_FILE" > "$SHA_FILE"
fi

echo "[backup] Completed: ${DUMP_FILE}"
if [ -f "$SHA_FILE" ]; then
  cat "$SHA_FILE"
fi

if [ "$RETENTION_DAYS" -gt 0 ] 2>/dev/null; then
  find "$OUT_DIR" -type f \( -name 'ovf-*.dump' -o -name 'ovf-*.dump.sha256' \) -mtime +"$RETENTION_DAYS" -delete || true
fi
