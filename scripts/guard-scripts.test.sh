#!/usr/bin/env bash
# CI check: test-instance.sh refuses protected ports and stops by exact PID; no script kills by name.
set -euo pipefail
cd "$(dirname "$0")/.."
S=scripts/test-instance.sh
for p in 8787 5173; do if $S start ci-guard "$p" -- sleep 30 2>/dev/null; then echo "FAIL: port $p allowed"; exit 1; fi; done
$S start ci-guard 18999 -- sleep 30
pid="$(cat .run/ci-guard.pid)"; kill -0 "$pid"
$S stop ci-guard
if kill -0 "$pid" 2>/dev/null; then echo "FAIL: PID $pid still alive"; exit 1; fi
if git grep -nE '^\s*[^#]*\b(pkill|killall)\b' -- 'scripts/*.sh' 'packaging/**/*.sh' packaging/appimage/AppRun ':!scripts/guard-scripts.test.sh'; then
  echo "FAIL: kill-by-name found above; stop processes by exact PID"; exit 1
fi
# ollama-has-model: bare names match name:latest; tagged names stay exact.
H=scripts/ollama-has-model.sh
tags='{"models":[{"name":"tableforge-dm:latest","model":"tableforge-dm:latest"},{"name":"gemma4:12b","model":"gemma4:12b"}]}'
"$H" "$tags" "tableforge-dm" || { echo "FAIL: tableforge-dm should match tableforge-dm:latest"; exit 1; }
"$H" "$tags" "tableforge-dm:latest" || { echo "FAIL: exact tableforge-dm:latest should match"; exit 1; }
"$H" "$tags" "gemma4:12b" || { echo "FAIL: gemma4:12b should match"; exit 1; }
if "$H" "$tags" "gemma4"; then echo "FAIL: bare gemma4 must not match gemma4:12b"; exit 1; fi
if "$H" "$tags" "missing-model"; then echo "FAIL: missing model reported pulled"; exit 1; fi
if "$H" "$tags" "tableforge-dm-v6"; then echo "FAIL: tableforge-dm-v6 must not match tableforge-dm:latest"; exit 1; fi
# Selective PR #8 ports on omarchy-start.sh: non-GPU only. Flash attention / q8_0 KV stay off.
ST=scripts/omarchy-start.sh
for n in OLLAMA_NUM_PARALLEL OLLAMA_MAX_LOADED_MODELS OLLAMA_KEEP_ALIVE TF_NUM_CTX TF_OLLAMA_KEEP_ALIVE; do
  grep -q "$n" "$ST" || { echo "FAIL: $ST missing $n"; exit 1; }
done
grep -F 'keep_alive\":-1' "$ST" || { echo "FAIL: $ST must warm the DM with JSON keep_alive -1"; exit 1; }
grep -F 'num_gpu\":0' "$ST" || { echo "FAIL: $ST must pin the embedder with num_gpu 0"; exit 1; }
grep -q 'ollama-has-model.sh' "$ST" || { echo "FAIL: $ST must use ollama-has-model.sh"; exit 1; }
grep -q -- '--device cpu' "$ST" && grep -q -- '--compute-type int8' "$ST" || { echo "FAIL: $ST must start whisper on CPU/int8"; exit 1; }
grep -q 'HF_HUB_OFFLINE=1' "$ST" || { echo "FAIL: $ST missing HF_HUB_OFFLINE"; exit 1; }
# Flash attention follows the app setting only (round 8); the KV cache type stays Ollama's.
if grep -q 'OLLAMA_KV_CACHE_TYPE' "$ST"; then echo "FAIL: $ST must not set the KV cache type"; exit 1; fi
if grep -qE '^[^#]*OLLAMA_FLASH_ATTENTION=' "$ST" && ! grep -q 'tf_flash_setting' "$ST"; then echo "FAIL: $ST may set flash attention only from the app setting"; exit 1; fi
grep -q 'TF_OLLAMA_PIDFILE' "$ST" || { echo "FAIL: $ST must record the Ollama it starts (TF_OLLAMA_PIDFILE)"; exit 1; }
grep -q 'cpu-threads' scripts/stt-server.py || { echo "FAIL: stt-server.py missing --cpu-threads"; exit 1; }

# PR #8 ports in the packaged app: Smart is chosen after Ollama is up (not pre-set to stock gemma), DM warmed,
# embedder on CPU, whisper on CPU/int8, server vars set. Flash attention / KV cache are left to Ollama.
AR=packaging/appimage/AppRun; EM=packaging/electron/main.js
if grep -qE '^export TF_LLM_MODEL_SMART="\$\{TF_LLM_MODEL_SMART:-' "$AR"; then echo "FAIL: $AR must not pre-set TF_LLM_MODEL_SMART (the Electron shell would never pick tableforge-dm)"; exit 1; fi
for f in "$AR" "$EM"; do
  for n in OLLAMA_NUM_PARALLEL OLLAMA_MAX_LOADED_MODELS OLLAMA_KEEP_ALIVE TF_NUM_CTX TF_OLLAMA_KEEP_ALIVE; do grep -q "$n" "$f" || { echo "FAIL: $f missing $n"; exit 1; }; done
  grep -q -- 'compute-type' "$f" && grep -q 'HF_HUB_OFFLINE' "$f" || { echo "FAIL: $f must start whisper on CPU/int8 offline"; exit 1; }
  grep -q 'num_gpu' "$f" || { echo "FAIL: $f must pin the embedder to the CPU"; exit 1; }
  if grep -qE '^[^#/]*OLLAMA_KV_CACHE_TYPE' "$f"; then echo "FAIL: $f must leave the KV cache to Ollama"; exit 1; fi
  if grep -qE '^[^#/]*OLLAMA_FLASH_ATTENTION' "$f" && ! grep -qE 'tf_flash_setting|flashSetting' "$f"; then echo "FAIL: $f may set flash attention only from the app setting"; exit 1; fi
  grep -q 'TF_OLLAMA_PIDFILE' "$f" || { echo "FAIL: $f must tell the host which Ollama it started (TF_OLLAMA_PIDFILE)"; exit 1; }
