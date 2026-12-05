import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { getCampaign } from "../services/campaigns.js";
import { isCampaignDm } from "../services/characters.js";
import { CanonError, addCanon, deleteCanon, editCanon, listCanon } from "../services/canon.js";

/** Canon ledger (Phase 2.1): the DM views, corrects, adds and strikes recorded facts. */
export function createCanonRoutes(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  const dmOnly = (id: string, userId: string) => {
    if (!getCampaign(db, id)) return { error: "Not found", status: 404 as const };
    if (!isCampaignDm(db, id, userId)) return { error: "DM only", status: 403 as const };
    return null;
  };
  const fail = (c: any, e: any) => c.json({ error: e?.message ?? "Failed" }, e instanceof CanonError ? e.status : 400);

  app.get("/campaigns/:id/canon", auth, (c) => {
    const id = c.req.param("id");
    const deny = dmOnly(id, c.get("userId"));
    if (deny) return c.json({ error: deny.error }, deny.status);
    return c.json({ entries: listCanon(db, id, { includeDeleted: c.req.query("all") === "1" }) });
  });

  app.post("/campaigns/:id/canon", auth, async (c) => {
    const id = c.req.param("id");
    const deny = dmOnly(id, c.get("userId"));
    if (deny) return c.json({ error: deny.error }, deny.status);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json({ entry: addCanon(db, id, { kind: body?.kind, text: body?.text, status: body?.status, visibility: body?.visibility, sessionId: body?.sessionId ?? null }) }, 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.patch("/campaigns/:id/canon/:entryId", auth, async (c) => {
    const id = c.req.param("id");
    const deny = dmOnly(id, c.get("userId"));
    if (deny) return c.json({ error: deny.error }, deny.status);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json({ entry: editCanon(db, id, c.req.param("entryId"), { text: body?.text, status: body?.status, kind: body?.kind, visibility: body?.visibility }) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete("/campaigns/:id/canon/:entryId", auth, (c) => {
    const id = c.req.param("id");
    const deny = dmOnly(id, c.get("userId"));
    if (deny) return c.json({ error: deny.error }, deny.status);
    try {
      return c.json({ entry: deleteCanon(db, id, c.req.param("entryId")) });
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
