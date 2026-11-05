#!/usr/bin/env sh
# Development mode: backend on http://localhost:8080, Vite on http://localhost:3000 (proxies /api).
# Opens the browser (set CADENCE_NO_BROWSER=1 to skip). Ctrl+C stops both.
set -eu
cd "$(dirname "$0")"
. ./tools/common.sh
require_tools

sh tools/ant.sh -quiet -f backend/build.xml dist
[ -d web/node_modules ] || (cd web && npm ci --no-audit --no-fund)

"$JAVA" -Djava.awt.headless=true -jar backend/build/dist/cadence-backend.jar --port 8080 --projects projects &
BACKEND=$!
trap 'kill $BACKEND 2>/dev/null || true' EXIT INT TERM
wait_for_backend 8080

cd web
if [ -n "${CADENCE_NO_BROWSER:-}" ]; then npx vite; else npx vite --open; fi
