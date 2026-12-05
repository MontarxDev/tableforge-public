/**
 * Reactive-world tools for the AI DM: raise / lower creatures, make noises and smells, change
 * props (break, open, lock, topple, shove), start fires, lay hazards, advance the world a round,
 * and ask the tactical planner what a monster does. Results are DM-only (redacted for players).
 */
import type { HazardKind, Loudness, PropState, StimulusKind, WorldEffect } from "@tableforge/shared";
import type { ToolContext, ToolResult } from "./tools.js";
import { applyWorldEffects, ensureWorld, tickWorld } from "../services/world.js";
import { planCue, planMonsterTurn } from "../services/tactics.js";

const TARGET = {
  type: "object",
  description: "A token by name, a prop by name/id, or a square",
  properties: { token: { type: "string" }, prop: { type: "string" }, x: { type: "integer" }, y: { type: "integer" } },
};

export const WORLD_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "set_elevation",
      description: "Put a creature up on something (roof, tree, ledge, chandelier) or back on the ground (heightFt 0). Height changes reach, range and what it can see.",
      parameters: { type: "object", properties: { token: { type: "string" }, heightFt: { type: "integer", minimum: 0, maximum: 200 }, surface: { type: "string" } }, required: ["token", "heightFt"] },
    },
  },
  {
    type: "function",
    function: {
      name: "create_stimulus",
      description: "A noise, smell, light or visible event at a spot. Creatures notice it with passive Perception (walls muffle noise; smells don't pass walls) and enemies react (investigate, raise the alarm, take bait). trickDc: Insight DC to see through it if it's a ruse.",
      parameters: {
        type: "object",
        properties: { kind: { type: "string", enum: ["noise", "smell", "light", "sight"] }, loudness: { type: "string", enum: ["faint", "normal", "loud", "very_loud"] }, at: TARGET, text: { type: "string" }, trickDc: { type: "integer", minimum: 5, maximum: 30 } },
        required: ["kind", "text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "change_prop_state",
      description: "Change a prop or door: broken, open, closed, locked, unlocked, toppled (tipped table = 3/4 cover), moved (shoved a square), burning, extinguished. damage: hit points of damage dealt to it (SRD object AC/HP).",
      parameters: { type: "object", properties: { prop: { type: "string" }, state: { type: "string", enum: ["broken", "open", "closed", "locked", "unlocked", "toppled", "moved", "burning", "extinguished"] }, damage: { type: "integer", minimum: 0 } }, required: ["prop", "state"] },
    },
  },
  {
    type: "function",
    function: {
      name: "spawn_hazard",
      description: "Lay a hazard: fire, smoke, grease, difficult terrain, water, stench, around a spot.",
      parameters: { type: "object", properties: { kind: { type: "string", enum: ["fire", "smoke", "grease", "difficult", "water", "stench"] }, at: TARGET, radiusFt: { type: "integer", minimum: 5, maximum: 60 }, rounds: { type: "integer", minimum: 1, maximum: 100 } }, required: ["kind", "at"] },
    },
  },
  {
    type: "function",
    function: {
      name: "ignite",
      description: "Set something alight (a prop, a square, where a creature stands). Fire spreads to flammable neighbours each round.",
      parameters: { type: "object", properties: { at: TARGET }, required: ["at"] },
    },
  },
  {
    type: "function",
    function: {
      name: "advance_world",
      description: "Advance the world one round outside initiative: fire spreads / burns out, hazards tick, distracted enemies keep moving.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "plan_monster_turn",
      description: "Ask the tactical planner what the monster whose turn it is does (morale, movement, target). Its move is applied; you narrate and roll the attack.",
      parameters: { type: "object", properties: {} },
    },
  },
] as const;

export const WORLD_TOOL_NAMES = new Set(WORLD_TOOL_DEFS.map((t) => t.function.name));

const tgt = (a: any) => (a && typeof a === "object" ? { token: a.token, prop: a.prop, x: a.x, y: a.y } : typeof a === "string" ? { token: a } : undefined);

export async function executeWorldTool(name: string, args: any, ctx: ToolContext): Promise<ToolResult> {
  if (!ctx.db) return { ok: false, error: "No database" };
  const a = args ?? {};
  const wctx = { db: ctx.db, registry: ctx.registry, catalogId: ctx.catalogId, campaignId: ctx.campaignId, sessionId: ctx.sessionId, userId: ctx.userId, characterId: ctx.characterId, rng: ctx.rng };
  if (!ensureWorld(ctx.db, ctx.campaignId) && name !== "create_stimulus") return { ok: false, error: "No battle map is active — call set_battle_map first." };
  let effects: WorldEffect[] = [];
  switch (name) {
    case "set_elevation":
      effects = [{ type: "elevation", target: { token: String(a.token ?? "") }, heightFt: Math.max(0, Number(a.heightFt) || 0), ...(a.surface ? { surface: String(a.surface) } : {}) }];
      break;
    case "create_stimulus":
      effects = [{ type: "stimulus", kind: (a.kind ?? "noise") as StimulusKind, loudness: (a.loudness ?? "normal") as Loudness, at: tgt(a.at), text: String(a.text ?? "a noise").slice(0, 160), ...(a.trickDc ? { trickDc: Number(a.trickDc) } : {}) } as WorldEffect];
      break;
    case "change_prop_state":
      effects = [{ type: "prop", prop: String(a.prop ?? ""), state: a.state as PropState, ...(a.damage ? { damage: Number(a.damage) } : {}) }];
      break;
    case "spawn_hazard":
      effects = [{ type: "hazard", kind: a.kind as HazardKind, at: tgt(a.at) ?? {}, ...(a.radiusFt ? { radiusFt: Number(a.radiusFt) } : {}), ...(a.rounds ? { rounds: Number(a.rounds) } : {}) }];
      break;
    case "ignite":
      effects = [{ type: "ignite", at: tgt(a.at) ?? {} }];
      break;
    case "advance_world": {
      const r = await tickWorld(wctx);
      return { ok: true, data: r ?? { lines: [], fire: 0 } };
    }
    case "plan_monster_turn": {
      const r = planMonsterTurn(wctx);
      if (!r) return { ok: false, error: "It isn't a monster's turn (or no fight / map)." };
      return { ok: true, data: { plan: r.plan, morale: r.morale?.text, cue: planCue(r) } };
    }
    default:
      return { ok: false, error: `Unknown world tool ${name}` };
  }
  const rep = await applyWorldEffects(wctx, effects, { label: name });
  return { ok: true, data: { applied: rep.applied, enemyReactions: rep.reactions.map((r) => r.text), note: "Enemy reactions are secret — narrate only what the characters perceive." } };
}
