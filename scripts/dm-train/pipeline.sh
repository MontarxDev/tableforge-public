#!/usr/bin/env bash
# post-train pipeline: export -> gguf -> make-ollama -> eval. Markers in runs/dm-v2.
set -euo pipefail
unset TF_LLM_API_KEY DREAMCATCHER_GROK_API_KEY XAI_API_KEY TF_ALLOW_CLOUD_LLM
cd ~/tf-train; N=${1:?run name e.g. dm-v3}; R=$HOME/tf-train/runs/$N; S=$HOME/src/tableforge/scripts/dm-train
echo "[$(date)] start"
curl -s localhost:11434/api/ps | grep -o '"name":"[^"]*"' | cut -d'"' -f4 | while read m; do curl -s localhost:11434/api/generate -d "{\"model\":\"$m\",\"keep_alive\":0}" >/dev/null; done || true
[ -f $R/EXPORT_DONE ] || { venv/bin/python $S/export.py $R; touch $R/EXPORT_DONE; echo "[$(date)] export done"; }
[ -f $R/GGUF_DONE ] || { bash $S/gguf.sh $R; touch $R/GGUF_DONE; rm -rf $R/dm-bf16.gguf $R/merged; echo "[$(date)] gguf done"; }
[ -f $R/OLLAMA_DONE ] || { bash $S/make-ollama.sh $R; touch $R/OLLAMA_DONE; echo "[$(date)] ollama built"; }
export PATH=/home/davis/.local/share/mise/installs/node/22.23.3/bin:/usr/bin:/bin:$HOME/.local/bin
cd ~/src/tableforge/scripts/llm-eval
node run.mjs --models gemma4:12b,tableforge-dm --only tools,rules,freeform,narration,shenanigans,latency --out ~/tf-train/eval --stamp $N
touch $R/EVAL_DONE; echo "[$(date)] eval done"
