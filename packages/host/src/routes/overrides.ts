import { Hono } from "hono";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm } from "../services/characters.js";
import { applyDmOverride, listOverrides, OverrideError } from "../services/dm-override.js";

export function createOverrideRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.get("/campaigns/:id/overrides", auth, (c) => {
    if (!isCampaignDm(db, c.req.param("id"), c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return c.json({ overrides: listOverrides(db, c.req.param("id"), Number(c.req.query("limit") ?? 50)) });
  });

  app.post("/campaigns/:id/overrides", auth, async (c) => {
    if (!isCampaignDm(db, c.req.param("id"), c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const out = applyDmOverride(db, registry, {
        campaignId: c.req.param("id"),
        userId: c.get("userId"),
        actor: "dm",
        kind: body.kind,
        action: body.action,
        characterId: body.characterId,
        reason: body.reason,
        sessionId: body.sessionId,
        payload: body.payload ?? body,
      });
      return c.json({ ok: true, text: out.text, event: out.event, sheet: out.sheet, characterName: out.characterName });
    } catch (e: any) {
      if (e instanceof OverrideError) return c.json({ error: e.message }, (e.status === 403 ? 403 : e.status === 404 ? 404 : 400));
      return c.json({ error: e?.message ?? "Override failed" }, 400);
    }
  });

  return app;
}
