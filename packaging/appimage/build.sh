#!/usr/bin/env bash
# Build a lean Tableforge AppImage (x86_64). Model weights are NOT included.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG="$(cd "$(dirname "$0")" && pwd)"
OUT="${TF_APPIMAGE_OUT:-$ROOT/dist/appimage}"
WORKDIR="${TF_APPIMAGE_WORKDIR:-$OUT/work}"
APPDIR="$WORKDIR/Tableforge.AppDir"
ARCH=x86_64
NODE_VER="${TF_APPIMAGE_NODE:-v22.23.3}"
PIPER_TAG="${TF_APPIMAGE_PIPER_TAG:-v1.2.0}"
VOICE="${TF_APPIMAGE_VOICE:-en_US-lessac-medium}"
SKIP_PIPER="${TF_APPIMAGE_SKIP_PIPER:-0}"
SKIP_APPIMAGETOOL="${TF_APPIMAGE_SKIP_APPIMAGETOOL:-0}"

echo "==> Tableforge AppImage build (lean; models downloaded on first run)"
echo "    ROOT=$ROOT"
echo "    OUT=$OUT"

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing $1"; exit 1; }; }
need curl; need tar; need install

copy_tree() {
  # $1 src $2 dst — prefer rsync, else cp -a
  local src="$1" dst="$2"
  mkdir -p "$dst"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete "${@:3}" "$src" "$dst"
  else
    rm -rf "$dst"
    mkdir -p "$(dirname "$dst")"
    cp -a "$src" "$dst"
  fi
}


