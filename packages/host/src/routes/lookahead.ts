import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember } from "./table.js";
import { isCampaignDm } from "../services/characters.js";
import type { LookaheadService } from "../services/lookahead.js";

export function createLookaheadRoutes(db: Db, sessionSecret: string, lookahead: LookaheadService) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.get("/campaigns/:id/lookahead", auth, (c) => {
    const id = c.req.param("id");
    const uid = c.get("userId");
    if (!isCampaignMember(db, id, uid)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, id, uid);
    return c.json(lookahead.get(id, isDm));
  });

  app.put("/campaigns/:id/lookahead", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    const places = Array.isArray(b.places) ? b.places : Array.isArray(b.updates) ? b.updates : [];
    try {
      lookahead.update(id, places, { replace: Boolean(b.replace) });
      return c.json(lookahead.get(id, true));
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/campaigns/:id/lookahead/request-art", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    if (!String(b.title ?? "").trim() || !String(b.brief ?? "").trim()) return c.json({ error: "title and brief required" }, 400);
    const place = lookahead.requestArt(id, {
      title: b.title,
      brief: b.brief,
      tags: b.tags,
      kind: b.kind === "npc" ? "npc" : "location",
      aliases: b.aliases,
      whenToUse: b.whenToUse,
      linkId: b.linkId ?? null,
    });
    return c.json({ place, ...lookahead.get(id, true) });
  });

  return app;
}
