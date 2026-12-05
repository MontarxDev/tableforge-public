# Tableforge Linux AppImage

One file you download and run to host a local D&D table for friends on your LAN.

## What is inside (lean)

| Bundled | Not bundled |
| --- | --- |
| Host API + built web client | **LLM / embedding model weights** |
| Node.js 22 runtime | Optional Smart model (`gemma4:12b`) until you download it |
| App data: SRD catalogs, curated art, themes | faster-whisper weights (optional `--setup-stt`) |
| Piper TTS binary + one default English voice | cloudflared (optional remote play) |
| First-run setup UI + Ollama binary helper | |

**Hard rule:** the AppImage never ships AI model weights and never reads `TF_LLM_API_KEY`, `DREAMCATCHER_GROK_API_KEY`, `XAI_API_KEY`, or `TF_XAI_API_KEY`.

## First run (network once)

1. Make executable and run: `chmod +x Tableforge-*.AppImage && ./Tableforge-*.AppImage`
2. A **setup UI** opens (`http://127.0.0.1:8790/`) if the Smart model is missing.
3. Choose downloads (progress shows model name, %, size hints; **Cancel** / **Retry** supported):
   - **Smart DM — `gemma4:12b`** (~8 GB) — required
   - **`nomic-embed-text`** (~274 MB) — rules search (keep checked)
4. Weights are stored by **Ollama** under `~/.ollama` (and app state under `~/.local/share/tableforge/`). Later launches are **offline** for those models.

Approximate disk after the model fetch: **~8 GB** of models + ~300–500 MB AppImage tree.

RAM / VRAM: **12 GB+** comfortable for the Smart model.

## Daily use

```bash
./Tableforge-*.AppImage              # start host, open browser
./Tableforge-*.AppImage --no-browser
./Tableforge-*.AppImage --health
./Tableforge-*.AppImage --stop
./Tableforge-*.AppImage --setup      # re-check Ollama binary only
./Tableforge-*.AppImage --setup-stt  # optional local STT (pip install in user data)
```

- **You (host):** `http://127.0.0.1:8787/`
- **Friends on LAN:** `http://<your-lan-ip>:8787/` (host binds `0.0.0.0` by default)
- **Remote friends:** use in-app Remote play (optional cloudflared). See `docs/remote-play.md`. Leave remote **off** unless you intend to expose the table.

## Build (CI / developer box)

```bash
# From repo root (Node 22 + pnpm via mise recommended)
pnpm appimage
# or:
bash packaging/appimage/build.sh
```

Artifact: `dist/appimage/Tableforge-<gitsha>-x86_64.AppImage`

Useful env knobs:

| Env | Meaning |
| --- | --- |
| `TF_APPIMAGE_OUT` | Output directory (default `dist/appimage`) |
| `TF_APPIMAGE_SKIP_PIPER=1` | Skip Piper download (smaller CI) |
| `TF_APPIMAGE_SKIP_APPIMAGETOOL=1` | Leave `Tableforge.AppDir` only |
| `TF_SKIP_MODEL_UI=1` | Don’t auto-open setup UI on launch |

Smoke test without installing FUSE:

```bash
./Tableforge-*.AppImage --appimage-extract
./squashfs-root/AppRun --no-browser &
curl -s http://127.0.0.1:8787/api/health
./squashfs-root/AppRun --stop
```

## Size strategy

- **AppImage:** runtimes + app + art/catalogs + Piper voice — measured build ≈ **290 MB** compressed (AppDir ~560 MB; art dominates). A `.AppDir.tar.gz` twin is also produced for hosts without FUSE.
- **Models:** first-run download only; never baked into the file, so updates to the app stay small.

## Omarchy / Arch notes

Works on Arch and Omarchy the same as a generic x86_64 Linux AppImage. If `appimagetool` needs FUSE, the build script falls back to `--appimage-extract-and-run`. System Ollama (if already installed) is preferred over the user-local copy.

## Desktop copy with a stable link

`packaging/appimage/install-app.sh --desktop [build]` copies the newest build (or the one you name) to `~/Desktop`, points `~/Desktop/Tableforge.AppImage` at it, aims the app-menu entry at that link, and deletes older `Tableforge-*-x86_64.AppImage` builds on the Desktop. After a rebuild, run it again and the menu entry keeps working without edits.

Rulebooks you import are stored in the user data folder (`~/.local/share/tableforge/rulebooks`), not inside the AppImage, so replacing the AppImage keeps them. See [rulebooks.md](rulebooks.md).
