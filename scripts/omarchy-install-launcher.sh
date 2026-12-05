#!/usr/bin/env bash
# Install the Tableforge desktop launcher for the current user (no root, nothing enabled):
#   ./scripts/omarchy-install-launcher.sh             app-menu entries "Tableforge" + "Stop Tableforge" and the icon
#   ./scripts/omarchy-install-launcher.sh --systemd   also install (NOT enable) a systemd --user unit
#   ./scripts/omarchy-install-launcher.sh --uninstall remove everything this script installed
# Respects XDG_DATA_HOME / XDG_CONFIG_HOME. Re-running is safe (files are overwritten).
set -euo pipefail
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}"
APPS="$DATA/applications"
ICONS="$DATA/icons/hicolor"
UNIT_DIR="$CONF/systemd/user"
PKG="$ROOT/packaging/omarchy"
FILES=("$APPS/tableforge.desktop" "$APPS/tableforge-stop.desktop" "$ICONS/scalable/apps/tableforge.svg" "$ICONS/256x256/apps/tableforge.png" "$ICONS/128x128/apps/tableforge.png" "$ICONS/64x64/apps/tableforge.png")

refresh() {
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$APPS" 2>/dev/null || true
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t "$ICONS" 2>/dev/null || true
}
render() { # template → file, with @ROOT@ filled in (paths may contain spaces; Exec lines are quoted)
  sed "s|@ROOT@|${ROOT//|/\\|}|g" "$1" >"$2"
}

case "${1:-}" in
  --uninstall)
    if [ -f "$UNIT_DIR/tableforge.service" ]; then
      if command -v systemctl >/dev/null 2>&1; then
        systemctl --user disable --now tableforge.service >/dev/null 2>&1 || true
      fi
      rm -f "$UNIT_DIR/tableforge.service"
      command -v systemctl >/dev/null 2>&1 && systemctl --user daemon-reload >/dev/null 2>&1 || true
      echo "Removed systemd --user unit."
    fi
    rm -f "${FILES[@]}"
    refresh
    echo "Removed the Tableforge launcher."
    exit 0
    ;;
  ""|--systemd) ;;
  *) echo "usage: $0 [--systemd | --uninstall]" >&2; exit 2 ;;
esac

chmod +x "$ROOT/scripts/omarchy-launch.sh" "$ROOT/scripts/omarchy-start.sh" "$ROOT/scripts/omarchy-stop.sh"
mkdir -p "$APPS" "$ICONS/scalable/apps" "$ICONS/256x256/apps" "$ICONS/128x128/apps" "$ICONS/64x64/apps"
render "$PKG/tableforge.desktop.in" "$APPS/tableforge.desktop"
render "$PKG/tableforge-stop.desktop.in" "$APPS/tableforge-stop.desktop"
cp "$PKG/tableforge.svg" "$ICONS/scalable/apps/tableforge.svg"
for s in 256 128 64; do cp "$PKG/tableforge-$s.png" "$ICONS/${s}x${s}/apps/tableforge.png"; done
refresh
command -v cloudflared >/dev/null 2>&1 || echo "Optional: sudo pacman -S cloudflared  (remote play: DM panel → Play from anywhere)"
echo "Installed: $APPS/tableforge.desktop (+ Stop Tableforge). Find it in the app launcher (Super+Space on Omarchy)."

if [ "${1:-}" = "--systemd" ]; then
  mkdir -p "$UNIT_DIR"
  render "$PKG/tableforge.service.in" "$UNIT_DIR/tableforge.service"
  command -v systemctl >/dev/null 2>&1 && systemctl --user daemon-reload >/dev/null 2>&1 || true
  echo "Installed (not enabled): $UNIT_DIR/tableforge.service"
  echo "  Start on login:  systemctl --user enable --now tableforge.service"
  echo "  Undo:            systemctl --user disable --now tableforge.service"
fi
