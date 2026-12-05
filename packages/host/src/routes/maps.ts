import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { parseUvtt } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { maps } from "../db/schema.js";
import { requireAuth } from "./auth.js";
import { getCampaign } from "../services/campaigns.js";

export function createMapRoutes(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/campaigns/:id/maps/import-uvtt", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    const body = await c.req.json<any>();
    try {
      const summary = parseUvtt(body);
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const name = body.name ?? `UVTT ${summary.wallCount} walls`;
      db.insert(maps)
        .values({
          id,
          campaignId: campaign.id,
          name,
          sourceKind: "uvtt",
          payloadJson: JSON.stringify({ summary, rawKeys: Object.keys(body) }),
          createdAt,
        })
        .run();
      return c.json({ id, name, summary, sourceKind: "uvtt" }, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Invalid UVTT" }, 400);
    }
  });

  app.get("/campaigns/:id/maps", auth, async (c) => {
    const rows = db.select().from(maps).where(eq(maps.campaignId, c.req.param("id"))).all();
    return c.json({
      maps: rows.map((r) => ({
        id: r.id,
        name: r.name,
        sourceKind: r.sourceKind,
        payload: JSON.parse(r.payloadJson),
        createdAt: r.createdAt,
      })),
    });
  });

  return app;
}
