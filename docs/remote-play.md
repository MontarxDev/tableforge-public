# Play from anywhere (remote play)

Friends outside your Wi-Fi can join the table, and phones get **HTTPS**, which browsers require before the mic (push-to-talk and Whisper speech-to-text) will work. Tableforge uses a **Cloudflare Tunnel**: `cloudflared` runs on the host computer, makes an outbound connection to Cloudflare, and Cloudflare serves your table at an `https://` address. No router ports are opened.

## Quick start (no account)

1. Install cloudflared once:

   | Platform | Install |
   | --- | --- |
   | Arch / Omarchy | `sudo pacman -S cloudflared`, or `TF_INSTALL_CLOUDFLARED=1 ./scripts/omarchy-setup.sh` |
   | macOS | `brew install cloudflared` |
   | Debian / Ubuntu | Cloudflare's apt repo (pkg.cloudflare.com) or the `.deb` from github.com/cloudflare/cloudflared/releases |
   | Windows | `winget install --id Cloudflare.cloudflared` |

2. Start Tableforge as usual (launcher or `./scripts/omarchy-start.sh`).
3. On the **host computer**, open the DM view and go to Party → **Play from anywhere**. Turn on **Remote play**.
   - The first time, the host builds the player app (about a minute), because remote play never exposes the Vite dev server.
   - Then it opens a quick tunnel and shows an `https://<random-words>.trycloudflare.com` link, a **QR code** for `/j/<join code>`, **Copy link** / **Copy invite**, **Copy portable invite** (`tf1_…` for store apps), and **New code**.
4. Send the invite (HTTPS link, portable `tf1_…` token, or `tableforge://` deep link). Friends open it in a browser, PWA, or the [store app](./mobile-stores.md), sign in or register, and land on their sheet. The table screen's join QR also switches to the HTTPS link while remote play is on.
5. Turn the switch off, or stop Tableforge, and the link is gone. The host kills its `cloudflared` child on exit, and `omarchy-stop.sh` also stops a leftover one. The next start gives a **new** random link.

The quick link also works **in the room**. It is the simplest way to get the phone mic working on the LAN.

## Your own domain (named tunnel, optional)

For a stable address such as `https://table.example.com`, create a tunnel yourself in the Cloudflare dashboard (Zero Trust → Networks → Tunnels). Tableforge does not create Cloudflare resources for you.

- Point its public hostname at `http://127.0.0.1:8787`, the host port. Never point it at `:5173`.
- Then set either token mode or locally managed mode:

```bash
# token mode (dashboard-managed tunnel)
export TF_CF_TUNNEL_TOKEN='<token from the dashboard>'   # passed to cloudflared via env, never argv; never logged
export TF_REMOTE_PUBLIC_URL='https://table.example.com'
# or locally-managed: `cloudflared tunnel login && cloudflared tunnel create tableforge`, route DNS, then
export TF_CF_TUNNEL_NAME=tableforge
export TF_REMOTE_PUBLIC_URL='https://table.example.com'
```

The DM panel then offers **Quick link** or **My domain**. `TF_REMOTE_AUTOSTART=1` brings the tunnel up with the host. Use this for a standing named tunnel, and build the client first (`pnpm --filter @tableforge/client build`).

## What's exposed, and what isn't

The tunnel targets the host port, which serves the **built client** (`packages/client/dist`, rebuilt automatically when sources are newer) plus the API.

**How remote requests are recognized:**

- Cloudflare stamps every request with `cf-connecting-ip` / `cf-ray`, and the request carries the tunnel's hostname. Either one marks the request as remote.
- A remote client can't strip those headers, and faking them on the LAN only makes a request *more* restricted.
- `TF_REMOTE_STRICT=1` treats every non-loopback client as remote. Use it if you put another proxy in front.

**Through the tunnel:**

| Allowed | Refused |
| --- | --- |
| Register/sign in, join with a code (`/api/join`, `/j/CODE`), and everything the player and table views need. Campaign membership is still enforced per route, as on the LAN. | **Host-only, even for the DM:** turning remote play on, creating campaigns, importing campaigns (`/api/campaign-import`, `/api/campaigns/import`), starting tutorials. |
| | **DM of that campaign only:** backups/restore, campaign file export, legacy export, secrets, scenes, memory, roll overrides, join-code issue/rotate, XP awards; campaign/settings/maps/shops/loot/handout writes. |
| | **Any DM only:** remote status/stop, art upload. |
| | `/api/health` answers only `{ ok: true, remote: true }`, with no model or host details. |

