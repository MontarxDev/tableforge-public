# Tableforge on Omarchy — rebuild / deploy runbook

**Machine:** Omarchy PC (Arch / Omarchy Linux)  
**GPU:** NVIDIA GeForce RTX 5070 Ti Laptop GPU, 12 GB VRAM  
**Primary LAN:** `10.1.2.182` (wired `enp129s0`); Wi‑Fi also `10.1.2.224`  
**Repo:** https://github.com/MontarxDev/tableforge (private)  
**Last verified:** 2026-10-05 (America/Chicago) for Piper and faster-whisper. The DM is local only: `tableforge-dm` when it is installed, otherwise `gemma4:12b`, plus `nomic-embed-text` for rules search.

Use this doc to rebuild Tableforge on this PC or another Linux box with an NVIDIA GPU.

## What is installed (as of last setup)

| Piece | Location / notes |
| ----- | ---------------- |
| Node 22.23.3 | via mise: `~/.local/share/mise/installs/node/22.23.3/bin` (system Node 26 breaks `better-sqlite3@11`) |
| pnpm | on PATH after Node 22 |
| Ollama 0.35.1 | user-local: `~/.local/bin/ollama` (no sudo; `systemctl` package install needs password) |
| Ollama models | `~/.ollama` — `tableforge-dm` or `gemma4:12b`, and `nomic-embed-text` |
| App checkout | `~/src/tableforge` |
| Host API | `http://127.0.0.1:8787` (also LAN `:8787` if firewall allows) |
| Client UI | `http://0.0.0.0:5173` → open `http://10.1.2.182:5173` from other PCs |
| Piper TTS | `~/.local/share/tableforge/piper-venv` (CLI `piper`), 7 voices in `~/.local/share/tableforge/piper-voices` |
| faster-whisper | `~/.local/share/tableforge/whisper-venv` (Python 3.12 via uv), model `base.en`, shim `scripts/stt-server.py` on `127.0.0.1:8178` |
| Logs | `~/src/tableforge-host.log`, `~/src/tableforge-client.log`, `~/src/tableforge-whisper.log` |

CUDA works: `nvidia-smi` shows the 5070 Ti. Ollama serve binds `127.0.0.1:11434` only — do not expose it.

## Fresh PC bootstrap (no sudo if possible)

```bash
# 1) Node 22 via mise (required — Node 26 native modules fail)
curl https://mise.run | sh
export PATH="$HOME/.local/bin:$PATH"
mise install node@22.23.3
mise use -g node@22.23.3
corepack enable && corepack prepare pnpm@latest --activate

# 2) Ollama user-local (if pacman/sudo blocked)
mkdir -p ~/.local/bin ~/src
# Download latest Linux AMD64 tarball from https://ollama.com/download
# Extract `ollama` into ~/.local/bin and ensure it is executable
export PATH="$HOME/.local/bin:$PATH"
nohup ollama serve > ~/ollama-serve.log 2>&1 &
ollama pull gemma4:12b
ollama pull nomic-embed-text

# 3) App
# Preferred: git clone with GitHub auth
# Fallback when HTTPS clone fails: copy a git bundle from a machine that has access
git clone https://github.com/MontarxDev/tableforge.git ~/src/tableforge
# or: git clone /path/to/tableforge.bundle ~/src/tableforge

cd ~/src/tableforge
pnpm install
export TF_CATALOG_ROOT="$PWD/data/catalogs"
export TF_DB_PATH="$PWD/tableforge.db"
export TF_PORT=8787
```

## Start / stop

```bash
cd ~/src/tableforge
./scripts/omarchy-start.sh   # ollama serve (if needed) + whisper shim + host + Vite
./scripts/omarchy-stop.sh    # stop host + Vite + whisper (leaves ollama running)
```

Health check:

```bash
curl -s http://127.0.0.1:8787/api/health
# expect: ok, ollama:true, llm.provider ollama, llm.model tableforge-dm or gemma4:12b, piper:true, whisper:true
```

