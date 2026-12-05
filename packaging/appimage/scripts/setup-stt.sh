#!/usr/bin/env bash
# Optional faster-whisper into user data (not shipped in the AppImage — PyTorch is huge).
set -euo pipefail
XDG_DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
TF_USER_DATA="${TF_USER_DATA:-$XDG_DATA_HOME/tableforge}"
VENV="$TF_USER_DATA/whisper-venv"
mkdir -p "$TF_USER_DATA/logs"
if [ ! -x "$VENV/bin/python" ]; then
  echo "Creating whisper venv at $VENV …"
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -U pip
  "$VENV/bin/pip" install faster-whisper
fi
echo "STT ready. AppImage will start scripts/stt-server.py on next launch."
echo "Model: ${TF_WHISPER_MODEL:-base.en} (downloaded on first STT use)."
