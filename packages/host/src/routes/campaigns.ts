import { Hono } from "hono";
import { resolveCatalogId } from "../catalog/loader.js";
import { isDmMode } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import * as campaignService from "../services/campaigns.js";
import { issueJoinCode, findValidJoinCode } from "../services/join-codes.js";
import { isCampaignDm } from "../services/characters.js";
import { adventureById } from "../adventures/index.js";
import { adventureDocs, attachAdventure } from "../services/adventures.js";
import { randomBytes, randomUUID } from "node:crypto";
import { users } from "../db/schema.js";
import { hashPassword } from "../auth/password.js";
import { issueToken } from "../auth/session-token.js";
import { findReclaimableSeat } from "../services/guest-seats.js";

/** Players never receive the DM's prep (outline, bible, secrets); only the campaign's DM does. */
export function campaignForViewer(db: Db, campaign: any, userId: string) {
  if (!campaign) return campaign;
  if (isCampaignDm(db, campaign.id, userId)) return campaign;
  const { dmDocs: _hidden, ...rest } = campaign;
  return rest;
}

export function createCampaignRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<any>();
    const adventure = body?.adventureId ? adventureById(String(body.adventureId)) : null;
    if (body?.adventureId && !adventure) return c.json({ error: "Unknown adventure" }, 400);
    if (!(body?.name || adventure) || !body?.catalogId || !body?.dmMode) {
      return c.json({ error: "name, catalogId, dmMode required" }, 400);
    }
    if (!isDmMode(body.dmMode)) return c.json({ error: "Invalid dmMode" }, 400);
    try {
      const catalogId = resolveCatalogId(String(body.catalogId));
      // A starter adventure fills the DM docs (outline / canon / secrets) unless the DM wrote their own.
      const docs = adventure ? adventureDocs(adventure, catalogId) : null;
      const campaign = campaignService.createCampaign(db, registry, {
        name: String(body.name || adventure?.title),
        catalogId,
        dmMode: body.dmMode,
        themeId: body.themeId ?? adventure?.themeId,
        mapMode: body.mapMode,
        outlineMarkdown: body.outlineMarkdown || docs?.outlineMarkdown,
        bibleMarkdown: body.bibleMarkdown || docs?.bibleMarkdown,
        secretsMarkdown: body.secretsMarkdown || docs?.secretsMarkdown,
        userId,
      });
      if (adventure) attachAdventure(db, campaign.id, adventure.id);
      return c.json({ ...campaign, adventureId: adventure?.id ?? null }, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.get("/", auth, async (c) => {
    const userId = c.get("userId");
    return c.json({ campaigns: campaignService.listCampaignsForUser(db, userId).map((x) => campaignForViewer(db, x, userId)) });
  });

  app.get("/:id", auth, async (c) => {
    const campaign = campaignService.getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    return c.json(campaignForViewer(db, campaign, c.get("userId")));
  });

  app.patch("/:id", auth, async (c) => {
    const body = await c.req.json<any>();
    if (body && "catalogId" in body) {
      return c.json({ error: "catalogId is immutable / locked" }, 400);
    }
    return c.json({ error: "PATCH not implemented for Phase 1 beyond catalog lock guard" }, 400);
  });

  app.post("/:id/join-code", auth, async (c) => {
    const campaign = campaignService.getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const { code, expiresAt } = issueJoinCode(db, campaign.id);
    return c.json({ code, expiresAt }, 201);
  });

  app.post("/join", auth, async (c) => {
    // also mounted at /api/join
    const userId = c.get("userId");
    const body = await c.req.json<{ code?: string }>();
    const code = (body.code ?? "").toUpperCase();
    const row = findValidJoinCode(db, code);
    if (!row) return c.json({ error: "Invalid or expired join code" }, 400);
    campaignService.attachMember(db, row.campaignId, userId, "player");
    const campaign = campaignService.getCampaign(db, row.campaignId);
    return c.json({ campaign: campaignForViewer(db, campaign, userId) });
  });

  return app;
}

export function createJoinRoute(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  app.post("/", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{ code?: string }>();
    const code = (body.code ?? "").toUpperCase();
    const row = findValidJoinCode(db, code);
    if (!row) return c.json({ error: "Invalid or expired join code" }, 400);
    campaignService.attachMember(db, row.campaignId, userId, "player");
    const campaign = campaignService.getCampaign(db, row.campaignId);
    return c.json({ campaign: campaignForViewer(db, campaign, userId) });
  });

  /**
   * Couch guest: sit down with just a name + a live join code (no email, no password).
   * The code is checked first so guests only ever exist for a real table. The guest gets a normal
   * session token (kept on that phone); they can still make a full account later.
   */
  app.post("/guest", async (c) => {
    const body = await c.req.json<{ code?: string; displayName?: string; reclaimCharacterId?: string }>().catch(() => ({}) as any);
    const code = String(body.code ?? "").trim().toUpperCase();
    const displayName = String(body.displayName ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    const row = findValidJoinCode(db, code);
    if (!row) return c.json({ error: "Invalid or expired join code" }, 400);
    if (body.reclaimCharacterId) {
      const seat = findReclaimableSeat(db, row.campaignId, String(body.reclaimCharacterId));
      if (!seat) return c.json({ error: "That seat is not available to reclaim" }, 400);
      campaignService.attachMember(db, row.campaignId, seat.ownerUserId, "player");
      const campaign = campaignService.getCampaign(db, row.campaignId);
      return c.json({ token: issueToken(seat.ownerUserId, sessionSecret), user: { id: seat.ownerUserId, displayName: seat.playerName, guest: true }, campaign: campaignForViewer(db, campaign, seat.ownerUserId), reclaimed: seat.heroName }, 200);
    }
    if (!displayName) return c.json({ error: "Tell the table your name" }, 400);
    const id = randomUUID();
    db.insert(users)
      .values({ id, email: `guest-${id}@guest.tableforge.local`, passwordHash: hashPassword(randomBytes(24).toString("hex")), displayName, createdAt: new Date().toISOString() })
      .run();
    campaignService.attachMember(db, row.campaignId, id, "player");
    const campaign = campaignService.getCampaign(db, row.campaignId);
    return c.json({ token: issueToken(id, sessionSecret), user: { id, displayName, guest: true }, campaign: campaignForViewer(db, campaign, id) }, 201);
  });
  return app;
}
