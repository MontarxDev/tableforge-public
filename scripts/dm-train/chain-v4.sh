#!/usr/bin/env bash
# v4: same corpus as v3 (raw + wild-v3), but prep trims over-long stakes lines instead of rejecting them (recovers ~445
# wild-check rows), drops prose-only wild_split / wild_rules-lawyer rows (eval expects an engine tool there), and train
# upsamples tool-calling wild_* rows x3 at lr 1e-4 from the v3 adapter. Runs export+eval (pipeline.sh) after TRAIN_DONE.
# Idempotent; re-run to resume.
set -euo pipefail
unset TF_LLM_API_KEY DREAMCATCHER_GROK_API_KEY XAI_API_KEY TF_ALLOW_CLOUD_LLM
export PATH=/home/davis/.local/share/mise/installs/node/22.23.3/bin:/usr/bin:/bin:$HOME/.local/bin
T=$HOME/tf-train; S=$HOME/src/tableforge/scripts/dm-train
echo "[$(date)] chain-v4 start"
if [ ! -f $T/data-v4/train.jsonl ]; then
  [ -f $T/corpus/raw-v3.jsonl ] || cat $T/corpus/raw.jsonl $T/corpus/wild-v3.jsonl > $T/corpus/raw-v3.jsonl
  (cd $T && PREP_TRIM_STAKES=1 PREP_DROP_TASKS=wild_split,wild_rules-lawyer venv/bin/python $S/prep.py corpus/raw-v3.jsonl data-v4)
  echo "[$(date)] data-v4 prepped"
fi
if [ ! -f $T/runs/dm-v4/TRAIN_DONE ]; then
  for m in $(ollama ps 2>/dev/null | awk 'NR>1{print $1}'); do ollama stop "$m"; done
  cd $T; RUN=$T/runs/dm-v4 DATA=$T/data-v4 INIT=$T/runs/dm-v3/lora EXTRA="--max-steps 240 --accum 8 --lr 1e-4 --tool-up 1.5 --focus-prefix wild_ --focus-up 3" EXPORT=0 TAG=v4 ./run-v2.sh
fi
[ -f $T/runs/dm-v4/TRAIN_DONE ] || { echo "[$(date)] no TRAIN_DONE"; exit 1; }
cd $T && ./pipeline.sh dm-v4 >> $T/logs/pipeline-dm-v4.log 2>&1
echo "[$(date)] chain-v4 done (eval in ~/tf-train/eval/dm-v4)"
