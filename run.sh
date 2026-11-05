#!/usr/bin/env sh
# Run mode: builds the web UI and serves it from the Java backend on http://localhost:8080.
set -eu
cd "$(dirname "$0")"
. ./tools/common.sh
require_tools

(cd web && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npm run build)
sh tools/ant.sh -quiet -f backend/build.xml dist

"$JAVA" -Djava.awt.headless=true -jar backend/build/dist/cadence-backend.jar \
  --port 8080 --projects projects --static web/dist &
BACKEND=$!
trap 'kill $BACKEND 2>/dev/null || true' EXIT INT TERM
wait_for_backend 8080
open_browser http://localhost:8080
echo "Cadence Plan en http://localhost:8080 — Ctrl+C para salir"
wait $BACKEND
