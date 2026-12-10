#!/bin/sh
# Demo entry (docker compose, ADR-0033). INTENTIONALLY VULNERABLE app: never deploy it.
# Waits for the SDK token and config public key the API writes in DEMO_MODE, then starts the
# app with the SDK loaded exactly as users run it: node --import <sdk>/register.
set -eu
dir="${DEMO_DIR:-/demo}"
i=0
while [ ! -s "$dir/sdk-token" ]; do
  i=$((i + 1))
  if [ "$i" -gt 120 ]; then echo "no SDK token in $dir: is the API running with DEMO_MODE=true?" >&2; exit 1; fi
  sleep 1
done
PATCHBORN_TOKEN="$(cat "$dir/sdk-token")" # brand-check: allow (SDK env for the demo)
PATCHBORN_CONFIG_PUBLIC_KEY="$(cat "$dir/config-public-key")" # brand-check: allow (SDK env for the demo)
export PATCHBORN_TOKEN PATCHBORN_CONFIG_PUBLIC_KEY # brand-check: allow (SDK env for the demo)
exec node --import @patchborn/node/register --enable-source-maps dist/server.js
