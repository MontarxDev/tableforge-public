#!/bin/sh
# Stand-in for cloudflared in tests: prints what a quick tunnel prints, then idles until killed.
if [ "$1" = "--version" ]; then echo "cloudflared version 2026.9.1 (built 2026-09-20)"; exit 0; fi
echo "2026-10-06T12:00:00Z INF Requesting new quick Tunnel on trycloudflare.com..." >&2
echo "2026-10-06T12:00:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |" >&2
echo "2026-10-06T12:00:01Z INF |  https://brave-otter-lantern.trycloudflare.com                                             |" >&2
sleep 0.2
echo "2026-10-06T12:00:02Z INF Registered tunnel connection connIndex=0 connection=abc event=0 ip=198.41.200.13 location=ord08 protocol=quic" >&2
exec sleep 600
