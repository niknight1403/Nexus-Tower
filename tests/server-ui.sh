#!/usr/bin/env bash
set -euo pipefail
export NEXUS_SMITHY_ENABLED=1 NEXUS_SMITHY_PROJECT="$PWD" DATA_DIR="$(mktemp -d)"
node apps/api/src/server.ts &
pid=$!
trap 'kill "$pid" || true; wait "$pid" || true; rm -rf "$DATA_DIR"' EXIT
for i in {1..100}; do
  kill -0 "$pid"
  curl -fs http://127.0.0.1:4330/api/tower/capabilities && break
  sleep .5
done
node tests/ui.mjs
node tests/quickcheck-ui.mjs
node tests/studio.mjs
node tests/accept-studio.mjs
