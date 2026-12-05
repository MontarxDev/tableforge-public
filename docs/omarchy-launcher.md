# One-click start on Omarchy (desktop launcher)

These files are built and tested on the box. Installing them on the Omarchy PC is a separate, manual step.

## What's in the repo

| File | Purpose |
| --- | --- |
| `scripts/omarchy-launch.sh` | Starts everything if needed (`omarchy-start.sh`, or the systemd unit if one is installed), waits for the UI, then opens it. It uses `omarchy-launch-webapp` (an app-style window) when present, otherwise `xdg-open`. It shows desktop notifications ("Lighting the candles…", "The table is ready."). `--stop` stops everything. Log: `~/.local/state/tableforge/launch.log`. |
| `scripts/omarchy-install-launcher.sh` | Installs, for the current user and without root: the app-menu entries **Tableforge** and **Stop Tableforge**, plus the icon. `--systemd` also installs (but **never enables**) a `systemd --user` unit. `--uninstall` removes everything it installed. |
| `packaging/omarchy/tableforge.desktop.in` | App entry, with a right-click "Stop Tableforge" action. `@ROOT@` is filled in by the installer. Exec paths are quoted, so checkouts with spaces work. |
| `packaging/omarchy/tableforge-stop.desktop.in` | A separate Stop entry. |
| `packaging/omarchy/tableforge.service.in` | Optional `systemd --user` unit: `Type=oneshot` + `RemainAfterExit`. It runs `omarchy-start.sh` / `omarchy-stop.sh`, and the servers live in the unit's cgroup. |
| `packaging/omarchy/tableforge.svg`, `tableforge-{256,128,64}.png` | App icon: a gilt-framed d20 on a parchment map. The PNGs are rendered from the SVG with sharp. |
| `scripts/upgrade.sh` | Takes a backup, then `git pull --ff-only`, `pnpm install`, and a restart if the host was running. See `docs/backups.md`. |

## Install on Omarchy (later)

```bash
cd ~/src/tableforge
./scripts/omarchy-install-launcher.sh            # Super+Space → "Tableforge"
# optional, start on login:
./scripts/omarchy-install-launcher.sh --systemd  # installs the unit, does not enable it
systemctl --user enable --now tableforge.service # opt in
```

Undo:

- `systemctl --user disable --now tableforge.service` turns off autostart.
- `./scripts/omarchy-install-launcher.sh --uninstall` removes the menu entries, icon and unit.

Notes:

- Files go to `${XDG_DATA_HOME:-~/.local/share}/applications`, `…/icons/hicolor/{scalable,256x256,128x128,64x64}/apps/`, and `${XDG_CONFIG_HOME:-~/.config}/systemd/user/`. `update-desktop-database` and `gtk-update-icon-cache` are run when available. Omarchy's launcher (Walker) reads these standard XDG locations; if an entry doesn't show up, restart Walker.
- The launcher sets `TF_UI_URL` (default `http://127.0.0.1:5173`) and checks `TF_PORT` (default 8787) for `/api/health`. If both are already up, it just opens the window.
- The Stop entry uses `systemctl --user stop tableforge.service` when the unit is active, otherwise `omarchy-stop.sh`. Ollama keeps running in the non-systemd case. If Ollama was started by the unit, it stops with the unit.
- `omarchy-start.sh` writes host/UI logs to `~/src/tableforge-*.log`. The launcher makes sure `~/src` exists.

## Verified on the box (not on Omarchy)

- `desktop-file-validate` passes for both entries.
- Install, `--systemd` and `--uninstall` were run against a throwaway `HOME=/tmp/fakehome`. The right files appeared and were removed again. No unit was enabled.
- The launcher was tested with stubbed `xdg-open` / `notify-send` in two cases:
  - "Already running": it opens the URL immediately.
  - "Cold start" (stub start script): notifications, polling the UI, then opening it.
- `--stop` was not run on the box, because `omarchy-stop.sh` uses `pkill -f` patterns that would hit other hosts on the shared box.
