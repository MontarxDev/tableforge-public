import { Hono } from "hono";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import * as campaignService from "../services/campaigns.js";
import { isDmMode } from "@tableforge/shared";
import { importCanon } from "../services/canon.js";

export function createImportRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/campaigns/import", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<any>();
    if (!body?.version || !body?.campaign) return c.json({ error: "Invalid bundle" }, 400);
    const camp = body.campaign;
    if (!isDmMode(camp.dmMode)) return c.json({ error: "Invalid dmMode" }, 400);
    try {
      const created = campaignService.createCampaign(db, registry, {
        name: `${camp.name} (imported)`,
        catalogId: camp.catalogId,
        dmMode: camp.dmMode,
        themeId: camp.themeId,
        mapMode: camp.mapMode,
        outlineMarkdown: body.dmDocs?.outlineMarkdown,
        bibleMarkdown: body.dmDocs?.bibleMarkdown,
        secretsMarkdown: body.dmDocs?.secretsMarkdown,
        userId,
      });
      const canon = importCanon(db, created.id, body.canon);
      return c.json({ campaign: created, imported: true, canon }, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Import failed" }, 400);
    }
  });

  return app;
}
