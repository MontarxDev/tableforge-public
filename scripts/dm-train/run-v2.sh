#!/usr/bin/env bash
# v2 train runner (detached via systemd-run, see start-v2.sh). Env: RUN (dir), DATA, INIT (init-lora dir or empty),
# EXTRA (extra train.py args), EXPORT=1 (merge+gguf+ollama build after training), MODEL (ollama name), TAG (log tag)
set -uo pipefail
cd ~/tf-train
S=~/src/tableforge/scripts/dm-train
: "${RUN:?}" "${DATA:=$HOME/tf-train/data-v2}" "${TAG:=v2}"
mkdir -p "$RUN" logs
for m in $(~/.local/bin/ollama ps 2>/dev/null | awk 'NR>1{print $1}'); do ~/.local/bin/ollama stop "$m"; done
sleep 5
INITARG=""; [ -n "${INIT:-}" ] && INITARG="--init-lora $INIT"
echo "[$(date)] train start RUN=$RUN INIT=${INIT:-none} EXTRA=${EXTRA:-}"
PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True venv/bin/python $S/train.py "$DATA" "$RUN" $INITARG ${EXTRA:-} >> logs/train-$TAG.log 2>&1
rc=$?
echo "[$(date)] train exit $rc"
[ $rc -eq 0 ] && [ -d "$RUN/lora" ] && touch "$RUN/TRAIN_DONE" || exit $rc
if [ "${EXPORT:-0}" = 1 ]; then
  sleep 10
  venv/bin/python $S/export.py "$RUN" > logs/export-$TAG.log 2>&1 || { echo "export FAILED"; exit 1; }
  bash $S/gguf.sh "$RUN" > logs/gguf-$TAG.log 2>&1 || { echo "gguf FAILED"; exit 1; }
  MODEL="${MODEL:-tableforge-dm-smoke}" bash $S/make-ollama.sh "$RUN" > logs/ollama-$TAG.log 2>&1 || { echo "ollama build FAILED"; exit 1; }
  rm -rf "$RUN/merged" "$RUN/dm-bf16.gguf"
  touch "$RUN/EXPORT_DONE"
  echo "[$(date)] export done"
fi
