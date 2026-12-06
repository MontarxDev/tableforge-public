#!/usr/bin/env bash
# Ask Ollama to unload Tableforge's own models (the DM, its fallback and the embedder) if they are loaded,
# so the GPU is free for other work once Tableforge stops. Other apps' models are left alone, a cold model
# is never loaded, and ollama serve keeps running. Prints the names it unloaded.
# TF_KEEP_MODELS_LOADED=1 skips this. keep_alive 0 is a JSON number.
set -uo pipefail
[ "${TF_KEEP_MODELS_LOADED:-0}" = "1" ] && exit 0
BASE="${OLLAMA_URL:-http://127.0.0.1:11434}"
loaded="$(curl -sf --max-time 3 "$BASE/api/ps" 2>/dev/null)" || exit 0
ours=" ${TF_LLM_MODEL_SMART:-tableforge-dm} ${TF_LLM_MODEL_SMART_FALLBACK:-gemma4:12b} ${TF_LLM_MODEL:-gemma4:12b} ${TF_EMBED_MODEL:-nomic-embed-text} "
out=""
for name in $(printf '%s' "$loaded" | grep -o '"name":"[^"]*"' | cut -d'"' -f4); do
  case "$name" in *[!A-Za-z0-9_.:/-]*) continue ;; esac
  case "$ours" in *" $name "*|*" ${name%:latest} "*) ;; *) continue ;; esac
  case "$name" in
    *embed*) ep=embed; body="{\"model\":\"$name\",\"keep_alive\":0,\"input\":\"\"}" ;;
    *) ep=generate; body="{\"model\":\"$name\",\"keep_alive\":0,\"prompt\":\"\"}" ;;
  esac
  curl -sf --max-time 30 -H 'content-type: application/json' "$BASE/api/$ep" -d "$body" >/dev/null 2>&1 && out="$out $name"
done
[ -n "$out" ] && echo "${out# }"
exit 0
