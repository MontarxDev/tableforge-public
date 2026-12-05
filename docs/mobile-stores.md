# Tableforge on the App Store & Play Store

Native shells live in `packages/mobile` (Capacitor). The app id is **`com.montarx.tableforge`**.

Store binaries do **not** embed a fixed table server. The DM still runs Tableforge on a PC and turns on **Remote play** (Cloudflare tunnel). Players install the store app once, then paste or open whatever invite the DM shared for *this* session.

You still need the user’s Apple Developer / Google Play accounts to sign and publish — this repo scaffolds projects and documents the path; it does not create store listings.

## Player flow (remote)

1. **DM (host PC):** Party → **Play from anywhere** → turn **Remote play** on. Wait for the `https://….trycloudflare.com` link.
2. **DM shares** any of:
   - Full HTTPS invite: `https://<tunnel>/j/<CODE>` (QR still encodes this — best for phone cameras)
   - **Portable invite** token: `tf1_<CODE>_<base64url(host)>` (short enough to text; store app Connect screen)
   - Optional deep link: `tableforge://join?h=<host>&c=<CODE>`
3. **Player:** opens the store app (or TestFlight / sideloaded APK) → **Connect to a table** → paste the link or `tf1_…` token (or host + code) → Connect.
4. The WebView loads the live tunnel origin (`/j/CODE`), player signs in / registers, lands on their sheet.

**Important:** Quick tunnel URLs **change every time** the DM restarts remote play. Send a fresh invite after each restart. Named tunnels (`TF_REMOTE_PUBLIC_URL`) stay stable.

LAN-only: enable **Local network** on Connect and enter `http://10.x.x.x:8787` plus the short code. Debug Android builds allow cleartext; release prefers HTTPS tunnels.

## DM / build scripts

```bash
export PATH="/home/davis/.local/share/mise/installs/node/22.23.3/bin:/usr/bin:/bin"

# Build web client + sync into native projects
pnpm mobile:sync
# or Android only:
pnpm mobile:sync:android

# Open IDE (requires Android Studio / Xcode on the build machine)
pnpm mobile:android          # sync + cap open android
pnpm --filter @tableforge/mobile open:ios
```

| Path | Role |
| --- | --- |
| `packages/mobile/capacitor.config.ts` | appId, `webDir` → `../client/dist`, `allowNavigation` for `*.trycloudflare.com` |
| `packages/mobile/android/` | Android Studio project |
| `packages/mobile/ios/` | Xcode project (generate/sync on macOS for CocoaPods / archive) |
| `packages/mobile/well-known/*.placeholder.json` | AASA + Digital Asset Links templates for a **named** domain |

### Portable invite (shared)

`@tableforge/shared` — `encodePortableInvite` / `parsePortableInvite` / `encodeTableforgeScheme`.

- Bare 6-character table codes still work when the app already knows the host (LAN reuse).
- No Montarx central registry in v1. An optional code→URL relay must stay off by default if added later.

### Dynamic API origin

`packages/client/src/api.ts`: `getApiOrigin` / `setApiOrigin` / `apiUrl()`. Honors `localStorage` (`tf_api_origin`), `?host=`, and Connect. SSE (`EventSource`) and media/TTS/STT fetches use the same origin. Same-origin LAN/PWA is unchanged when no override is set.

Connect / Home: `ConnectPage` — shown in the Capacitor shell before a host is known (`?connect=1` to force on web).

## Deep links

| Kind | Example | Notes |
| --- | --- | --- |
| Custom scheme | `tableforge://join?h=foo.trycloudflare.com&c=AB23CD` | Android intent-filter + iOS `CFBundleURLTypes` |
| HTTPS join | `https://foo.trycloudflare.com/j/AB23CD` | QR + share sheet; Android VIEW filter for `*.trycloudflare.com/j/*` (not auto-verified) |
| Associated Domains / App Links | `applinks:table.example.com` | Needs a **named** host you control + hosted `apple-app-site-association` / `assetlinks.json` (placeholders under `packages/mobile/well-known/`). Cannot host AASA on `*.trycloudflare.com`. |

## Cleartext / ATS

- **HTTPS tunnels:** default; release Android `usesCleartextTraffic=false`.
- **LAN `http://10.x`:** Connect **Local network** toggle; iOS `NSAllowsLocalNetworking`; Android **debug** network security allows cleartext. Prefer the quick tunnel even in-room for mic/HTTPS.

## Safe areas / chrome

- `viewport-fit=cover` + CSS `env(safe-area-inset-*)` on header / Connect.
- Capacitor Status Bar / Keyboard plugins are dependencies; tune in Xcode / Android Studio as needed.
- Android back: WebView history (join → Connect) via Capacitor App; further polish in MainActivity if required.

## Store checklist (user-owned accounts)

### Google Play

1. Create app **Tableforge** / package `com.montarx.tableforge` in Play Console.
2. Generate an upload keystore; enable Play App Signing.
3. Android Studio → Build → Generate Signed Bundle (.aab).
4. Store listing, content rating, privacy policy URL (see `docs/privacy.md`), screenshots.
5. Internal testing track → closed → production.
6. For verified App Links on a named domain: host `assetlinks.json` with your signing cert SHA-256 (replace placeholder).

### Apple App Store

1. Apple Developer Program → App ID `com.montarx.tableforge` with Associated Domains (if using named HTTPS links).
2. On a **Mac**: `pnpm mobile:sync`, `pod install` in `packages/mobile/ios/App`, open `App.xcworkspace` in Xcode.
3. Signing team, archive, upload via Organizer / Transporter.
4. App Store Connect listing, privacy nutrition labels, TestFlight, review.
5. Host `apple-app-site-association` on your named tunnel domain (placeholder JSON in repo — substitute TEAMID).

### What this repo cannot do

- Sign or upload builds without your certificates / API keys.
- Publish listings or answer App Review / Play policy for you.
- Host AASA / assetlinks on Cloudflare quick tunnel hostnames.

## In-app barcode scan

Not wired by default (extra permissions + plugin churn). Players can:

- Use the **OS camera** / share sheet on the HTTPS QR (recommended).
- Paste the portable `tf1_…` token into Connect.

Optional later: `@capacitor-mlkit/barcode-scanning` (or similar) behind an explicit permission prompt.

## Verify locally

```bash
pnpm --filter @tableforge/shared exec vitest run src/portable-invite.test.ts
pnpm --filter @tableforge/client test
pnpm --filter @tableforge/client build
pnpm mobile:sync:android
curl -sS http://127.0.0.1:8787/api/health
```

See also [remote-play.md](./remote-play.md) and [mobile-app.md](./mobile-app.md) (PWA home-screen install).
