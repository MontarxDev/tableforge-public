#!/usr/bin/env bash
# Stop Tableforge host + Vite + whisper + remote-play tunnel (leaves ollama serve running).
# Safe on a shared desktop: only processes whose working directory is inside THIS checkout are
# touched (other Node/tsx/vite projects on the machine are left alone), TERM first, KILL after 5 s.
set -uo pipefail
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"

mine() { # pids matching a pattern, running from inside $ROOT, never this script
  pgrep -f -- "$1" 2>/dev/null | while read -r p; do
    [ "$p" = "$$" ] || [ "$p" = "$PPID" ] && continue
    cwd="$(readlink "/proc/$p/cwd" 2>/dev/null)" || continue
    case "$cwd/" in "$ROOT"/*) echo "$p" ;; esac
  done
}

pids="$( { mine 'tsx src/index.ts'; mine 'vite --host 0.0.0.0 --port 5173'; mine 'vite/bin/vite.js --host 0.0.0.0'; mine 'scripts/stt-server.py'; mine 'cloudflared tunnel'; } | sort -u | tr '\n' ' ')"
if [ -n "${pids// /}" ]; then
  # shellcheck disable=SC2086
  kill $pids 2>/dev/null || true
  for _ in $(seq 1 10); do
    alive=""
    for p in $pids; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done
    [ -z "$alive" ] && break
    sleep 0.5
  done
  # shellcheck disable=SC2086
  [ -n "${alive:-}" ] && kill -9 $alive 2>/dev/null || true
fi

# Free the GPU for other work: unload Tableforge's own models (other apps' models stay loaded).
unloaded="$("$ROOT/scripts/ollama-unload-ours.sh" 2>/dev/null || true)"
echo "Stopped Tableforge host/UI/whisper/remote tunnel from $ROOT (ollama and other apps left running)."
[ -n "$unloaded" ] && echo "Unloaded from the GPU: $unloaded (start Tableforge again to reload)."
exit 0
