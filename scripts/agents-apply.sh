#!/usr/bin/env bash
# Syncs agents/ with Managed Agents via the Anthropic CLI (docs/07, M4.2).
# Default is a dry run; pass --yes to apply (that flag is the human's approval).
set -euo pipefail
cd "$(dirname "$0")/.."
command -v ant >/dev/null || { echo "install the Anthropic CLI (ant) first"; exit 1; }
FILES=(agents/fixer/agent.md agents/verifier/agent.md agents/environments/fix-env.yaml)
if [[ "${1:-}" == "--yes" ]]; then
  ant apply --yes "${FILES[@]}"
else
  ant apply --dry-run -v "${FILES[@]}"
fi
