import { useEffect, useMemo, useState } from "react";
import { parsePortableInvite } from "@tableforge/shared";
import { api, ensureMediaSession, getApiOrigin, getToken, setApiOrigin, setToken } from "./api";
import { ThemeProvider } from "./components/ThemeProvider";
import { LoginPage } from "./pages/LoginPage";
import { CampaignCreatePage } from "./pages/CampaignCreatePage";
import { TablePage } from "./pages/TablePage";
import { JoinPage } from "./pages/JoinPage";
import { RulebooksPage } from "./pages/RulebooksPage";
import { ConnectPage, type ConnectResult } from "./pages/ConnectPage";
import { SrdCredits } from "./components/SrdCredits";
import type { View } from "./components/table/ViewSwitcher";
import { InstallPrompt } from "./components/pwa/InstallPrompt";
import { OfflineCharacters } from "./components/offline/OfflineCharacters";
import { PENDING_IMPORT } from "./components/offline/store";
import { applyFromGame } from "./components/offline/bridge";
import { applyDeepLinkInvite, bindNativeDeepLinks, inAppWebView, isNativeShell as isCapNative } from "./native-shell";

/** Capacitor Android serves the bundled shell (Home / Connect / offline Characters) from here. */
export const BUNDLED_ORIGIN = "https://localhost";
export function isBundledOrigin(loc: { hostname: string } = window.location): boolean {
  const h = loc.hostname;
  return h === "localhost" || h === "127.0.0.1" || h === "";
}

/** App launch on the bundled shell always opens Home (Connect + Characters), even with a saved host. */
export function startsOnHome(initial: { hostParam: string | null; join: string | null; campaignId: string | null }, native: boolean, loc: { hostname: string } = window.location): boolean {
  return native && isBundledOrigin(loc) && !initial.hostParam && !initial.join && !initial.campaignId;
}

type Screen = "login" | "create" | "table" | "join" | "loading" | "connect" | "characters" | "rulebooks";

/** An offline character riding along on a join link (#tfc=…) — the host origin has its own storage. */
function captureCharacterHash() {
  const m = window.location.hash.match(/tfc=([A-Za-z0-9_-]+)/);
  if (!m) return;
  try { localStorage.setItem(PENDING_IMPORT, m[1]); } catch { /* ignore */ }
  history.replaceState(null, "", window.location.pathname + window.location.search);
}
captureCharacterHash();

/** Deep links: /j/CODE, ?join=CODE, ?host=, ?connect=1, tableforge:// (via Capacitor), ?c=&view=. */
function readUrl() {
  const u = new URL(window.location.href);
  const m = u.pathname.match(/^\/j\/([A-Za-z0-9]{4,12})\/?$/);
  const join = (m?.[1] ?? u.searchParams.get("join") ?? "").toUpperCase() || null;
  const c = u.searchParams.get("c");
  const v = u.searchParams.get("view");
  const view = v === "dm" ? ("full" as View) : v === "player" || v === "table" || v === "full" ? (v as View) : undefined;
  const hostParam = u.searchParams.get("host");
  const forceConnect = u.searchParams.get("connect") === "1" || u.searchParams.get("connect") === "true";
  const inviteParam = u.searchParams.get("invite") || u.searchParams.get("tf") || "";
  const home = u.searchParams.get("home");
  if (home) history.replaceState(null, "", "/");
  return { join, campaignId: c, view, hostParam, forceConnect, inviteParam, home: home === "characters" ? ("characters" as const) : home ? ("connect" as const) : null };
}

function bootstrapHost(hostParam: string | null) {
  if (!hostParam) return;
  try {
    setApiOrigin(hostParam);
  } catch {
    /* ignore bad ?host= */
  }
}

