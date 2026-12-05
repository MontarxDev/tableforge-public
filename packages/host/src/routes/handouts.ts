import fs from "node:fs";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm } from "../services/characters.js";
import { tutorialFor } from "../services/tutorial.js";
import { canSee, createHandout, deleteHandout, getHandout, HandoutError, handoutImageUrl, handoutView, listHandouts, markSeen, readHandoutImage, showOnTable, verifyHandoutImage } from "../services/handouts.js";
import { publish } from "../services/realtime.js";
import { clearTableRevealHandout, setTableReveal } from "../services/table-reveal.js";

/** Handouts under /campaigns/:id (member guard applies); images via per-handout signed URLs (no auth header in <img>). */
export function createHandoutRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string, uploadRoot: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const fail = (c: any, e: any) => c.json({ error: e?.message ?? "Failed" }, e instanceof HandoutError ? e.status : 400);
  const viewer = (c: any) => ({ userId: c.get("userId") as string, isDm: isCampaignDm(db, c.req.param("id"), c.get("userId")) });
  const mine = (c: any) => {
    const h = getHandout(db, c.req.param("hid"));
    if (!h || h.campaignId !== c.req.param("id")) throw new HandoutError("Not found", 404);
    return h;
  };

  app.get("/handout-img/:hid/:sig", (c) => {
    const h = getHandout(db, c.req.param("hid"));
    if (!h?.imageFile || !verifyHandoutImage(sessionSecret, h.id, h.imageFile, c.req.param("sig"))) return c.json({ error: "Not found" }, 404);
    const f = readHandoutImage(uploadRoot, h);
    if (!f) return c.json({ error: "Not found" }, 404);
    return new Response(new Uint8Array(fs.readFileSync(f.path)), { headers: { "content-type": f.mime, "cache-control": "private, max-age=86400" } });
  });

  app.get("/campaigns/:id/handouts", auth, (c) => {
    const v = viewer(c);
    return c.json({ handouts: listHandouts(db, c.req.param("id"), v).map((h) => handoutView(h, sessionSecret, v)), isDm: v.isDm });
  });
  app.get("/campaigns/:id/handouts/:hid", auth, (c) => {
    try {
      const v = viewer(c);
      const h = mine(c);
      if (!canSee(h, v.userId, v.isDm)) throw new HandoutError("Not found", 404);
      return c.json(handoutView(h, sessionSecret, v));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/handouts", auth, async (c) => {
    const v = viewer(c);
    if (!v.isDm) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const h = createHandout(db, registry, uploadRoot, c.req.param("id"), { ...body, userId: v.userId, _rawKeys: Object.keys(body ?? {}) });
      return c.json(handoutView(h, sessionSecret, v), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/handouts/:hid/seen", auth, (c) => {
    try {
      const v = viewer(c);
      const h = mine(c);
      if (!canSee(h, v.userId, v.isDm)) throw new HandoutError("Not found", 404);
      const seen = markSeen(db, h.id, v.userId);
      // Tutorial: reading the goblin note finishes the guided session.
      const tut = tutorialFor(db);
      if (tut && tut.state(h.campaignId)?.handoutId === h.id) void tut.signal(h.campaignId, { type: "ui", what: "handout_seen" });
      return c.json(handoutView(seen, sessionSecret, v));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/handouts/:hid/table", auth, async (c) => {
    const v = viewer(c);
    if (!v.isDm) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      mine(c);
      const next = showOnTable(db, c.req.param("hid"), body.show !== false, { sessionId: body.sessionId });
      if (next.shownOnTable) {
        setTableReveal(db, next.campaignId, {
          kind: "handout",
          title: next.title,
          imageUrl: handoutImageUrl(sessionSecret, next),
          body: next.body || next.item?.text || "",
          handoutId: next.id,
        });
      } else clearTableRevealHandout(db, next.campaignId, next.id);
      publish(next.campaignId, { type: "reveal" });
      return c.json(handoutView(next, sessionSecret, v));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/campaigns/:id/handouts/:hid", auth, (c) => {
    const v = viewer(c);
    if (!v.isDm) return c.json({ error: "DM only" }, 403);
    try {
      mine(c);
      deleteHandout(db, uploadRoot, c.req.param("hid"));
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });
  return app;
}
