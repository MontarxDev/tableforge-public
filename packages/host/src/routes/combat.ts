import { Hono } from "hono";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requireAuth } from "./auth.js";
import * as combat from "../services/combat.js";
import { offerReactions } from "../services/reactions.js";
import { crossTurn } from "../services/simultaneous.js";
import { applyQueuedInitiative } from "../services/companion.js";
import { defaultArtRoot } from "../services/art.js";
import { withCombatArt, withSpeeds } from "../services/combat-art.js";
import { campaignForSession } from "../services/realtime.js";
import { onCombatRound } from "../services/map-timers.js";
import type { Db } from "../db/client.js";
import { ECONOMY_SLOTS, publicCombat, rollInitiative, type CombatState, type EconomySlot } from "@tableforge/shared";

function artRootFromEnv() {
  return process.env.TF_ART_ROOT?.trim() || defaultArtRoot();
}


export function createCombatRoutes(sessionSecret: string, artRoot?: string, db?: Db) {
  /** Portraits for the tracker: the same art as the combatants' map tokens (see withCombatArt). */
  const enrich = (state: CombatState, artRoot: string) => withCombatArt(db, db ? campaignForSession(db, state.sessionId) : null, state, artRoot);
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const root = artRoot || artRootFromEnv();

  app.post("/sessions/:sessionId/combat", auth, async (c) => {
    const body = await c.req.json<{ combatants: any[]; combatMode?: "classic" | "simultaneous" }>();
    const sid = c.req.param("sessionId");
    const combatMode = body.combatMode === "simultaneous" || body.combatMode === "classic" ? body.combatMode : undefined;
    let state = combat.startCombat(sid, withSpeeds(db, db ? campaignForSession(db, sid) : null, body.combatants ?? []), combatMode ? { combatMode } : undefined);
    // DM Companion: initiative the table called out before the fight (and the DM confirmed) lands now.
    if (db) state = applyQueuedInitiative(db, sid, state.id).state ?? state;
    return c.json(enrich(state, root), 201);
  });

  app.get("/combat/:id", auth, async (c) => {
    const state = combat.getCombat(c.req.param("id"));
    if (!state) return c.json({ error: "Not found" }, 404);
    // Players see foes as healthy / bloodied / down (the access guard marks the viewer's role).
    const full = enrich(state, root);
    return c.json((c as any).get("viewerIsDm") === false ? publicCombat(full) : full);
  });

  app.post("/combat/:id/next", auth, async (c) => {
    try {
      const id = c.req.param("id");
      const cur = combat.getCombat(id);
      const before = cur?.round ?? 0;
      const cid = cur && db ? campaignForSession(db, cur.sessionId) : null;
      const next = crossTurn(id, { db, campaignId: cid ?? undefined });
      if (db && next.round > before) {
        const cid = campaignForSession(db, next.sessionId);
        if (cid) try { onCombatRound(db, cid, next.round); } catch { /* best-effort */ }
      }
      return c.json(enrich(next, root));
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  app.post("/combat/:id/condition", auth, async (c) => {
    const body = await c.req.json<{ combatantId: string; condition: string; remove?: boolean }>();
    try {
      const fn = body.remove ? combat.combatRemoveCondition : combat.combatAddCondition;
      return c.json(enrich(fn(c.req.param("id"), body.combatantId, body.condition), root));
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  app.post("/combat/:id/hp", auth, async (c) => {
    const body = await c.req.json<{ combatantId: string; hp: number; attackTotal?: number; attacker?: string }>();
    try {
      const before = combat.getCombat(c.req.param("id"))?.combatants.find((x) => x.id === body.combatantId);
      const st = combat.combatSetHp(c.req.param("id"), body.combatantId, body.hp);
      // DM-entered damage to a PC fires the same reaction prompts as the AI's apply_damage.
      const dmg = before ? before.hp - Number(body.hp) : 0;
      const cid = db ? campaignForSession(db, st.sessionId) : null;
      if (db && cid && before?.isPc && dmg > 0) {
        const who = body.attacker ? String(body.attacker).slice(0, 60) : undefined;
        offerReactions(db, cid, { combatId: st.id, characterId: before.id, trigger: "hit", text: `${who ?? "An attack"} hits ${before.name} for ${dmg}.`, damage: dmg, attackTotal: Number.isFinite(Number(body.attackTotal)) ? Number(body.attackTotal) : null, sourceName: who });
        offerReactions(db, cid, { combatId: st.id, characterId: before.id, trigger: "damaged", text: `${before.name} took ${dmg} damage.`, damage: dmg, sourceName: who });
      }
      return c.json(enrich(combat.getCombat(st.id) ?? st, root));
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  app.post("/combat/:id/combatants", auth, async (c) => {
    const body = await c.req.json<any>().catch(() => ({}));
    if (!body?.name || typeof body.hp !== "number") return c.json({ error: "name and hp required" }, 400);
    try {
      const running = combat.getCombat(c.req.param("id"));
      const [speed] = withSpeeds(db, db && running ? campaignForSession(db, running.sessionId) : null, [{ id: body.id, isPc: Boolean(body.isPc), monsterSlug: body.monsterSlug ?? null, speedFt: Number(body.speedFt) || undefined }]);
      const state = combat.combatAddCombatant(c.req.param("id"), {
        speedFt: speed!.speedFt,
        id: body.id,
        name: String(body.name).slice(0, 60),
        ...(() => {
          const dexMod = Number(body.dexMod) || 0;
          if (body.rollInitiative || body.initiative == null || body.initiative === "") {
            const r = rollInitiative(dexMod);
            return { initiative: r.total, tiebreak: r.tiebreak, dexMod };
          }
          return { initiative: Number(body.initiative) || 0, dexMod, tiebreak: rollInitiative(0).tiebreak };
        })(),
        hidden: Boolean(body.hidden),
        hp: body.hp,
        maxHp: Number(body.maxHp) || body.hp,
        isPc: Boolean(body.isPc),
        monsterSlug: body.monsterSlug ?? null,
        creatureType: body.creatureType ?? null,
        artUrl: body.artUrl ?? null,
        isBoss: Boolean(body.isBoss),
      });
      return c.json(enrich(state, root), 201);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  /**
   * DM override of the action economy (DM-only via the access guard): op "spend" marks a slot used,
   * "restore" gives one back, "grant" adds an extra one this turn (Action Surge, Haste).
   */
  app.post("/combat/:id/economy", auth, async (c) => {
    const body = await c.req.json<{ combatantId?: string; slot?: EconomySlot | "movement"; op?: "spend" | "restore" | "grant"; note?: string; ft?: number }>().catch(() => ({}) as any);
    const isMove = body.slot === "movement";
    if (!body.combatantId || !(isMove || ECONOMY_SLOTS.includes(body.slot as EconomySlot))) return c.json({ error: "combatantId and slot (action, bonus, reaction, movement) required" }, 400);
    const st = combat.getCombat(c.req.param("id"));
    if (!st?.combatants.some((x) => x.id === body.combatantId)) return c.json({ error: "Not in this fight" }, 404);
    try {
      const op = body.op ?? "spend";
      if (isMove) {
        // Theatre of the mind: feet spent / given back by hand; "grant" is a Dash (+speed).
        const ft = Math.abs(Number(body.ft) || 5);
        return c.json(enrich(combat.combatMove(st.id, body.combatantId, op === "restore" ? -ft : ft, op === "grant"), root));
      }
      const next =
        op === "spend"
          ? combat.combatSpend(st.id, body.combatantId, body.slot as EconomySlot, String(body.note ?? "DM").slice(0, 80))
          : combat.combatRestore(st.id, body.combatantId, body.slot as EconomySlot, op === "grant");
      return c.json(enrich(next, root));
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  // Initiative tracker controls (DM-only via the access guard). Each returns the new state, which the
  // realtime layer broadcasts to every phone (players get publicCombat: hidden foes stripped).
  const tracker = (path: string, run: (id: string, b: any) => CombatState) =>
    app.post(`/combat/:id/${path}`, auth, async (c) => {
      const b = await c.req.json<any>().catch(() => ({}));
      try {
        return c.json(enrich(run(c.req.param("id"), b ?? {}), root));
      } catch (e: any) {
        return c.json({ error: e.message }, 400);
      }
    });
  tracker("settings", (id, b) => combat.combatSettings(id, { partyBlock: b.partyBlock }));
  tracker("prev", (id) => combat.combatPrevTurn(id));
  tracker("delay", (id) => combat.combatDelay(id));
  tracker("remove", (id, b) => combat.combatRemove(id, String(b.combatantId)));
  tracker("ready", (id, b) => combat.combatReady(id, String(b.combatantId), b.note ? String(b.note).slice(0, 120) : null));
  tracker("hidden", (id, b) => combat.combatHide(id, String(b.combatantId), Boolean(b.hidden)));
  tracker("initiative", (id, b) => {
    const dexMod = b.dexMod != null ? Number(b.dexMod) || 0 : undefined;
    const value = b.roll ? rollInitiative(dexMod ?? 0).total : Number(b.initiative);
    if (!Number.isFinite(value)) throw new Error("initiative (number) or roll:true required");
    return combat.combatSetInitiative(id, String(b.combatantId), value, dexMod);
  });

  app.post("/combat/:id/undo", auth, async (c) => {
    try {
      return c.json(enrich(combat.combatUndo(c.req.param("id")), root));
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  app.post("/combat/:id/end", auth, async (c) => {
    try {
      return c.json(enrich(combat.endCombat(c.req.param("id")), root));
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  return app;
}