done
grep -q 'tableforge-dm' "$AR" || { echo "FAIL: $AR must prefer tableforge-dm when installed"; exit 1; }
grep -q 'cloudflared tunnel' scripts/omarchy-stop.sh || { echo "FAIL: omarchy-stop.sh must still stop a leftover remote-play tunnel"; exit 1; }

# ollama-unload-ours.sh: unloads only Tableforge's loaded models, never other apps' models.
FAKE="$(mktemp -d)"; trap 'rm -rf "$FAKE"' EXIT
cat >"$FAKE/curl" <<'EOF'
#!/usr/bin/env bash
for a in "$@"; do case "$a" in */api/ps) echo '{"models":[{"name":"tableforge-dm:latest"},{"name":"nomic-embed-text:latest"},{"name":"llava:7b"}]}'; exit 0 ;; esac; done
prev=""; for a in "$@"; do [ "$prev" = "-d" ] && echo "$a" >>"$FAKE_LOG"; prev="$a"; done
EOF
chmod +x "$FAKE/curl"
out="$(PATH="$FAKE:$PATH" FAKE_LOG="$FAKE/log" scripts/ollama-unload-ours.sh)"
[ "$out" = "tableforge-dm:latest nomic-embed-text:latest" ] || { echo "FAIL: unload printed '$out'"; exit 1; }
grep -q '"model":"tableforge-dm:latest","keep_alive":0' "$FAKE/log" || { echo "FAIL: DM not unloaded"; exit 1; }
grep -q '"model":"nomic-embed-text:latest","keep_alive":0,"input"' "$FAKE/log" || { echo "FAIL: embedder not unloaded via /api/embed"; exit 1; }
if grep -q "llava" "$FAKE/log"; then echo "FAIL: another app's model was unloaded"; exit 1; fi
rm -f "$FAKE/log"
[ -z "$(PATH="$FAKE:$PATH" FAKE_LOG="$FAKE/log" TF_KEEP_MODELS_LOADED=1 scripts/ollama-unload-ours.sh)" ] && [ ! -f "$FAKE/log" ] || { echo "FAIL: TF_KEEP_MODELS_LOADED=1 must skip"; exit 1; }

# make-ollama.sh: keeps the stock multi-line LICENSE block whole and appends the SRD attribution + data card.
cat >"$FAKE/ollama" <<'EOF2'
#!/usr/bin/env bash
if [ "$1" = show ]; then printf '%s\n' 'FROM /b/base' 'FROM /b/proj' 'RENDERER gemma4' 'PARAMETER num_ctx 8192' 'LICENSE """' 'Gemma Terms' '"""'; exit 0; fi
echo "$*" >"$FAKE_LOG"
EOF2
chmod +x "$FAKE/ollama"; mkdir -p "$FAKE/run"
FAKE_LOG="$FAKE/created" OLLAMA="$FAKE/ollama" bash scripts/dm-train/make-ollama.sh "$FAKE/run" >/dev/null
MF="$FAKE/run/Modelfile"
[ "$(grep -c '^LICENSE """' "$MF")" = 2 ] && [ "$(grep -c '"""' "$MF")" = 4 ] || { echo "FAIL: Modelfile LICENSE blocks unbalanced"; cat "$MF"; exit 1; }
grep -q 'Gemma Terms' "$MF" && grep -q 'System Reference Document 5.2.1' "$MF" || { echo "FAIL: Modelfile missing stock license or SRD attribution"; exit 1; }
if grep -q 'PARAMETER num_ctx' "$MF"; then echo "FAIL: stock num_ctx must be dropped"; exit 1; fi
grep -q '^create tableforge-dm -f' "$FAKE/created" || { echo "FAIL: make-ollama did not create tableforge-dm"; exit 1; }

# appimage-check-deps: a statically imported package missing from the AppDir fails the build.
AD="$(mktemp -d)"; trap 'rm -rf "$FAKE" "$AD"' EXIT
mkdir -p "$AD/packages/host/src/ai" "$AD/packages/shared/src" "$AD/node_modules/hono"
printf 'import { Hono } from "hono";\nimport { jsonrepair } from "jsonrepair";\nimport fs from "node:fs";\nconst opt = await import("@lancedb/lancedb").catch(() => null);\n' > "$AD/packages/host/src/ai/x.ts"
echo '{}' > "$AD/node_modules/hono/package.json"
if node scripts/appimage-check-deps.mjs "$AD" 2>/dev/null; then echo "FAIL: missing jsonrepair not caught"; exit 1; fi
mkdir -p "$AD/node_modules/jsonrepair" && echo '{}' > "$AD/node_modules/jsonrepair/package.json"
node scripts/appimage-check-deps.mjs "$AD" >/dev/null || { echo "FAIL: complete AppDir rejected (dynamic import must stay optional)"; exit 1; }
grep -q 'packages/host/package.json" "$LIB/package.json"' packaging/appimage/build.sh || { echo "FAIL: AppDir deps must be derived from the host package.json"; exit 1; }

node scripts/guard-offline.test.mjs
node scripts/guard-repo.test.mjs
node scripts/guard-repo.mjs

echo "guard-scripts: OK"
