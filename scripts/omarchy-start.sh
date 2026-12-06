#!/usr/bin/env bash
# Start Ollama (if needed), Tableforge host, and Vite client on Omarchy.
set -euo pipefail
export PATH="${HOME}/.local/share/mise/installs/node/22.23.3/bin:${HOME}/.local/bin:${PATH}"
# pnpm may only live in another mise Node install (the mise shim errors without a global default).
if ! pnpm -v >/dev/null 2>&1; then
  for d in "${HOME}"/.local/share/mise/installs/node/*/bin; do
    if [ -x "$d/pnpm" ]; then export PATH="${PATH}:$d"; break; fi
  done
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export TF_CATALOG_ROOT="${TF_CATALOG_ROOT:-$ROOT/data/catalogs}"
export TF_DB_PATH="${TF_DB_PATH:-$ROOT/tableforge.db}"
export TF_PORT="${TF_PORT:-8787}"

# Local-only: the DM is Ollama on this PC. Cloud keys never reach the host.
unset TF_LLM_API_KEY DREAMCATCHER_GROK_API_KEY XAI_API_KEY TF_XAI_API_KEY 2>/dev/null || true
# Local-first: the DM is Ollama on this PC (no cloud keys), rules search embeds with nomic-embed-text.
export TF_LLM_BASE_URL="${TF_LLM_BASE_URL:-http://127.0.0.1:11434/v1}"
export TF_LLM_MODEL="${TF_LLM_MODEL:-gemma4:12b}"
export TF_LLM_MODEL_SMART_FALLBACK="${TF_LLM_MODEL_SMART_FALLBACK:-gemma4:12b}"
export TF_EMBED_BASE_URL="${TF_EMBED_BASE_URL:-http://127.0.0.1:11434}"
export TF_EMBED_MODEL="${TF_EMBED_MODEL:-nomic-embed-text}"

# Voices: Piper (venv install from docs/omarchy-runbook.md) + faster-whisper shim on loopback.
TF_SHARE="${HOME}/.local/share/tableforge"
if [ -z "${TF_PIPER_BIN:-}" ] && [ -x "$TF_SHARE/piper-venv/bin/piper" ]; then export TF_PIPER_BIN="$TF_SHARE/piper-venv/bin/piper"; fi
export TF_PIPER_VOICES_DIR="${TF_PIPER_VOICES_DIR:-$TF_SHARE/piper-voices}"
export TF_TTS_PROVIDER="${TF_TTS_PROVIDER:-auto}"
export TF_STT_PROVIDER="${TF_STT_PROVIDER:-auto}"
export TF_WHISPER_URL="${TF_WHISPER_URL:-http://127.0.0.1:8178}"
WHISPER_MODEL="${TF_WHISPER_MODEL:-base.en}"

# Read only when `ollama serve` starts. Flash attention, q8_0 KV, and 32768 context stay off
# until the GPU checks in docs/omarchy-runbook.md pass — this script does not set them.
export OLLAMA_CONTEXT_LENGTH="${OLLAMA_CONTEXT_LENGTH:-16384}"
export OLLAMA_NUM_PARALLEL="${OLLAMA_NUM_PARALLEL:-1}"
export OLLAMA_MAX_LOADED_MODELS="${OLLAMA_MAX_LOADED_MODELS:-2}"
export OLLAMA_KEEP_ALIVE="${OLLAMA_KEEP_ALIVE:--1}"
export TF_NUM_CTX="${TF_NUM_CTX:-16384}"
export TF_OLLAMA_KEEP_ALIVE="${TF_OLLAMA_KEEP_ALIVE:--1}"
# Ollama runtime settings written by the app (round 8); the host restarts the Ollama in TF_OLLAMA_PIDFILE to apply them.
export TF_OLLAMA_SETTINGS="${TF_OLLAMA_SETTINGS:-$TF_SHARE/ollama-settings.json}"
export TF_OLLAMA_PIDFILE="${TF_OLLAMA_PIDFILE:-$TF_SHARE/ollama.pid}"
export TF_OLLAMA_LOG="${TF_OLLAMA_LOG:-$HOME/ollama-serve.log}"
export TF_OLLAMA_BIN="${TF_OLLAMA_BIN:-$(command -v ollama 2>/dev/null || true)}"
tf_flash_setting() { sed -n 's/.*"flashAttention"[[:space:]]*:[[:space:]]*"\(auto\|on\|off\)".*/\1/p' "$TF_OLLAMA_SETTINGS" 2>/dev/null | head -n1; }
OLLAMA_SERVER_VARS=(
  OLLAMA_CONTEXT_LENGTH
  OLLAMA_NUM_PARALLEL
  OLLAMA_MAX_LOADED_MODELS
  OLLAMA_KEEP_ALIVE
)
warn_ollama_server_env() {
  local pid="$1" missing="" name
  [ -n "$pid" ] || return 0
  for name in "${OLLAMA_SERVER_VARS[@]}"; do
    if ! tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | grep -q "^${name}="; then
      missing="${missing}${missing:+ }${name}"
    fi
  done
  if [ -n "$missing" ]; then
    echo "Note: ollama serve (pid $pid) is running without: $missing"
    echo "      Those settings apply only when ollama serve starts (context 16384, one parallel slot, two loaded models, keep-alive -1)."
    echo "      Restart it: kill $pid; ./scripts/omarchy-start.sh   (that exact PID only)"
  fi
}
if ! curl -sf http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  echo "Starting ollama serve (context ${OLLAMA_CONTEXT_LENGTH})…"
  # Flash attention is the app setting (AI settings); "auto" leaves it to Ollama.
  case "$(tf_flash_setting)" in
    on) export OLLAMA_FLASH_ATTENTION=1 ;;
    off) export OLLAMA_FLASH_ATTENTION=0 ;;
    *) unset OLLAMA_FLASH_ATTENTION ;;
  esac
  nohup ollama serve >"${HOME}/ollama-serve.log" 2>&1 &
  echo $! > "$TF_OLLAMA_PIDFILE"
  for i in $(seq 1 30); do
    curl -sf http://127.0.0.1:11434/api/tags >/dev/null 2>&1 && break
    sleep 0.5
  done
