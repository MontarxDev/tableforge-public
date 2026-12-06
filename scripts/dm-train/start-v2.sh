#!/usr/bin/env bash
# usage: UNIT=tf-smoke RUN=... INIT=... EXTRA="..." EXPORT=1 MODEL=... TAG=... ./start-v2.sh
exec systemd-run --user --unit="${UNIT:?}" --collect --property=KillMode=process --working-directory="$HOME/tf-train" \
  --setenv=RUN --setenv=INIT --setenv=EXTRA --setenv=EXPORT --setenv=MODEL --setenv=TAG --setenv=DATA \
  "$HOME/tf-train/run-v2.sh"
