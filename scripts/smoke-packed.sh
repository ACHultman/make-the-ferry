#!/usr/bin/env bash
# Pack the project the way npm would publish it, install the tarball somewhere
# clean, and check the installed binary answers an MCP initialize over stdio.
# Offline: the server reads the recorded fixture.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cd "$root"
tarball="$(npm pack --silent --pack-destination "$work")"

cd "$work"
npm init -y >/dev/null
npm install --silent --no-audit --no-fund "./$tarball"

request='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}'
reply="$(printf '%s\n' "$request" | MAKE_THE_FERRY_FEED_PATH="$root/test/fixtures/feed-2026-11-26.zip" ./node_modules/.bin/make-the-ferry 2>/dev/null | head -n 1)"

echo "$reply"
echo "$reply" | grep -q '"name":"make-the-ferry"' || { echo "smoke test failed: no serverInfo in reply" >&2; exit 1; }
echo "ok: $tarball installs and starts"