`omarchy-start.sh` exports the local defaults itself (all overridable from the environment):
`TF_LLM_BASE_URL=http://127.0.0.1:11434/v1`, `TF_LLM_MODEL=gemma4:12b`, `TF_EMBED_BASE_URL=http://127.0.0.1:11434`,
`TF_EMBED_MODEL=nomic-embed-text`, `TF_PIPER_BIN` (the venv's `piper` when present), `TF_PIPER_VOICES_DIR`,
`TF_TTS_PROVIDER=auto`, `TF_STT_PROVIDER=auto`, `TF_WHISPER_URL=http://127.0.0.1:8178`, and starts
`scripts/stt-server.py` from the whisper venv on loopback. The host log's first lines show
`Rules RAG: … nomic-embed-text` when embeddings are live.

Play from another device on the LAN: **http://10.1.2.182:5173**

## GitHub sync (rebuild insurance)

All code and this runbook live in the private repo. After any change on the box:

```bash
# On the build machine (Grok Bot box has `gh` auth as MontarxDev)
cd /workspace/tableforge   # or your clone
git add -A && git commit -m "…" && git push origin main
```

On Omarchy, if `git pull` fails (no token):

```bash
# From authenticated machine, create a bundle and copy it over
git -C /workspace/tableforge bundle create /tmp/tableforge.bundle --all
# scp / copy to Omarchy, then:
cd ~/src/tableforge && git fetch /path/to/tableforge.bundle && git reset --hard FETCH_HEAD
```

Optional later: `gh auth login` on Omarchy so `git pull` works directly.

## Environment variables

| Var | Default / used value |
| --- | -------------------- |
| `TF_CATALOG_ROOT` | `$PWD/data/catalogs` |
| `TF_DB_PATH` | `$PWD/tableforge.db` |
| `TF_PORT` | `8787` |
| `TF_LLM_BASE_URL` | `http://127.0.0.1:11434/v1` (local Ollama). Cloud base URLs are ignored. |
| `TF_LLM_MODEL` | `gemma4:12b`, until the start script finds `tableforge-dm` |
| `TF_LLM_MODEL_SMART` | `tableforge-dm` when that model is pulled, otherwise `gemma4:12b`. There is no Fast preset. |
| `TF_LLM_API_KEY` | Never read. The start script unsets it, along with `DREAMCATCHER_GROK_API_KEY`, `XAI_API_KEY`, and `TF_XAI_API_KEY`. |
| Legacy aliases | `TF_OLLAMA_BASE_URL` / `TF_OLLAMA_MODEL` still work |

Optional Ollama knobs: `OLLAMA_KEEP_ALIVE=-1` `OLLAMA_MAX_LOADED_MODELS=1` `OLLAMA_HOST=127.0.0.1:11434`

**GPU settings (checked 2026-11-14, Ollama 0.35.1, RTX 5070 Ti Laptop 12 GB):** the start script, the AppImage and the app shell all start `ollama serve` with one parallel slot, two loaded models and keep-alive `-1`, warm the DM, and keep the embedder and Whisper on the CPU. They do **not** set `OLLAMA_FLASH_ATTENTION` or `OLLAMA_KV_CACHE_TYPE`:

- Ollama already starts its runner with `--flash-attn auto`, and the log shows `Flash Attention enabled` on this GPU, so forcing it on adds nothing here and can break on GPUs that lack it.
- **Flash attention setting (2026-11-15):** DM sidebar → Settings → *AI model* → Flash attention (Auto / On / Off). The launchers read it from `ollama-settings.json` (`TF_OLLAMA_SETTINGS`) when they start `ollama serve`, and write that Ollama's PID to `TF_OLLAMA_PIDFILE`. Changing the setting in the app restarts that Ollama (only that PID, and only if it is still `ollama serve`) with the new `OLLAMA_FLASH_ATTENTION`, keeps its other `OLLAMA_*` settings and reloads the DM. An Ollama started some other way is never touched: the app saves the setting and says how to apply it.
- The KV cache stays f16. At 16k context it is about 0.7 GB for the DM, and `q8_0` trades DM quality for VRAM this card doesn't need.

`scripts/omarchy-stop.sh` now also unloads Tableforge's own models (DM, fallback, embedder) through `scripts/ollama-unload-ours.sh`, so the GPU is free for other work after a session. Other apps' models stay loaded, and `ollama serve` keeps running. Set `TF_KEEP_MODELS_LOADED=1` to skip that.

**Context length:** `scripts/omarchy-start.sh` starts `ollama serve` with `OLLAMA_CONTEXT_LENGTH=16384`. The 4096 default truncates the DM prompt once SRD rules text is injected, and answers get worse with no error. If Ollama runs as a systemd service instead, add `Environment=OLLAMA_CONTEXT_LENGTH=16384` to its unit. `ollama ps` shows the active context. The start script warns when a running Ollama doesn't have the setting.

**Tableforge is local-only.** The cloud LLM path (and `scripts/run-box-cloud.sh`) was removed; cloud base URLs are ignored and cloud keys are never read.

## Voices: Piper TTS + Whisper STT (optional)

Text play works without any of this. Once installed, the host finds Piper and Whisper on its own:
`GET /api/voice/status` shows what was **proven** to work, and so does the Voice panel in the UI. Full
design: `docs/voice-and-audio.md`. Installed on Omarchy on 2026-10-05 with the venv options below
(Piper + the 7 voices, faster-whisper `base.en`); `omarchy-start.sh` wires them up.

### 1. Piper (narrator + NPC voices)

```bash
# Either the AUR package (it installs the CLI as `piper-tts`)…
yay -S piper-tts-bin
# …or a self-contained venv (CLI is `piper`):
python -m venv ~/.local/share/tableforge/piper-venv
~/.local/share/tableforge/piper-venv/bin/pip install piper-tts
```

⚠️ Arch's `piper` package in `extra` is the **gaming-mouse configurator**, not TTS. The host checks
`--help` and refuses to use it. If both are installed, set `TF_PIPER_BIN` to the TTS one.

Download the recommended voices. They are all open-licensed; see `docs/AUDIO_CREDITS.md` for each license.

```bash
VOICES=~/.local/share/tableforge/piper-voices; mkdir -p "$VOICES"; cd "$VOICES"
HF=https://huggingface.co/rhasspy/piper-voices/resolve/main/en
for v in en_US/norman/medium en_GB/cori/high en_GB/northern_english_male/medium \
         en_US/joe/medium en_US/john/medium en_US/kristin/medium en_US/libritts_r/medium; do
  loc=${v%%/*}; rest=${v#*/}; name=${rest%%/*}; q=${rest#*/}; f="$loc-$name-$q.onnx"
  curl -fL -o "$f"      "$HF/$v/$f"
  curl -fL -o "$f.json" "$HF/$v/$f.json"
done
ls -lh   # 7 models, ≈ 490 MB
```

Optional: `sudo pacman -S ffmpeg` (very likely already installed). It adds the growl/hiss/fey
effects for creature voices. Without it, those voices play unprocessed.

Quick test:

```bash
echo "The door creaks open." | piper-tts -m ~/.local/share/tableforge/piper-voices/en_US-norman-medium.onnx -f /tmp/t.wav && mpv /tmp/t.wav
```

### 2. Whisper (push-to-talk from phones)

**Option A — whisper.cpp server** (fast on CPU):

```bash
yay -S whisper.cpp            # or build: git clone https://github.com/ggml-org/whisper.cpp && cmake -B build && cmake --build build -j
mkdir -p ~/.local/share/tableforge/whisper && cd $_
curl -fL -o ggml-base.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin
whisper-server -m ggml-base.en.bin --host 127.0.0.1 --port 8178 --convert   # --convert needs ffmpeg (phones send webm/ogg)
```

**Option B — faster-whisper shim** (same API, in this repo):

```bash
python -m venv ~/.local/share/tableforge/whisper-venv
~/.local/share/tableforge/whisper-venv/bin/pip install faster-whisper "av<16"   # av ≥16 breaks faster-whisper's decoder
~/.local/share/tableforge/whisper-venv/bin/python scripts/stt-server.py --model base.en --port 8178
```

To run it at boot, make a user unit like the host's (`~/.config/systemd/user/tableforge-whisper.service`,
`ExecStart=` one of the commands above, `Restart=on-failure`). Then run `systemctl --user enable --now tableforge-whisper`.
Keep it on **127.0.0.1**. The host is the only client.

