# Install Tableforge as an app (PWA)

Tableforge ships as a **Progressive Web App**. Players and DMs can put it on an iPhone, Android, or iPad home screen from the same URL used to join the table — no App Store or Play Store required.

You still need the host reachable: **LAN join** on the same Wi‑Fi, or a **Cloudflare quick tunnel** (or similar) for remote play. Installing the PWA does not replace networking.

## What you get

- Full-screen / standalone window (no browser chrome)
- Fast launch via a service worker that caches the app shell (HTML/JS/CSS/icons)
- Live play stays fresh: `/api/*`, SSE streams, and `/media/*` are **never** cached by the service worker
- Same join links and QR codes as before (`/j/CODE`)

## Install on iPhone (Safari)

1. Open the table URL in **Safari** (home-screen install only works reliably from Safari), e.g. `http://10.1.2.182:8787/` or your tunnel URL.
2. Tap **Share** (square with an arrow).
3. Scroll and tap **Add to Home Screen**.
4. Name it **Tableforge** (or keep the default) → **Add**.
5. Open the new icon. It should launch standalone. Join with the DM’s QR / `/j/CODE` as usual — you’ll land on the **Player** screen.

If you see a parchment tip banner (“Share → Add to Home Screen”), tap **Got it** after installing; it remembers the dismissal.

## Install on Android (Chrome)

1. Open the table URL in **Chrome** (LAN or tunnel).
2. When Chrome offers **Install app** / **Add to Home screen**, accept it — or use the parchment **Install Tableforge** chip if it appears.
3. Or: Chrome menu **⋮** → **Install app** / **Add to Home screen**.
4. Open from the home screen; join with `/j/CODE`. Player screen is the default on phones.

The install chip is dismissible (“Not now”); dismissal is remembered in `localStorage`.

## iPad — DM from a tablet

iPads are treated as **tablets**, not phones:

- Default view is **Full table (DM)** when you open a campaign (not the phone Player screen).
- Use `?view=full` or the alias `?view=dm` in the URL, e.g. `http://10.1.2.182:8787/?c=<campaignId>&view=dm`.
- The view switcher still lets you flip to **Player** or **Table (TV)** if you want.
- Layout: fitted map + chat with a scrollable sidebar; Join QR stays near the top of the DM column. On narrower tablet portrait widths, chat stacks above the sidebar so controls stay reachable.

### Install on iPad

Same as iPhone: Safari → Share → **Add to Home Screen**. Bookmark a DM deep link with `&view=dm` (or `full`) if you always DM from that iPad.

## How to try from a phone (LAN)

On the Omarchy host (example LAN IP **10.1.2.182**):

1. Confirm health: `curl http://127.0.0.1:8787/api/health`
2. On the phone (same Wi‑Fi): open `http://10.1.2.182:8787/`
3. Install via the steps above, or join a session: scan the QR / open `http://10.1.2.182:8787/j/<CODE>`

For remote friends, start a Cloudflare quick tunnel (see [remote-play.md](./remote-play.md)) and share that HTTPS URL instead — PWAs install from the tunnel origin the same way.

## Manifest & icons

- `/manifest.webmanifest` — name **Tableforge**, `display: standalone`, parchment theme (`#1a1410`), categories `games`
- Icons: `/icons/icon-192.png`, `/icons/icon-512.png` (+ maskable), `/icons/apple-touch-icon.png`
- Service worker: `/sw.js` (registered from the client)

## Store apps (Capacitor)

Native iOS/Android shells: see **[mobile-stores.md](./mobile-stores.md)** (`packages/mobile`, app id `com.montarx.tableforge`). Players paste a portable invite / tunnel URL from the DM.

## Not in the PWA pass

- Push notifications / background sync (still open)
- Push notifications / background sync
- Offline AI DM turns (play still needs the host + LLM)

See also [phone-and-table-screens.md](./phone-and-table-screens.md) for Player / Table / Full screen behavior.
