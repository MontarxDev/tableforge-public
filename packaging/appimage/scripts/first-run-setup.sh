#!/usr/bin/env bash
# Ensure Ollama binary exists (user-local if needed). Model weights are NEVER bundled —
# use model-pull.mjs + setup-ui for downloads with progress.
set -euo pipefail
XDG_DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
TF_USER_DATA="${TF_USER_DATA:-$XDG_DATA_HOME/tableforge}"
mkdir -p "$TF_USER_DATA"/{logs,ollama/bin}

have_ollama() { command -v ollama >/dev/null 2>&1 || [ -x "$TF_USER_DATA/ollama/bin/ollama" ]; }

if ! have_ollama; then
  echo "Ollama not found — downloading user-local binary (no models)…"
  tmp="$(mktemp -d)"
  url="https://ollama.com/download/ollama-linux-amd64.tgz"
  if ! curl -fL --progress-bar "$url" -o "$tmp/ollama.tgz"; then
    echo "Could not download Ollama. Install from https://ollama.com and re-run."
    rm -rf "$tmp"; exit 1
  fi
  tar -xzf "$tmp/ollama.tgz" -C "$tmp"
  if [ -f "$tmp/bin/ollama" ]; then install -m 755 "$tmp/bin/ollama" "$TF_USER_DATA/ollama/bin/ollama"
  elif [ -f "$tmp/ollama" ]; then install -m 755 "$tmp/ollama" "$TF_USER_DATA/ollama/bin/ollama"
  else
    f="$(find "$tmp" -type f -name ollama | head -1 || true)"
    [ -n "$f" ] && install -m 755 "$f" "$TF_USER_DATA/ollama/bin/ollama"
  fi
  rm -rf "$tmp"
  [ -x "$TF_USER_DATA/ollama/bin/ollama" ] || { echo "Ollama extract failed"; exit 1; }
  echo "Ollama binary at $TF_USER_DATA/ollama/bin/ollama"
else
  echo "Ollama binary OK"
fi

OLLAMA_BIN="$(command -v ollama 2>/dev/null || true)"
[ -z "$OLLAMA_BIN" ] && OLLAMA_BIN="$TF_USER_DATA/ollama/bin/ollama"
export PATH="$(dirname "$OLLAMA_BIN"):$PATH"
if [ "${TF_NO_OLLAMA_SERVE:-0}" != "1" ] && ! curl -sf http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  nohup "$OLLAMA_BIN" serve >>"$TF_USER_DATA/logs/ollama.log" 2>&1 &
  for i in $(seq 1 40); do curl -sf http://127.0.0.1:11434/api/tags >/dev/null 2>&1 && break; sleep 0.5; done
fi
echo "Ready for model download UI (gemma4:12b / nomic-embed-text)."
