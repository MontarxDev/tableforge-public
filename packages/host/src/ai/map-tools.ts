import { turnLine, initiativeLine } from "@tableforge/shared";
import { offerReactions } from "../services/reactions.js";
import { randomUUID } from "node:crypto";
import {
  MAP_BIOMES,
  MAP_LIGHTINGS,
  LIGHT_PRESETS,
  biomeForMood,
  biomeForScene,
  findSecrets,
  lightingNotes,
  revealFromParty,
  revealSecrets,
  rollD20,
  modOf,
  sizeSquares,
  gridDistanceFt,
  stepToward,
  turnLeftLine,
  scaleEncounter,
  toDifficulty,
  tokenFightSide,
  type BattleMap,
  type MapBiome,
} from "@tableforge/shared";
import type { ToolContext, ToolResult } from "./tools.js";
import { getAdventureState, sceneEncounterDifficulty } from "../services/adventures.js";
import { addTokens, createMap, fogEdit, getActiveMap, lightSource, moveToken, saveMap } from "../services/battlemap.js";
import { getAudioState, setSceneMood } from "../services/audio-state.js";
import { listCharactersForCampaign, updateCharacterHp } from "../services/characters.js";
import * as combat from "../services/combat.js";
import { beginPlanning, fillMonsterIntents, crossTurn } from "../services/simultaneous.js";
import { getTableSettings } from "../services/table-settings.js";
import { monsterArtFor, defaultArtRoot } from "../services/art.js";
import { activeCombat, recordCombat } from "../routes/table.js";
import { entityBySlug } from "../routes/battlemap.js";
import { tickWorld } from "../services/world.js";
import { planCue, planMonsterTurn } from "../services/tactics.js";

/**
 * Battle-map tools for the AI DM: set_battle_map, place_tokens, move_token, reveal_area,
 * start_encounter, apply_damage, end_encounter. Coordinates are grid squares (x = column from the left, y = row from the top).
 */
export const MAP_TOOL_NAMES = ["set_battle_map", "place_tokens", "move_token", "reveal_area", "set_light", "search_secrets", "start_encounter", "apply_damage", "next_turn", "end_encounter"] as const;
export type MapToolName = (typeof MAP_TOOL_NAMES)[number];

const SCENE_DESC =
  "One line describing the place as narrated, e.g. 'candle-lit crypt under the chapel, bones everywhere' or 'forest road at night, broken wagon'. Picks room types, furniture, ground, water and lighting.";

