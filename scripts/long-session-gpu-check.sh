#!/usr/bin/env bash
# Long-session memory: GPU-side verification. Run ONLY when the GPU is idle (never during DM training).
#   1. VRAM at 16k vs 32k context for the DM model (ollama ps + nvidia-smi)
#   2. Six-Hour Table fast replay with the real local model on probe turns
# Local Ollama only; no cloud keys are read. Every process this script starts is stopped by exact PID.
set -euo pipefail
MODEL=${MODEL:-tableforge-dm}; OLLAMA=${OLLAMA:-$HOME/.local/bin/ollama}; OUT=${OUT:-$HOME/tf-long-session-$(date +%Y%m%d-%H%M)}
mkdir -p "$OUT"
# Busy check: any active tf-train* systemd unit (user or system), GPU utilisation, or a non-Ollama compute process.
busy() {
  local units util apps
  units=$( { systemctl --user list-units --type=service --state=active,activating --no-legend 'tf-train*' 2>/dev/null; systemctl list-units --type=service --state=active,activating --no-legend 'tf-train*' 2>/dev/null; } | awk '{print $1}' | grep . || true)
  [ -n "$units" ] && { echo "training unit active: $units"; return 0; }
  util=$(nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits | sort -n | tail -1 | tr -d ' ')
  [ "${util:-0}" -ge "${GPU_BUSY_PCT:-15}" ] && { echo "GPU utilisation ${util}%"; return 0; }
  apps=$(nvidia-smi --query-compute-apps=pid,process_name --format=csv,noheader | grep -vi ollama || true)
  [ -n "$apps" ] && { echo "GPU compute process: $apps"; return 0; }
  return 1
}
# Sample three times over ~10 s so a momentary dip between training steps doesn't read as idle.
for i in 1 2 3; do if why=$(busy); then echo "GPU busy ($why) — aborting"; exit 1; fi; sleep 5; done
for CTX in 16384 32768; do
  curl -s http://127.0.0.1:11434/api/generate -d "{\"model\":\"$MODEL\",\"prompt\":\"hi\",\"stream\":false,\"options\":{\"num_ctx\":$CTX},\"keep_alive\":\"2m\"}" > /dev/null
  { echo "== num_ctx $CTX"; $OLLAMA ps; nvidia-smi --query-gpu=memory.used,memory.total --format=csv; } | tee -a "$OUT/vram.txt"
done
cd "$(dirname "$0")/../packages/host"
TF_NUM_CTX=${TF_NUM_CTX:-32768} TF_MEMORY_SUMMARIES=off npx tsx src/cli/long-session-eval.ts --real "$MODEL" --only-on 1 > "$OUT/six-hour-real.json" &
PID=$!; wait $PID
echo "results in $OUT"
