import { useEffect, useRef, useState } from "react";
import { apiUrl, getToken, isCrossOriginApi } from "./api";
import { tableRulesBus } from "./components/table-rules/tableRulesBus";

export type StreamStatus = "connecting" | "live" | "offline";

export type StreamHandlers = {
  onEvent?: (ev: { id: string; sessionId: string; seq: number; kind: string; payload: any; createdAt: string }) => void;
  onCharacter?: (msg: { characterId: string | null; reason: string }) => void;
  onCombat?: (state: any) => void;
  /** Living scene art changed (or finished painting). */
  onScene?: (msg: { scene: any | null; pending?: boolean }) => void;
  /** Cinematic moment card (crit, nat 1, killing blow, hero down, level up, rare loot, boss). */
  onMoment?: (moment: any) => void;
  /** Battle map changed (tokens, fog, templates, terrain); refetch to get your filtered view. */
  onBattlemap?: (msg: { mapId: string | null; version: number; active: boolean; reason?: string }) => void;
  /** Journal/codex entry changed (ids only; refetch for your own view). */
  onCodex?: (msg: { entryId: string; kind: string; action: string }) => void;
  /** "Previously on…" recap ready (or being prepared: recap null + pending). */
  onRecap?: (msg: { sessionId: string; recap: any | null; pending?: boolean; draft?: boolean; play?: boolean; edited?: boolean }) => void;
  /** The DM started a new session. */
  onSession?: (msg: { sessionId: string }) => void;
  /** Fired after a reconnect so callers can re-sync anything missed while offline. */
  onResync?: () => void;
  /** Live AI narration (full visible text so far; replaced by the assistant_message with the same streamId). */
  onStream?: (msg: NarrationStreamMsg) => void;
  /** Simultaneous planning combat state (intents already privacy-filtered). */
  onSimultaneous?: (msg: { state: any }) => void;
  /** Combat VFX from the engine (hit / miss / crit, damage, KO, barks) — Phase 3.4. */
  onFx?: (msg: { fx: any[] }) => void;
  onAim?: (msg: { aim: any; tokenId: string | null }) => void;
  onReaction?: (msg: { prompt: { id: string; characterId: string; userId: string | null; reaction: string; text: string; expiresAt: number } | null; closedId?: string }) => void;
  /** Dual-screen refetch poke (no body). */
  onReveal?: () => void;
};

export type NarrationStreamMsg = { sessionId: string; streamId: string; phase: "delta" | "reset" | "status" | "done"; text: string; lead?: string | null };

/**
 * Live table channel (server-sent events, read over a streamed POST). Phones, the table screen and
 * the DM view all subscribe to the campaign; the host pushes chat, rolls, casts, HP and combat
 * changes. Reconnects with backoff, and after 45 s of silence (the host pings every 20 s).
 */
export function useTableStream(campaignId: string | null | undefined, handlers: StreamHandlers, opts?: { display?: boolean }): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!campaignId || (typeof fetch === "undefined" && typeof EventSource === "undefined")) {
      setStatus("offline");
      return;
    }
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let connectedOnce = false;
    let stop: (() => void) | null = null;

    const dispatch = (name: string, data: string) => {
      if (name === "hello") {
        retry = 0;
        setStatus("live");
        if (connectedOnce) ref.current.onResync?.();
        connectedOnce = true;
        return;
      }
      if (name === "ping") return;
      // Session zero (limits, X card), consequences, DM override: views refetch their own (filtered) state.
      if (name === "safety" || name === "consequences" || name === "override") {
        tableRulesBus.poke(name);
        return;
      }
      let m: any;
      try {
        m = JSON.parse(data);
      } catch {
        return; // ignore malformed frame
      }
      try {
        dispatchFrame(name, m, ref.current);
      } catch {
        /* a handler threw; keep the stream alive */
      }
    };

    const fail = () => {
      stop?.();
      stop = null;
      setStatus("offline");
      if (closed) return;
      const wait = Math.min(15000, 800 * 2 ** retry++);
      timer = setTimeout(connect, wait);
    };

    const connect = () => {
      if (closed) return;
      setStatus("connecting");
      const path = `/api/campaigns/${campaignId}/stream${opts?.display ? "?display=1" : ""}`;
      stop = canStreamFetch()
        ? openFetchStream(apiUrl(path), getToken() ?? "", dispatch, fail)
        : openEventSource(apiUrl(`${path}${opts?.display ? "&" : "?"}token=${encodeURIComponent(getToken() ?? "")}`), dispatch, fail);
    };
    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      stop?.();
    };
  }, [campaignId, opts?.display]);

  return status;
}

const FRAME_NAMES = ["event", "character", "companion", "companion-status", "playtest-status", "combat", "scene", "moment", "battlemap", "codex", "recap", "session", "stream", "simultaneous", "fx", "aim", "reaction", "safety", "consequences", "override", "reveal", "cue", "hello", "ping"] as const;

