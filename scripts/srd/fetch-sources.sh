#!/usr/bin/env bash
# Rebuild the D&D SRD catalogs from the official sources.
#   1. Download the official SRD 5.2.1 and 5.1 PDFs (CC-BY-4.0) and check their sha256.
#   2. Clone 5e-bits/5e-database at the pinned commit (structured SRD JSON, MIT).
#   3. Extract rules chunks and the PDF index from SRD 5.2.1 (needs Python with PyMuPDF).
#   4. Build data/catalogs/dnd.srd521.ccby.v1 and dnd.srd51.ccby.v1.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CACHE="${SRD_CACHE:-$ROOT/.srd-cache}"
mkdir -p "$CACHE"
cd "$CACHE"

src() { node -e "const s=require('$ROOT/scripts/srd/sources.json');console.log($1)"; }

fetch_pdf() {
  local url="$1" sha="$2" out="$3"
  [ -f "$out" ] || curl -fL --retry 3 -o "$out" "$url"
  echo "$sha  $out" | sha256sum -c -
}
fetch_pdf "$(src 's.srd521.pdf.url')" "$(src 's.srd521.pdf.sha256')" SRD_CC_v5.2.1.pdf
fetch_pdf "$(src 's.srd51.pdf.url')" "$(src 's.srd51.pdf.sha256')" SRD_CC_v5.1.pdf

COMMIT="$(src 's.fiveEDatabase.commit')"
if [ ! -d 5e-database/.git ]; then
  git clone --filter=blob:none https://github.com/5e-bits/5e-database.git 5e-database
fi
git -C 5e-database fetch -q origin "$COMMIT" || true
git -C 5e-database checkout -q "$COMMIT"

if [ ! -x venv/bin/python ]; then
  python3 -m venv venv
  venv/bin/pip install -q pymupdf
fi
venv/bin/python "$ROOT/scripts/srd/extract_srd521_pdf.py" SRD_CC_v5.2.1.pdf out521

cd "$ROOT"
SRD_CACHE="$CACHE" node scripts/srd/build-catalogs.mjs
echo "Done. See data/catalogs/dnd.srd521.ccby.v1/VERIFY.md and data/catalogs/dnd.srd51.ccby.v1/VERIFY.md"
