#!/usr/bin/env bash
# Copy one playtest folder to Omarchy over the LAN (rsync over SSH, key auth only, additive: never deletes).
# Usage: sync-to-omarchy.sh <session-dir> [user@host:dest/]   (default: $TF_PLAYTEST_SYNC)
set -euo pipefail
# Per-PC settings (written once by setup): TF_PLAYTEST_SYNC, TF_PLAYTEST_SSH_PORT, TF_PLAYTEST_SSH_KEY
CONF="${TF_PLAYTEST_CONF:-$HOME/.config/tableforge/playtest.env}"
[ -f "$CONF" ] && . "$CONF"
SRC="${1:?session dir}"; DEST="${2:-${TF_PLAYTEST_SYNC:?set TF_PLAYTEST_SYNC=davis@omarchy-ip:tableforge-playtests/}}"
KEY="${TF_PLAYTEST_SSH_KEY:-$HOME/.ssh/id_ed25519_tableforge}"
HOST="${DEST%%:*}"; DIR="${DEST#*:}"
SSH=(ssh -p "${TF_PLAYTEST_SSH_PORT:-22}" -i "$KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new)
"${SSH[@]}" "$HOST" "mkdir -p '$DIR'"
rsync -a --partial --chmod=Du=rwx,Dgo=,Fu=rw,Fgo= -e "${SSH[*]}" "${SRC%/}" "$DEST"
echo "synced $(basename "$SRC") → $DEST"
