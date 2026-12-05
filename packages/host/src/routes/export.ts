import { listCanon } from "../services/canon.js";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { getCampaign } from "../services/campaigns.js";
import { listCharactersForCampaign } from "../services/characters.js";
import { sessions, eventLog, maps, dmDocs } from "../db/schema.js";

export function createExportRoutes(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.get("/campaigns/:id/export", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    const characters = listCharactersForCampaign(db, campaign.id);
    const sessionRows = db.select().from(sessions).where(eq(sessions.campaignId, campaign.id)).all();
    const events = [];
    for (const s of sessionRows) {
      const evs = db.select().from(eventLog).where(eq(eventLog.sessionId, s.id)).all();
      for (const e of evs) {
        events.push({
          id: e.id,
          sessionId: e.sessionId,
          seq: e.seq,
          kind: e.kind,
          payload: JSON.parse(e.payloadJson),
          createdAt: e.createdAt,
        });
      }
    }
    const mapRows = db.select().from(maps).where(eq(maps.campaignId, campaign.id)).all();
    const docs = db.select().from(dmDocs).where(eq(dmDocs.campaignId, campaign.id)).get();
    return c.json({
      version: 1,
      campaign: {
        id: campaign.id,
        name: campaign.name,
        catalogId: campaign.catalogId,
        themeId: campaign.themeId,
        dmMode: campaign.dmMode,
        mapMode: campaign.mapMode,
        createdBy: campaign.createdBy,
        createdAt: campaign.createdAt,
      },
      dmDocs: docs
        ? {
            outlineMarkdown: docs.outlineMarkdown,
            bibleMarkdown: docs.bibleMarkdown,
            secretsMarkdown: docs.secretsMarkdown,
          }
        : campaign.dmDocs,
      characters,
      sessions: sessionRows,
      events,
      // Canon ledger (Phase 2.1): the facts the AI DM must honor travel with the campaign.
      canon: listCanon(db, campaign.id, { includeDeleted: true }),
      maps: mapRows.map((m) => ({
        id: m.id,
        name: m.name,
        sourceKind: m.sourceKind,
        payload: JSON.parse(m.payloadJson),
        createdAt: m.createdAt,
      })),
    });
  });

  return app;
}
