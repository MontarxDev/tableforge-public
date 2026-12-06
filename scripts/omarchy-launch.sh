#!/usr/bin/env bash
# One-click Tableforge for the desktop launcher (Omarchy/Hyprland, any XDG desktop):
#   omarchy-launch.sh          start everything (if needed), then open the table in the browser
#   omarchy-launch.sh --stop   stop host/UI/voices
# Logs: ${XDG_STATE_HOME:-~/.local/state}/tableforge/launch.log
set -uo pipefail
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/tableforge"
mkdir -p "$STATE" "$HOME/src"
LOG="$STATE/launch.log"
URL="${TF_UI_URL:-http://127.0.0.1:5173}"
ICON="$ROOT/packaging/omarchy/tableforge-256.png"

note() { # desktop notification when available, always the log
  echo "[$(date '+%F %T')] $*" >>"$LOG"
  command -v notify-send >/dev/null 2>&1 && notify-send -a Tableforge -i "$ICON" "Tableforge" "$*" 2>/dev/null || true
}

open_ui() {
  if command -v omarchy-launch-webapp >/dev/null 2>&1; then
    setsid omarchy-launch-webapp "$URL" >/dev/null 2>&1 &   # app-style window on Omarchy
  elif command -v xdg-open >/dev/null 2>&1; then
    setsid xdg-open "$URL" >/dev/null 2>&1 &
  else
    note "Open $URL in your browser"
  fi
}

if [ "${1:-}" = "--stop" ]; then
  if systemctl --user is-active --quiet tableforge.service 2>/dev/null; then
    systemctl --user stop tableforge.service
  else
    "$ROOT/scripts/omarchy-stop.sh" >>"$LOG" 2>&1
  fi
  note "Stopped. Your campaigns are saved."
  exit 0
fi

if curl -sf "$URL/" >/dev/null 2>&1 && curl -sf "http://127.0.0.1:${TF_PORT:-8787}/api/health" >/dev/null 2>&1; then
  open_ui
  exit 0
fi

note "Lighting the candles… (starting the table)"
if systemctl --user cat tableforge.service >/dev/null 2>&1; then
  systemctl --user start tableforge.service >>"$LOG" 2>&1
else
  "$ROOT/scripts/omarchy-start.sh" >>"$LOG" 2>&1
fi

for _ in $(seq 1 120); do
  curl -sf "$URL/" >/dev/null 2>&1 && break
  sleep 0.5
done
if curl -sf "$URL/" >/dev/null 2>&1; then
  open_ui
  note "The table is ready."
else
  note "Tableforge didn't start. See $LOG"
  exit 1
fi
