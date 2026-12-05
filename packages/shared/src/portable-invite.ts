/**
 * Portable Tableforge invites: encode both the host origin and the short join code
 * so a text message can reach the host on the LAN (or over WireGuard) without a central registry.
 *
 * Formats (encode prefers the compact token; decode accepts all of these):
 *   - tf1_<CODE>_<base64url(origin[+path])>   e.g. tf1_AB12CD_…  (older tokens stored host:port only)
 *   - tableforge://join?h=<host>&c=<CODE>[&p=<path>][&s=http]
 *   - https://<host>/j/<CODE>   (and http for LAN)
 *   - bare CODE (6 chars) when the app already knows the host
 */

const B64URL = /^[A-Za-z0-9_-]+$/;
const CODE_RE = /^[A-HJ-NP-Z2-9]{4,12}$/i;
const TF1_RE = /^tf1_([A-HJ-NP-Z2-9]{4,12})_([A-Za-z0-9_-]+)$/i;

export type PortableInvite = {
  /** Uppercase join code */
  code: string;
  /**
   * Absolute origin the player should talk to, e.g. `https://192.168.1.20:8443`
   * or `http://10.1.2.182:8787`. Null when only a bare code was given.
   */
  origin: string | null;
  /** Optional path prefix on that origin (rare; most hosts serve at `/`). */
  path: string;
};

function b64urlEncode(s: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(s, "utf8").toString("base64url");
  }
  const bin = new TextEncoder().encode(s);
  let raw = "";
  for (const b of bin) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): string {
  if (!B64URL.test(s)) throw new Error("Invalid base64url");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(s, "base64url").toString("utf8");
  }
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const raw = atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Normalize a user/host string into an absolute origin + optional path. */
export function normalizeInviteHost(input: string, opts?: { allowHttp?: boolean }): { origin: string; path: string } {
  let raw = input.trim();
  if (!raw) throw new Error("Host is empty");
  // Bare authority (hostname or host:port) → assume https unless clearly LAN / localhost.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    const hostOnly = raw.split("/")[0]!;
    const isLocal =
      /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(hostOnly) ||
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostOnly);
    raw = `${isLocal ? "http" : "https"}://${raw}`;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Invalid host URL");
  }
  if (u.protocol === "http:") {
    if (!opts?.allowHttp && !isPrivateOrLocalHost(u.hostname)) {
      throw new Error("HTTP hosts are only allowed for local network addresses");
    }
  } else if (u.protocol !== "https:") {
    throw new Error("Host must be http(s)");
  }
  const path = u.pathname.replace(/\/+$/, "") || "";
  return { origin: u.origin, path: path === "/" ? "" : path };
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1") return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

/**
 * Build the compact `tf1_…` token. `baseUrl` may be a full origin or `https://host/…`.
 * The token stores the origin (scheme + host + port) so a LAN https address stays https.
 * Tokens minted before that change stored only host:port; those still decode as http on a
 * private host and https otherwise.
 */
export function encodePortableInvite(code: string, baseUrl: string): string {
  const c = code.trim().toUpperCase();
  if (!CODE_RE.test(c)) throw new Error("Invalid join code");
  const { origin, path } = normalizeInviteHost(baseUrl, { allowHttp: true });
  const payload = path ? `${origin}${path}` : origin;
  return `tf1_${c}_${b64urlEncode(payload)}`;
}

/** Deep-link form for native apps / OS handlers. */
export function encodeTableforgeScheme(code: string, baseUrl: string): string {
  const c = code.trim().toUpperCase();
  if (!CODE_RE.test(c)) throw new Error("Invalid join code");
  const { origin, path } = normalizeInviteHost(baseUrl, { allowHttp: true });
  const u = new URL(origin);
  const q = new URLSearchParams();
  q.set("h", u.host);
  q.set("c", c);
  if (path) q.set("p", path);
  if (u.protocol === "http:") q.set("s", "http");
  return `tableforge://join?${q.toString()}`;
}

