#!/usr/bin/env bash
# Verification for SPEC 003-009 tasks: runs the checks that match the files staged through
# `node scripts/spec-gate.mjs verify` (OV_SPEC_FILES). Live PostgreSQL tests need DATABASE_URL
# for a NOSUPERUSER NOBYPASSRLS role. Playwright specs need OVF_E2E_BASE_URL and the tokens of a
# Workbench stack started as in .github/workflows/ci.yml.
set -euo pipefail
cd "$(dirname "$0")/.."
files=$(node -e 'for (const f of JSON.parse(process.env.OV_SPEC_FILES || "[]")) console.log(f)')
[ -n "$files" ] || { echo "OV_SPEC_FILES is empty: run through node scripts/spec-gate.mjs verify" >&2; exit 2; }
ran=0
pick() { grep -E "$1" <<<"$files" || true; }
run() { ran=1; echo "+ $*"; nice -n 10 "$@"; }
[ -z "$(pick '^crates/framework/')" ] || run cargo test -p ovf-core
engine=()
[ -z "$(pick '^crates/engine/(src|migrations)/')" ] || engine+=(--lib)
for t in $(pick '^crates/engine/tests/[^/]+\.rs$'); do engine+=(--test "$(basename "$t" .rs)"); done
[ ${#engine[@]} -eq 0 ] || run cargo test -p ovf-engine "${engine[@]}" -- --include-ignored --test-threads=1
[ -z "$(pick '^crates/server/')" ] || run cargo test -p ovf-server
# Test files that a staged CI workflow starts to run are checked here as well.
units=$(pick '\.test\.mjs$'; [ -z "$(pick '^\.github/workflows/')" ] ||
  git diff --cached -U0 -- .github/workflows | grep '^+' | grep -oE '[A-Za-z0-9_./-]+\.test\.mjs' || true)
[ -z "$units" ] || run node --test $(sort -u <<<"$units")
specs=$(pick '^e2e/.*\.spec\.mjs$')
if [ -n "$specs" ]; then
  : "${OVF_E2E_BASE_URL:?start the Workbench stack as in .github/workflows/ci.yml and export OVF_E2E_BASE_URL and its tokens}"
  run playwright test --config=e2e/playwright.config.mjs --retries=0 $specs
fi
[ "$ran" = 1 ] || { printf 'No check matches the staged files:\n%s\n' "$files" >&2; exit 1; }
