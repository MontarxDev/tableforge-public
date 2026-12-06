#!/usr/bin/env bash
# LAN HTTPS for in-room phones (secure origin → browser mic / push-to-talk without a tunnel).
#   ./scripts/lan-cert.sh            → certs in ~/.local/share/tableforge/tls/
# Uses mkcert when installed (trusted once you install its root CA on each phone), otherwise a
# self-signed certificate (phones show a warning you must accept). Then start the host with:
#   TF_HTTPS_CERT=~/.local/share/tableforge/tls/cert.pem TF_HTTPS_KEY=~/.local/share/tableforge/tls/key.pem ./scripts/omarchy-start.sh
# and open https://<this-pc-ip>:8443 on phones (the host serves the built client there).
set -euo pipefail
OUT="${TF_TLS_DIR:-$HOME/.local/share/tableforge/tls}"
mkdir -p "$OUT"
LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}')"
HOST="$(hostname)"
NAMES=(localhost 127.0.0.1 "$HOST" "$HOST.local")
[ -n "$LAN_IP" ] && NAMES+=("$LAN_IP")
if command -v mkcert >/dev/null 2>&1; then
  mkcert -cert-file "$OUT/cert.pem" -key-file "$OUT/key.pem" "${NAMES[@]}"
  echo "mkcert certificate for: ${NAMES[*]}"
  echo "Trust it on phones: copy $(mkcert -CAROOT)/rootCA.pem to the phone and install it as a CA certificate."
else
  SAN=""
  for n in "${NAMES[@]}"; do
    if [[ "$n" =~ ^[0-9.]+$ ]]; then SAN+="IP:$n,"; else SAN+="DNS:$n,"; fi
  done
  openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \
    -keyout "$OUT/key.pem" -out "$OUT/cert.pem" -subj "/CN=Tableforge on $HOST" \
    -addext "subjectAltName=${SAN%,}" >/dev/null 2>&1
  echo "Self-signed certificate for: ${NAMES[*]} (phones will warn once; accept to continue)."
fi
chmod 600 "$OUT/key.pem"
echo "TF_HTTPS_CERT=$OUT/cert.pem TF_HTTPS_KEY=$OUT/key.pem"
echo "Build the client once for HTTPS serving: pnpm --filter @tableforge/client build"
