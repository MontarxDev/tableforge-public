#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export TF_CATALOG_ROOT="${TF_CATALOG_ROOT:-$ROOT/data/catalogs}"
export TF_THEME_ROOT="${TF_THEME_ROOT:-$ROOT/data/themes}"
export TF_DB_PATH="${TF_DB_PATH:-$ROOT/tableforge.db}"
export TF_PORT="${TF_PORT:-8787}"
pnpm install
pnpm dev
