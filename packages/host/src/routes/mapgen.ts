import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { generateDungeon, revealRoom, toUvttExport } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { maps } from "../db/schema.js";
import { requireAuth } from "./auth.js";
import { getCampaign } from "../services/campaigns.js";

export function createMapGenRoutes(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/campaigns/:id/maps/generate", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    type GenBody = { seed?: number; width?: number; height?: number; rooms?: number };
    const body: GenBody = await c.req.json<GenBody>().catch((): GenBody => ({}));
    const seed = body.seed ?? Math.floor(Math.random() * 1e9);
    const generated = generateDungeon(seed, body.width ?? 40, body.height ?? 30, body.rooms ?? 6);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    db.insert(maps)
      .values({
        id,
        campaignId: campaign.id,
        name: `Generated #${seed}`,
        sourceKind: "generated",
        payloadJson: JSON.stringify(generated),
        createdAt,
      })
      .run();
    return c.json({ id, map: generated }, 201);
  });

  app.post("/maps/:id/reveal", auth, async (c) => {
    const row = db.select().from(maps).where(eq(maps.id, c.req.param("id"))).get();
    if (!row) return c.json({ error: "Not found" }, 404);
    const body = await c.req.json<{ roomId: string }>();
    const current = JSON.parse(row.payloadJson);
    const next = revealRoom(current, body.roomId);
    db.update(maps).set({ payloadJson: JSON.stringify(next) }).where(eq(maps.id, row.id)).run();
    return c.json({ id: row.id, map: next });
  });

  app.get("/maps/:id/export-uvtt", auth, async (c) => {
    const row = db.select().from(maps).where(eq(maps.id, c.req.param("id"))).get();
    if (!row) return c.json({ error: "Not found" }, 404);
    const payload = JSON.parse(row.payloadJson);
    if (payload.rooms && payload.walls) return c.json(toUvttExport(payload));
    return c.json(payload);
  });

  return app;
}