else
  warn_ollama_server_env "$(pgrep -x ollama -a 2>/dev/null | awk '/ serve/{print $1; exit}')"
fi

# The table DM is Smart-only (no Fast preset).
# Choose Smart only after ollama is up; a check before serve would miss tableforge-dm and silently use stock gemma4:12b.
if [ -z "${TF_LLM_MODEL_SMART:-}" ]; then
  if curl -fsS --max-time 3 "http://127.0.0.1:11434/api/tags" 2>/dev/null | grep -q '"tableforge-dm:latest"'; then
    export TF_LLM_MODEL_SMART="tableforge-dm"
  else
    export TF_LLM_MODEL_SMART="gemma4:12b"
  fi
fi
# A preset model that isn't pulled falls back to TF_LLM_MODEL turn by turn; say so up front.
tags="$(curl -sf http://127.0.0.1:11434/api/tags 2>/dev/null || true)"
HAS_MODEL="$ROOT/scripts/ollama-has-model.sh"
for m in "$TF_LLM_MODEL_SMART" "$TF_LLM_MODEL"; do
  if [ -n "$tags" ] && ! "$HAS_MODEL" "$tags" "$m"; then echo "Note: model $m is not pulled (ollama pull $m)."; fi
done
echo "Smart DM: $TF_LLM_MODEL_SMART (fallback $TF_LLM_MODEL_SMART_FALLBACK)"

# Load the DM and leave it resident. keep_alive -1 is a JSON number (the string "-1" is not a duration).
if [ -n "$tags" ] && "$HAS_MODEL" "$tags" "$TF_LLM_MODEL_SMART"; then
  echo "Warming ${TF_LLM_MODEL_SMART} (keep_alive -1)…"
  curl -sf --max-time 180 -H 'content-type: application/json' http://127.0.0.1:11434/api/generate \
    -d "{\"model\":\"${TF_LLM_MODEL_SMART}\",\"keep_alive\":-1,\"prompt\":\"\"}" >/dev/null \
    || echo "Note: could not warm ${TF_LLM_MODEL_SMART}."
fi
# Embedder on CPU (num_gpu 0). Same keep_alive so a rules lookup does not pay a cold load.
if [ -n "$tags" ] && "$HAS_MODEL" "$tags" "$TF_EMBED_MODEL"; then
  echo "Pinning ${TF_EMBED_MODEL} to CPU (num_gpu 0, keep_alive -1)…"
  curl -sf --max-time 120 -H 'content-type: application/json' http://127.0.0.1:11434/api/embed \
    -d "{\"model\":\"${TF_EMBED_MODEL}\",\"keep_alive\":-1,\"input\":\"ready\",\"options\":{\"num_gpu\":0}}" >/dev/null \
    || echo "Note: could not pin ${TF_EMBED_MODEL} to CPU."
fi

if [ -x "$TF_SHARE/whisper-venv/bin/python" ]; then
  if curl -s -o /dev/null "${TF_WHISPER_URL}/" 2>/dev/null; then
    echo "Whisper already up on ${TF_WHISPER_URL}"
  else
    echo "Starting faster-whisper (${WHISPER_MODEL}) on 127.0.0.1:8178 (CPU, offline cache, no HF telemetry)…"
    whisper_threads=()
    if [ -n "${TF_WHISPER_CPU_THREADS:-}" ]; then whisper_threads=(--cpu-threads "$TF_WHISPER_CPU_THREADS"); fi
    setsid nohup env HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 DO_NOT_TRACK=1 \
      "$TF_SHARE/whisper-venv/bin/python" "$ROOT/scripts/stt-server.py" --model "$WHISPER_MODEL" --host 127.0.0.1 --port 8178 \
      --device cpu --compute-type int8 "${whisper_threads[@]}" \
      >"${HOME}/src/tableforge-whisper.log" 2>&1 < /dev/null &
    for i in $(seq 1 60); do curl -s -o /dev/null "${TF_WHISPER_URL}/" 2>/dev/null && break; sleep 0.5; done
  fi
fi

if curl -sf "http://127.0.0.1:${TF_PORT}/api/health" >/dev/null 2>&1; then
  echo "Host already up on :${TF_PORT}"
else
  echo "Starting host on :${TF_PORT}…"
  setsid nohup pnpm --filter @tableforge/host exec tsx src/index.ts >"${HOME}/src/tableforge-host.log" 2>&1 < /dev/null &
  for i in $(seq 1 60); do curl -sf "http://127.0.0.1:${TF_PORT}/api/health" >/dev/null 2>&1 && break; sleep 0.5; done
fi

if curl -sf http://127.0.0.1:5173/ >/dev/null 2>&1; then
  echo "UI already up on :5173"
else
  echo "Starting Vite UI on :5173…"
  setsid nohup pnpm --filter @tableforge/client exec vite --host 0.0.0.0 --port 5173 >"${HOME}/src/tableforge-client.log" 2>&1 < /dev/null &
  for i in $(seq 1 40); do curl -sf http://127.0.0.1:5173/ >/dev/null 2>&1 && break; sleep 0.5; done
fi

echo "Health: $(curl -s "http://127.0.0.1:${TF_PORT}/api/health" || echo FAIL)"
LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}')"
echo "UI: http://127.0.0.1:5173 (LAN: http://${LAN_IP:-<this-pc-ip>}:5173)"
