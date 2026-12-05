import { Hono } from "hono";
import { slotsRemaining } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember, recordCombat } from "./table.js";
import { getCharacter, isCampaignDm, listCharactersForCampaign } from "../services/characters.js";
import { getCombat } from "../services/combat.js";
import { getTableSettings } from "../services/table-settings.js";
import {
  advanceBeat,
  beginPlanning,
  buildReactions,
  buildResolve,
  extendTimer,
  fillMonsterIntents,
  forcePhase,
  getSimForViewer,
  getSimPlan,
  persistHazardsToMap,
  resolveReaction,
  revealStealth,
  setIntentLocked,
  setPlayback,
  upsertIntent,
} from "../services/simultaneous.js";
import { getCampaign } from "../services/campaigns.js";
import { spellbookContext } from "../services/spellbook.js";
import { getSession } from "../services/sessions.js";
import { autoPlay, continueAfterReaction, emitFx, simManual } from "../services/sim-driver.js";

export function createSimultaneousRoutes(db: Db, sessionSecret: string, registry?: CatalogRegistry) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  function campaignForCombat(combatId: string): string | null {
    const c = getCombat(combatId);
    if (!c) return null;
    const session = getSession(db, c.sessionId);
    return session?.campaignId ?? null;
  }

  function viewer(campaignId: string, userId: string, isDm: boolean) {
    const chars = listCharactersForCampaign(db, campaignId).filter((ch) => ch.ownerUserId === userId);
    return { userId, isDm, combatantIds: chars.map((ch) => ch.id) };
  }

  app.get("/combat/:id/sim", auth, (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    const uid = c.get("userId");
    if (!isCampaignMember(db, campaignId, uid)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, campaignId, uid);
    const settings = getTableSettings(db, campaignId);
    const state = getSimForViewer(combatId, viewer(campaignId, uid, isDm), settings.simVagueStealth);
    if (!state) return c.json({ state: null, combatMode: getCombat(combatId)?.combatMode ?? "classic" });
    return c.json({ state, combatMode: "simultaneous" });
  });

  app.post("/combat/:id/sim/begin", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    if (!isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const combat = getCombat(combatId)!;
    const settings = getTableSettings(db, campaignId);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      let state = beginPlanning({
        combatId,
        campaignId,
        sessionId: combat.sessionId,
        round: combat.round,
        timerSec: typeof b.timerSec === "number" ? b.timerSec : settings.simPlanTimerSec,
      });
      try {
        const campaign = getCampaign(db, campaignId);
        if (registry && campaign) {
          state = fillMonsterIntents(combatId, { db, campaignId, registry, catalogId: campaign.catalogId }).state;
        }
      } catch (e: any) {
        console.warn("[sim] monster fill:", e?.message ?? e);
      }
      return c.json({ state }, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.put("/combat/:id/sim/intent", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    const uid = c.get("userId");
    if (!isCampaignMember(db, campaignId, uid)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, campaignId, uid);
    const b = await c.req.json<any>().catch(() => ({}));
    const combatantId = String(b.combatantId ?? "");
    if (!combatantId) return c.json({ error: "combatantId required" }, 400);
    // Players may only edit their own PC intents
    if (!isDm) {
      const owned = listCharactersForCampaign(db, campaignId).filter((ch) => ch.ownerUserId === uid);
      const combat = getCombat(combatId);
      const cbt = combat?.combatants.find((x) => x.id === combatantId);
      const mine =
        owned.some((ch) => ch.id === combatantId) ||
        (cbt?.isPc && owned.some((ch) => ch.name === cbt.name));
      if (!mine) return c.json({ error: "Not your combatant" }, 403);
    }
    // Targets may arrive as map token ids (tapped on the map): resolve them to combatants.
    const fight = getCombat(combatId);
    let targetId: string | null = b.targetId ? String(b.targetId) : null;
    if (targetId && fight && !fight.combatants.some((x) => x.id === targetId)) {
      try {
        const { getActiveMap } = await import("../services/battlemap.js");
        const tok = getActiveMap(db, campaignId)?.tokens.find((t) => t.id === targetId);
        targetId = tok ? tok.combatantId ?? fight.combatants.find((x) => x.name === tok.name)?.id ?? null : null;
      } catch {
        targetId = null;
      }
    }
    const tgt = targetId ? fight?.combatants.find((x) => x.id === targetId) : null;
    const actorC = fight?.combatants.find((x) => x.id === combatantId);
    if (actorC && actorC.hp <= 0 && !isDm) return c.json({ error: `${actorC.name} is down — no actions until healed` }, 409);
    try {
      const state = upsertIntent(combatId, {
        combatantId,
        name: String(actorC?.name ?? b.name ?? "Unknown"),
        isPc: actorC ? Boolean(actorC.isPc) : b.isPc !== false,
        kind: b.kind ?? "other",
        label: b.label ?? b.kind ?? "Action",
        path: b.path,
        targetId,
        targetName: tgt?.name ?? b.targetName ?? null,
        spellSlug: b.spellSlug,
        itemName: b.itemName,
        aoe: b.aoe,
        stealth: b.stealth,
        userId: uid,
        locked: typeof b.locked === "boolean" ? b.locked : undefined,
        dmOverride: isDm,
      });
      const settings = getTableSettings(db, campaignId);
      return c.json({ state: getSimForViewer(combatId, viewer(campaignId, uid, isDm), settings.simVagueStealth) ?? state });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/combat/:id/sim/ready", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    const uid = c.get("userId");
    const b = await c.req.json<any>().catch(() => ({}));
    const combatantId = String(b.combatantId ?? "");
    if (!combatantId) return c.json({ error: "combatantId required" }, 400);
    try {
      const state = setIntentLocked(combatId, combatantId, b.locked !== false);
      const isDm = isCampaignDm(db, campaignId, uid);
      const settings = getTableSettings(db, campaignId);
      return c.json({ state: getSimForViewer(combatId, viewer(campaignId, uid, isDm), settings.simVagueStealth) ?? state });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/combat/:id/sim/extend", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    if (!isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json({ state: extendTimer(combatId, Number(b.seconds ?? 15)) });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/combat/:id/sim/force", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    if (!isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    const phase = b.phase === "resolving" || b.phase === "reactions" || b.phase === "planning" || b.phase === "done" ? b.phase : "reactions";
    try {
      const campaign = getCampaign(db, campaignId);
      const state = forcePhase(combatId, phase, {
        buildReactionsCtx: campaign && registry ? { db, campaignId, hasShield: (id) => pcHasShield(db, registry, campaign.catalogId, id) } : { db, campaignId },
      });
      return c.json({ state });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/combat/:id/sim/resolve", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    if (!isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      // Brief reaction window already in phase; building resolve finalizes.
      // Include existing map hazards so combos can ignite grease / shock water already on the map.
      let mapHazards = Array.isArray(b.hazards) ? b.hazards : [];
      try {
        const { getActiveMap } = await import("../services/battlemap.js");
        const { worldFromMap } = await import("@tableforge/shared");
        const m = getActiveMap(db, campaignId);
        if (m?.world) mapHazards = [...(m.world.hazards ?? []), ...mapHazards];
        else if (m) mapHazards = [...(worldFromMap(m, m.world).hazards ?? []), ...mapHazards];
      } catch { /* optional */ }
      const out = buildResolve(combatId, { hazards: mapHazards, aoeCells: b.aoeCells });
      // The montage plays itself (one beat every ~1.7 s) unless the DM wants to step through it.
      if (b.manual) simManual(combatId, true);
      else {
        simManual(combatId, false);
        autoPlay(combatId);
      }
      const persisted = persistHazardsToMap(campaignId, db, out.hazardPatch.hazards.filter((h) => String(h.id).startsWith("combo-") || ["steam", "shock", "fire", "web"].includes(h.kind)));
      return c.json({
        state: out.state,
        combos: out.combos.map((m) => ({
          id: m.rule.id,
          name: m.rule.name,
          narrate: m.rule.narrate,
          cite: m.rule.cite,
          cells: m.cells,
          effect: m.rule.effect,
        })),
        hazards: out.hazardPatch.hazards,
        comboLog: out.hazardPatch.log,
        mapPersisted: persisted.ok,
      });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/combat/:id/sim/playback", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    if (!isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      if (b.advance) {
        simManual(combatId, true);
        const campaign = getCampaign(db, campaignId);
        return c.json({
          state: advanceBeat(combatId, {
            db,
            registry,
            catalogId: campaign?.catalogId,
            record: (id) => {
              const st = getCombat(id);
              if (st) recordCombat(db, campaignId, st);
            },
            fx: (fx) => emitFx(campaignId, fx),
          }),
        });
      }
      return c.json({ state: setPlayback(combatId, { speed: b.speed, beatIndex: b.beatIndex, skippable: b.skippable }) });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/combat/:id/sim/reveal", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    if (!isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json({ state: revealStealth(combatId, String(b.intentId ?? "")) });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });


  app.post("/combat/:id/sim/reaction", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    const uid = c.get("userId");
    if (!isCampaignMember(db, campaignId, uid)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, campaignId, uid);
    const b = await c.req.json<any>().catch(() => ({}));
    const reactionId = String(b.reactionId ?? "");
    const decision = b.decision === "taken" || b.decision === "skipped" || b.decision === "dm_override" ? b.decision : null;
    if (!reactionId || !decision) return c.json({ error: "reactionId and decision required" }, 400);
    if (decision === "dm_override" && !isDm) return c.json({ error: "DM only" }, 403);
    try {
      const plan = getSimPlan(combatId);
      const r = plan?.reactions.find((x) => x.id === reactionId);
      if (!r) return c.json({ error: "Reaction not found" }, 404);
      if (!isDm) {
        const owned = listCharactersForCampaign(db, campaignId).filter((ch) => ch.ownerUserId === uid);
        const mine = owned.some((ch) => ch.id === r.reactorId) || owned.some((ch) => ch.name === r.reactorName);
        if (!mine) return c.json({ error: "Not your reaction" }, 403);
      }
      const campaign = getCampaign(db, campaignId);
      const state = resolveReaction(combatId, reactionId, decision, {
        db,
        registry,
        catalogId: campaign?.catalogId,
        campaignId,
        sessionId: plan?.sessionId,
      });
      continueAfterReaction(combatId);
      const settings = getTableSettings(db, campaignId);
      return c.json({ state: getSimForViewer(combatId, viewer(campaignId, uid, isDm), settings.simVagueStealth) ?? state });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/combat/:id/sim/fill-monsters", auth, async (c) => {
    const combatId = c.req.param("id");
    const campaignId = campaignForCombat(combatId);
    if (!campaignId) return c.json({ error: "Combat not found" }, 404);
    if (!isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    try {
      const campaign = getCampaign(db, campaignId);
      if (!registry || !campaign) return c.json({ error: "Catalog unavailable" }, 400);
      const out = fillMonsterIntents(combatId, { db, campaignId, registry, catalogId: campaign.catalogId });
      return c.json({ state: out.state, filled: out.filled, skippedLocked: out.skippedLocked });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  // Campaign default mode toggle
  app.get("/campaigns/:id/combat-mode", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignMember(db, id, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    const s = getTableSettings(db, id);
    return c.json({ combatMode: s.combatMode, simPlanTimerSec: s.simPlanTimerSec, simVagueStealth: s.simVagueStealth, maxPcs: 10 });
  });


  return app;
}

/** True if the PC has Shield prepared/known/cantrip list (reaction automation). */
export function pcHasShield(db: Db, registry: CatalogRegistry, catalogId: string, characterId: string): boolean {
  try {
    const ch = getCharacter(db, characterId);
    if (!ch) return false;
    const ctx = spellbookContext(registry, { catalogId: ch.catalogId || catalogId, sheet: ch.sheet as any });
    const known = new Set([...(ctx.state?.known ?? []), ...(ctx.state?.prepared ?? [])].map((x: any) => String(x?.slug ?? x).toLowerCase()));
    if (!known.has("shield")) return false;
    const left = slotsRemaining(ctx.profile, ctx.state);
    return Object.values(left.slots).some((n) => n > 0) || left.pact > 0;
  } catch {
    return false;
  }
}

