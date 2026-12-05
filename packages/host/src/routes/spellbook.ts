import { Hono } from "hono";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { assertCanEditCharacter, getCharacter, isCampaignDm } from "../services/characters.js";
import { getCampaign } from "../services/campaigns.js";
import { campaignMembers } from "../db/schema.js";
import { eq } from "drizzle-orm";
import * as sb from "../services/spellbook.js";
import * as reactions from "../services/reactions.js";
import { applyDmOverride, OverrideError } from "../services/dm-override.js";
import { applyHouseAction } from "../services/house-play.js";
import { turnUndeadAction } from "../services/simultaneous.js";
import { combatOf } from "../services/combat.js";

function fail(c: any, e: any) {
  if (e instanceof sb.SpellbookError) return c.json({ error: e.errors[0], errors: e.errors }, 400);
  const msg = e?.message ?? "Failed";
  return c.json({ error: msg }, msg === "Not allowed" || msg === "DM only" ? 403 : msg === "Character not found" ? 404 : 400);
}

export function createSpellbookRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  /** Owner, DM, or any member of the campaign can view (DM uses this from the party panel). */
  app.get("/characters/:id/spellbook", auth, (c) => {
    const ch = getCharacter(db, c.req.param("id"));
    if (!ch) return c.json({ error: "Character not found" }, 404);
    const userId = c.get("userId");
    const campaign = getCampaign(db, ch.campaignId);
    const member =
      ch.ownerUserId === userId ||
      isCampaignDm(db, ch.campaignId, userId) ||
      campaign?.createdBy === userId ||
      db.select().from(campaignMembers).where(eq(campaignMembers.campaignId, ch.campaignId)).all().some((m) => m.userId === userId);
    if (!member) return c.json({ error: "Not allowed" }, 403);
    try {
      return c.json({ ...sb.spellbookView(registry, ch), canEdit: ch.ownerUserId === userId || isCampaignDm(db, ch.campaignId, userId) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.put("/characters/:id/spellbook", auth, async (c) => {
    try {
      assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      const body = await c.req.json<any>();
      return c.json(sb.updateSpellbook(db, registry, c.req.param("id"), body));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/characters/:id/spellbook/cast", auth, async (c) => {
    try {
      assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      const body = await c.req.json<any>();
      if (typeof body.slug !== "string") return c.json({ error: "slug required" }, 400);
      return c.json(sb.castFromSpellbook(db, registry, c.req.param("id"), body));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/characters/:id/spellbook/concentration/end", auth, async (c) => {
    try {
      assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      const body = await c.req.json<any>().catch(() => ({}));
      return c.json(sb.endConcentration(db, registry, c.req.param("id"), body?.sessionId));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/characters/:id/rest", auth, async (c) => {
    try {
      const { character, isDm } = assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      const body = await c.req.json<any>();
      if (body.type !== "short" && body.type !== "long") return c.json({ error: "type must be short or long" }, 400);
      const rolls = Array.isArray(body.hitDiceRolls) ? body.hitDiceRolls.map(Number).slice(0, 20) : undefined;
      const food = body.food !== false;
      if (body.override || body.force || body.partial) {
        if (!isDm) return c.json({ error: "DM only" }, 403);
        try {
          const action = body.type === "short" ? "allow_short" : body.partial && body.partial !== "full" ? "partial" : "force_long";
          const out = applyDmOverride(db, registry, {
            campaignId: character.campaignId,
            userId: c.get("userId"),
            actor: "dm",
            kind: "rest",
            action,
            characterId: character.id,
            reason: body.reason,
            sessionId: body.sessionId,
            payload: { hitDiceRolls: rolls, what: body.partial },
          });
          const ch = getCharacter(db, character.id)!;
          return c.json({ ...sb.spellbookView(registry, ch), sheet: out.sheet ?? ch.sheet, event: out.event, text: out.text, override: true });
        } catch (e) {
          if (e instanceof OverrideError) return c.json({ error: e.message }, (e.status === 403 ? 403 : e.status === 404 ? 404 : 400));
          throw e;
        }
      }
      return c.json(sb.takeRest(db, registry, c.req.param("id"), body.type, body.sessionId, { hitDiceRolls: rolls, food }));
    } catch (e) {
      return fail(c, e);
    }
  });

  // Reaction preferences (ask / always / never), saved per character on the server.
  app.get("/characters/:id/reaction-prefs", auth, async (c) => {
    try {
      return c.json({ prefs: reactions.reactionPrefsOf(db, c.req.param("id")) });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.put("/characters/:id/reaction-prefs", auth, async (c) => {
    try {
      assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      const body = await c.req.json<any>().catch(() => ({}));
      const sheet: any = reactions.setReactionPrefs(db, c.req.param("id"), body?.prefs ?? {});
      return c.json({ prefs: sheet.reactionPrefs ?? {} });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/reactions/:id/answer", auth, async (c) => {
    try {
      const body = await c.req.json<any>().catch(() => ({}));
      const p = reactions._pendingReactions.get(c.req.param("id"));
      const isDm = p ? isCampaignDm(db, p.campaignId, c.get("userId")) : false;
      return c.json(reactions.answerReaction(db, c.req.param("id"), c.get("userId"), isDm, Boolean(body.use), Boolean(body.always)));
    } catch (e: any) {
      return c.json({ error: e.message }, e.status ?? 400);
    }
  });

  app.post("/characters/:id/house", auth, async (c) => {
    try {
      assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      const body = await c.req.json<any>().catch(() => ({}));
      if (body.op === "turn") {
        const live = combatOf(c.req.param("id"));
        if (!live) return c.json({ error: "No fight" }, 400);
        const ch = getCharacter(db, c.req.param("id"));
        const out = turnUndeadAction(live.id, c.req.param("id"), { db, registry, catalogId: ch?.catalogId, campaignId: ch?.campaignId });
        if (!out.ok) return c.json({ error: out.error ?? "Can't turn undead" }, 400);
        return c.json({ lines: out.lines, sheet: getCharacter(db, c.req.param("id"))?.sheet });
      }
      return c.json(applyHouseAction(db, c.req.param("id"), body));
    } catch (e: any) {
      return c.json({ error: e?.message ?? "Failed" }, e?.status ?? 400);
    }
  });

  return app;
}
