import { Hono } from "hono";
import { requireAuth } from "./auth.js";
import { issueMediaToken, mediaCookieHeader, MEDIA_TTL_MS } from "../auth/media-token.js";
import { isHttps } from "../services/remote.js";

/** POST /api/media-session: set the short-lived media cookie that authorizes campaign <img> loads. */
export function createMediaRoutes(sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  app.post("/media-session", requireAuth(sessionSecret), (c) => {
    const token = issueMediaToken(c.get("userId"), sessionSecret);
    c.header("set-cookie", mediaCookieHeader(token, MEDIA_TTL_MS, isHttps(c)));
    c.header("cache-control", "no-store");
    return c.json({ ok: true, expiresAt: new Date(Date.now() + MEDIA_TTL_MS).toISOString(), refreshInMs: Math.floor(MEDIA_TTL_MS / 3) });
  });
  return app;
}
