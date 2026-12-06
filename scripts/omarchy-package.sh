#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
echo "Tableforge package helper for Omarchy"
echo "1) pnpm install && pnpm test"
echo "2) ./scripts/omarchy-setup.sh"
echo "3) systemd user units suggested in docs (voice layout memo)"
echo "Root: $ROOT"