export PATH="${HOME}/.local/share/mise/installs/node/22.23.3/bin:${HOME}/.local/bin:${PATH}"
if ! command -v pnpm >/dev/null 2>&1; then
  for d in "${HOME}"/.local/share/mise/installs/node/*/bin; do
    [ -x "$d/pnpm" ] && export PATH="$PATH:$d" && break
  done
fi
need node; need pnpm

mkdir -p "$OUT" "$WORKDIR"
rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/lib/tableforge" "$APPDIR/usr/bin" "$APPDIR/usr/share/applications" "$APPDIR/usr/share/icons/hicolor/256x256/apps"

# --- Build client ---
echo "==> pnpm install + client build"
cd "$ROOT"
pnpm install --frozen-lockfile=false
pnpm --filter @tableforge/client build

# --- Stage app tree ---
LIB="$APPDIR/usr/lib/tableforge"
echo "==> Stage app into AppDir"
mkdir -p "$LIB/packages" "$LIB/data" "$LIB/scripts" "$LIB/setup-ui" "$LIB/runtime"
# packages (host+shared source; client dist only)
stage_pkg() {
  local src="$1" dst="$2"
  rm -rf "$dst"
  mkdir -p "$dst"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --exclude node_modules --exclude dist --exclude '*.test.ts' "$src/" "$dst/"
  else
    cp -a "$src/." "$dst/"
    rm -rf "$dst/node_modules" "$dst/dist"
    find "$dst" -name '*.test.ts' -delete 2>/dev/null || true
  fi
}
stage_pkg "$ROOT/packages/host" "$LIB/packages/host"
stage_pkg "$ROOT/packages/shared" "$LIB/packages/shared"
rm -rf "$LIB/client-dist"
mkdir -p "$LIB/client-dist"
cp -a "$ROOT/packages/client/dist/." "$LIB/client-dist/"
mkdir -p "$LIB/data"
# Ship every bundled data tree the host reads at runtime (catalogs, themes, art, house, ...).
# Do not pack data/uploads - AppRun points TF_UPLOAD_ROOT at user data.
for d in "$ROOT/data"/*; do
  [ -d "$d" ] || continue
  name=$(basename "$d")
  [ "$name" = "uploads" ] && continue
  rm -rf "$LIB/data/$name"
  cp -a "$d" "$LIB/data/"
done
if [ -d "$ROOT/packages/client/public/audio" ]; then
  mkdir -p "$LIB/client-dist/audio"
  cp -a "$ROOT/packages/client/public/audio/." "$LIB/client-dist/audio/" || true
fi
cp "$ROOT/package.json" "$LIB/package.json"
cp "$ROOT/pnpm-workspace.yaml" "$LIB/pnpm-workspace.yaml" 2>/dev/null || true
cp "$ROOT/pnpm-lock.yaml" "$LIB/pnpm-lock.yaml" 2>/dev/null || true
cp "$ROOT/scripts/stt-server.py" "$LIB/scripts/stt-server.py"
cp "$PKG/scripts/"*.sh "$PKG/scripts/"*.mjs "$LIB/scripts/"
cp -a "$PKG/setup-ui/." "$LIB/setup-ui/"
chmod +x "$LIB/scripts/"*.sh "$LIB/scripts/"*.mjs 2>/dev/null || true

# Prod package.json for the AppDir, derived from the host's own dependencies so it can't drift
# (a hand-kept list missed jsonrepair and the packaged host died at start). Workspace packages are
# copied in after npm; optional dynamic imports (lancedb behind TF_EMBED) stay out to keep it small.
node -e '
const fs = require("fs");
const h = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const OPTIONAL = new Set(["@lancedb/lancedb"]);
const deps = {};
for (const [k, v] of Object.entries(h.dependencies || {})) if (!String(v).startsWith("workspace:") && !OPTIONAL.has(k)) deps[k] = v;
deps.tsx = (h.devDependencies || {}).tsx || "^4.19.1";
fs.writeFileSync(process.argv[2], JSON.stringify({ name: "tableforge-appimage", private: true, type: "module", packageManager: "pnpm@9.12.0", dependencies: deps }, null, 2) + "\n");
' "$ROOT/packages/host/package.json" "$LIB/package.json"
echo "    AppDir deps: $(node -e 'console.log(Object.keys(require(process.argv[1]).dependencies).join(", "))' "$LIB/package.json")"

# --- Bundle Node ---
echo "==> Fetch Node ${NODE_VER} linux-x64"
NODE_TGZ="$WORKDIR/node-${NODE_VER}-linux-x64.tar.gz"
NODE_URL="https://nodejs.org/dist/${NODE_VER}/node-${NODE_VER}-linux-x64.tar.gz"
if [ ! -f "$NODE_TGZ" ]; then
  curl -fL --progress-bar "$NODE_URL" -o "$NODE_TGZ"
fi
rm -rf "$WORKDIR/node-extract"
mkdir -p "$WORKDIR/node-extract"
tar -xzf "$NODE_TGZ" -C "$WORKDIR/node-extract"
mkdir -p "$LIB/runtime/node"
cp -a "$WORKDIR/node-extract/node-${NODE_VER}-linux-x64/." "$LIB/runtime/node/"

# Install prod deps with bundled node
echo "==> npm install --omit=dev (bundled Node)"
export PATH="$LIB/runtime/node/bin:$PATH"
cd "$LIB"
if command -v g++ >/dev/null 2>&1; then
  npm install --omit=dev --no-fund --no-audit
else
  echo "No g++ — npm install --ignore-scripts, then copy native addons from workspace"
  npm install --omit=dev --ignore-scripts --no-fund --no-audit
  copy_native() {
    local name="$1"
    local src
    src="$(find "$ROOT/node_modules/.pnpm" -path "*/node_modules/${name}/package.json" 2>/dev/null | head -1 || true)"
    [ -n "$src" ] || return 0
    local dir
    dir="$(dirname "$src")"
    mkdir -p "$LIB/node_modules/$name"
    cp -a "$dir/." "$LIB/node_modules/$name/"
  }
  copy_native better-sqlite3
  copy_native sharp
  for img in "$ROOT"/node_modules/.pnpm/@img+*sharp*/node_modules/@img/*; do
    [ -d "$img" ] || continue
    mkdir -p "$LIB/node_modules/@img"
    cp -a "$img" "$LIB/node_modules/@img/" 2>/dev/null || true
  done
fi
test -d "$LIB/node_modules/tsx" || npm install tsx@4.19.1 --omit=dev --ignore-scripts --no-fund --no-audit
# AFTER npm: workspace shared package (npm would wipe a pre-seeded copy)
mkdir -p "$LIB/node_modules/@tableforge"
rm -rf "$LIB/node_modules/@tableforge/shared"
cp -a "$LIB/packages/shared" "$LIB/node_modules/@tableforge/shared"
# Fail the build (not the user's first launch) if any statically imported package is missing.
node "$ROOT/scripts/appimage-check-deps.mjs" "$LIB"

# --- Piper + one default voice (not LLM weights) ---
if [ "$SKIP_PIPER" != "1" ]; then
  echo "==> Fetch Piper + voice ${VOICE}"
  PIPER_DIR="$LIB/runtime/piper"
  mkdir -p "$PIPER_DIR/voices"
  # Official piper releases: linux_x86_64.tar.gz
  PIPER_URL="https://github.com/rhasspy/piper/releases/download/${PIPER_TAG}/piper_amd64.tar.gz"
  curl -fL --progress-bar "$PIPER_URL" -o "$WORKDIR/piper.tgz" || {
    echo "WARN: Piper download failed — AppImage will rely on system piper / first-run"
    SKIP_PIPER=1
  }
  if [ "$SKIP_PIPER" != "1" ]; then
    tar -xzf "$WORKDIR/piper.tgz" -C "$WORKDIR"
    # tarball usually unpacks to ./piper/
    if [ -d "$WORKDIR/piper" ]; then
      cp -a "$WORKDIR/piper/." "$PIPER_DIR/"
    else
      tar -tzf "$WORKDIR/piper.tgz" | head
      cp -a "$WORKDIR"/piper/. "$PIPER_DIR/" 2>/dev/null || true
    fi
    chmod +x "$PIPER_DIR/piper" 2>/dev/null || true
    VOICE_B="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium"
    curl -fL --progress-bar "${VOICE_B}/${VOICE}.onnx" -o "$PIPER_DIR/voices/${VOICE}.onnx"
    curl -fL --progress-bar "${VOICE_B}/${VOICE}.onnx.json" -o "$PIPER_DIR/voices/${VOICE}.onnx.json"
  fi
fi

# --- Electron one-app shell (window, splash, tray, single instance, clean shutdown) ---
ELECTRON_VER="${TF_APPIMAGE_ELECTRON:-33.4.11}"
if [ "$ELECTRON_VER" != "0" ]; then
  echo "==> Fetch Electron ${ELECTRON_VER}"
  EZIP="$WORKDIR/electron-v${ELECTRON_VER}-linux-x64.zip"
  [ -f "$EZIP" ] || curl -fL --progress-bar "https://github.com/electron/electron/releases/download/v${ELECTRON_VER}/electron-v${ELECTRON_VER}-linux-x64.zip" -o "$EZIP"
  rm -rf "$LIB/electron"; mkdir -p "$LIB/electron"
  (cd "$LIB/electron" && python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall('.')" "$EZIP")
  chmod +x "$LIB/electron/electron" "$LIB/electron/chrome_crashpad_handler" 2>/dev/null || true
  rm -f "$LIB/electron/chrome-sandbox"
  rm -rf "$LIB/shell"; mkdir -p "$LIB/shell"
  cp "$ROOT/packaging/electron/"{main.js,ollama-reap.js,splash.html,package.json} "$LIB/shell/"
  cp "$PKG/icons/tableforge.png" "$LIB/shell/icon.png"
fi

# --- AppRun / desktop / icon ---
install -m 755 "$PKG/AppRun" "$APPDIR/AppRun"
install -m 644 "$PKG/tableforge.desktop" "$APPDIR/tableforge.desktop"
install -m 644 "$PKG/tableforge.desktop" "$APPDIR/usr/share/applications/tableforge.desktop"
install -m 644 "$PKG/icons/tableforge.png" "$APPDIR/tableforge.png"
install -m 644 "$PKG/icons/tableforge.png" "$APPDIR/usr/share/icons/hicolor/256x256/apps/tableforge.png"
# Symlink for appimagetool
ln -sfn usr/share/applications/tableforge.desktop "$APPDIR/tableforge.desktop" 2>/dev/null || true
cp "$PKG/icons/tableforge.png" "$APPDIR/.DirIcon"

# Wrapper on PATH inside image
cat > "$APPDIR/usr/bin/tableforge" <<'WRAP'
#!/bin/sh
exec "$(dirname "$0")/../../AppRun" "$@"
WRAP
chmod +x "$APPDIR/usr/bin/tableforge"

# Marker: no model weights
cat > "$LIB/NO_MODEL_WEIGHTS.txt" <<'TXT'
This AppImage does not contain LLM or embedding model weights.
On first launch, open the setup UI to download:
  - gemma4:12b (Smart DM, required)
  - nomic-embed-text (rules search)
Weights are stored by Ollama under ~/.ollama and reused offline afterward.
TXT

# --- appimagetool ---
VERSION="${TF_APPIMAGE_VERSION:-$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo 0.1.0)}"
ARTIFACT="$OUT/Tableforge-${VERSION}-${ARCH}.AppImage"

if [ "$SKIP_APPIMAGETOOL" = "1" ]; then
  echo "==> Skipping appimagetool; AppDir at $APPDIR"
  echo "$APPDIR" > "$OUT/AppDir.path"
  du -sh "$APPDIR"
  exit 0
fi

TOOL="$WORKDIR/appimagetool"
if [ ! -x "$TOOL" ]; then
  echo "==> Fetch appimagetool"
  curl -fL --progress-bar \
    "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage" \
    -o "$TOOL"
  chmod +x "$TOOL"
fi

# Stub `file(1)` when missing (minimal containers)
export PATH="$PKG/bin:$PATH"

echo "==> Pack AppImage"
cd "$WORKDIR"
# Extract appimagetool if FUSE unavailable
if ! "$TOOL" --appimage-extract >/dev/null 2>&1 && [ ! -d "$WORKDIR/squashfs-root" ]; then
  true
fi
set +e
if [ -x "$WORKDIR/squashfs-root/AppRun" ]; then
  ARCH=x86_64 "$WORKDIR/squashfs-root/AppRun" "$APPDIR" "$ARTIFACT"
else
  ARCH=x86_64 "$TOOL" --appimage-extract-and-run "$APPDIR" "$ARTIFACT" 2>&1 ||   ARCH=x86_64 "$TOOL" "$APPDIR" "$ARTIFACT" 2>&1
fi
PACK_RC=$?
set -e
if [ "$PACK_RC" -ne 0 ] || [ ! -f "$ARTIFACT" ]; then
  echo "WARN: appimagetool pack failed (rc=$PACK_RC) — shipping AppDir tarball"
  ARTIFACT=""
fi

# Always keep a portable AppDir archive (works even when appimagetool/FUSE unavailable)
TAR="$OUT/Tableforge-${VERSION}-${ARCH}.AppDir.tar.gz"
echo "==> Archive AppDir → $TAR"
tar -czf "$TAR" -C "$WORKDIR" Tableforge.AppDir
ls -lh "$TAR"

if [ -f "$ARTIFACT" ]; then
  chmod +x "$ARTIFACT"
  ls -lh "$ARTIFACT"
  echo "$ARTIFACT" > "$OUT/latest.path"
  echo "OK AppImage $ARTIFACT"
else
  echo "$TAR" > "$OUT/latest.path"
  echo "OK AppDir archive $TAR (AppImage pack skipped or failed)"
fi
du -sh "$APPDIR" || true
