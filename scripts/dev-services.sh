#!/usr/bin/env bash
# Developer services (not a user-facing launcher): the Vite dev UI on :5173 and the tsx host on :8787,
# started with the exact env recorded in ~/.cache/tf-restart. Stop them before launching the Tableforge app.
#   scripts/dev-services.sh start|stop|status
set -euo pipefail
R="$HOME/.cache/tf-restart"; ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PNPM="$(command -v pnpm || ls "$HOME"/.local/share/mise/installs/node/*/bin/pnpm | head -1)"
case "${1:-status}" in
  start)
    systemctl --user reset-failed tableforge-host2 tableforge-vite2 2>/dev/null || true
    systemd-run --user --unit tableforge-host2 --working-directory="$ROOT" "$R/run.sh" "$R/host.env" "$PNPM" --filter @tableforge/host exec tsx src/index.ts
    systemd-run --user --unit tableforge-vite2 --working-directory="$ROOT" "$R/run.sh" "$R/vite.env" "$PNPM" --filter @tableforge/client exec vite --host 0.0.0.0 --port 5173 ;;
  stop) systemctl --user stop tableforge-host2 tableforge-vite2 2>/dev/null || true ;;
  status) systemctl --user is-active tableforge-host2 tableforge-vite2 || true ;;
esac
