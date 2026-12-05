#!/usr/bin/env bash
# Start/stop throwaway Tableforge test instances by exact PID (user rule).
# On Omarchy only the :8787 host and :5173 Vite stay running; tests never use those ports
# and never kill by name (no pkill/killall).
#
#   scripts/test-instance.sh start <name> <port> [-- command...]   default command: pnpm --filter @tableforge/host start
#   scripts/test-instance.sh stop  <name>
#   scripts/test-instance.sh list
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
PROTECTED_PORTS="8787 5173"
mkdir -p "$RUN"

die() { echo "test-instance: $*" >&2; exit 1; }
valid_name() { [[ "$1" =~ ^[A-Za-z0-9._-]+$ ]] || die "bad name '$1'"; }

cmd="${1:-}"; shift || true
case "$cmd" in
  start)
    name="${1:-}"; port="${2:-}"; [ -n "$name" ] && [ -n "$port" ] || die "usage: start <name> <port> [-- cmd...]"
    valid_name "$name"; shift 2
    [[ "$port" =~ ^[0-9]+$ ]] || die "port must be a number"
    for p in $PROTECTED_PORTS; do [ "$port" = "$p" ] && die "port $port is reserved for the long-running Omarchy instance"; done
    pidf="$RUN/$name.pid"
    if [ -f "$pidf" ] && kill -0 "$(cat "$pidf")" 2>/dev/null; then die "'$name' already running (PID $(cat "$pidf"))"; fi
    [ "${1:-}" = "--" ] && shift
    if [ "$#" -eq 0 ]; then set -- pnpm --filter @tableforge/host start; fi
    TF_PORT="$port" PORT="$port" TF_DB_PATH="${TF_DB_PATH:-$RUN/$name.db}" nohup "$@" >"$RUN/$name.log" 2>&1 &
    echo $! >"$pidf"
    echo "started '$name' PID $! on :$port (log $RUN/$name.log)"
    ;;
  stop)
    name="${1:-}"; [ -n "$name" ] || die "usage: stop <name>"; valid_name "$name"
    pidf="$RUN/$name.pid"; [ -f "$pidf" ] || die "no PID file for '$name'"
    pid="$(cat "$pidf")"; [[ "$pid" =~ ^[0-9]+$ ]] || die "corrupt PID file"
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid"
      for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
      kill -0 "$pid" 2>/dev/null && kill -9 "$pid"
      echo "stopped '$name' (PID $pid)"
    else
      echo "'$name' (PID $pid) was not running"
    fi
    rm -f "$pidf"
    ;;
  list)
    shopt -s nullglob
    for f in "$RUN"/*.pid; do n="$(basename "$f" .pid)"; p="$(cat "$f")"; s=dead; kill -0 "$p" 2>/dev/null && s=running; echo "$n PID $p $s"; done
    ;;
  *) die "usage: start|stop|list" ;;
esac
