#!/usr/bin/env bash
# Upgrade Tableforge safely: back up (DB + uploads) → pull → install → restart if it was running.
# The host also takes a "pre-upgrade" backup by itself on the first start of a new version.
set -euo pipefail
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
cd "$ROOT"
export TF_DB_PATH="${TF_DB_PATH:-$ROOT/tableforge.db}"
was_up=0
curl -sf "http://127.0.0.1:${TF_PORT:-8787}/api/health" >/dev/null 2>&1 && was_up=1
if [ -f "$TF_DB_PATH" ]; then
  echo "Backing up before the upgrade…"
  (cd packages/host && pnpm exec tsx src/cli/backup.ts create)
fi
git pull --ff-only
pnpm install --frozen-lockfile
if [ "$was_up" = 1 ]; then
  "$ROOT/scripts/omarchy-stop.sh"
  "$ROOT/scripts/omarchy-start.sh"
fi
echo "Upgraded to $(git rev-parse --short HEAD)."