export const MAP_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "set_battle_map",
      description:
        "Lay out a tactical battle map (5-ft squares) on the table screen, generated for the place the party is in. Use when a fight is about to start somewhere that has no map yet, or the party moves to a new battleground. The party's tokens are placed automatically.",
      parameters: {
        type: "object",
        properties: {
          biome: { type: "string", enum: MAP_BIOMES, description: "Kind of place (inferred from scene if omitted)" },
          scene: { type: "string", description: SCENE_DESC },
          name: { type: "string", description: "Short place name, e.g. 'Flooded Crypt'" },
          size: { type: "string", enum: ["small", "medium", "large"] },
          fog: { type: "boolean", description: "Exploration fog: players see only what their characters have seen (default on)" },
          lighting: { type: "string", enum: MAP_LIGHTINGS, description: "Ambient light (inferred from scene if omitted): daylight bright, dusk dim, night/underground dark, indoor lamp-lit dim" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "place_tokens",
      description: "Put creatures on the battle map (monsters, NPCs, objects). Without x/y they are placed near the foes' side (or near the party with near='party'). Hidden tokens are only visible to the DM until revealed.",
      parameters: {
        type: "object",
        properties: {
          tokens: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                kind: { type: "string", enum: ["monster", "npc", "object"] },
                monster: { type: "string", description: "SRD monster name or slug for stats and art" },
                count: { type: "number" },
                x: { type: "number" },
                y: { type: "number" },
                near: { type: "string", enum: ["party", "foes"] },
                hidden: { type: "boolean" },
              },
              required: ["name"],
            },
          },
        },
        required: ["tokens"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "move_token",
      description: "Move a monster or NPC token (DM-controlled creatures) to a square, e.g. when a goblin charges. Give a target square, or 'toward' another token's name to move adjacent to it. In a fight, movement is capped at remaining speed; pass dash:true to spend the action on Dash (2× speed) instead of attacking.",
      parameters: {
        type: "object",
        properties: {
          disengage: { type: "boolean", description: "The mover took the Disengage action (no opportunity attacks)" },
          name: { type: "string", description: "Token name" },
          x: { type: "number" },
          y: { type: "number" },
          toward: { type: "string", description: "Name of a token to move next to" },
          dash: { type: "boolean", description: "Spend the action to Dash (move up to 2× speed; no attack this turn)" },
        },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "reveal_area",
      description: "Lift the fog of war: around a square (radius in feet), a generated room id, or the whole map.",
      parameters: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          radius_ft: { type: "number" },
          room: { type: "string" },
          all: { type: "boolean" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_light",
      description: "A character or creature lights / douses a light source (torch, lantern, the Light cantrip...). Light decides what everyone can see on the map.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Token name" },
          source: { type: "string", enum: [...Object.keys(LIGHT_PRESETS), "none"] },
        },
        required: ["name", "source"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_secrets",
      description: "Resolve a search for secret doors after a Wisdom (Perception) or Intelligence (Investigation) check: finds secret doors within 15 ft of the searcher whose DC the total meets. Omit check_total to reveal them as DM.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Searching character's token name" },
          check_total: { type: "number" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "start_encounter",
      description:
        "CALL WHEN anyone attacks or a fight breaks out (\"I swing at the wolf!\") — FIRST, before any attack roll. Example: {\"monsters\":[{\"monster\":\"wolf\",\"count\":2}]}. Rolls initiative for every PC and the listed SRD monsters, opens the combat tracker and places their tokens on the battle map (generating a map for the current scene if none is up). Call it the moment combat begins instead of rolling initiative by hand.",
      parameters: {
        type: "object",
        properties: {
          monsters: {
            type: "array",
            items: {
              type: "object",
              properties: {
                monster: { type: "string", description: "SRD monster name or slug, e.g. 'goblin'" },
                count: { type: "number" },
                name: { type: "string", description: "Optional display name" },
                boss: { type: "boolean" },
              },
              required: ["monster"],
            },
          },
          difficulty: { type: "string", enum: ["easy", "medium", "hard", "deadly"], description: "How hard this fight should be for this party (default medium). The engine scales the minion count to the party's size and level." },
          deadly: { type: "boolean", description: "Set only when the story deliberately pits the party against a fight above its XP budget (e.g. a chase or a foe they should flee) — skips scaling" },
          biome: { type: "string", enum: MAP_BIOMES, description: "Map to generate if none is active" },
          scene: { type: "string", description: SCENE_DESC },
        },
        required: ["monsters"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "apply_damage",
      description:
        "During a fight, change a combatant's hit points on the tracker (monsters AND player characters): positive damage after a hit or failed save, or healing. Call it every time damage or healing lands — the tracker, tokens, kill moments and PC sheets update from it. Never just narrate damage.",
      parameters: {
        type: "object",
        properties: {
          target: { type: "string", description: "Combatant name as shown in the initiative order, e.g. 'Goblin Warrior 2' or a PC name" },
          damage: { type: "number", description: "Damage taken (positive)" },
          healing: { type: "number", description: "HP regained (positive)" },
          damage_type: { type: "string" },
          attack_total: { type: "number", description: "The attack roll total that hit (lets Shield turn it into a miss)" },
          attacker: { type: "string", description: "Who dealt it (for Hellish Rebuke)" },
        },
        required: ["target"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "next_turn",
      description: "Advance the initiative tracker to the next combatant once the current one's turn is resolved (e.g. after you run a monster's turn). Returns who is up.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "end_encounter",
      description: "End the current fight (all foes defeated, fled or surrendered). Closes the tracker; the map stays up.",
      parameters: { type: "object", properties: { outcome: { type: "string" } } },
    },
  },
] as const;

const SIZE_DIMS: Record<string, [number, number]> = { small: [22, 16], medium: [30, 20], large: [40, 28] };

/** Biome + scene text for a generated map: explicit args first, then the narration, then the audio mood. */
function mapFor(ctx: ToolContext, biome?: unknown, scene?: unknown): { biome: MapBiome; scene: string } {
  const sc = (typeof scene === "string" && scene.trim() ? scene : (ctx.sceneHint ?? "")).slice(0, 1500);
  const b: MapBiome = MAP_BIOMES.includes(biome as MapBiome)
    ? (biome as MapBiome)
    : (biomeForScene(typeof scene === "string" ? scene : "") ?? biomeForScene(ctx.sceneHint) ?? biomeForMood(getAudioState(ctx.db!, ctx.campaignId).mood));
  return { biome: b, scene: sc };
}

function ensureMap(ctx: ToolContext, biome?: string, scene?: string): BattleMap {
  const existing = getActiveMap(ctx.db!, ctx.campaignId);
  if (existing) return existing;
  // Encounter maps start under fog of war (line of sight): players discover the field as they move.
  return createMap(ctx.db!, ctx.campaignId, { mode: "generate", ...mapFor(ctx, biome, scene) }, { fog: true });
}

const findTok = (m: BattleMap, name: string) => {
  const n = name.trim().toLowerCase();
  return m.tokens.find((t) => t.name.toLowerCase() === n) ?? m.tokens.find((t) => t.name.toLowerCase().startsWith(n)) ?? m.tokens.find((t) => t.name.toLowerCase().includes(n));
};

const xpFor = (ctx: ToolContext, slug?: string | null) => (slug ? Number(entityBySlug(ctx.registry!, ctx.catalogId, "monster", slug)?.data?.xp) || 0 : 0);

const findCombatant = (list: any[], name: string) => {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return list.find((c) => c.id === name || c.name.toLowerCase() === n) ?? list.find((c) => c.name.toLowerCase().startsWith(n)) ?? list.find((c) => c.name.toLowerCase().includes(n)) ?? null;
};

const enrichCombat = (s: any) => ({
  ...s,
  combatants: s.combatants.map((c: any) => ({ ...c, displayArtUrl: c.isPc ? null : monsterArtFor({ artUrl: c.artUrl, monsterSlug: c.monsterSlug, creatureType: c.creatureType, name: c.name }, defaultArtRoot()) })),
});

const summary = (m: BattleMap) => ({
  map: m.name,
  size: `${m.cols}x${m.rows} squares (5 ft each)`,
  ...(m.rooms?.some((r) => r.kind) ? { rooms: m.rooms.filter((r) => r.kind).map((r) => `${r.id}: ${r.kind}`).slice(0, 10) } : {}),
  ...(m.decor?.length ? { features: [...new Set(m.decor.filter((d) => (d.z ?? 1) >= 1 && !/rocks|grass|flowers|cobweb|blood|torch/.test(d.k)).map((d) => d.k))].slice(0, 12) } : {}),
  tokens: m.tokens.map((t) => `${t.name} (${t.kind}) at ${t.x},${t.y}${t.hidden ? " hidden" : ""}`),
});

export async function executeMapTool(name: MapToolName, args: any, ctx: ToolContext): Promise<ToolResult> {
  if (!ctx.db) return { ok: false, error: "db required" };
  const a = args ?? {};
  try {
    switch (name) {
      case "set_battle_map": {
        const { biome, scene } = mapFor(ctx, a.biome, a.scene);
        const [cols, rows] = SIZE_DIMS[a.size] ?? [undefined, undefined];
        let m = createMap(ctx.db, ctx.campaignId, { mode: "generate", biome, scene, name: typeof a.name === "string" ? a.name.slice(0, 60) : undefined, cols, rows }, { fog: typeof a.fog === "boolean" ? a.fog : undefined });
        if (MAP_LIGHTINGS.includes(a.lighting)) {
          m = { ...m, lighting: a.lighting };
          m = saveMap(ctx.db, { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } }, "settings");
        }
        // Anyone already fighting gets a token on the new map.
        const st = activeCombat(ctx.campaignId);
        if (st) recordCombat(ctx.db, ctx.campaignId, st);
        return { ok: true, data: summary(getActiveMap(ctx.db, ctx.campaignId) ?? m) };
      }
      case "place_tokens": {
        let m = ensureMap(ctx);
        const list: any[] = Array.isArray(a.tokens) ? a.tokens.slice(0, 20) : [];
        const add: Parameters<typeof addTokens>[1] = [];
        for (const t of list) {
          const mon = t.monster ? entityBySlug(ctx.registry!, ctx.catalogId, "monster", String(t.monster)) : null;
          const n = Math.max(1, Math.min(10, Number(t.count) || 1));
          for (let i = 0; i < n; i++)
            add.push({
              name: n > 1 ? `${t.name} ${i + 1}` : String(t.name),
              kind: ["monster", "npc", "object"].includes(t.kind) ? t.kind : "monster",
              x: Number.isFinite(t.x) ? t.x + (i % 3) : undefined,
              y: Number.isFinite(t.y) ? t.y + Math.floor(i / 3) : undefined,
              near: t.near === "party" ? "party" : "foes",
              hidden: Boolean(t.hidden),
              monsterSlug: mon?.slug ?? null,
              creatureType: mon?.data?.type ?? null,
              size: sizeSquares(mon?.data?.size),
              hp: mon?.data?.hp ?? null,
              maxHp: mon?.data?.hp ?? null,
              speedFt: parseInt(String(mon?.data?.speed?.walk ?? 30), 10) || 30,
              artUrl: t.kind === "object" || t.kind === "npc" ? null : monsterArtFor({ monsterSlug: mon?.slug, creatureType: mon?.data?.type, name: t.name }, defaultArtRoot()),
            });
        }
        const out = addTokens(m, add);
        m = saveMap(ctx.db, out.map, "token");
        return { ok: true, data: { placed: out.added.map((t) => `${t.name} at ${t.x},${t.y}`) } };
      }
      case "set_light": {
        const m = getActiveMap(ctx.db, ctx.campaignId);
        if (!m) return { ok: false, error: "No battle map is up" };
        const tok = typeof a.name === "string" ? findTok(m, a.name) : null;
        if (!tok) return { ok: false, error: `No token named "${a.name}". Tokens: ${m.tokens.map((t) => t.name).join(", ")}` };
        const src = String(a.source ?? "none").toLowerCase().replace(/[^a-z]+/g, "-");
        const light = src === "none" ? null : lightSource(ctx.catalogId, LIGHT_PRESETS[src] ? src : src.includes("lantern") ? "lantern-hooded" : src);
        if (src !== "none" && !light) return { ok: false, error: `source must be one of ${Object.keys(LIGHT_PRESETS).join(", ")} or none` };
        let next: BattleMap = { ...m, tokens: m.tokens.map((t) => (t.id === tok.id ? { ...t, light } : t)) };
        next = { ...next, fog: { ...next.fog, revealed: revealFromParty(next) } };
        saveMap(ctx.db, next, "token");
        return { ok: true, data: { token: tok.name, light: light ? `${light.label}: bright ${light.bright} ft, dim ${light.dim} ft more` : "none" } };
      }
      case "search_secrets": {
        const m = getActiveMap(ctx.db, ctx.campaignId);
        if (!m) return { ok: false, error: "No battle map is up" };
        const tok = typeof a.name === "string" && a.name.trim() ? (findTok(m, a.name) ?? null) : null;
        if (typeof a.name === "string" && a.name.trim() && !tok) return { ok: false, error: `No token named "${a.name}"` };
        const total = Number.isFinite(Number(a.check_total)) ? Number(a.check_total) : null;
        const hits = findSecrets(m, tok, total);
        if (!hits.length) return { ok: true, data: { found: 0, note: "Nothing found: no undiscovered secret door within 15 ft meets that total." } };
        let next = revealSecrets(m, hits);
        next = { ...next, fog: { ...next.fog, revealed: revealFromParty(next) } };
        saveMap(ctx.db, next, "secret");
        return { ok: true, data: { found: hits.length, doors: hits.map((h) => `${h.x},${h.y}`) } };
      }
      case "move_token": {
        const m = getActiveMap(ctx.db, ctx.campaignId);
        if (!m) return { ok: false, error: "No battle map is up — call set_battle_map first" };
        const who = typeof a.name === "string" ? a.name : typeof a.token === "string" ? a.token : "";
        const tok = who ? findTok(m, who) : null;
        if (!tok) return { ok: false, error: `No token named "${who}". Tokens: ${m.tokens.map((t) => t.name).join(", ")}` };
        let tx = Number(a.x),
          ty = Number(a.y);
        if (typeof a.toward === "string") {
          const target = findTok(m, a.toward);
          if (!target) return { ok: false, error: `No token named "${a.toward}"` };
          // Closest free square next to the target.
          let best: { x: number; y: number; d: number } | null = null;
          for (let dy = -tok.size; dy <= target.size; dy++)
            for (let dx = -tok.size; dx <= target.size; dx++) {
              const x = target.x + dx,
                y = target.y + dy;
              const d = gridDistanceFt(tok, { x, y });
              if (!best || d < best.d) {
                try {
                  moveToken(m, tok.id, { x, y }, { userId: "ai", isDm: true, override: false, inCombat: false });
                  best = { x, y, d };
                } catch {
                  /* blocked */
                }
              }
            }
          if (!best) return { ok: false, error: `No free square next to ${target.name}` };
          tx = best.x;
          ty = best.y;
        }
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) return { ok: false, error: "x and y (or toward) required" };
        // Cap at remaining speed in a fight (override used to ignore speed and walk 60–70 ft).
        // Dash spends the action and doubles the budget for this turn (B7 / Phase 1.2).
        const fighting = Boolean(activeCombat(ctx.campaignId));
        const dash = Boolean(a.dash) || String(a.action ?? "").toLowerCase() === "dash";
        const speedFt = tok.speedFt ?? 30;
        const budget = dash ? speedFt * 2 : speedFt;
        const leftFt = fighting ? Math.max(0, budget - (tok.movedFt ?? 0)) : Infinity;
        if (fighting && Number.isFinite(leftFt)) {
          const stepped = stepToward(m, tok, { x: tx, y: ty }, leftFt);
          tx = stepped.x;
          ty = stepped.y;
        }
        const from = { x: tok.x, y: tok.y };
        const disengage = Boolean(a.disengage) || String(a.action ?? "").toLowerCase() === "disengage";
        const out = moveToken(m, tok.id, { x: tx, y: ty }, { userId: "ai", isDm: true, override: true, inCombat: false });
        let map = out.map;
        const distanceFt = gridDistanceFt(from, { x: tx, y: ty });
        if (fighting && distanceFt > 0) {
          map = {
            ...map,
            tokens: map.tokens.map((t) => (t.id === tok.id ? { ...t, movedFt: (tok.movedFt ?? 0) + distanceFt } : t)),
          };
        }
        // Opportunity attacks: a foe that walks out of a PC's reach (5 ft) without Disengage.
        const oaLines: string[] = [];
        const liveFight = fighting ? activeCombat(ctx.campaignId) : null;
        if (liveFight && tok.kind !== "pc" && !disengage && distanceFt > 0) {
          const reach = (pc: any, p: { x: number; y: number }) => gridDistanceFt(pc, p) <= 5;
          for (const pc of m.tokens.filter((t) => t.kind === "pc" && (t.characterId || t.combatantId))) {
            if (reach(pc, from) && !reach(pc, { x: tx, y: ty })) {
              oaLines.push(...offerReactions(ctx.db, ctx.campaignId, { combatId: liveFight.id, characterId: (pc.characterId || pc.combatantId)!, trigger: "leaves-reach", text: `${tok.label || tok.name} leaves ${pc.name}'s reach.`, sourceName: tok.label || tok.name }));
            }
          }
        }
        if (fighting && dash) {
          const live = activeCombat(ctx.campaignId);
          const st = live ? combat.getCombat(live.id) : null;
          const who = st?.combatants.find((c: any) => c.id === tok.combatantId || c.name === tok.name);
          if (live && who) {
            try {
              combat.combatSpend(live.id, who.id, "action", "Dash");
            } catch {
              /* already spent */
            }
          }
        }
        saveMap(ctx.db, map, "move");
        const used = (tok.movedFt ?? 0) + distanceFt;
        return {
          ok: true,
          data: {
            moved: tok.name,
            to: `${tx},${ty}`,
            ...(oaLines.length ? { reactions: oaLines } : {}),
            distanceFt,
            dashed: fighting && dash,
            speedLeftFt: fighting ? Math.max(0, budget - used) : null,
            note: fighting && dash ? "Dashed — action spent; no attack this turn." : fighting && used >= speedFt && !dash ? "At full speed; pass dash:true to spend the action for more movement." : undefined,
          },
        };
      }
      case "reveal_area": {
        const m = getActiveMap(ctx.db, ctx.campaignId);
        if (!m) return { ok: false, error: "No battle map is up" };
        const next = a.all
          ? fogEdit(m, { action: "reveal-all" })
          : a.room
            ? fogEdit(m, { action: "reveal", room: String(a.room) })
            : Number.isFinite(a.x) && Number.isFinite(a.y)
              ? fogEdit(m, { action: "reveal", circle: { x: Number(a.x), y: Number(a.y), radiusFt: Number(a.radius_ft) || 15 } })
              : null;
        if (!next) return { ok: false, error: "Give x/y (+ radius_ft), room, or all" };
        saveMap(ctx.db, { ...next, fog: { ...next.fog, enabled: true } }, "fog");
        return { ok: true, data: { revealed: a.all ? "everything" : a.room ? `room ${a.room}` : `${a.radius_ft ?? 15} ft around ${a.x},${a.y}` } };
      }
      case "apply_damage": {
        const running = activeCombat(ctx.campaignId);
        const st = running ? combat.getCombat(running.id) : null;
        if (!st) return { ok: false, error: "No fight is running — call start_encounter first." };
        const who = findCombatant(st.combatants, String(a.target ?? ""));
        if (!who) return { ok: false, error: `No combatant named "${a.target}". In this fight: ${st.combatants.map((c: any) => c.name).join(", ")}` };
        const dmg = Math.max(0, Math.round(Number(a.damage) || 0));
        const heal = Math.max(0, Math.round(Number(a.healing) || 0));
        if (!dmg && !heal) return { ok: false, error: "damage or healing required" };
        let hp = Math.max(0, Math.min(who.maxHp, who.hp - dmg + heal));
        if (who.isPc) {
          // The character sheet is the truth for PCs (temp HP, death saves); mirror it on the tracker.
          try {
            const sheet: any = updateCharacterHp(ctx.db, who.id, heal - dmg);
            if (typeof sheet?.currentHp === "number") hp = sheet.currentHp;
          } catch {
            /* combatant without a sheet (ally NPC) */
          }
        }
        const next = combat.combatSetHp(st.id, who.id, hp);
        recordCombat(ctx.db, ctx.campaignId, enrichCombat(next));
        const foesLeft = next.combatants.filter((c: any) => !c.isPc && c.side !== "ally" && c.hp > 0).length;
        // Reactions: Shield / Uncanny Dodge on the hit, Hellish Rebuke / Absorb Elements once damaged.
        const reactions = who.isPc && dmg > 0
          ? [
              ...offerReactions(ctx.db, ctx.campaignId, { combatId: st.id, characterId: who.id, trigger: "hit", text: `${a.attacker ?? "An attack"} hits ${who.name} for ${dmg}.`, damage: dmg, attackTotal: Number.isFinite(Number(a.attack_total)) ? Number(a.attack_total) : null, sourceName: a.attacker }),
              ...offerReactions(ctx.db, ctx.campaignId, { combatId: st.id, characterId: who.id, trigger: "damaged", text: `${who.name} took ${dmg} damage${a.attacker ? ` from ${a.attacker}` : ""}.`, damage: dmg, sourceName: a.attacker }),
            ]
          : [];
        return {
          ok: true,
          data: {
            ...(reactions.length ? { reactions } : {}),
            target: who.name,
            hp: who.isPc ? `${hp}/${who.maxHp}` : hp <= 0 ? "down" : hp <= who.maxHp / 2 ? "bloodied" : "healthy",
            down: hp <= 0,
            foesStillStanding: foesLeft,
            ...(foesLeft === 0 ? { hint: "Every foe is down — narrate the victory and call end_encounter." } : {}),
          },
        };
      }
      case "next_turn": {
        const running = activeCombat(ctx.campaignId);
        if (!running || !combat.getCombat(running.id)) return { ok: false, error: "No fight is running." };
        const before = combat.getCombat(running.id)?.round ?? 0;
        const next = crossTurn(running.id, { db: ctx.db, registry: ctx.registry, catalogId: ctx.catalogId, campaignId: ctx.campaignId, rng: ctx.rng });
        recordCombat(ctx.db, ctx.campaignId, enrichCombat(next));
        const up: any = next.combatants[next.turnIndex];
        const wctx = { db: ctx.db!, registry: ctx.registry, catalogId: ctx.catalogId, campaignId: ctx.campaignId, sessionId: ctx.sessionId, userId: ctx.userId, characterId: ctx.characterId, rng: ctx.rng };
        // New round: fire spreads, hazards tick (the reactive world).
        const world = next.round > before ? await tickWorld(wctx).catch(() => null) : null;
        // A monster is up: the tactical planner decides (and moves it); the DM narrates and rolls.
        const tactics = up && !up.isPc && up.hp > 0 ? (() => { try { return planMonsterTurn(wctx); } catch { return null; } })() : null;
        return { ok: true, data: { round: next.round, nowUp: up?.name, isPlayer: Boolean(up?.isPc), turn: turnLine(next), ...(next.announcements?.length ? { deathSaves: next.announcements } : {}), ...(world?.lines.length ? { world: world.lines } : {}), ...(tactics ? { tactics: planCue(tactics) } : {}) } };
      }
      case "end_encounter": {
        const running = activeCombat(ctx.campaignId);
        if (!running || !combat.getCombat(running.id)) return { ok: true, data: { ended: false, note: "No fight was running." } };
        const done = combat.endCombat(running.id);
        recordCombat(ctx.db, ctx.campaignId, enrichCombat(done));
        const mood = getAudioState(ctx.db, ctx.campaignId).mood;
        if (mood === "combat" || mood === "boss") setSceneMood(ctx.db, ctx.campaignId, "victory", "ai", ctx.sessionId, "encounter ended");
        return { ok: true, data: { ended: true, rounds: done.round } };
      }
      case "start_encounter": {
        ensureMap(ctx, a.biome, a.scene);
        const rng = ctx.rng;
        const roll = (dex: number) => rollD20(modOf(dex), "normal", rng).total;
        // Encounter scaling (Phase 3.2): fit the fight to the party at the table with the SRD 5.2.1 XP
        // budget for the asked difficulty (easy / medium / hard / deadly; default medium). Minions are
        // trimmed first; the boss always stays. `deadly: true` keeps the pile-on (a fight to flee).
        const specs = (Array.isArray(a.monsters) ? a.monsters : []).slice(0, 8).map((spec: any, i: number) => {
          const mon = entityBySlug(ctx.registry!, ctx.catalogId, "monster", String(spec.monster ?? spec.name ?? ""));
          return { key: `g${i}`, spec, mon, name: String(spec.name ?? mon?.name ?? spec.monster ?? "Foe"), xp: Number(mon?.data?.xp) || 0, count: Math.max(1, Math.min(10, Number(spec.count) || 1)), boss: Boolean(spec.boss) };
        });
        if (!specs.length) return { ok: false, error: "monsters required" };
        // Foes an adventure scene already placed (scaled to this party) ARE the fight: reuse those
        // tokens instead of spawning a second, differently named pack beside them.
        const fromMap = new Map<string, any[]>();
        if (!activeCombat(ctx.campaignId)) {
          const sceneToks = (getActiveMap(ctx.db!, ctx.campaignId)?.tokens ?? []).filter((t: any) => t.kind === "monster" && !t.combatantId && (t.hp == null || t.hp > 0));
          for (const g of specs) {
            const requested = String(g.name).trim().toLowerCase();
            const monsterName = String(g.mon?.name ?? "").trim().toLowerCase();
            const slug = String(g.mon?.slug ?? "").trim().toLowerCase();
            // A custom label ("Hask's crew") is not the monster's own name: don't fold it into a same-type token.
            const customName = Boolean(g.spec?.name) && requested !== monsterName && requested !== slug;
            const mine = sceneToks.filter((t: any) => {
              if ([...fromMap.values()].flat().includes(t)) return false;
              const tokenName = String(t.name).trim().toLowerCase();
              const base = tokenName.replace(/\s+\d+$/, "");
              if (customName) return base === requested || tokenName === requested;
              const slugMatch = Boolean(t.monsterSlug && slug && String(t.monsterSlug).toLowerCase() === slug);
              return slugMatch || base === requested || base === monsterName || tokenName === requested;
            });
            // The tokens already standing in the scene ARE this group. Don't spawn a second pack.
            if (mine.length) {
              fromMap.set(g.key, mine);
              g.count = mine.length;
            }
          }
        }
        // No difficulty asked: an authored adventure fight keeps its designed difficulty; otherwise medium.
        const difficulty = toDifficulty(a.difficulty ?? sceneEncounterDifficulty(ctx.db, ctx.registry, ctx.campaignId) ?? "medium");
        const levels = listCharactersForCampaign(ctx.db, ctx.campaignId).map((ch) => Number((ch.sheet as any)?.level) || 1);
        let scaled: ReturnType<typeof scaleEncounter> | null = null;
        if (!a.deadly && levels.length) {
          const running0 = activeCombat(ctx.campaignId);
          const alreadyXp = running0 ? running0.combatants.filter((c: any) => !c.isPc && c.hp > 0).reduce((n: number, c: any) => n + (xpFor(ctx, c.monsterSlug) || 0), 0) : 0;
          // Foes already fighting count against the budget (a pseudo-boss group that is never trimmed).
          const mapXp = specs.filter((g: any) => fromMap.has(g.key)).reduce((n: number, g: any) => n + g.xp * g.count, 0);
          const groups = [
            ...(alreadyXp + mapXp ? [{ key: "__fighting", name: "foes already here", xp: alreadyXp + mapXp, count: 1, boss: true }] : []),
            ...specs.filter((g: any) => !fromMap.has(g.key)).map((g: any) => ({ key: g.key, name: g.name, xp: g.xp, count: g.count, boss: g.boss })),
          ];
          scaled = scaleEncounter(groups, levels, difficulty);
          for (const g of specs) if (!fromMap.has(g.key)) g.count = scaled.groups.find((x) => x.key === g.key)?.count ?? 0;
          if (!specs.some((g: any) => g.count > 0)) specs[0].count = 1;
        }
        const foes: any[] = [];
        // Reinforcements continue the count ("Giant Rat 3"), never a second "Giant Rat 1".
        const live0 = activeCombat(ctx.campaignId);
        const taken = new Set<string>((live0?.combatants ?? []).map((c: any) => String(c.name)));
        const nextName = (base: string, i: number, n: number) => {
          const kin = [...taken].some((t) => t === base || t.startsWith(`${base} `));
          if (n <= 1 && !kin) return base;
          let k = i + 1;
          while (taken.has(`${base} ${k}`)) k++;
          return `${base} ${k}`;
        };
        for (const g of specs) {
          const { mon, name: base, count: n, spec } = g;
          const toks = fromMap.get(g.key);
          for (let i = 0; i < n; i++) {
            const hp = Number(toks?.[i]?.maxHp) || Number(mon?.data?.hp) || 10;
            foes.push({
              id: randomUUID(),
              name: (() => {
                const nm = toks?.[i]?.name ?? nextName(base, i, n);
                taken.add(nm);
                return nm;
              })(),
              initiative: roll(Number(mon?.data?.abilities?.dex) || 10),
              hp,
              maxHp: hp,
              isPc: false,
              monsterSlug: mon?.slug ?? null,
              creatureType: mon?.data?.type ?? null,
              isBoss: Boolean(spec.boss),
              size: sizeSquares(mon?.data?.size),
              speedFt: parseInt(String(mon?.data?.speed?.walk ?? mon?.data?.speed ?? ""), 10) || 30,
            });
          }
        }
        if (!foes.length) return { ok: false, error: "monsters required" };
        // NPCs already in the scene fight with the party. They are not a second pack of monsters.
        const allyCombatants: any[] = [];
        if (!activeCombat(ctx.campaignId)) {
          const allies = (getActiveMap(ctx.db!, ctx.campaignId)?.tokens ?? []).filter(
            (t: any) => !t.hidden && !t.combatantId && t.kind !== "pc" && (t.hp == null || t.hp > 0) && tokenFightSide(t) === "ally",
          );
          for (const t of allies) {
            const hp = Number(t.maxHp ?? t.hp) || 10;
            allyCombatants.push({
              id: randomUUID(),
              name: t.name,
              initiative: roll(10),
              hp: Number(t.hp ?? hp) || hp,
              maxHp: hp,
              isPc: false,
              side: "ally",
            });
          }
        }
        const enrich = (s: any) => ({
          ...s,
          combatants: s.combatants.map((c: any) => ({ ...c, displayArtUrl: c.isPc ? null : monsterArtFor({ artUrl: c.artUrl, monsterSlug: c.monsterSlug, creatureType: c.creatureType, name: c.name }, defaultArtRoot()) })),
        });
        const running = activeCombat(ctx.campaignId);
        let state: any;
        let deferMonsterFill: string | null = null;
        if (running && combat.getCombat(running.id)) {
          for (const f of foes) state = combat.combatAddCombatant(running.id, f);
        } else {
          const pcs = listCharactersForCampaign(ctx.db, ctx.campaignId).map((ch) => {
            const s: any = ch.sheet ?? {};
            return { id: ch.id, name: ch.name, initiative: roll(Number(s.abilities?.dex) || 10), hp: s.currentHp ?? s.maxHp ?? 10, maxHp: s.maxHp ?? 10, isPc: true, speedFt: Number(s.speed) || 30 };
          });
          const settings = getTableSettings(ctx.db, ctx.campaignId);
          const mode = settings.combatMode === "simultaneous" ? "simultaneous" : "classic";
          if (mode === "simultaneous" && pcs.length > 10) {
            return { ok: false, error: `Simultaneous planning supports at most 10 player characters (this table has ${pcs.length}). Switch the campaign to Classic turns or reduce the party.` };
          }
          state = combat.startCombat(ctx.sessionId, [...pcs, ...allyCombatants, ...foes], { combatMode: mode });
          if (mode === "simultaneous") {
            try {
              beginPlanning({ combatId: state.id, campaignId: ctx.campaignId, sessionId: ctx.sessionId, round: state.round, timerSec: settings.simPlanTimerSec });
            } catch { /* planning window best-effort */ }
            deferMonsterFill = state.id;
          }
        }
        recordCombat(ctx.db, ctx.campaignId, enrich(state));
        // Simultaneous: the monsters plan too, once their tokens are on the map (Phase 3.3).
        if (deferMonsterFill) {
          try {
            fillMonsterIntents(deferMonsterFill, { db: ctx.db, campaignId: ctx.campaignId, registry: ctx.registry, catalogId: ctx.catalogId });
          } catch { /* planning still works without monster plans */ }
        }
        const mood = getAudioState(ctx.db, ctx.campaignId).mood;
        const adv = getAdventureState(ctx.db, ctx.campaignId);
        const sceneMood = adv?.sceneId ? adv.adventure.scenes.find((s) => s.id === adv.sceneId)?.mood : null;
        const bossFight = foes.some((f) => f.isBoss) || sceneMood === "boss";
        if (mood !== "combat" && mood !== "boss") setSceneMood(ctx.db, ctx.campaignId, bossFight ? "boss" : "combat", "ai", ctx.sessionId, "encounter started");
        return {
          ok: true,
          data: {
            combatId: state.id,
            round: state.round,
            difficulty: a.deadly ? "deadly (story)" : difficulty,
            ...(scaled ? { encounter: scaled.changed ? `Scaled to the party: ${scaled.note}. Only these foes are in the fight — narrate exactly them.` : scaled.note } : {}),
            order: state.combatants.map((c: any) => `${c.name} ${c.initiative}`),
            initiative: initiativeLine(state) + " — already rolled by the engine and shown on every screen; state this order once, never re-roll it. Narrate the ambush; whoever is first acts (the engine runs monster turns).",
            firstUp: state.combatants[state.turnIndex]?.name,
            next: state.combatants[state.turnIndex]?.isPc
              ? `${state.combatants[state.turnIndex]?.name} acts first — describe the scene and ask what they do.`
              : `Run ${state.combatants[state.turnIndex]?.name}'s turn now: roll_dice for its attack (use its stat block), apply_damage on a hit, then next_turn — repeat until a player character is up, then ask them what they do (their attacks: request_check, they roll on their phone).`,
          },
        };
      }
    }
  } catch (e: any) {
    return { ok: false, error: e.message ?? `${name} failed` };
  }
  return { ok: false, error: `Unknown tool: ${name}` };
}

/** One-line map context for the DM prompt. */
/** Live fight summary for the system prompt (exact HP: the AI DM is the DM). */
export function combatContextLine(campaignId: string, db?: ToolContext["db"]): string {
  const last: any = activeCombat(campaignId);
  if (!last) return "";
  const st: any = combat.getCombat(last.id) ?? last;
  const up = st.combatants[st.turnIndex];
  const order = st.combatants
    .map((c: any, i: number) => `${i === st.turnIndex ? "▶ " : ""}${c.name} (init ${c.initiative}, ${c.hp <= 0 ? "DOWN" : `${c.hp}/${c.maxHp} HP`}${c.conditions?.length ? `, ${c.conditions.join("/")}` : ""})`)
    .join("; ");
  return `\n\nFIGHT IN PROGRESS — ${turnLine(st)} Never let anyone act out of this order; say whose turn it is when it changes. Initiative: ${order}. Monster attacks: roll_dice, and land every hit with apply_damage. A player character's attack, check or save: request_check (they roll on their phone; the engine applies weapon damage on a hit). When the acting player's action is resolved, call next_turn; then run each monster that comes up (roll, apply_damage, next_turn) and stop to ask the player whose character is up. If a monster is up when a player speaks, run its turn first. Monsters only act on their own turn. Do not call start_encounter again for this fight.${turnLeftContext(st, campaignId, db)}`;
}

/** " Bram has left this turn: action ✓, bonus action ✗, reaction ✓, movement 20/30 ft." (map token movement when there is a map) */
function turnLeftContext(st: any, campaignId: string, db?: ToolContext["db"]): string {
  const up = st.combatants[st.turnIndex];
  const tok = db && up ? getActiveMap(db, campaignId)?.tokens.find((t) => t.combatantId === up.id) : null;
  const line = turnLeftLine(st, tok);
  return line ? ` ${line}` : "";
}

export function mapContextLine(db: NonNullable<ToolContext["db"]>, campaignId: string): string {
  const fight = combatContextLine(campaignId, db);
  const m = getActiveMap(db, campaignId);
  if (!m) return fight;
  const toks = m.tokens
    .slice(0, 16)
    .map((t) => `${t.name}${t.kind === "pc" ? "" : ` (${t.kind}${t.hidden ? ", hidden" : ""})`} @${t.x},${t.y}`)
    .join("; ");
  let light = "";
  try {
    light = ` ${lightingNotes(m).slice(0, 12).join(" ")}`;
  } catch {
    light = "";
  }
  const hidden = (m.secrets ?? []).filter((s) => !s.found);
  const secrets = hidden.length ? ` DM secret: undiscovered secret door(s) at ${hidden.map((s) => `${s.x},${s.y} (DC ${s.dc})`).join(", ")}; players can't see them until search_secrets finds them.` : "";
  return `\n\nBattle map up: "${m.name}" (${m.biome}, ${m.cols}x${m.rows} squares of 5 ft, x=column, y=row). Tokens: ${toks || "none"}. Use move_token for monsters/NPCs; players move their own tokens.${light}${secrets}${fight}`;
}
