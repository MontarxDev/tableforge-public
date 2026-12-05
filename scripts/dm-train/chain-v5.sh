#!/usr/bin/env bash
# v5: targets the v4 eval's misses. 1) gen 800 "gap" rows (gen-corpus --only gap): strict referee rulings that always name
# the skill and cite spells in [brackets] (old corpus: 418/500 skill checks had no skill -> freeform "skill" misses),
# rule_spell_use for creative cantrips (0 such calls before), lookup_rule tool calls for plain rules questions (0 before),
# introduce_npc on meeting NPCs (21 before). 2) prep raw-v3 + gap-v5 -> data-v5 (old skill-less "referee" rows dropped).
# 3) train from the v4 adapter (keeps its shenanigans gain), then export+eval (pipeline.sh). Idempotent; re-run to resume.
set -euo pipefail
unset TF_LLM_API_KEY DREAMCATCHER_GROK_API_KEY XAI_API_KEY TF_ALLOW_CLOUD_LLM
export PATH=/home/davis/.local/share/mise/installs/node/22.23.3/bin:/usr/bin:/bin:$HOME/.local/bin
T=$HOME/tf-train; S=$HOME/src/tableforge/scripts/dm-train
echo "[$(date)] chain-v5 start"
if [ ! -f $T/corpus/gap-v5.DONE ]; then
  (cd $HOME/src/tableforge/packages/host && npx tsx ../../scripts/dm-train/gen-corpus.mts --out $T/corpus/gap-v5.jsonl --n 800 --only gap --seed 50505 --concurrency 2)
  touch $T/corpus/gap-v5.DONE; echo "[$(date)] gap-v5 corpus done"
fi
if [ ! -f $T/data-v5/train.jsonl ]; then
  cat $T/corpus/raw-v3.jsonl $T/corpus/gap-v5.jsonl > $T/corpus/raw-v5.jsonl
  (cd $T && PREP_TRIM_STAKES=1 PREP_DROP_TASKS=wild_split,wild_rules-lawyer,referee venv/bin/python $S/prep.py corpus/raw-v5.jsonl data-v5)
  echo "[$(date)] data-v5 prepped"
fi
if [ ! -f $T/runs/dm-v5/TRAIN_DONE ]; then
  for m in $(ollama ps 2>/dev/null | awk 'NR>1{print $1}'); do ollama stop "$m"; done
  cd $T; RUN=$T/runs/dm-v5 DATA=$T/data-v5 INIT=$T/runs/dm-v4/lora EXTRA="--max-steps 240 --accum 8 --lr 7e-5 --tool-up 1.5 --focus-prefix wild_,spelluse,rules_tool,world_npc --focus-up 3 --any-prefix referee_strict --any-up 3" EXPORT=0 TAG=v5 ./run-v2.sh
fi
[ -f $T/runs/dm-v5/TRAIN_DONE ] || { echo "[$(date)] no TRAIN_DONE"; exit 1; }
cd $T && ./pipeline.sh dm-v5 >> $T/logs/pipeline-dm-v5.log 2>&1
echo "[$(date)] chain-v5 done (eval in ~/tf-train/eval/dm-v5)"