/** Route one parsed frame to its handler. Exported for tests. */
export function dispatchFrame(name: string, m: any, h: StreamHandlers): void {
  switch (name) {
    case "event":
      h.onEvent?.(m.event);
      return;
    case "character":
      h.onCharacter?.(m);
      return;
    // DM Companion: re-broadcast on the window so the panels refetch instantly (the server already
    // dropped "companion" frames for players; "companion-status" is the public REC light).
    case "companion":
    case "companion-status":
    case "playtest-status":
      window.dispatchEvent(new CustomEvent(name === "playtest-status" ? "tf-playtest" : "tf-companion", { detail: m }));
      return;
    case "combat":
      h.onCombat?.(m.state);
      return;
    case "scene":
      h.onScene?.({ scene: m.scene ?? null, pending: Boolean(m.pending) });
      return;
    case "moment":
      h.onMoment?.(m.moment);
      return;
    case "battlemap":
      h.onBattlemap?.(m);
      return;
    case "reveal":
      h.onReveal?.();
      return;
    case "cue":
      if (m.cue?.kind === "jukebox") window.dispatchEvent(new CustomEvent("tf:jukebox", { detail: m.cue }));
      else window.dispatchEvent(new CustomEvent("tf:cue", { detail: m.cue }));
      return;
  }
  const key = ({ codex: "onCodex", recap: "onRecap", session: "onSession", stream: "onStream", simultaneous: "onSimultaneous", fx: "onFx", aim: "onAim", reaction: "onReaction" } as const)[name as "codex"];
  if (key) (h[key] as ((x: any) => void) | undefined)?.(m);
}

/** fetch() with a readable body: true in every current browser and the Capacitor webview. */
function canStreamFetch(): boolean {
  return typeof fetch === "function" && typeof ReadableStream !== "undefined" && typeof TextDecoder !== "undefined" && typeof AbortController !== "undefined";
}

/** No bytes for this long (the host pings every 20 s) means the link is dead: reconnect. */
const IDLE_MS = 45_000;

/**
 * Parse an SSE byte stream into (event, data) frames. Exported for tests.
 * Returns a feed(chunk) function; call it with decoded text as it arrives.
 */
export function sseParser(onFrame: (event: string, data: string) => void): (chunk: string) => void {
  let buf = "";
  return (chunk: string) => {
    buf += chunk.replace(/\r\n?/g, "\n");
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? "" : line.slice(colon + 1);
        if (value.startsWith(" ")) value = value.slice(1);
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (data.length || event !== "message") onFrame(event, data.join("\n"));
    }
  };
}

/**
 * The live channel over POST + a streamed response body. Cloudflare quick tunnels (remote play's
 * zero-setup link) hold back GET event streams until they close, so EventSource never sees a frame
 * there; POST responses stream through. The token rides in the Authorization header, not the URL.
 */
function openFetchStream(url: string, token: string, onFrame: (event: string, data: string) => void, onFail: () => void): () => void {
  const ctrl = new AbortController();
  let done = false;
  let idle: ReturnType<typeof setTimeout> | null = null;
  const finish = () => {
    if (done) return;
    done = true;
    if (idle) clearTimeout(idle);
    ctrl.abort();
    onFail();
  };
  const bump = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(finish, IDLE_MS);
  };
  bump();
  (async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: { accept: "text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      cache: "no-store",
      credentials: isCrossOriginApi() ? "include" : "same-origin",
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    const feed = sseParser(onFrame);
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      bump();
      feed(dec.decode(value, { stream: true }));
    }
  })().then(finish, finish);
  return () => {
    done = true;
    if (idle) clearTimeout(idle);
    ctrl.abort();
  };
}

/** Fallback for very old webviews without streamed fetch bodies. */
function openEventSource(url: string, onFrame: (event: string, data: string) => void, onFail: () => void): () => void {
  if (typeof EventSource === "undefined") {
    onFail();
    return () => {};
  }
  const es = new EventSource(url);
  for (const name of FRAME_NAMES) es.addEventListener(name, (e) => onFrame(name, String((e as MessageEvent).data ?? "")));
  let done = false;
  es.onerror = () => {
    if (done) return;
    done = true;
    es.close();
    onFail();
  };
  return () => {
    done = true;
    es.close();
  };
}

/** Phone-ish screen? Narrow phones only — not iPads/tablets (those default to full/DM). */
export function isPhoneLike(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  // Portrait phones and very small windows.
  if (window.matchMedia("(max-width: 760px)").matches) return true;
  // Phone landscape: coarse touch, short viewport, still under tablet min width.
  return window.matchMedia("(pointer: coarse) and (hover: none) and (max-width: 900px) and (max-height: 500px)").matches;
}

/**
 * Tablet / iPad-ish: mid-width touch device (≈768–1366). Useful for DM full view on iPad.
 * Excludes narrow phones (isPhoneLike) and large desktop monitors.
 */
export function isTabletLike(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  if (isPhoneLike()) return false;
  const mid = window.matchMedia("(min-width: 768px) and (max-width: 1366px)").matches;
  const touch = window.matchMedia("(pointer: coarse)").matches || (navigator.maxTouchPoints ?? 0) > 1;
  return mid && touch;
}

/** Default table view for this device: phones → player; tablets & desktops → full (DM-friendly). */
export function defaultTableView(): "player" | "full" {
  return isPhoneLike() ? "player" : "full";
}