There is no shutdown endpoint to protect: stopping happens on the host computer.

**Also in place:**

- **Rate limits.** Only failures count, and a success clears the counter:

  | Action | Limit |
  | --- | --- |
  | Sign-in | 10 failed per 15 min per network, 8 failed per email |
  | Registration | 30 per hour per network |
  | Join code | 10 wrong codes per 10 min per network and per account |
  | Join-preview lookups | 30 misses per 10 min |

  Limited requests get `429` with `Retry-After`.
- **Cookies and headers.** The media cookie is `HttpOnly; SameSite=Lax` and adds `Secure` over HTTPS. Responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` and `X-Frame-Options: SAMEORIGIN`, plus HSTS over HTTPS.
- **Join codes.** Only the DM can issue them. **New code** deletes all of the table's old codes, so any shared link stops working. Codes expire after 24 h.
- **Never exposed:** Ollama (11434), Whisper (8178), Piper and Vite stay on loopback or the LAN. The tunnel forwards only the host port.

## LAN HTTPS without a tunnel (optional)

For an offline room where phones still need the mic:

```bash
./scripts/lan-cert.sh   # mkcert if installed (trusted after installing its root CA on phones), else self-signed
pnpm --filter @tableforge/client build
TF_HTTPS_CERT=~/.local/share/tableforge/tls/cert.pem TF_HTTPS_KEY=~/.local/share/tableforge/tls/key.pem ./scripts/omarchy-start.sh
# phones: https://<this-pc-ip>:8443   (TF_HTTPS_PORT to change)
```

- **Self-signed certificates** show a warning on every phone, and some browsers keep the mic blocked until the certificate is trusted.
- **mkcert** (`sudo pacman -S mkcert`, then install `rootCA.pem` on each phone) avoids that.
- **The quick tunnel link** is the zero-setup alternative.

## Starting remote play on Omarchy

1. `sudo pacman -S cloudflared`, a one-time install. `omarchy-setup.sh` and `omarchy-install-launcher.sh` mention it as optional.
2. Start Tableforge from the launcher.
3. On the Omarchy PC: DM view → Party → Play from anywhere → switch on. Wait for "Preparing the player app…" (first time only), then share the QR/link.
4. Switch off, or use Stop Tableforge, when done.

## API

| Route | Who |
| --- | --- |
| `GET /api/remote` → state, url, phase, installed/version, install hints, client build info, `viaRemote` | any DM (players get `{state, url}`) |
| `GET /api/remote/public` → `{ on, url }` (join QR on the TV) | signed in |
| `POST /api/remote/start` `{ mode: "quick" \| "named" }` → 202, poll `GET /api/remote` | DM, host computer only |
| `POST /api/remote/stop` | DM |
| `POST /api/campaigns/:id/stream` (also `GET ?token=`) → live table events (SSE) | campaign members |
| `POST /api/campaigns/:id/join-code/rotate` | that campaign's DM |

## Tests

`packages/host/tests/remote.test.ts` covers:

- Remote guard: player/DM/host-only matrix, 401 without a token, health redaction, security headers.
- Join-code issue/rotate.
- Login/email/join/preview rate limits.
- `Secure` cookie over HTTPS.
- A stub `cloudflared` (`tests/fixtures/fake-cloudflared.sh`): URL parsing, remote host detection, child stopped.
- Missing binary and an unconfigured named tunnel.
- The API toggle end to end, and built-client serving with SPA fallback, immutable assets and path traversal.

## Gaps

- Verified on 2026-11-14 with a real quick tunnel (cloudflared 2026.10.4): a phone-sized browser off the LAN joined by link as a guest, built a character, stayed "Live with the table", and got AI DM narration streamed in about 8 s.
- Quick tunnels hold back **GET** event streams until they close ([Cloudflare docs](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), cloudflared issue #1449), so `EventSource` never receives a frame through them. The client therefore reads the table stream with `POST /api/campaigns/:id/stream` (token in the `Authorization` header) and a streamed response body, which quick tunnels pass through live. It reconnects after 45 s without a byte (the host pings every 20 s). `GET` with `?token=` still works for old webviews.
- Quick-tunnel links change every start. Use a named tunnel for a stable address.
- No IP allow-lists, and no per-table passwords beyond accounts + join codes.
- The host keeps rate-limit counters in memory, so a restart resets them.
