#!/usr/bin/env bash
# Run ON OMARCHY (systemd --user timer: tableforge-playtest-pull.timer, every 10 min).
# Pulls playtest folders from the PC hosting the game into ~/tableforge-playtests.
# Additive: never deletes, --update never overwrites newer files. Key: ~/.ssh/id_ed25519_tableforge_pull,
# authorized on the host as from="<omarchy-ip>",restrict (no shell tricks, no forwarding).
set -euo pipefail
SRC_HOST="${TF_PULL_HOST:-davis@10.1.2.250}"
exec nice -n 15 ionice -c3 rsync -a --update --partial --chmod=Du=rwx,Dgo=,Fu=rw,Fgo= \
  -e "ssh -i $HOME/.ssh/id_ed25519_tableforge_pull -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=8" \
  "$SRC_HOST:tableforge-playtests/" "$HOME/tableforge-playtests/"
