import type { Db } from "../db/client.js";
import { verifyToken } from "../auth/session-token.js";
import { isCampaignDm } from "../services/characters.js";
import { clientIp, isHttps, isRemoteRequest } from "../services/remote.js";
import { createLimiter, type Limiter } from "../services/rate-limit.js";

/**
 * Exposure policy for remote play. A request that arrives through the Cloudflare tunnel may use
 * accounts, join codes and the player/table views; admin actions are refused unless the caller is
 * a DM (of that campaign, or of any campaign for instance-wide actions), and a few are only
 * possible on the host computer itself.
 */
type Need = "local" | "dm-any" | "dm-campaign";
type Rule = { re: RegExp; methods?: string[]; need: Need; why: string };
const WRITE = ["POST", "PUT", "PATCH", "DELETE"];

export const REMOTE_RULES: Rule[] = [
  // Only on the host computer.
  { re: /^\/api\/remote\/start$/, need: "local", why: "Turn remote play on from the host computer" },
  { re: /^\/api\/campaign-import$/, need: "local", why: "Import campaigns on the host computer" },
  { re: /^\/api\/campaigns\/import$/, need: "local", why: "Import campaigns on the host computer" },
  { re: /^\/api\/campaigns\/?$/, methods: ["POST"], need: "local", why: "Create campaigns on the host computer" },
  { re: /^\/api\/tutorial\/start$/, need: "local", why: "Start tutorials on the host computer" },
  { re: /^\/api\/rulebooks(\/.*)?$/, need: "local", why: "Manage rulebooks on the host computer" },
  { re: /^\/api\/host\/ollama-settings$/, methods: WRITE, need: "local", why: "Change the local AI (Ollama) settings on the host computer" },
  // Instance-wide admin: any DM.
  { re: /^\/api\/remote(\/stop)?$/, need: "dm-any", why: "DM only" },
  { re: /^\/api\/art\/upload$/, need: "dm-any", why: "DM only" },
  // Campaign admin: that campaign's DM.
  { re: /^\/api\/campaigns\/([^/]+)\/(backups(\/.*)?|bundle|export|secrets|scenes|memory(\/.*)?|canon(\/.*)?|roll-overrides|join-code(\/.*)?|xp|dm-docs(\/.*)?)$/, need: "dm-campaign", why: "DM only" },
  { re: /^\/api\/campaigns\/([^/]+)\/(settings|maps(\/.*)?|shops(\/[^/]+)?|loot(\/generate)?|handouts(\/[^/]+(\/table)?)?)$/, methods: WRITE, need: "dm-campaign", why: "DM only" },
  { re: /^\/api\/campaigns\/(?!join$|import$)([^/]+)$/, methods: ["PUT", "PATCH", "DELETE"], need: "dm-campaign", why: "DM only" },
];

export type GuardDeps = { db: Db; sessionSecret: string; publicHost: () => string | null };

const userOf = (c: any, secret: string) => {
  const token = (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "") || c.req.query("token") || "";
  try {
    return verifyToken(token, secret).userId;
  } catch {
    return null;
  }
};
const isDmAnywhere = (db: Db, userId: string) =>
  Boolean(db.$client.prepare("SELECT 1 FROM campaigns c LEFT JOIN campaign_members m ON m.campaign_id = c.id AND m.user_id = ? AND m.role = 'dm' WHERE c.created_by = ? OR m.user_id IS NOT NULL LIMIT 1").get(userId, userId));

export function remoteGuard(deps: GuardDeps) {
  return async (c: any, next: () => Promise<void>) => {
    const remote = isRemoteRequest(c, deps.publicHost());
    c.set("remote", remote);
    if (!remote) return next();
    const path: string = c.req.path;
    // Health through the tunnel says only that the table is up (no model/host details).
    if (path === "/api/health") return c.json({ ok: true, remote: true });
    const rule = REMOTE_RULES.find((r) => r.re.test(path) && (!r.methods || r.methods.includes(c.req.method)));
    if (!rule) return next();
    if (rule.need === "local") return c.json({ error: `${rule.why} (not available through remote play)` }, 403);
    const userId = userOf(c, deps.sessionSecret);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const ok = rule.need === "dm-any" ? isDmAnywhere(deps.db, userId) : isCampaignDm(deps.db, path.match(rule.re)?.[1] ?? "", userId);
    if (!ok) return c.json({ error: "DM only (remote play)" }, 403);
    return next();
  };
}

