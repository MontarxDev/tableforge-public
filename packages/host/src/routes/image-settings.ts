import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm } from "../services/characters.js";
import { isCampaignMember } from "./table.js";
import type { ImageSettingsStore } from "../services/image-settings.js";

/** Host-wide Image generation settings. Any campaign DM may edit; players get 403. */
export function createImageSettingsRoutes(db: Db, sessionSecret: string, store: ImageSettingsStore) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  function anyDm(userId: string) {
    const row = db.$client.prepare("SELECT 1 AS ok FROM campaign_members WHERE user_id = ? AND role IN ('dm', 'owner') LIMIT 1").get(userId) as { ok: number } | undefined;
    return Boolean(row);
  }

  app.get("/host/image-settings", auth, (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return c.json(store.publicView());
  });

  app.put("/host/image-settings", auth, async (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      const out = store.update({
        enabled: typeof b.enabled === "boolean" ? b.enabled : undefined,
        provider: b.provider,
        model: b.model,
        apiKey: typeof b.apiKey === "string" ? b.apiKey : undefined,
        clearKey: Boolean(b.clearKey),
        monthlyBudget: typeof b.monthlyBudget === "number" ? b.monthlyBudget : undefined,
      });
      return c.json(out);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });


  // Players may check whether generation is on (no keys), so they can offer a Generate button.
  app.get("/campaigns/:id/image-gen-status", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignMember(db, id, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    const v = store.publicView();
    return c.json({ enabled: v.enabled, ready: v.ready, provider: v.provider, requiresKey: v.requiresKey });
  });

  // Campaign-scoped read so the Scene panel can show host status without a separate host call.
  app.get("/campaigns/:id/image-settings", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return c.json(store.publicView());
  });

  return app;
}