/** Classic browser invite the QR code still encodes. */
export function encodeHttpsJoinUrl(code: string, baseUrl: string): string {
  const c = code.trim().toUpperCase();
  if (!CODE_RE.test(c)) throw new Error("Invalid join code");
  const { origin, path } = normalizeInviteHost(baseUrl, { allowHttp: true });
  return `${origin}${path}/j/${c}`;
}

function originFromAuthority(authorityAndPath: string): { origin: string; path: string } {
  if (/^https?:\/\//i.test(authorityAndPath)) {
    const u = new URL(authorityAndPath);
    const path = u.pathname.replace(/\/+$/, "");
    return { origin: u.origin, path: path === "/" ? "" : path };
  }
  const slash = authorityAndPath.indexOf("/");
  const authority = slash < 0 ? authorityAndPath : authorityAndPath.slice(0, slash);
  const path = slash < 0 ? "" : authorityAndPath.slice(slash).replace(/\/+$/, "");
  if (!authority || /[\s]/.test(authority)) throw new Error("Invalid invite host");
  const hostname = authority.replace(/^\[|\]$/g, "").split(":")[0]!;
  const scheme = isPrivateOrLocalHost(hostname) ? "http" : "https";
  return { origin: `${scheme}://${authority}`, path };
}

/**
 * Parse any invite the player might paste: portable token, custom scheme,
 * full HTTPS `/j/CODE` URL, or a bare table code.
 */
export function parsePortableInvite(raw: string): PortableInvite {
  const text = raw.trim().replace(/\s+/g, "");
  if (!text) throw new Error("Invite is empty");

  // Compact token
  const tf1 = text.match(TF1_RE);
  if (tf1) {
    const code = tf1[1]!.toUpperCase();
    const decoded = b64urlDecode(tf1[2]!);
    const { origin, path } = originFromAuthority(decoded);
    return { code, origin, path };
  }

  // Custom scheme
  if (/^tableforge:/i.test(text)) {
    const u = new URL(text.replace(/^tableforge:\/\//i, "tableforge://"));
    const code = (u.searchParams.get("c") || u.searchParams.get("code") || "").toUpperCase();
    if (!CODE_RE.test(code)) throw new Error("Invite is missing a join code");
    const host = u.searchParams.get("h") || u.searchParams.get("host") || "";
    if (!host) return { code, origin: null, path: "" };
    const scheme = (u.searchParams.get("s") || "https").toLowerCase() === "http" ? "http" : "https";
    const path = (u.searchParams.get("p") || "").replace(/\/+$/, "");
    const { origin, path: normPath } = normalizeInviteHost(`${scheme}://${host}${path}`, { allowHttp: true });
    return { code, origin, path: normPath };
  }

  // Full http(s) URL — look for /j/CODE
  if (/^https?:\/\//i.test(text)) {
    const u = new URL(text);
    const m = u.pathname.match(/\/j\/([A-Za-z0-9]{4,12})\/?$/i);
    const code = (m?.[1] || u.searchParams.get("join") || "").toUpperCase();
    if (!CODE_RE.test(code)) throw new Error("URL has no join code");
    const path = u.pathname.replace(/\/j\/[A-Za-z0-9]{4,12}\/?$/i, "").replace(/\/+$/, "");
    return { code, origin: u.origin, path: path === "/" ? "" : path };
  }

  // Bare code (LAN when the app already knows the host)
  const bare = text.toUpperCase();
  if (CODE_RE.test(bare)) return { code: bare, origin: null, path: "" };

  throw new Error("Unrecognized invite — paste a link, tf1_… token, or table code");
}

/** Join path on a resolved invite (origin + optional path prefix + /j/CODE). */
export function inviteJoinHref(inv: PortableInvite): string | null {
  if (!inv.origin) return null;
  return `${inv.origin}${inv.path}/j/${inv.code}`;
}
