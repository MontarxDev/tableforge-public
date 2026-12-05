import { maskCharacterForViewer, maskSheetForPlayer, unmaskSlug } from "../services/loot.js";
import { Hono } from "hono";
import { explainMissing } from "../catalog/edition-check.js";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import * as characterService from "../services/characters.js";
import { updateSpellbook, SpellbookError } from "../services/spellbook.js";
import { characters } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { appendEvent } from "../services/event-log.js";
import { getSession } from "../services/sessions.js";
import { offlineSheet, offlinePlay, rollDice, getEntity, isRareRarity, MOMENT_DEFAULTS, resolvePortraitUrl } from "@tableforge/shared";
import { emitMoment } from "../services/moments.js";
import { codexFor } from "../services/codex.js";
import { completeLevelUp } from "../services/progression.js";
import { maybeRareLootMoment as rareLootMoment } from "../services/rare-loot.js";
import { createFromBuilder, CreationError } from "../services/creation.js";
import { clearAbilityRolls } from "../services/ability-rolls.js";
import { getCampaign } from "../services/campaigns.js";
import { assertPlayerRawCreate, restrictedStartingItem, StartingGuardError } from "../services/starting-guard.js";

export function createCharacterRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/campaigns/:id/characters", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<any>();
    try {
      // Builder path: the server rebuilds the sheet from SRD data (ability method, origin choices, starting level).
      if (body.abilityMethod) {
        let made: any;
        try {
          made = createFromBuilder(db, registry, c.req.param("id"), userId, body);
        } catch (e: any) {
          if (e instanceof SpellbookError) return c.json({ error: e.errors[0], errors: e.errors }, 400);
          throw e;
        }
        const ch = made;
        return c.json(characterService.getCharacter(db, ch.id), 201);
      }
      const campaign = getCampaign(db, c.req.param("id"));
      if (campaign && !characterService.isCampaignDm(db, campaign.id, userId)) {
        assertPlayerRawCreate(registry, campaign.catalogId, body);
      }
      const ch = characterService.createCharacter(db, registry, {
        campaignId: c.req.param("id"),
        ownerUserId: userId,
        name: body.name,
        classSlug: body.classSlug,
        raceSlug: body.raceSlug,
        level: body.level ?? 1,
        maxHp: body.maxHp,
        currentHp: body.currentHp ?? body.maxHp,
        ac: body.ac ?? 10,
        abilities: body.abilities ?? {},
        gold: body.gold,
        inventory: body.inventory,
        srd: {
          speciesSlug: body.speciesSlug ?? body.raceSlug,
          lineageSlug: body.lineageSlug ?? null,
          backgroundSlug: body.backgroundSlug,
          subclassSlug: body.subclassSlug ?? null,
          skills: Array.isArray(body.skills) ? body.skills : undefined,
          savingThrows: Array.isArray(body.savingThrows) ? body.savingThrows : undefined,
          // With a spellbook payload the spells are validated by the spellbook rules below instead.
          spells: !body.spellbook && Array.isArray(body.spells) ? body.spells : undefined,
          feats: Array.isArray(body.feats) ? body.feats : undefined,
          proficiencyBonus: typeof body.proficiencyBonus === "number" ? body.proficiencyBonus : undefined,
          speed: typeof body.speed === "number" ? body.speed : undefined,
          hitDie: typeof body.hitDie === "number" ? body.hitDie : undefined,
        },
        // Offline phone sheet (choices only) rides along so the player can keep levelling it.
        extra: body.offlineSheet && typeof body.offlineSheet === "object" && body.offlineSheet.v === 1 ? { offlineSheet: body.offlineSheet } : undefined,
      });
      if (body.spellbook && typeof body.spellbook === "object") {
        try {
          updateSpellbook(db, registry, ch.id, body.spellbook);
        } catch (e: any) {
          db.delete(characters).where(eq(characters.id, ch.id)).run();
          if (e instanceof SpellbookError) return c.json({ error: e.errors[0], errors: e.errors }, 400);
          throw e;
        }
        return c.json(characterService.getCharacter(db, ch.id), 201);
      }
      return c.json(ch, 201);
    } catch (e: any) {
      if (e instanceof CreationError) return c.json({ error: e.errors[0], errors: e.errors }, 400);
      if (e instanceof StartingGuardError) return c.json({ error: e.message }, 400);
      const nf = /^Entity not found: (\w+):(.+)$/.exec(String(e?.message ?? ""));
      if (nf) {
        const camp = getCampaign(db, c.req.param("id"));
        if (camp) return c.json({ error: explainMissing(registry, camp.catalogId, nf[1], nf[2]) }, 400);
      }
      return c.json({ error: e.message ?? "Failed" }, e?.message === "DM only" || e?.message === "Not allowed" ? 403 : 400);
    }
  });

  app.get("/characters/:id", auth, async (c) => {
    const ch = characterService.getCharacter(db, c.req.param("id"));
    if (!ch) return c.json({ error: "Not found" }, 404);
    return c.json(maskCharacterForViewer(db, ch as any, c.get("userId")));
  });

  // Offline phone sheet sync: the server re-derives every number from the player's choices (same engine as the phone).
  app.put("/characters/:id/offline-sheet", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{ offlineSheet?: any; sessionId?: string }>();
    const os = body.offlineSheet;
    if (!os || os.v !== 1 || !Array.isArray(os.classes)) return c.json({ error: "offlineSheet required" }, 400);
    try {
      characterService.assertCanEditCharacter(db, c.req.param("id"), userId);
      const errors = offlineSheet.validateCharacter(os);
      if (errors.length) return c.json({ error: errors[0], errors }, 400);
      const ch = characterService.getCharacter(db, c.req.param("id"));
      if (!ch) return c.json({ error: "Not found" }, 404);
      const m = offlinePlay.hostMirror(os);
      const coins = m.coins ? { ...{ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, ...(m.coins as Record<string, number>) } : undefined;
      const next: any = { ...ch.sheet, offlineSheet: os, level: m.level, maxHp: m.maxHp, currentHp: m.currentHp, ac: m.ac, abilities: m.abilities, proficiencyBonus: m.proficiencyBonus, speed: m.speed, skills: m.skills, savingThrows: m.savingThrows, conditions: m.conditions };
      if (coins) { next.coins = coins; next.gold = (coins.cp + coins.sp * 10 + coins.ep * 50 + coins.gp * 100 + coins.pp * 1000) / 100; }
      characterService.saveSheet(db, ch.id, next);
      if (body.sessionId && getSession(db, body.sessionId)) appendEvent(db, body.sessionId, "sheet_sync", { characterId: ch.id, byUserId: userId });
      return c.json(maskCharacterForViewer(db, characterService.getCharacter(db, ch.id) as any, userId));
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, e?.message === "DM only" || e?.message === "Not allowed" ? 403 : 400);
    }
  });

  app.post("/characters/:id/hp", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{ delta?: number }>();
    if (typeof body.delta !== "number") return c.json({ error: "delta required" }, 400);
    try {
      characterService.assertCanEditCharacter(db, c.req.param("id"), userId);
      const sheet = characterService.updateCharacterHp(db, c.req.param("id"), body.delta);
      return c.json(sheet);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, e?.message === "DM only" || e?.message === "Not allowed" ? 403 : 400);
    }
  });

  app.post("/characters/:id/gold", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{ delta?: number; coins?: Record<string, number>; sessionId?: string; secret?: boolean }>();
    const coinDelta = body.coins && typeof body.coins === "object" ? body.coins : null;
    if (typeof body.delta !== "number" && !coinDelta) return c.json({ error: "delta or coins required" }, 400);
    try {
      // Secret give/take is DM-only; players may only adjust their own with DM or self watch.
      if (body.secret) {
        characterService.assertCanEditCharacter(db, c.req.param("id"), userId, { requireDm: true });
      } else {
        characterService.assertCanEditCharacter(db, c.req.param("id"), userId);
      }
      const owner = characterService.getCharacter(db, c.req.param("id"));
      const dm = owner ? characterService.isCampaignDm(db, owner.campaignId, userId) : false;
      const adding = (typeof body.delta === "number" && body.delta > 0) || (coinDelta && Object.values(coinDelta).some((n) => Number(n) > 0));
      if (!dm && adding) {
        return c.json({ error: "Only the DM can add gold. Buy from a shop or ask the DM to award treasure (SRD 5.1)." }, 403);
      }
      const sheet = coinDelta ? characterService.characterAdjustCoins(db, c.req.param("id"), coinDelta) : characterService.characterAdjustGold(db, c.req.param("id"), body.delta!);
      if (body.sessionId) {
        const session = getSession(db, body.sessionId);
        if (session) {
          appendEvent(db, body.sessionId, body.secret ? "dm_secret_gold" : "gold_change", {
            characterId: c.req.param("id"),
            delta: body.delta ?? null,
            coins: coinDelta ?? undefined,
            text: coinDelta ? coinDeltaText(coinDelta) : undefined,
            byUserId: userId,
            secret: !!body.secret,
          });
        }
      }
      return c.json(sheet);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, e?.message === "DM only" || e?.message === "Not allowed" ? 403 : 400);
    }
  });

  const maybeRareLootMoment = (characterId: string, slug: string, sessionId?: string | null) => rareLootMoment(db, registry, characterId, slug, sessionId);


  /** DM quick level-up (skips the wizard): average HP and default choices, SRD-validated. Emits the level-up cinematic. */
  app.post("/characters/:id/level-up", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{ sessionId?: string; classSlug?: string }>().catch(() => ({}) as { sessionId?: string; classSlug?: string });
    try {
      characterService.assertCanEditCharacter(db, c.req.param("id"), userId, { requireDm: true });
      const out = completeLevelUp(db, registry, c.req.param("id"), { classSlug: body.classSlug ?? "", hp: { method: "average" } }, { isDm: true, userId, sessionId: body.sessionId, quick: true });
      return c.json({ sheet: out.sheet, gain: out.gain });
    } catch (e: any) {
      const msg = e?.message ?? "Failed";
      return c.json({ error: msg }, msg === "DM only" ? 403 : 400);
    }
  });

  app.post("/characters/:id/inventory", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{
      action?: "give" | "take";
      slug?: string;
      qty?: number;
      name?: string;
      category?: string;
      sessionId?: string;
      secret?: boolean;
    }>();
    if (!body.action || !body.slug) return c.json({ error: "action and slug required" }, 400);
    try {
      const askedSlug = body.slug;
      body.slug = unmaskSlug(characterService.getCharacter(db, c.req.param("id"))?.sheet as any, body.slug);
      if (body.secret) {
        characterService.assertCanEditCharacter(db, c.req.param("id"), userId, { requireDm: true });
      } else {
        characterService.assertCanEditCharacter(db, c.req.param("id"), userId);
      }
      const ownerForGrant = characterService.getCharacter(db, c.req.param("id"));
      const grantIsDm = ownerForGrant ? characterService.isCampaignDm(db, ownerForGrant.campaignId, userId) : false;
      if (body.action === "give" && !grantIsDm && ownerForGrant) {
        let ent: any = null;
        try {
          const { index } = registry.get(ownerForGrant.catalogId);
          ent = index.get(`item:${body.slug}`);
        } catch { /* unknown slug */ }
        const check = restrictedStartingItem(ent, body.name || body.slug);
        if (check.restricted) return c.json({ error: check.reason + ". Ask the DM to award it, or buy it from a shop if it's for sale." }, 403);
      }
      const sheet =
        body.action === "give"
          ? characterService.characterGrantItem(db, registry, c.req.param("id"), {
              slug: body.slug,
              qty: body.qty,
              name: body.name,
              category: body.category,
            })
          : characterService.characterTakeItem(db, c.req.param("id"), body.slug, body.qty ?? 1);
      if (body.action === "give" && !body.secret) maybeRareLootMoment(c.req.param("id"), body.slug, body.sessionId ?? null);
      if (body.sessionId) {
        const session = getSession(db, body.sessionId);
        if (session) {
          appendEvent(db, body.sessionId, body.secret ? "dm_secret_inventory" : "inventory_change", {
            characterId: c.req.param("id"),
            action: body.action,
            slug: askedSlug,
            qty: body.qty ?? 1,
            byUserId: userId,
            secret: !!body.secret,
          });
        }
      }
      const owner = characterService.getCharacter(db, c.req.param("id"));
      return c.json(owner && !characterService.isCampaignDm(db, owner.campaignId, userId) ? maskSheetForPlayer(sheet as any) : sheet);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, e?.message === "DM only" || e?.message === "Not allowed" ? 403 : 400);
    }
  });

  app.post("/characters/:id/conditions", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{
      action?: "add" | "remove";
      slug?: string;
      rollExpr?: string;
      sessionId?: string;
      /** Hidden on the shared table screen (still on the sheet for the DM and the player). */
      secret?: boolean;
    }>();
    if (!body.action || !body.slug) return c.json({ error: "action and slug required" }, 400);
    try {
      characterService.assertCanEditCharacter(db, c.req.param("id"), userId, { requireDm: true });
      const before = characterService.getCharacter(db, c.req.param("id"));
      const wasSecret = Array.isArray(before?.sheet.secretConditions) && before!.sheet.secretConditions!.includes(body.slug);
      let roll: unknown = null;
      if (body.rollExpr) {
        roll = rollDice(body.rollExpr);
      }
      const sheet =
        body.action === "add"
          ? characterService.characterApplyCondition(db, registry, c.req.param("id"), body.slug, { secret: body.secret === true })
          : characterService.characterRemoveCondition(db, c.req.param("id"), body.slug);
      if (body.sessionId) {
        appendEvent(db, body.sessionId, body.secret || wasSecret ? "dm_secret_condition" : "condition_change", {
          characterId: c.req.param("id"),
          action: body.action,
          slug: body.slug,
          roll,
          byUserId: userId,
          secret: body.secret === true || wasSecret,
        });
      }
      return c.json({ sheet, roll });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, e?.message === "DM only" || e?.message === "Not allowed" ? 403 : 400);
    }
  });

  app.get("/campaigns/:id/characters", auth, async (c) => {
    const viewer = c.get("userId");
    return c.json({ characters: characterService.listCharactersForCampaign(db, c.req.param("id")).map((ch: any) => maskCharacterForViewer(db, ch, viewer)) });
  });

  return app;
}

function coinDeltaText(d: Record<string, number>) {
  const parts = ["pp", "gp", "ep", "sp", "cp"].filter((k) => Number(d[k])).map((k) => `${Number(d[k]) > 0 ? "+" : ""}${Number(d[k])} ${k}`);
  return `Coins ${parts.join(" ")}`;
}