Phones can record only over HTTPS. Plain-HTTP LAN phones get a "needs HTTPS" note on the mic button.
See `docs/remote-access.md`.

### 3. Host env (add to the tableforge unit / `.env`)

| Var | Value on Omarchy |
|---|---|
| `TF_TTS_PROVIDER` | `auto` (or `piper` to forbid falling back to the cloud) |
| `TF_PIPER_BIN` | only if not on PATH, e.g. `~/.local/share/tableforge/piper-venv/bin/piper` |
| `TF_PIPER_VOICES_DIR` | default `~/.local/share/tableforge/piper-voices` |
| `TF_STT_PROVIDER` | `auto` (or `whisper`) |
| `TF_WHISPER_URL` | default `http://127.0.0.1:8178` |
| `TF_XAI_API_KEY` | **leave unset** so voice stays local |

Check: `curl -s -b <session cookie> http://127.0.0.1:8787/api/voice/status`. Alternatively, open the
campaign → Voice panel. It should say "Voices: local Piper (7/7 voices installed)" and "Push-to-talk: local Whisper".

## Do not

- Expose Ollama `11434` or the Whisper port `8178` beyond loopback.
- Reuse fiscaltoolbox / scrivenfell Cloudflare tunnels for Tableforge.
- Ship PHB / DMG / MM text — SRD CC-BY catalogs only.
- Use system Node 26 for `pnpm install` / host (rebuild native modules under Node 22).

