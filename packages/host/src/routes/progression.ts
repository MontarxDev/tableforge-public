import { Hono } from "hono";
import { roll4d6DropLowest } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { assertCanEditCharacter, isCampaignDm } from "../services/characters.js";
import { awardXp, completeLevelUp, grantLevels, levelUpView, LevelUpError, rollLevelHitDie } from "../services/progression.js";
import { getTableSettings, updateTableSettings } from "../services/table-settings.js";
import { appendEvent } from "../services/event-log.js";
import { latestSessionId } from "../services/spellbook.js";
import { getSession } from "../services/sessions.js";
import { isCampaignMember } from "./table.js";
import { clearAbilityRolls, ensureRolls, getAbilityRolls } from "../services/ability-rolls.js";
import { publish } from "../services/realtime.js";

function fail(c: any, e: any) {
  if (e instanceof LevelUpError) return c.json({ error: e.errors[0], errors: e.errors }, e.status);
  const msg = e?.message ?? "Failed";
  return c.json({ error: msg }, msg === "DM only" || msg === "Not allowed" ? 403 : 400);
}

/** Level-up wizard, XP / milestone advancement, table settings and rolled ability scores. */
export function createProgressionRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.get("/characters/:id/level-up", auth, (c) => {
    try {
      const { character } = assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      return c.json(levelUpView(registry, character, c.req.query("class") || undefined));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/characters/:id/level-up/roll", auth, async (c) => {
    const body = await c.req.json<{ classSlug?: string; sessionId?: string }>().catch(() => ({}) as any);
    try {
      const { character, isDm } = assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      if (!isDm && Number(character.sheet.pendingLevels ?? 0) < 1) throw new LevelUpError(["No level-up waiting"], 403);
      return c.json(rollLevelHitDie(db, registry, character.id, body.classSlug || character.sheet.classSlug, c.get("userId"), body.sessionId));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/characters/:id/level-up/complete", auth, async (c) => {
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const { isDm } = assertCanEditCharacter(db, c.req.param("id"), c.get("userId"));
      const out = completeLevelUp(db, registry, c.req.param("id"), body, { isDm, userId: c.get("userId"), sessionId: body.sessionId, override: Boolean(body.override) && isDm });
      return c.json({ sheet: out.sheet, gain: out.gain, line: out.line });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/characters/:id/level-up/grant", auth, async (c) => {
    const body = await c.req.json<{ levels?: number; sessionId?: string; reason?: string }>().catch(() => ({}) as any);
    try {
      assertCanEditCharacter(db, c.req.param("id"), c.get("userId"), { requireDm: true });
      return c.json(grantLevels(db, c.req.param("id"), Number(body.levels ?? 1), { userId: c.get("userId"), sessionId: body.sessionId, reason: body.reason, override: Boolean((body as any).override) }));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/campaigns/:id/xp", auth, async (c) => {
    const body = await c.req.json<{ amount?: number; characterIds?: string[]; split?: boolean; reason?: string; sessionId?: string }>().catch(() => ({}) as any);
    if (!isCampaignDm(db, c.req.param("id"), c.get("userId"))) return c.json({ error: "DM only" }, 403);
    try {
      const out = awardXp(db, c.req.param("id"), { amount: Number(body.amount), characterIds: body.characterIds, split: Boolean(body.split), reason: body.reason, userId: c.get("userId"), sessionId: body.sessionId });
      publish(c.req.param("id"), { type: "character", characterId: null, reason: "xp" });
      return c.json(out);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/campaigns/:id/settings", auth, (c) => c.json({ settings: getTableSettings(db, c.req.param("id")) }));
  app.put("/campaigns/:id/settings", auth, async (c) => {
    if (!isCampaignDm(db, c.req.param("id"), c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    return c.json({ settings: updateTableSettings(db, c.req.param("id"), body ?? {}) });
  });

  /** Rolled ability scores: 4d6 drop lowest ×6, rolled once on the server (the builder validates against it). */
  app.get("/campaigns/:id/ability-rolls", auth, (c) => c.json({ rolls: getAbilityRolls(db, c.req.param("id"), c.get("userId")) }));
  app.post("/campaigns/:id/ability-rolls", auth, async (c) => {
    const campaignId = c.req.param("id");
    const userId = c.get("userId");
    if (!isCampaignMember(db, campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    const body = await c.req.json<{ sessionId?: string; name?: string }>().catch(() => ({}) as any);
    const existing = getAbilityRolls(db, campaignId, userId);
    if (existing) return c.json({ rolls: existing, reused: true });
    const rolls = Array.from({ length: 6 }, () => roll4d6DropLowest());
    ensureRolls(db);
    db.$client.prepare("INSERT INTO ability_rolls (campaign_id, user_id, rolls_json, created_at) VALUES (?, ?, ?, ?)").run(campaignId, userId, JSON.stringify(rolls), new Date().toISOString());
    const sid = body.sessionId && getSession(db, body.sessionId)?.campaignId === campaignId ? body.sessionId : latestSessionId(db, campaignId);
    const who = String(body.name ?? "").trim().slice(0, 40) || "A new hero";
    const events = sid
      ? rolls.map((r, i) =>
          appendEvent(db, sid, "roll", { userId, characterId: null, characterName: who, kind: "ability_score", label: `Ability score ${i + 1} (4d6, drop lowest)`, expr: "4d6", rolls: r.dice, dice: r.dice, total: r.total, nat20: false, nat1: false, text: `${who} rolls ability score ${i + 1}: ${r.total} [${r.dice.join(", ")}; drops ${r.dropped}]` }),
        )
      : [];
    return c.json({ rolls, events, reused: false }, 201);
  });
  /** DM: let a player roll again. */
  app.delete("/campaigns/:id/ability-rolls/:userId", auth, (c) => {
    if (!isCampaignDm(db, c.req.param("id"), c.get("userId"))) return c.json({ error: "DM only" }, 403);
    clearAbilityRolls(db, c.req.param("id"), c.req.param("userId"));
    return c.json({ ok: true });
  });

  return app;
}