/** Login / registration / join-code throttles. Failures count; a success clears the key. */
export type RateLimits = { login: Limiter; loginEmail: Limiter; register: Limiter; join: Limiter; preview: Limiter };
export function createRateLimits(): RateLimits {
  return {
    login: createLimiter({ windowMs: 15 * 60_000, max: 10 }),
    loginEmail: createLimiter({ windowMs: 15 * 60_000, max: 8 }),
    register: createLimiter({ windowMs: 60 * 60_000, max: 30 }),
    join: createLimiter({ windowMs: 10 * 60_000, max: 10 }),
    preview: createLimiter({ windowMs: 10 * 60_000, max: 30 }),
  };
}

export function rateGuard(limits: RateLimits) {
  const tooMany = (c: any, secs: number, what: string) => {
    c.header("retry-after", String(secs));
    return c.json({ error: `Too many ${what}. Try again in ${secs >= 90 ? `${Math.ceil(secs / 60)} minutes` : `${secs} seconds`}.` }, 429);
  };
  return async (c: any, next: () => Promise<void>) => {
    const path: string = c.req.path;
    const method: string = c.req.method;
    const ip = clientIp(c);
    if (method === "POST" && path === "/api/auth/login") {
      let email = "";
      try {
        email = String((await c.req.raw.clone().json())?.email ?? "").trim().toLowerCase();
      } catch {
        /* the route answers 400 */
      }
      const wait = Math.max(limits.login.blockedFor(ip), email ? limits.loginEmail.blockedFor(email) : 0);
      if (wait) return tooMany(c, wait, "sign-in attempts");
      await next();
      if (c.res.status === 401) {
        limits.login.hit(ip);
        if (email) limits.loginEmail.hit(email);
      } else if (c.res.status < 300 && email) limits.loginEmail.reset(email);
      return;
    }
    if (method === "POST" && path === "/api/join/guest") {
      const wait = Math.max(limits.register.blockedFor(ip), limits.join.blockedFor(ip));
      if (wait) return tooMany(c, wait, "guest joins from this network");
      await next();
      if (c.res.status === 400) limits.join.hit(ip);
      else if (c.res.status < 300) limits.register.hit(ip);
      return;
    }
    if (method === "POST" && path === "/api/auth/register") {
      const wait = limits.register.blockedFor(ip);
      if (wait) return tooMany(c, wait, "new accounts from this network");
      limits.register.hit(ip);
      return next();
    }
    if (method === "POST" && (path === "/api/join" || path === "/api/campaigns/join")) {
      const user = c.req.header("authorization")?.slice(-24) ?? "";
      const wait = Math.max(limits.join.blockedFor(ip), user ? limits.join.blockedFor(`u:${user}`) : 0);
      if (wait) return tooMany(c, wait, "join-code attempts");
      await next();
      if (c.res.status === 400 || c.res.status === 404) {
        limits.join.hit(ip);
        if (user) limits.join.hit(`u:${user}`);
      }
      return;
    }
    if (method === "GET" && path.startsWith("/api/join-preview/")) {
      const wait = limits.preview.blockedFor(ip);
      if (wait) return tooMany(c, wait, "join-code lookups");
      await next();
      if (c.res.status === 404) limits.preview.hit(ip);
      return;
    }
    return next();
  };
}

/** Baseline headers; HSTS only when the page actually came over HTTPS. */
export function securityHeaders() {
  return async (c: any, next: () => Promise<void>) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "same-origin");
    if (!c.res.headers.get("x-frame-options")) c.header("x-frame-options", "SAMEORIGIN");
    if (isHttps(c)) c.header("strict-transport-security", "max-age=86400");
  };
}
