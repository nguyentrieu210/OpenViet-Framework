#!/bin/sh
# Narrow checks for platform SPEC tasks 018-026. PostgreSQL cases need a disposable NOBYPASSRLS DATABASE_URL.
set -eu
spec=${1:-}
t() { nice -n 10 cargo test --locked "$@"; }
pg() {
  [ -n "${DATABASE_URL:-}" ] || { echo "SPEC $spec: DATABASE_URL is required for its PostgreSQL cases" >&2; exit 1; }
  t "$@" -- --ignored --test-threads=1
}
case "$spec" in
  018) t -p ovf-engine --test frappe_permissions; pg -p ovf-engine --test frappe_permissions ;;
  019) t -p ovf-plugins; t -p ovf-engine --test marketplace_packages ;;
  020) t -p ovf-server --bin ovf-server mcp ;;
  022) t -p ovf-engine --test app_plan_cli; pg -p ovf-engine --test postgres_rls immutable ;;
  023) t -p ovf-engine --test website_publication --test cms_views_print
       pg -p ovf-engine --test website_publication --test cms_views_print
       t -p ovf-server --lib website ;;
  024) t -p ovf-server --lib import_files; t -p ovf-engine --test data_experience ;;
  025) node --test packages/workbench/tests/large-transfer.test.mjs
       t -p ovf-engine --test large_data_operations; pg -p ovf-engine --test large_data_operations remove ;;
  026) t -p ovf-engine --test backup_archives; pg -p ovf-engine --test backup_archives rejects ;;
  *) echo "usage: $0 018|019|020|022|023|024|025|026" >&2; exit 2 ;;
esac
