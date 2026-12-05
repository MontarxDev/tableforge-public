# Tableforge remote access (Phase 6)

LAN play: bind host to LAN IP only when trusted; default remains `127.0.0.1`.

Recommended remote options (pick one):

1. **Tailscale** — install on Omarchy + players; share MagicDNS name; no public ports.
2. **Cloudflare Tunnel** — only if you intentionally want HTTPS ingress; do **not** reuse fiscaltoolbox/scrivenfell Cloudflare configs.

Never expose Ollama (11434), STT (8178), or TTS (8179) beyond loopback.
