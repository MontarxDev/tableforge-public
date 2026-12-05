import { isPrivateOrLocalHost, normalizeInviteHost } from "@tableforge/shared";

const TOKEN_KEY = "tf_token";
/** Absolute origin for API/SSE when the shell is not same-origin with the host (store apps). */
export const API_ORIGIN_KEY = "tf_api_origin";
const ALLOW_LAN_HTTP_KEY = "tf_allow_lan_http";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  // Portraits and uploads are member-only <img> loads: get the media cookie right away.
  if (token) void ensureMediaSession(true);
}

/** Last successful host origin (https tunnel or LAN), or "" for same-origin. */
export function getApiOrigin(): string {
  if (typeof window === "undefined") return "";
  try {
    const q = new URL(window.location.href).searchParams.get("host");
    if (q) {
      const { origin } = normalizeInviteHost(q, { allowHttp: getAllowLanHttp() });
      return origin;
    }
  } catch {
    /* ignore bad ?host= */
  }
  return localStorage.getItem(API_ORIGIN_KEY) ?? "";
}

export function setApiOrigin(origin: string | null) {
  if (!origin) {
    localStorage.removeItem(API_ORIGIN_KEY);
    return;
  }
  const { origin: norm } = normalizeInviteHost(origin, { allowHttp: true });
  if (norm.startsWith("http://") && !isPrivateOrLocalHost(new URL(norm).hostname) && !getAllowLanHttp()) {
    throw new Error("Cleartext HTTP is only allowed for local-network hosts (enable Local network first)");
  }
  localStorage.setItem(API_ORIGIN_KEY, norm);
}

export function getAllowLanHttp(): boolean {
  return localStorage.getItem(ALLOW_LAN_HTTP_KEY) === "1";
}
export function setAllowLanHttp(on: boolean) {
  if (on) localStorage.setItem(ALLOW_LAN_HTTP_KEY, "1");
  else localStorage.removeItem(ALLOW_LAN_HTTP_KEY);
}

/**
 * Prefix relative `/api/…` paths with the configured API origin.
 * Same-origin LAN/PWA: returns the path unchanged.
 */
export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiOrigin();
  if (!base) return path;
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${base.replace(/\/$/, "")}${p}`;
}

/** True when API calls leave the page origin (native shell → tunnel). */
export function isCrossOriginApi(): boolean {
  const base = getApiOrigin();
  if (!base || typeof window === "undefined") return false;
  try {
    return new URL(base).origin !== window.location.origin;
  } catch {
    return false;
  }
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (!headers.has("content-type") && init.body && !isForm) {
    headers.set("content-type", "application/json");
  }
  const token = getToken();
  if (token) headers.set("authorization", `Bearer ${token}`);
  const cross = isCrossOriginApi();
  const res = await fetch(apiUrl(path), {
    ...init,
    headers,
    credentials: cross ? "include" : init.credentials,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error || `HTTP ${res.status}`);
  return data as T;
}

/**
 * Painted NPC/scene images are served only to campaign members. `<img>` can't send a bearer
 * header, so the server sets a short-lived HttpOnly media cookie (Path=/api) from the session
 * token; refreshed well before it expires.
 */
let mediaPending: Promise<void> | null = null;
let mediaFor: string | null = null;
let mediaAt = 0;
const MEDIA_REFRESH_MS = 4 * 60 * 60 * 1000;
export function ensureMediaSession(force = false): Promise<void> {
  const token = getToken();
  if (!token || typeof fetch !== "function") return Promise.resolve();
  const fresh = mediaFor === token && Date.now() - mediaAt < MEDIA_REFRESH_MS;
  if (!force && fresh && mediaPending) return mediaPending;
  mediaFor = token;
  mediaAt = Date.now();
  mediaPending = fetch(apiUrl("/api/media-session"), {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    credentials: isCrossOriginApi() ? "include" : "same-origin",
  })
    .then((r) => r.text()) // drain the body so the request completes
    .then(() => undefined)
    .catch(() => {
      mediaAt = 0; // retry on the next call
    });
  return mediaPending;
}
if (typeof window !== "undefined") {
  void ensureMediaSession();
  window.setInterval(() => void ensureMediaSession(), 30 * 60 * 1000);
  document.addEventListener?.("visibilitychange", () => {
    if (document.visibilityState === "visible") void ensureMediaSession();
  });
}
