#!/usr/bin/env bash
# v6: targets the v5 eval's misses. 1) gen 900 rows (gen-corpus --only v6): scene_lock_* (narration stays in the CURRENT place
# and with that scene's NPCs after earlier talk of another place; v5 put a cave fight in "the old mill"), world_npc_stranger
# (introduce_npc for an unnamed stranger while known NPCs are around; v5 answered the hooded stranger as Marta Quill and
# missed the tool), and more wild_* stunts that must go through request_check (v5 shenanigans 27/40, all misses = no tool).
# 2) prep raw-v5 + v6 -> data-v6. 3) train from the v5 adapter (keeps its gains), then export, build Ollama tag
# tableforge-dm-v6 (tableforge-dm = v5 untouched), eval vs gemma4:12b and v5 (pipeline-v6.sh). Idempotent; re-run to resume.
set -euo pipefail
unset TF_LLM_API_KEY DREAMCATCHER_GROK_API_KEY XAI_API_KEY TF_ALLOW_CLOUD_LLM
export PATH=/home/davis/.local/share/mise/installs/node/22.23.3/bin:/usr/bin:/bin:$HOME/.local/bin
T=$HOME/tf-train; S=$HOME/src/tableforge/scripts/dm-train
echo "[$(date)] chain-v6 start"
if [ ! -f $T/corpus/v6.DONE ]; then
  (cd $HOME/src/tableforge/packages/host && npx tsx ../../scripts/dm-train/gen-corpus.mts --out $T/corpus/v6.jsonl --n 900 --only v6 --seed 60606 --concurrency 2)
  touch $T/corpus/v6.DONE; echo "[$(date)] v6 corpus done"
fi
if [ ! -f $T/data-v6/train.jsonl ]; then
  cat $T/corpus/raw-v5.jsonl $T/corpus/v6.jsonl > $T/corpus/raw-v6.jsonl
  (cd $T && PREP_TRIM_STAKES=1 PREP_DROP_TASKS=wild_split,wild_rules-lawyer,referee venv/bin/python $S/prep.py corpus/raw-v6.jsonl data-v6)
  echo "[$(date)] data-v6 prepped"
fi
if [ ! -f $T/runs/dm-v6/TRAIN_DONE ]; then
  for m in $(ollama ps 2>/dev/null | awk 'NR>1{print $1}'); do ollama stop "$m"; done
  cd $T; RUN=$T/runs/dm-v6 DATA=$T/data-v6 INIT=$T/runs/dm-v5/lora EXTRA="--max-steps 240 --accum 8 --lr 6e-5 --tool-up 1.5 --focus-prefix wild_,scene_lock,world_npc,spelluse,rules_tool --focus-up 3 --any-prefix referee_strict,scene_lock_rp --any-up 3" EXPORT=0 TAG=v6 ./run-v2.sh
fi
[ -f $T/runs/dm-v6/TRAIN_DONE ] || { echo "[$(date)] no TRAIN_DONE"; exit 1; }
cd $T && ./pipeline-v6.sh >> $T/logs/pipeline-dm-v6.log 2>&1
echo "[$(date)] chain-v6 done (eval in ~/tf-train/eval/dm-v6)"
