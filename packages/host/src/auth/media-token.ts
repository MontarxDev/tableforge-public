import { issueToken, verifyToken } from "./session-token.js";

/**
 * Short-lived media tokens for <img> requests (painted NPC portraits, scene art). Signed with a
 * key derived from the session secret, so a media cookie is never a usable API credential.
 * Carried in an HttpOnly cookie scoped to /api; the client refreshes it well before expiry.
 */
export const MEDIA_COOKIE = "tf_media";
export const MEDIA_TTL_MS = 1000 * 60 * 60 * 12;
const mediaKey = (secret: string) => `${secret}:media-v1`;

export function issueMediaToken(userId: string, secret: string, ttlMs = MEDIA_TTL_MS) {
  return issueToken(userId, mediaKey(secret), ttlMs);
}

export function verifyMediaToken(token: string, secret: string): string | null {
  try {
    return verifyToken(token, mediaKey(secret)).userId;
  } catch {
    return null;
  }
}

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

/** The user behind a media request: the media cookie, or a normal bearer token (API clients). */
export function mediaUserId(c: { req: { header: (n: string) => string | undefined } }, secret: string): string | null {
  const cookie = readCookie(c.req.header("cookie"), MEDIA_COOKIE);
  if (cookie) {
    const u = verifyMediaToken(cookie, secret);
    if (u) return u;
  }
  const m = (c.req.header("authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  if (m) {
    try {
      return verifyToken(m[1], secret).userId;
    } catch {
      return null;
    }
  }
  return null;
}

export function mediaCookieHeader(token: string, ttlMs = MEDIA_TTL_MS, secure = false) {
  // Secure over HTTPS (remote play / LAN TLS); plain HTTP on the LAN can't carry Secure cookies.
  return `${MEDIA_COOKIE}=${encodeURIComponent(token)}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ttlMs / 1000)}${secure ? "; Secure" : ""}`;
}