export function App() {
  const initial = useMemo(readUrl, []);
  useMemo(() => bootstrapHost(initial.hostParam), [initial.hostParam]);

  const needConnect = (): boolean => {
    if (initial.forceConnect) return true;
    if (initial.join && (initial.hostParam || getApiOrigin() || window.location.protocol === "https:")) return false;
    // Native shell on bundled localhost: launching the app always lands on Home (Connect + Characters),
    // never on a login form — accounts live on each DM's host, reached through Connect.
    if (startsOnHome(initial, isCapNative())) return true;
    return false;
  };

  const [screen, setScreen] = useState<Screen>(() =>
    initial.home === "characters"
      ? "characters"
      : needConnect()
      ? "connect"
      : initial.join
        ? "join"
        : initial.campaignId && getToken()
          ? "loading"
          : getToken()
            ? "create"
            : "login",
  );
  const [campaign, setCampaign] = useState<any>(null);
  const [joinCode, setJoinCode] = useState<string | undefined>();
  const [view, setView] = useState<View | undefined>(initial.view);
  const [showAbout, setShowAbout] = useState(false);
  const [pendingJoin, setPendingJoin] = useState<string | null>(initial.join);
  const [gameNotes, setGameNotes] = useState<string[]>([]);
  const [charactersKey, setCharactersKey] = useState(0);
  /** Rulebooks are managed on the host computer only (the API refuses remote play). */
  const [canRulebooks, setCanRulebooks] = useState(false);
  useEffect(() => {
    if (screen !== "create" || !getToken()) return;
    let live = true;
    api("/api/rulebooks").then(() => live && setCanRulebooks(true)).catch(() => live && setCanRulebooks(false));
    return () => {
      live = false;
    };
  }, [screen]);
  /** In the app, the game runs on the host's origin: Home / Characters live in the bundled shell. */
  const leaveToHome = (to: "connect" | "characters"): boolean => {
    if (!inAppWebView() || isBundledOrigin()) return false;
    window.location.assign(`${BUNDLED_ORIGIN}/?home=${to}`);
    return true;
  };
  const goScreen = (to: "connect" | "characters") => { if (!leaveToHome(to)) setScreen(to); };

  // Game → phone: apply what happened at the table to the offline characters (leaving the game / next launch).
  useEffect(() => {
    if (inAppWebView() && !isBundledOrigin()) return;
    void applyFromGame().then((n) => { if (n.length) { setGameNotes(n); setCharactersKey((k) => k + 1); } }).catch(() => {});
  }, []);

  useEffect(() => {
    void bindNativeDeepLinks((url) => {
      const hit = applyDeepLinkInvite(url);
      if (!hit) {
        setScreen("connect");
        return;
      }
      // Navigate WebView onto the live host join URL when possible.
      if (isCapNative()) {
        window.location.assign(hit.href);
        return;
      }
      setPendingJoin(hit.code);
      setScreen("join");
    });
  }, []);


  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  // Deep-link / paste invite query (?invite=tf1_… or full URL)
  useEffect(() => {
    if (!initial.inviteParam) return;
    try {
      const inv = parsePortableInvite(initial.inviteParam);
      if (inv.origin) setApiOrigin(inv.origin);
      if (inv.code) {
        setPendingJoin(inv.code);
        setScreen("join");
      }
    } catch {
      setScreen("connect");
    }
  }, [initial.inviteParam]);

  useEffect(() => {
    if (screen !== "loading" || !initial.campaignId) return;
    Promise.all([api(`/api/campaigns/${initial.campaignId}`), ensureMediaSession()])
      .then(([c]) => {
        setCampaign(c);
        setScreen("table");
      })
      .catch(() => setScreen("create"));
  }, [screen, initial.campaignId]);

  function openTable(c: any, opts: { code?: string; view?: View } = {}) {
    void ensureMediaSession(true).then(() => openTableNow(c, opts));
  }
  function openTableNow(c: any, opts: { code?: string; view?: View }) {
    setCampaign(c);
    setJoinCode(opts.code);
    if (opts.view) setView(opts.view);
    const u = new URL(window.location.href);
    const hostQ = getApiOrigin() && getApiOrigin() !== window.location.origin ? `&host=${encodeURIComponent(getApiOrigin())}` : "";
    window.history.replaceState(null, "", `/?c=${encodeURIComponent(c.id)}${opts.view ? `&view=${opts.view}` : ""}${hostQ}${u.hash}`);
    setScreen("table");
  }

  function afterConnect(r: ConnectResult) {
    // Prefer loading the live host UI (tunnel serves the DM's built client).
    if (r.href && isCapNative()) {
      const pending = localStorage.getItem(PENDING_IMPORT);
      window.location.assign(pending ? `${r.href.split("#")[0]}#tfc=${pending}` : r.href);
      return;
    }
    if (r.code) {
      setPendingJoin(r.code);
      window.history.replaceState(null, "", `/j/${encodeURIComponent(r.code)}${r.origin && r.origin !== window.location.origin ? `?host=${encodeURIComponent(r.origin)}` : ""}`);
      setScreen("join");
      return;
    }
    setScreen(getToken() ? "create" : "login");
  }

  const body = useMemo(() => {
    if (screen === "characters") {
      return (
        <OfflineCharacters
          key={charactersKey}
          onBack={() => setScreen(isCapNative() && !getApiOrigin() ? "connect" : getToken() ? "create" : "login")}
          onBringToGame={(code) => {
            localStorage.setItem(PENDING_IMPORT, code);
            setScreen("connect");
          }}
        />
      );
    }
    if (screen === "connect") {
      return (
        <ConnectPage
          onCharacters={() => goScreen("characters")}
          initialInvite={initial.inviteParam || undefined}
          onConnected={afterConnect}
          onSkip={isCapNative() ? undefined : () => setScreen(getToken() ? "create" : "login")}
        />
      );
    }
    if (screen === "loading") return <div className="layout muted">Opening the table…</div>;
    if (screen === "join" && pendingJoin) {
      return (
        <JoinPage
          code={pendingJoin}
          onJoined={(c) => openTable(c, { view: "player" })}
          onCancel={() => {
            window.history.replaceState(null, "", "/");
            setPendingJoin(null);
            setScreen(isCapNative() && !getApiOrigin() ? "connect" : getToken() ? "create" : "login");
          }}
        />
      );
    }
    if (screen === "login") {
      return <LoginPage onAuthed={() => setScreen("create")} />;
    }
    if (screen === "rulebooks") {
      return <RulebooksPage onBack={() => setScreen("create")} />;
    }
    if (screen === "create") {
      return <CampaignCreatePage onCreated={(c, code) => openTable(c, { code })} onRulebooks={canRulebooks ? () => setScreen("rulebooks") : undefined} />;
    }
    return <TablePage key={campaign?.id} campaign={campaign} joinCode={joinCode} initialView={view} />;
  }, [screen, campaign, joinCode, view, pendingJoin, initial.inviteParam, charactersKey, canRulebooks]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ThemeProvider initialThemeId={campaign?.themeId ?? "gilded-tome"}>
      <header className="layout app-header">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <strong>Tableforge</strong>
          <div className="row" style={{ gap: 8 }}>
            {(inAppWebView() || getApiOrigin()) && screen !== "connect" && (
              <button
                type="button"
                className="secondary"
                onClick={() => goScreen("connect")}
                title={inAppWebView() && !isBundledOrigin() ? "Leave the game and go back to Home" : "Change host / paste invite"}
              >
                {inAppWebView() && !isBundledOrigin() ? "Home" : "Host"}
              </button>
            )}
            {canRulebooks && screen === "create" && (
              <button type="button" className="secondary" onClick={() => setScreen("rulebooks")} data-testid="nav-rulebooks">
                Rulebooks
              </button>
            )}
            {screen !== "characters" && screen !== "table" && (
              <button type="button" className="secondary" onClick={() => goScreen("characters")} data-testid="nav-characters">
                My characters (offline)
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setShowAbout((v) => !v)} aria-expanded={showAbout}>
              About &amp; credits
            </button>
            {getToken() && (
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  let guest = false;
                  try {
                    const me = await api<{ guest?: boolean; email?: string }>("/api/me");
                    guest = Boolean(me.guest) || /@guest\.tableforge\.local$/.test(me.email ?? "");
                  } catch { /* still allow sign-out */ }
                  if (guest && !window.confirm("You're a guest; signing out loses this seat. Rejoin with the same name if the table is still open.")) return;
                  setToken(null);
                  window.history.replaceState(null, "", "/");
                  setScreen("login");
                }}
              >
                Sign out
              </button>
            )}
          </div>
        </div>
        {showAbout && <SrdCredits />}
        {gameNotes.length > 0 && (
          <div className="panel" role="status" data-testid="game-pull-notes" style={{ marginTop: 8 }}>
            {gameNotes.map((n) => <p key={n} style={{ margin: "2px 0" }}>{n}</p>)}
            <button type="button" className="ghost" onClick={() => setGameNotes([])}>Dismiss</button>
          </div>
        )}
      </header>
      {body}
      <InstallPrompt hidden={screen === "table"} />
    </ThemeProvider>
  );
}
