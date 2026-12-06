#!/usr/bin/env bash
# v3: supplement corpus (genre-tone wild attempts via request_check) -> data-v3 -> train from v2 adapter. Idempotent; re-run to resume.
set -euo pipefail
unset TF_LLM_API_KEY DREAMCATCHER_GROK_API_KEY XAI_API_KEY TF_ALLOW_CLOUD_LLM
export PATH=/home/davis/.local/share/mise/installs/node/22.23.3/bin:/usr/bin:/bin:$HOME/.local/bin
T=$HOME/tf-train; S=$HOME/src/tableforge/scripts/dm-train
echo "[$(date)] chain-v3 start"
if [ ! -f $T/corpus/wild-v3.DONE ]; then
  (cd $HOME/src/tableforge/packages/host && npx tsx ../../scripts/dm-train/gen-corpus.mts --out $T/corpus/wild-v3.jsonl --n 900 --only wild-check --seed 31337 --concurrency 2)
  touch $T/corpus/wild-v3.DONE; echo "[$(date)] wild-v3 corpus done"
fi
if [ ! -f $T/data-v3/train.jsonl ]; then
  cat $T/corpus/raw.jsonl $T/corpus/wild-v3.jsonl > $T/corpus/raw-v3.jsonl
  (cd $T && venv/bin/python $S/prep.py corpus/raw-v3.jsonl data-v3)
  echo "[$(date)] data-v3 prepped"
fi
for m in $(ollama ps 2>/dev/null | awk 'NR>1{print $1}'); do ollama stop "$m"; done
cd $T; RUN=$T/runs/dm-v3 DATA=$T/data-v3 INIT=$T/runs/dm-v2/lora EXTRA="--max-steps 200 --accum 8 --lr 5e-5 --tool-up 2.0" EXPORT=0 TAG=v3 exec ./run-v2.sh
