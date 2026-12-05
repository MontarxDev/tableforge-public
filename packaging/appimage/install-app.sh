#!/usr/bin/env bash
# Install Tableforge as ONE app for this user: ~/Applications/Tableforge.AppImage + a single menu entry.
# Replaces the old "Tableforge" (start) and "Stop Tableforge" launchers. No root, nothing enabled.
#   install-app.sh [path/to/Tableforge.AppImage]   (default: the newest build in dist/appimage)
#   install-app.sh --desktop [path/to/build]       copy the build to ~/Desktop, point the stable link
#                                                  ~/Desktop/Tableforge.AppImage at it, aim the menu entry at
#                                                  the link, and delete older Tableforge-*-x86_64 builds there
#   install-app.sh --uninstall                     remove the entry (the AppImage file stays)
set -euo pipefail
ROOT="$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"; APPS="$DATA/applications"; ICONS="$DATA/icons/hicolor"
DEST="$HOME/Applications/Tableforge.AppImage"
refresh() { command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$APPS" 2>/dev/null || true; }
if [ "${1:-}" = "--uninstall" ]; then rm -f "$APPS/tableforge.desktop"; refresh; echo "Removed the Tableforge menu entry."; exit 0; fi
MODE=app; if [ "${1:-}" = "--desktop" ]; then MODE=desktop; shift; fi
SRC="${1:-$(ls -t "$ROOT"/dist/appimage/Tableforge-*-x86_64.AppImage 2>/dev/null | head -1)}"
mkdir -p "$APPS" "$ICONS/256x256/apps"
if [ "$MODE" = desktop ]; then
  [ -n "$SRC" ] && [ -f "$SRC" ] || { echo "No AppImage build found (build one with packaging/appimage/build.sh)"; exit 1; }
  DESK_DIR="${XDG_DESKTOP_DIR:-$HOME/Desktop}"; mkdir -p "$DESK_DIR"
  NEW="$DESK_DIR/$(basename "$SRC")"
  if [ "$(readlink -f "$SRC")" != "$(readlink -f "$NEW")" ]; then install -m 755 "$SRC" "$NEW.part" && mv -f "$NEW.part" "$NEW"; fi
  DEST="$DESK_DIR/Tableforge.AppImage"
  ln -sfn "$(basename "$NEW")" "$DEST"
  for old in "$DESK_DIR"/Tableforge-*-x86_64.AppImage; do
    [ -f "$old" ] && [ "$old" != "$NEW" ] && rm -f "$old" && echo "Removed older build: $old"
  done
else
  mkdir -p "$HOME/Applications"
  if [ -n "$SRC" ] && [ "$(readlink -f "$SRC")" != "$(readlink -f "$DEST")" ]; then install -m 755 "$SRC" "$DEST"; fi
fi
[ -x "$DEST" ] || { echo "No AppImage at $DEST (build one with packaging/appimage/build.sh)"; exit 1; }
install -m 644 "$ROOT/packaging/appimage/icons/tableforge.png" "$ICONS/256x256/apps/tableforge.png"
cat > "$APPS/tableforge.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Tableforge
GenericName=AI Dungeon Master
Comment=Your local D&D table. Opens the table; closing the window stops everything it started.
Exec="$DEST"
Icon=tableforge
Terminal=false
Categories=Game;RolePlaying;
Keywords=dnd;d&d;dungeon;master;rpg;tabletop;
StartupWMClass=tableforge-app
SingleMainWindow=true
DESK
# The old separate start/stop launchers (scripts/omarchy-install-launcher.sh) and any test entries.
rm -f "$APPS/tableforge-stop.desktop" "$APPS/tableforge-app.desktop"
refresh
echo "Installed: one 'Tableforge' app -> $DEST"
