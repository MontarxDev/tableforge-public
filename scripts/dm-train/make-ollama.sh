#!/usr/bin/env bash
# Import the Q5_K_M GGUF (made by gguf.sh) into Ollama as tableforge-dm, reusing stock gemma4:12b's
# renderer/parser (tool calls), vision projector and speculative-decoding draft so it behaves like stock.
# The Modelfile keeps the stock LICENSE lines and appends the SRD attribution, base-model terms, and data card.
set -euo pipefail
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
RELEASE=${TF_DM_RELEASE:-$HERE/release}
missing=0
[ -f "$RELEASE/ATTRIBUTION.md" ] || { echo "missing $RELEASE/ATTRIBUTION.md" >&2; missing=1; }
[ -f "$RELEASE/DATA_CARD.md" ] || { echo "missing $RELEASE/DATA_CARD.md" >&2; missing=1; }
shopt -s nullglob
license_files=("$RELEASE"/LICENSE*)
shopt -u nullglob
if [ "${#license_files[@]}" -eq 0 ]; then echo "missing $RELEASE/LICENSE*" >&2; missing=1; fi
if [ "$missing" -ne 0 ]; then exit 1; fi
RUN=${1:?run dir}; OLLAMA=${OLLAMA:-$HOME/.local/bin/ollama}; Q=${Q:-Q5_K_M}   # MODEL=name overrides the Ollama model name (default tableforge-dm)
STOCK=$($OLLAMA show --modelfile gemma4:12b)
DRAFT=$(grep '^DRAFT ' <<<"$STOCK" || true)
PROJ=$(grep '^FROM ' <<<"$STOCK" | sed -n 2p || true)
{
  echo "FROM $RUN/dm-$Q.gguf"
  [ -n "$PROJ" ] && echo "$PROJ"
  [ -n "$DRAFT" ] && echo "$DRAFT"
  grep -E '^(TEMPLATE|RENDERER|PARSER|PARAMETER) ' <<<"$STOCK" | grep -v '^PARAMETER num_ctx' || true
  # The stock LICENSE is a multi-line """ block: copy it whole (a line grep would leave it unterminated).
  awk 'on { print; if ($0 ~ /"""[[:space:]]*$/) on = 0; next } /^LICENSE """/ { print; on = 1; if ($0 ~ /^LICENSE """.*"""[[:space:]]*$/ && length($0) > 14) on = 0 }' <<<"$STOCK"
  echo 'LICENSE """'
  cat "$RELEASE/ATTRIBUTION.md" "$RELEASE/DATA_CARD.md" "${license_files[@]}"
  echo '"""'
  # Long-session memory: pin the window per model (docs/long-session-memory.md). Set NUM_CTX=32768 only after the
  # VRAM check (ollama ps + nvidia-smi on an idle GPU); unset keeps the server default (OLLAMA_CONTEXT_LENGTH).
  [ -n "${NUM_CTX:-}" ] && echo "PARAMETER num_ctx $NUM_CTX"
} > "$RUN/Modelfile"
cat "$RUN/Modelfile"
$OLLAMA create "${MODEL:-tableforge-dm}" -f "$RUN/Modelfile"
