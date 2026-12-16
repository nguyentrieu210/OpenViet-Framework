#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
port="${GIS_FIXTURE_PORT:-4193}"
cd "$root/apps/web"
node --input-type=module -e "import {build} from 'vite'; await build({configFile:false,esbuild:{jsx:'automatic'},build:{outDir:'.verify-114',rollupOptions:{input:'e2e-fixture-114.html'}}});"
cd "$root"
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$root/apps/web/.verify-114" >/tmp/openviet-114-fixture.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
export GIS_FIXTURE_SERVER_PID="$server"
export GIS_FIXTURE_ORIGIN="http://127.0.0.1:$port"
for i in $(seq 1 15); do curl -fsS "$GIS_FIXTURE_ORIGIN/e2e-fixture-114.html" >/dev/null 2>&1 && break; sleep 0.4; done
node scripts/verify-local-first-114.mjs
