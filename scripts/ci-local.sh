#!/usr/bin/env bash
# Runs the same steps as .github/workflows/ci.yml locally (M0.3 "pending remote").
# Usage: pnpm ci:local            (all jobs; integration/e2e need Docker)
#        SKIP_DOCKER=1 pnpm ci:local
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }

step "install (frozen lockfile)"
pnpm install --frozen-lockfile
step "lint"
pnpm lint
step "build"
pnpm build
step "typecheck"
pnpm typecheck
step "unit"
pnpm test
if [[ "${SKIP_DOCKER:-}" != "1" ]]; then
  step "integration (docker)"
  pnpm test:integration
  step "e2e (docker)"
  pnpm test:e2e
fi
step "all CI steps passed"