## Smoke test after rebuild

1. `curl -s http://127.0.0.1:8787/api/health` → `ollama: true`
2. UI → register → create campaign → join code
3. Chat (live model) → dice traces
4. Combat start / next / undo
5. Generate map → UVTT export
6. Campaign export / import

## Art assets

Default race×class portraits and SRD monster art live in `data/art/` (WebP). Served by the host at `/api/art/...`. Regenerate with `pnpm generate-art` (needs xAI image API key). See `docs/art-pipeline.md` and `docs/ART_CREDITS.md`.

After pulling large art updates on Omarchy: `git pull` then restart `./scripts/omarchy-start.sh` (no special sync beyond that).

Scene art on Omarchy: with no image key the host logs `Scene art: offline curated backdrops` and the DM/AI `set_scene` picks one of the 20 committed backdrops (`data/art/scenes/`); the DM can still upload custom scene art. To paint scenes in the cloud from Omarchy set `TF_IMAGE_API_KEY` (xAI key). Cinematic moment cards work fully offline.

NPCs, journal & recaps on Omarchy: offline, `introduce_npc` uses the 16 committed generic NPC busts (`data/art/npcs/`) or species×class portraits, and the important-NPC name card shows at once with that preset. "Previously on…" uses the template recap built from the event log (a cloud LLM writes richer beats). With `TF_IMAGE_API_KEY` set, NPC busts are painted (8 per session by default, `TF_NPC_MAX_PER_SESSION`). After pulling, restart the host: the SQLite tables are created automatically. See `docs/npcs-journal-recap.md`.

## No internet dependency

The DM, rules lookups, battle maps, lighting, starter adventures, scene backdrops and NPC portraits all work offline on Omarchy:

- **DM model:** local Ollama `tableforge-dm`, or `gemma4:12b` when that model is not installed.
- **Rules embeddings:** `nomic-embed-text`, also local.
- **Everything else:** SRD JSON, generated maps and the curated art in `data/art/` are all on disk.

To check this yourself while a game is running:

```bash
ss -tnp | grep "$(pgrep -f 'packages/host' | head -1)"   # expect only 127.0.0.1:11434 and LAN clients
```

Cloud keys (`TF_LLM_API_KEY`, image or voice keys) are **not** set on Omarchy. With none set, `set_scene` picks a curated backdrop instead of painting one, and voice falls back to the browser.
