#!/usr/bin/env bash
# Tableforge Omarchy (Arch) setup helper — prints install steps; does not fail play without voice.
set -euo pipefail
echo "== Tableforge Omarchy setup =="
echo "Node: $(node -v 2>/dev/null || echo missing)  (use Node 22 via mise — Node 26 breaks better-sqlite3)"
echo "pnpm: $(pnpm -v 2>/dev/null || echo missing)"
echo "ollama: $(command -v ollama >/dev/null && ollama -v || echo missing)"
echo "cloudflared (optional, remote play): $(command -v cloudflared >/dev/null && cloudflared --version 2>/dev/null | head -1 || echo 'missing — sudo pacman -S cloudflared')"
echo "mkcert (optional, LAN HTTPS): $(command -v mkcert >/dev/null && echo installed || echo 'missing — sudo pacman -S mkcert')"
echo
echo "-- Preferred path (verified on Omarchy RTX 5070 Ti) --"
echo "  1. mise install node@22.23.3 && mise use -g node@22.23.3"
echo "  2. Put ollama in ~/.local/bin (user install if sudo blocked)"
echo "  3. ollama serve &; ollama pull gemma4:12b; ollama pull nomic-embed-text  (optional: ollama pull tableforge-dm)"
echo "  4. Clone MontarxDev/tableforge-public → ~/src/tableforge; pnpm install"
echo "  5. ./scripts/omarchy-start.sh"
echo "  6. Optional, play from anywhere: sudo pacman -S cloudflared, then DM panel → Play from anywhere (docs/remote-play.md)"
echo
echo "Full rebuild notes: docs/omarchy-runbook.md"
echo "App defaults: LLM http://127.0.0.1:11434/v1 model gemma4:12b (or tableforge-dm when pulled)"
echo "Voice bins missing still allow text play."

# Opt-in: TF_INSTALL_CLOUDFLARED=1 ./scripts/omarchy-setup.sh installs the optional remote-play tunnel.
if [ "${TF_INSTALL_CLOUDFLARED:-0}" = "1" ] && ! command -v cloudflared >/dev/null 2>&1; then
  echo "Installing cloudflared (optional dependency for remote play)…"
  sudo pacman -S --needed --noconfirm cloudflared
fi
