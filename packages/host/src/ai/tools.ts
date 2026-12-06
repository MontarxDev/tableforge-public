import { surpriseFor, shove, jumpDistance, shortRestSpend, longRestCheck, carryState, identifyItem, highGroundMod, advantageSummary, helpDowned, DEFAULT_HOUSE_RULES } from "@tableforge/shared";
import { getTableSettings } from "../services/table-settings.js";
const tactical-mode = { surpriseFor, shove, jumpDistance, shortRestSpend, longRestCheck, carryState, identifyItem, highGroundMod, advantageSummary, helpDowned, DEFAULT_HOUSE_RULES };
import { findEntities, spellResolution, spellTargetError, spellTargeting } from "@tableforge/shared";
import { resolveSpellTargets } from "../services/simultaneous.js";
import { applyDisposition } from "../services/hostility.js";
import { castFromSpellbook, takeRest } from "../services/spellbook.js";
import { applyDmOverride, OverrideError } from "../services/dm-override.js";
import { isOverrideKind, isOverrideAction, OVERRIDE_KINDS } from "@tableforge/shared";
import { placeSpellTemplate } from "../services/battlemap.js";
import { entityBySlug } from "../routes/battlemap.js";
import { isCampaignDm, listCharactersForCampaign } from "../services/characters.js";
import { plainSpellUse } from "../services/spell-guards.js";
import { fullHpWaste } from "../services/heal-help.js";
import { rollDice } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import {
  updateCharacterHp,
  getCharacter,
  characterApplyCondition,
  characterRemoveCondition,
} from "../services/characters.js";
import type { SceneService } from "../services/scene-art.js";
import { emitMoment } from "../services/moments.js";
import { rollMoment, resolvePortraitUrl } from "@tableforge/shared";
import { SCENE_MOODS, isSceneMood, moodForSceneText } from "@tableforge/shared";
import { setSceneMood } from "../services/audio-state.js";
import { lookupRule, lookupSpell, lookupMonster, lookupItem, lookupCharacterOption } from "./lookup.js";
import { activeCombat, recordCombat } from "../routes/table.js";
import * as combatSvc from "../services/combat.js";
import { MAP_TOOL_DEFS, MAP_TOOL_NAMES, executeMapTool, type MapToolName } from "./map-tools.js";
import { WORLD_TOOL_DEFS, WORLD_TOOL_NAMES, executeWorldTool } from "./world-tools.js";
import { CODEX_TOOLS, CODEX_TOOL_NAMES, executeCodexTool } from "./codex-tools.js";
import { TABLE_TOOLS, TABLE_TOOL_NAMES, executeTableTool } from "./table-tools.js";
import { ADVENTURE_TOOL_NAMES, executeAdventureTool } from "./adventure-tools.js";
import { CONSEQUENCE_TOOLS, CONSEQUENCE_TOOL_NAMES, executeConsequenceTool } from "./consequence-tools.js";
import { ART_TOOLS, executeArtTool } from "./art-tools.js";
import type { ArtLibrary } from "../services/art-library.js";
import type { LookaheadService } from "../services/lookahead.js";
import { REQUEST_CHECK, requestCheckTool, guardPcRoll } from "./check-tools.js";
import { applyRuleOfCool } from "../services/house-combat.js";

export type ToolName =
  | "roll_dice"
  | "request_check"
  | "update_character_hp"
  | "cast_spell"
  | "set_disposition"
  | "request_confirm"
  | "apply_condition"
  | "remove_condition"
  | "lookup_rule"
  | "lookup_spell"
  | "lookup_monster"
  | "lookup_item"
  | "lookup_character_option"
  | "set_scene"
  | "set_scene_mood"
  | "take_rest"
  | "dm_override"
  | "rule_of_cool"
  | MapToolName
  | "introduce_npc"
  | "update_npc"
  | "merge_npc"
  | "journal_update"
  | "search_art"
  | "select_art"
  | "update_lookahead_plan"
  | "request_scene_art"
  | "table_rule";

export type ToolContext = {
  rng: () => number;
  characterId: string | null;
  userId: string;
  campaignId: string;
  sessionId: string;
  /** Locked campaign catalog (edition). Lookups never cross catalogs. */
  catalogId?: string;
  db?: Db;
  registry?: CatalogRegistry;
  /** When false, request_confirm is rejected. Default false. */
  allowRequestConfirm?: boolean;
  /** Living scene art (set_scene). Absent in tests/offline wiring → tool reports unavailable. */
  scenes?: SceneService;
  artLibrary?: ArtLibrary;
  lookahead?: LookaheadService;
  /** Recent narration + the player's words: lets map tools dress a generated map for the scene. */
  sceneHint?: string;
  /** This turn's player line (round 6: the AI's cast_spell is checked against what the player asked for). */
  playerText?: string;
};

export type ToolResult =
  | { ok: true; data: any }
  | { ok: false; error: string };

const ROLL_DICE = {
  type: "function",
  function: {
    name: "roll_dice",
    description:
      "CALL WHEN a monster or NPC rolls (its attack, its save, its damage) or for hidden/random dice — never invent a result. NdM+K expression. Player characters roll their OWN checks, saves and attacks: use request_check for those. Example: {\"expr\":\"1d20+4\",\"reason\":\"Goblin Warrior 1 scimitar attack on Tomas\"}.",
    parameters: {
      type: "object",
      properties: {
        expr: { type: "string" },
        reason: { type: "string" },
      },
      required: ["expr"],
    },
  },
} as const;

const UPDATE_HP = {
  type: "function",
  function: {
    name: "update_character_hp",
    description: "Apply HP delta to a character (negative for damage).",
    parameters: {
      type: "object",
      properties: {
        characterId: { type: "string" },
        delta: { type: "number" },
      },
      required: ["delta"],
    },
  },
} as const;

const REQUEST_CONFIRM = {
  type: "function",
  function: {
    name: "request_confirm",
    description:
      "Ask the human co-pilot to confirm an ambiguous ruling, secret reveal, or major divergence before applying it. Never use for routine narration.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string" },
      },
      required: ["prompt"],
    },
  },
} as const;

const APPLY_CONDITION = {
  type: "function",
  function: {
    name: "apply_condition",
    description:
      "Apply a catalog condition (poisoned, prone, frightened, etc.) to a character when fiction or rules impose it. Use locked-catalog slugs only.",
    parameters: {
      type: "object",
      properties: {
        characterId: { type: "string" },
        slug: { type: "string", description: "Condition slug e.g. poisoned, prone" },
        note: { type: "string" },
      },
      required: ["slug"],
    },
  },
} as const;

const REMOVE_CONDITION = {
  type: "function",
  function: {
    name: "remove_condition",
    description: "Remove a condition from a character when it ends.",
    parameters: {
      type: "object",
      properties: {
        characterId: { type: "string" },
        slug: { type: "string" },
      },
      required: ["slug"],
    },
  },
} as const;

const CAST_SPELL = {
  type: "function",
  function: {
    name: "cast_spell",
    description:
      "Cast a spell from the player character's spellbook when they declare it in chat: checks it is prepared/known, spends the spell slot (or Pact Magic slot, ritual, or free use), tracks Concentration, and logs it. Returns attack bonus / save DC / damage at that slot level. Skip if the table log shows they already cast it from their spellbook.",
    parameters: {
      type: "object",
      properties: {
        spell: { type: "string", description: "Spell name or slug" },
        slot_level: { type: "number", description: "Slot level to spend (upcasting); defaults to the spell's level" },
        target: { type: "string", description: "Who a healing or buff spell is cast on (a party member's name)" },
        targets: { type: "array", items: { type: "string" }, description: "Creatures this spell affects, by name or id. Do not include the caster unless they should be affected. One entry per dart, ray, or beam when those are split." },
        ritual: { type: "boolean", description: "Cast as a Ritual (no slot)" },
        choice: { type: "string", description: "Which option, when the spell offers one. Conjure Celestial: healing or searing." },
        characterId: { type: "string" },
        at: {
          type: "object",
          description:
            "Where an area spell lands on the battle map (Darkness, Fog Cloud, Fireball…): a token name to centre on, or a cell x/y. Darkness defaults to the caster's own token.",
          properties: { token: { type: "string" }, x: { type: "number" }, y: { type: "number" } },
        },
      },
      required: ["spell"],
    },
  },
} as const;

const SET_DISPOSITION = {
  type: "function",
  function: {
    name: "set_disposition",
    description: "The story turns an NPC friendly, neutral, or hostile. Hostile NPCs join the fight on the enemy side. Logged.",
    parameters: {
      type: "object",
      properties: {
        token: { type: "string", description: "NPC token id or name" },
        disposition: { type: "string", enum: ["friendly", "neutral", "hostile"] },
      },
      required: ["token", "disposition"],
    },
  },
} as const;

const LOOKUP_RULE = {
  type: "function",
  function: {
    name: "lookup_rule",
    description:
      "CALL WHEN a player asks a rules question (\"how does cover work?\", \"what does Restrained do?\") or before ruling on a mechanic you are not certain of. Searches the locked ruleset's official SRD rules text (combat, actions, conditions, grappling, opportunity attacks, concentration, cover, resting, spellcasting, ability checks, exhaustion) and returns passages with citations. Example: {\"query\":\"restrained condition\"}. Never invent rules.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language rules question or rule name, e.g. 'grapple escape DC' or 'opportunity attack'" },
        limit: { type: "number", description: "Max passages (1-6, default 3)" },
      },
      required: ["query"],
    },
  },
} as const;

const LOOKUP_SPELL = {
  type: "function",
  function: {
    name: "lookup_spell",
    description: "Get a spell's official SRD text and stats (level, casting time, range, components, duration, concentration).",
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
} as const;

const LOOKUP_MONSTER = {
  type: "function",
  function: {
    name: "lookup_monster",
    description:
      "Get a monster's full official SRD stat block (AC, HP, initiative, speed, abilities, traits, actions, CR). Use before running a creature in combat; use its numbers, not invented ones. artSlug is the lowercase-hyphen monster key.",
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
} as const;

const LOOKUP_ITEM = {
  type: "function",
  function: {
    name: "lookup_item",
    description: "Get an SRD weapon, armor, gear, tool, potion or magic item: cost, damage, properties, mastery, AC, rarity, attunement and text.",
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
} as const;

const LOOKUP_CHARACTER_OPTION = {
  type: "function",
  function: {
    name: "lookup_character_option",
    description:
      "Look up an SRD class (features by level), subclass, species, background, feat, or condition. For a class pass level to get features gained up to that level.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["class", "subclass", "species", "background", "feat", "condition"] },
        name: { type: "string" },
        level: { type: "number" },
      },
      required: ["kind", "name"],
    },
  },
} as const;

const SET_SCENE = {
  type: "function",
  function: {
    name: "set_scene",
    description:
      "Set the scene illustration shown behind narration on the table screen. title AND description are both required. CALL once when the party arrives somewhere new, returns to a known place, or a major dramatic moment changes the view (not every turn). Describe only the environment visually in one or two sentences (place, light, weather, mood). Never include real people, celebrities, or copyrighted characters; keep figures anonymous.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short place name, e.g. 'The Rusty Flagon' or 'Sunken Crypt'" },
        description: { type: "string", description: "Visual description of the environment (no names of real people)" },
        mood: { type: "string", description: "One word mood tag, e.g. cozy, eerie, epic, tense, sacred, whimsical" },
        location: { type: "string", description: "Stable location key so returning reuses the same art (defaults to title)" },
      },
      required: ["title", "description"],
    },
  },
} as const;

const TAKE_REST = {
  type: "function",
  function: {
    name: "take_rest",
    description:
      "The party (or one character) finishes a Short or Long Rest: a Long Rest restores Hit Points and spell slots on their sheets, a Short Rest restores short-rest resources. Call it when the rest actually completes in the story (not during a fight).",
    parameters: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["short", "long"] },
        characters: { type: "array", items: { type: "string" }, description: "Character names; omit for the whole party" },
        override: { type: "boolean", description: "DM only. Bypass the 24-hour long-rest limit or a mid-combat refusal. Always give a reason." },
        reason: { type: "string", description: "Why the rest is allowed anyway (logged in the recap)." },
        partial: { type: "string", description: "Grant a partial rest: full, hp, slots, or hit_dice." },
      },
      required: ["type"],
    },
  },
} as const;

const DM_OVERRIDE = {
  type: "function",
  function: {
    name: "dm_override",
    description:
      "DM only — never for players. Bypass a table rule when the story needs it: short or long rest (including the 24-hour limit, mid-combat, hit dice, or a partial rest), spell slots and concentration, HP, conditions, death saves, action economy, encumbrance, jump, attunement cap, the sheet/anti-cheat gate, level-up prerequisites, or a partly imported class. Always include a short reason. The ruling is logged and appears in the recap.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...OVERRIDE_KINDS] },
        action: { type: "string", description: "e.g. force_long, allow_short, deny, partial, set_hit_dice, grant_slot, restore_slots, allow_cast, set, heal, add, remove, restore, extra, ignore, allow, allow_extra, allow_partial_class" },
        character: { type: "string", description: "Character name or id" },
        reason: { type: "string", description: "Short reason, shown in the recap" },
        payload: { type: "object", description: "Extra fields for the action (hp, slug, level, slot, feet, count, ...)" },
      },
      required: ["kind", "action", "reason"],
    },
  },
} as const;

const SET_SCENE_MOOD = {
  type: "function",
  function: {
    name: "set_scene_mood",
    description:
      "Set the table's ambient sound + music when the scene's setting or tension changes (entering a tavern, a storm rolls in, initiative is rolled, the boss appears, the fight is won, the party makes camp). Call it once per change, not every turn. This is the sound; set_scene is the picture — when both change, call both.",
    parameters: {
      type: "object",
      properties: {
        mood: { type: "string", enum: [...SCENE_MOODS], description: "Scene mood tag" },
        note: { type: "string", description: "Optional short reason, e.g. 'the ogre bursts in'" },
      },
      required: ["mood"],
    },
  },
} as const;

const TABLE_RULE = {
  type: "function",
  function: {
    name: "table_rule",
    description:
      "Exact 5e 2014 math the app shows players (tactical-RPG-style cards). op: surprise (observers + stealth totals → who is surprised), shove (contest; push or prone), jump (long/high from STR), short_rest (spend hit dice), long_rest_check (24h rule), carry (STR x15), identify (magic item), high_ground (house rule), advantage (list sources; they cancel), help_downed (Help action on an ally at 0 HP — applies the result to the sheet and tracker). Use the returned numbers verbatim.",
    parameters: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["surprise", "shove", "jump", "short_rest", "long_rest_check", "carry", "identify", "high_ground", "advantage", "help_downed"] },
        target: { type: "string", description: "help_downed: the downed ally" }, helper: { type: "string" }, medicineTotal: { type: "number" }, healersKit: { type: "boolean" },
        observers: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, passivePerception: { type: "number" }, alert: { type: "boolean" } } } },
        stealthTotals: { type: "array", items: { type: "number" } },
        attackerSize: { type: "string" }, targetSize: { type: "string" }, attackerTotal: { type: "number" }, targetTotal: { type: "number" }, choice: { type: "string", enum: ["push", "prone"] },
        str: { type: "number" }, running: { type: "boolean" }, size: { type: "string" }, weightLb: { type: "number" },
        hitDiceLeft: { type: "number" }, hitDie: { type: "number" }, conMod: { type: "number" }, rolls: { type: "array", items: { type: "number" } }, hp: { type: "number" }, maxHp: { type: "number" },
        lastLongRestHoursAgo: { type: "number" }, magic: { type: "boolean" }, via: { type: "string", enum: ["short-rest", "identify", "attune"] },
        attackerElevFt: { type: "number" }, targetElevFt: { type: "number" }, ranged: { type: "boolean" },
        sources: { type: "array", items: { type: "object", properties: { label: { type: "string" }, kind: { type: "string", enum: ["adv", "dis"] } } } },
      },
      required: ["op"],
    },
  },
} as const;

const RULE_OF_COOL = {
  type: "function",
  function: {
    name: "rule_of_cool",
    description:
      "DM-only logged flavor. Prefer every other engine tool when a rule already covers the action. op advantage grants the next roll advantage; inspiration awards Inspiration; stunt is one named ability check at DC 10 (easy), 15 (medium), or 20 (hard). Never changes hit points, spell slots, or a result the engine already rolled. Use it only for a flavor stunt the rules do not cover.",
    parameters: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["advantage", "inspiration", "stunt"] },
        who: { type: "string" },
        ability: { type: "string", enum: ["str", "dex", "con", "int", "wis", "cha"] },
        dc: { type: "number", enum: [10, 15, 20] },
        note: { type: "string" },
      },
      required: ["op", "who"],
    },
  },
} as const;

export const LOOKUP_TOOLS = [LOOKUP_RULE, LOOKUP_SPELL, LOOKUP_MONSTER, LOOKUP_ITEM, LOOKUP_CHARACTER_OPTION] as const;

/** Full catalog (tests / docs). Prefer toolsForDmMode at runtime. */
export const TOOL_DEFINITIONS = [
  ROLL_DICE,
  REQUEST_CHECK,
  UPDATE_HP,
  CAST_SPELL,
  REQUEST_CONFIRM,
  APPLY_CONDITION,
  REMOVE_CONDITION,
  SET_DISPOSITION,
  ...LOOKUP_TOOLS,
  SET_SCENE,
  SET_SCENE_MOOD,
  TAKE_REST,
  TABLE_RULE,
  RULE_OF_COOL,
  ...MAP_TOOL_DEFS,
  ...WORLD_TOOL_DEFS,
  ...CODEX_TOOLS,
  ...TABLE_TOOLS,
  ...CONSEQUENCE_TOOLS,
  ...ART_TOOLS,
] as const;

export function toolsForDmMode(dmMode: string) {
  const base = [ROLL_DICE, REQUEST_CHECK, UPDATE_HP, CAST_SPELL, SET_DISPOSITION, APPLY_CONDITION, REMOVE_CONDITION, ...LOOKUP_TOOLS, SET_SCENE, SET_SCENE_MOOD, TAKE_REST, DM_OVERRIDE, TABLE_RULE, RULE_OF_COOL, ...MAP_TOOL_DEFS, ...WORLD_TOOL_DEFS, ...CODEX_TOOLS, ...TABLE_TOOLS, ...CONSEQUENCE_TOOLS, ...ART_TOOLS];
  if (dmMode === "human_copilot") {
    return [...base, REQUEST_CONFIRM];
  }
  return base;
}

/**
 * One fight at a time: while the engine's fight is live, the AI can't start another encounter or pile
 * reinforcements onto it (playtest round 2: a second pair of giant rats wiped a level-1 party). The DM can:
 * a turn the DM themself triggered may, and the Battle tab's "add combatant" is always open to the DM.
 */
export function secondEncounterRefusal(name: string, ctx: ToolContext): ToolResult | null {
  if (name !== "start_encounter" || !ctx.campaignId) return null;
  const live = activeCombat(ctx.campaignId);
  if (!live) return null;
  if (ctx.db && ctx.userId && isCampaignDm(ctx.db, ctx.campaignId, ctx.userId)) return null;
  const foes = (live.combatants ?? []).filter((c: any) => !c.isPc && c.side !== "ally" && c.hp > 0).map((c: any) => c.name);
  return {
    ok: false,
    error: `A fight is already running (round ${live.round ?? 1}; foes still standing: ${foes.join(", ") || "none"}). Don't start another encounter or add monsters — run the fight on the tracker (next_turn, roll_dice, apply_damage) and call end_encounter when the foes are down or flee. Only the DM can add reinforcements.`,
  };
}

const HEAL_SPELLS = new Set(["healing-word", "cure-wounds"]);

/** The AI DM's cast_spell of a heal: who it lands on (args.target, else the player's words) and whether that's a full-HP waste. */
export function aiHealWaste(ctx: ToolContext, casterId: string, slug: string, spellName: string, a: any): string | null {
  if (!ctx.db || !ctx.campaignId) return null;
  try {
    const party = listCharactersForCampaign(ctx.db, ctx.campaignId).map((p: any) => ({ name: String(p.name), sheet: p.sheet }));
    const caster = party.find((p) => p.name === getCharacter(ctx.db!, casterId)?.name);
    if (!caster) return null;
    const said = String(ctx.playerText ?? "");
    const first = (n: string) => n.split(/\s+/)[0].toLowerCase();
    const want = String(a?.target ?? "").trim().toLowerCase();
    let target: string | null = null;
    if (want) target = party.find((p) => p.name.toLowerCase() === want || first(p.name) === first(want))?.name ?? (/^(me|myself|self|caster)$/.test(want) ? caster.name : null);
    else if (new RegExp(`\\b${spellName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(said)) target = plainSpellUse(slug, said, { casterName: caster.name, pcNames: party.map((p) => p.name) })?.healTarget ?? null;
    if (!target) return null;
    return fullHpWaste(party, target, spellName, `${said} ${a?.reason ?? ""}`, Boolean(activeCombat(ctx.campaignId)));
  } catch {
    return null;
  }
}

function ruleOfCoolTool(args: unknown, ctx: ToolContext): ToolResult {
  const a = (args ?? {}) as { op?: string; who?: string; ability?: string; dc?: number; note?: string; hp?: unknown; slots?: unknown; damage?: unknown };
  if (a.hp != null || a.slots != null || a.damage != null) return { ok: false, error: "Rule of cool never changes hit points, slots, or damage" };
  if (!ctx.db || !ctx.campaignId || !ctx.sessionId || !ctx.userId) return { ok: false, error: "No table" };
  if (getTableSettings(ctx.db, ctx.campaignId).coolAction === false) return { ok: false, error: "Rule of cool is off at this table" };
  const out = applyRuleOfCool({
    db: ctx.db, registry: ctx.registry!, campaignId: ctx.campaignId, sessionId: ctx.sessionId, userId: ctx.userId,
    op: String(a.op ?? ""), who: String(a.who ?? ""), ability: a.ability, dc: a.dc, note: a.note,
  });
  if (!out.ok) return out;
  if (out.stunt) {
    const card = requestCheckTool({ character: out.stunt.who, check: out.stunt.ability, dc: out.stunt.dc, reason: out.line }, ctx, "ai");
    if (!card.ok) return card;
  }
  return { ok: true, data: { line: out.line, instruction: "The engine logged this. Narrate the stunt. Do not change hit points, slots, or a roll the engine already made." } };
}

export async function executeTool(
  name: ToolName | string,
  args: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  const art = await executeArtTool(name, args, ctx);
  if (art) return art;
  const stacked = secondEncounterRefusal(name, ctx);
  if (stacked) return stacked;
  switch (name) {
    case "table_rule":
      return tableRuleTool(args, ctx);
    case "rule_of_cool":
      return ruleOfCoolTool(args, ctx);
    case "request_check":
      return requestCheckTool(args, ctx, "ai");
    case "roll_dice": {
      const expr = (args as any)?.expr;
      if (typeof expr !== "string") return { ok: false, error: "expr required" };
      // Players roll their own checks (Phase 3.1): a PC skill check / save becomes a roll card.
      const guarded = guardPcRoll(args, ctx);
      if (guarded) return guarded;
      // Initiative is the engine's: start_encounter already rolled it (the tracker shows the order).
      if (/initiative/i.test(String((args as any)?.reason ?? "")) && ctx.campaignId && activeCombat(ctx.campaignId)) {
        return { ok: false, error: "Initiative is already rolled by the engine (start_encounter) and shown on every screen. Don't roll it or list the order — narrate the moment and whoever is up acts." };
      }
      try {
        const rolled = rollDice(expr, ctx.rng);
        // Natural 20 / 1 on a single d20 → cinematic card (table + the active player's phone).
        if (/^\s*1d20\b/i.test(expr) && ctx.campaignId) {
          const nat = rolled.rolls?.[0];
          const reason = String((args as any)?.reason ?? "");
          // The AI also rolls for monsters; only celebrate rolls made for the acting PC.
          const forMonster = /\b(monster|enemy|foe|goblin|orc|npc|creature)\b/i.test(reason);
          const pc = !forMonster && ctx.db && ctx.characterId ? getCharacter(ctx.db, ctx.characterId) : null;
          const m = pc ? rollMoment({ nat20: nat === 20, nat1: nat === 1, who: pc.name, label: reason || null, characterId: pc.id, portraitUrl: resolvePortraitUrl(pc.sheet as any) }) : null;
          if (m) emitMoment(ctx.campaignId, m);
        }
        // Attack/initiative rolls while no fight is running: the table has no tracker, map or
        // tokens. Nudge the model to open the fight properly in this same turn.
        const why = String((args as any)?.reason ?? "");
        if (ctx.campaignId && /\b(attack|initiative|to hit|hits?\b|damage|shortbow|longbow|crossbow|scimitar|sword|axe|fire bolt|ambush)\b/i.test(why)) {
          let fighting = true;
          try {
            fighting = Boolean(activeCombat(ctx.campaignId));
          } catch {
            /* tests without a campaign */
          }
          if (!fighting)
            return {
              ok: true,
              data: rolled,
              note: "No fight is running on the table. Call start_encounter now (this turn) with the SRD monsters involved so initiative, the tracker, the battle map and tokens appear — then continue.",
            } as any;
        }
        if (ctx.campaignId && /\bdamage\b/i.test(why)) {
          let fighting = false;
          try {
            fighting = Boolean(activeCombat(ctx.campaignId));
          } catch {
            /* tests */
          }
          if (fighting) return { ok: true, data: rolled, note: "Apply this with apply_damage (target by name) so the tracker and tokens update." } as any;
        }
        return { ok: true, data: rolled };
      } catch (e: any) {
        return { ok: false, error: e.message ?? "roll failed" };
      }
    }
    case "update_character_hp": {
      const a = args as any;
      const characterId = a?.characterId ?? ctx.characterId;
      if (!characterId) return { ok: false, error: "characterId required" };
      if (typeof a?.delta !== "number") return { ok: false, error: "delta required" };
      if (!ctx.db) return { ok: false, error: "db required for HP updates" };
      try {
        const sheet = updateCharacterHp(ctx.db, characterId, a.delta);
        // Keep the initiative tracker in step when this PC is fighting.
        try {
          const running = ctx.campaignId ? activeCombat(ctx.campaignId) : null;
          const st = running ? combatSvc.getCombat(running.id) : null;
          if (st && st.combatants.some((c) => c.id === characterId)) {
            const next = combatSvc.combatSetHp(st.id, characterId, sheet.currentHp);
            recordCombat(ctx.db, ctx.campaignId, { ...running, ...next, combatants: next.combatants.map((c) => ({ ...(running.combatants.find((o: any) => o.id === c.id) ?? {}), ...c })) });
          }
        } catch {
          /* tracker sync is best-effort */
        }
        return { ok: true, data: sheet };
      } catch (e: any) {
        return { ok: false, error: e.message ?? "hp update failed" };
      }
    }
    case "cast_spell": {
      const a = args as any;
      const characterId = a?.characterId ?? ctx.characterId;
      if (!characterId) return { ok: false, error: "characterId required" };
      if (!ctx.db || !ctx.registry || !ctx.catalogId) return { ok: false, error: "db and catalog required" };
      if (typeof a?.spell !== "string" || !a.spell.trim()) return { ok: false, error: "spell required" };
      const hit = findEntities(ctx.registry.get(ctx.catalogId).index, "spell", a.spell, 1)[0];
      if (!hit) return { ok: false, error: `No spell named "${a.spell}" in this ruleset` };
      // Round 6: a heal on someone already at full HP wastes the slot — same rule as a player's cast.
      if (HEAL_SPELLS.has(hit.slug)) {
        const waste = aiHealWaste(ctx, characterId, hit.slug, String(hit.name ?? a.spell), a);
        if (waste) return { ok: false, error: `${waste} Don't cast it: tell the player this in one or two sentences and ask what they do instead.` };
      }
      try {
        const named = Array.isArray(a.targets) ? (a.targets as unknown[]).map((x) => String(x)) : null;
        const slotLevel = typeof a.slot_level === "number" ? a.slot_level : undefined;
        const live = ctx.campaignId ? activeCombat(ctx.campaignId) : null;
        if (named && live && ctx.campaignId) {
          const fight = combatSvc.getCombat(live.id);
          const ids = named.map((n) => fight?.combatants.find((c) => c.id === n || c.name.toLowerCase() === n.toLowerCase())?.id ?? "");
          if (ids.some((id) => !id)) return { ok: false, error: "Pick creatures who are in the fight" };
          const ch = getCharacter(ctx.db, characterId);
          const spell = entityBySlug(ctx.registry, ctx.catalogId, "spell", hit.slug) ?? hit;
          const rule = spellTargeting(spell as any, slotLevel ?? Number((spell as any).data?.level ?? 0), Number((ch?.sheet as any)?.level) || 1);
          const over = spellTargetError(String((spell as any).name ?? hit.name), rule, ids, characterId);
          if (over) return { ok: false, error: over };
          const res = resolveSpellTargets(live.id, characterId, hit.slug, ids, { db: ctx.db, registry: ctx.registry, catalogId: ctx.catalogId, campaignId: ctx.campaignId, sessionId: ctx.sessionId, slotLevel, strictTargets: true });
          return { ok: true, data: { lines: res.lines, spell: res.spell, cast: res.cast } };
        }
        if (named) {
          const spell = entityBySlug(ctx.registry, ctx.catalogId, "spell", hit.slug) ?? hit;
          const rule = spellTargeting(spell as any, slotLevel ?? Number((spell as any).data?.level ?? 0));
          const over = spellTargetError(String((spell as any).name ?? hit.name), rule, named, characterId);
          if (over) return { ok: false, error: over };
        }
        const out = castFromSpellbook(ctx.db, ctx.registry, characterId, {
          slug: hit.slug,
          slotLevel,
          ritual: Boolean(a.ritual),
          sessionId: ctx.sessionId,
        });
        let area: Record<string, unknown> | undefined;
        if (a.at || hit.slug === "darkness") {
          const spell = entityBySlug(ctx.registry, ctx.catalogId, "spell", hit.slug) ?? hit;
          const placed = placeSpellTemplate(ctx.db, ctx.campaignId ?? "", { spell: spell as any, casterId: characterId, at: a.at ?? null });
          area =
            "error" in placed
              ? { placed: false, note: placed.error }
              : {
                  placed: true,
                  shape: placed.template.shape,
                  sizeFt: placed.template.sizeFt,
                  at: { x: Math.floor(placed.template.ox), y: Math.floor(placed.template.oy) },
                  ...(placed.template.effect === "darkness"
                    ? { rules: "Magical Darkness: darkvision can't see through it, nonmagical light can't illuminate it; creatures inside are Blinded-equivalent for sight (heavily obscured)." }
                    : {}),
                };
        }
        const resolution = spellResolution(hit as any, typeof a.slot_level === "number" ? a.slot_level : Number(hit.data?.level ?? 0));
        return { ok: true, data: { cast: out.cast.text, slotsLeft: out.remaining, concentration: out.state.concentration, resolution: { group: resolution.group, narration: resolution.narration, components: resolution.components, save: resolution.save, attack: resolution.attack, damage: resolution.damage, damageType: resolution.damageType, heal: resolution.heal, conditions: resolution.conditions, choices: resolution.choices }, ...(area ? { area } : {}) } };
      } catch (e: any) {
        return { ok: false, error: e.message ?? "cast failed" };
      }
    }
    case "set_disposition": {
      const a = args as any;
      const token = String(a?.token ?? "");
      const disposition = a?.disposition;
      if (!token || !["friendly", "neutral", "hostile"].includes(disposition)) return { ok: false, error: "token and disposition (friendly, neutral, or hostile) required" };
      if (!ctx.db || !ctx.campaignId) return { ok: false, error: "db required" };
      const live = activeCombat(ctx.campaignId);
      const out = applyDisposition(ctx.db, ctx.campaignId, live?.id ?? null, ctx.sessionId, token, disposition);
      if (!out) return { ok: false, error: "No NPC token by that name" };
      return { ok: true, data: { name: out.name, disposition, text: out.turned ? `${out.name} turns hostile` : `${out.name} is now ${disposition}` } };
    }
    case "request_confirm": {
      if (!ctx.allowRequestConfirm) {
        return {
          ok: false,
          error: "request_confirm is only allowed in human_copilot mode",
        };
      }
      const prompt = (args as any)?.prompt ?? "Confirm?";
      return { ok: true, data: { needsConfirm: true, prompt } };
    }
    case "apply_condition": {
      const a = args as any;
      const characterId = a?.characterId ?? ctx.characterId;
      const slug = a?.slug;
      if (!characterId) return { ok: false, error: "characterId required" };
      if (typeof slug !== "string") return { ok: false, error: "slug required" };
      if (!ctx.db || !ctx.registry) return { ok: false, error: "db and registry required" };
      try {
        const sheet = characterApplyCondition(ctx.db, ctx.registry, characterId, slug);
        return { ok: true, data: { sheet, note: a?.note ?? null } };
      } catch (e: any) {
        return { ok: false, error: e.message ?? "apply_condition failed" };
      }
    }
    case "remove_condition": {
      const a = args as any;
      const characterId = a?.characterId ?? ctx.characterId;
      const slug = a?.slug;
      if (!characterId) return { ok: false, error: "characterId required" };
      if (typeof slug !== "string") return { ok: false, error: "slug required" };
      if (!ctx.db) return { ok: false, error: "db required" };
      try {
        const sheet = characterRemoveCondition(ctx.db, characterId, slug);
        return { ok: true, data: { sheet } };
      } catch (e: any) {
        return { ok: false, error: e.message ?? "remove_condition failed" };
      }
    }
    case "set_scene": {
      const a = (args ?? {}) as any;
      if (!ctx.scenes) return { ok: false, error: "scene art is not available at this table" };
      if (typeof a.title !== "string" && typeof a.description !== "string") return { ok: false, error: "title or description required" };
      try {
        const title = typeof a.title === "string" ? a.title : "";
        const description = typeof a.description === "string" ? a.description : title;
        // Prefer look-ahead ready art, then library name match, then generate/backdrop.
        const ready = ctx.lookahead?.readyArtFor(ctx.campaignId, title, description);
        let preferUrl = ready?.url ?? null;
        let briefHash: string | undefined;
        let libraryId: string | null = ready?.libraryId ?? null;
        if (!preferUrl && ctx.artLibrary) {
          const hit = ctx.artLibrary.search({
            kind: "location",
            name: title,
            campaignId: ctx.campaignId,
            minScore: 45,
          });
          if (hit?.entry.url) {
            preferUrl = hit.entry.url;
            libraryId = hit.entry.id;
            briefHash = hit.entry.briefHash;
          }
        }
        const out = ctx.scenes.setScene({
          campaignId: ctx.campaignId,
          sessionId: ctx.sessionId,
          title: a.title,
          description: a.description,
          mood: a.mood,
          location: a.location,
          preferUrl: preferUrl ?? undefined,
          briefHash,
          key: libraryId ?? ready?.key ?? undefined,
        });
        if (libraryId || ready) {
          ctx.lookahead?.markShown(ctx.campaignId, {
            title,
            libraryId: libraryId ?? ready?.libraryId ?? undefined,
            briefHash,
            key: ready?.key,
          });
        }
        // "Set the scene" picks a mood from the tool argument or the title. A running fight keeps combat/boss.
        if (ctx.db && !activeCombat(ctx.campaignId)) {
          const picked = isSceneMood(a.mood) ? a.mood : moodForSceneText(`${a.mood ?? ""} ${title} ${description}`);
          if (picked) setSceneMood(ctx.db, ctx.campaignId, picked, "ai", ctx.sessionId, "set the scene");
        }
        return {
          ok: true,
          data: {
            title: out.scene.title,
            art: preferUrl ? "library" : out.reused ? "reused" : out.pending ? "painting" : "backdrop",
            libraryId: libraryId ?? undefined,
          },
        };
      } catch (e: any) {
        return { ok: false, error: e.message ?? "set_scene failed" };
      }
    }
    case "lookup_rule":
    case "lookup_spell":
    case "lookup_monster":
    case "lookup_item":
    case "lookup_character_option": {
      const a = (args ?? {}) as any;
      if (!ctx.registry || !ctx.catalogId) return { ok: false, error: "catalog registry required for lookups" };
      try {
        if (name === "lookup_rule") {
          if (typeof a.query !== "string" || !a.query.trim()) return { ok: false, error: "query required" };
          return await lookupRule(ctx.registry, ctx.catalogId, a.query, typeof a.limit === "number" ? a.limit : 3);
        }
        if (typeof a.name !== "string" || !a.name.trim()) return { ok: false, error: "name required" };
        if (name === "lookup_spell") return lookupSpell(ctx.registry, ctx.catalogId, a.name);
        if (name === "lookup_monster") return lookupMonster(ctx.registry, ctx.catalogId, a.name);
        if (name === "lookup_item") return lookupItem(ctx.registry, ctx.catalogId, a.name);
        return lookupCharacterOption(ctx.registry, ctx.catalogId, a.kind, a.name, typeof a.level === "number" ? a.level : undefined);
      } catch (e: any) {
        return { ok: false, error: e.message ?? "lookup failed" };
      }
    }
    case "set_scene_mood": {
      const a = (args ?? {}) as any;
      const mood = typeof a.mood === "string" ? a.mood.trim().toLowerCase() : "";
      if (!isSceneMood(mood)) return { ok: false, error: `mood must be one of ${SCENE_MOODS.join(", ")}` };
      if (!ctx.db) return { ok: false, error: "db required" };
      try {
        const out = setSceneMood(ctx.db, ctx.campaignId, mood, "ai", ctx.sessionId, typeof a.note === "string" ? a.note.slice(0, 120) : undefined);
        return { ok: true, data: { mood: out.state.mood, changed: out.event?.payload ? (out.event.payload as any).changed : true } };
      } catch (e: any) {
        return { ok: false, error: e.message ?? "set_scene_mood failed" };
      }
    }
    case "dm_override": {
      const a = (args ?? {}) as any;
      if (!ctx.db || !ctx.registry) return { ok: false, error: "db required" };
      if (!isOverrideKind(a.kind)) return { ok: false, error: "Unknown override kind" };
      if (!isOverrideAction(a.kind, String(a.action ?? ""))) return { ok: false, error: `Unknown action ${a.action} for ${a.kind}` };
      const reason = String(a.reason ?? "").trim();
      if (!reason) return { ok: false, error: "reason required — every override is logged" };
      let characterId: string | undefined;
      const who = a.character ?? a.characterId ?? a.name;
      if (who) {
        const party = listCharactersForCampaign(ctx.db, ctx.campaignId);
        const match = party.find((ch) => ch.id === who || ch.name.toLowerCase() === String(who).toLowerCase() || ch.name.toLowerCase().includes(String(who).toLowerCase()));
        if (!match) return { ok: false, error: `No character matching ${who}` };
        characterId = match.id;
      }
      try {
        const out = applyDmOverride(ctx.db, ctx.registry, {
          campaignId: ctx.campaignId,
          userId: ctx.userId,
          actor: "ai_dm",
          kind: a.kind,
          action: String(a.action),
          characterId,
          reason,
          sessionId: ctx.sessionId,
          payload: a.payload && typeof a.payload === "object" ? a.payload : a,
        });
        return { ok: true, data: { text: out.text, character: out.characterName } };
      } catch (e: any) {
        if (e instanceof OverrideError) return { ok: false, error: e.message };
        return { ok: false, error: e?.message ?? "override failed" };
      }
    }
    case "take_rest": {
      const a = (args ?? {}) as any;
      if (a.type !== "short" && a.type !== "long") return { ok: false, error: "type must be short or long" };
      if (!ctx.db || !ctx.registry) return { ok: false, error: "db required" };
      if (activeCombat(ctx.campaignId) && !a.override) return { ok: false, error: "A fight is still running — end_encounter first, or call take_rest with override: true and a reason." };
      const want: string[] = Array.isArray(a.characters) ? a.characters.map((n: any) => String(n).toLowerCase()) : [];
      const party = listCharactersForCampaign(ctx.db, ctx.campaignId).filter((ch) => !want.length || want.some((w) => ch.name.toLowerCase().includes(w)));
      if (!party.length) return { ok: false, error: "No matching characters" };
      const done: string[] = [];
      const blocked: string[] = [];
      for (const ch of party) {
        try {
          if (a.override) {
            const action = a.type === "short" ? "allow_short" : a.partial && a.partial !== "full" ? "partial" : "force_long";
            const out = applyDmOverride(ctx.db, ctx.registry, {
              campaignId: ctx.campaignId,
              userId: ctx.userId,
              actor: "ai_dm",
              kind: "rest",
              action,
              characterId: ch.id,
              reason: String(a.reason ?? "story needs it"),
              sessionId: ctx.sessionId,
              payload: { what: a.partial },
            });
            done.push(`${ch.name}: ${out.text}`);
          } else {
            const out: any = takeRest(ctx.db, ctx.registry, ch.id, a.type, ctx.sessionId);
            done.push(`${ch.name} (${out.sheet?.currentHp ?? "?"}/${out.sheet?.maxHp ?? "?"} HP)`);
          }
        } catch (e: any) {
          if (/24 hours/.test(e?.message ?? "")) blocked.push(`${ch.name}: ${e.message}`);
          else blocked.push(`${ch.name}: ${e?.message ?? "failed"}`);
        }
      }
      return { ok: true, data: { rest: a.type, rested: done, ...(blocked.length ? { notRested: blocked, hint: a.override ? undefined : "5e 2014: one long rest per 24 hours. Call take_rest with override: true and a reason, or dm_override, to allow it anyway." } : {}) } };
    }
    default:
      if ((MAP_TOOL_NAMES as readonly string[]).includes(name)) return executeMapTool(name as MapToolName, args, ctx);
      if (WORLD_TOOL_NAMES.has(name as any)) return executeWorldTool(name, args, ctx);
      if (CODEX_TOOL_NAMES.has(name)) return executeCodexTool(name, args, ctx);
      if (TABLE_TOOL_NAMES.has(name)) return executeTableTool(name, args, ctx);
      if (CONSEQUENCE_TOOL_NAMES.has(name)) return executeConsequenceTool(name, args, ctx);
      if (ADVENTURE_TOOL_NAMES.has(name)) return executeAdventureTool(name, args, ctx);
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}

/** tactical-RPG-style rule cards: deterministic 5e 2014 math (house rules from table settings). */
function tableRuleTool(args: unknown, ctx: ToolContext): ToolResult {
  const a = (args ?? {}) as any;
  const R = tactical-mode;
  const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
  try {
    switch (a.op) {
      case "surprise":
        return { ok: true, data: { surprise: R.surpriseFor(Array.isArray(a.observers) ? a.observers : [], (a.stealthTotals ?? []).map(Number)) } };
      case "shove":
        return { ok: true, data: R.shove({ attackerSize: a.attackerSize ?? "medium", targetSize: a.targetSize ?? "medium", attackerTotal: num(a.attackerTotal), targetTotal: num(a.targetTotal), choice: a.choice === "prone" ? "prone" : "push" }) };
      case "jump":
        return { ok: true, data: R.jumpDistance(num(a.str, 10), { running: a.running !== false, rules: ctx.db ? getTableSettings(ctx.db, ctx.campaignId).houseRules : tactical-mode.DEFAULT_HOUSE_RULES }) };
      case "short_rest":
        return { ok: true, data: R.shortRestSpend({ hitDiceLeft: num(a.hitDiceLeft), hitDie: num(a.hitDie, 8), conMod: num(a.conMod), rolls: (a.rolls ?? []).map(Number), hp: num(a.hp), maxHp: num(a.maxHp, 1) }) };
      case "long_rest_check":
        return { ok: true, data: R.longRestCheck(a.lastLongRestHoursAgo == null ? null : 0, num(a.lastLongRestHoursAgo) * 3_600_000) };
      case "carry":
        return { ok: true, data: R.carryState(num(a.weightLb), num(a.str, 10), a.size) };
      case "identify":
        return { ok: true, data: R.identifyItem({ magic: a.magic !== false }, a.via ?? null) };
      case "high_ground": {
        const hr = ctx.db ? getTableSettings(ctx.db, ctx.campaignId).houseRules : tactical-mode.DEFAULT_HOUSE_RULES;
        return { ok: true, data: { attackMod: R.highGroundMod(num(a.attackerElevFt), num(a.targetElevFt), hr), houseRule: hr.highGroundBonus } };
      }
      case "advantage":
        return { ok: true, data: R.advantageSummary(Array.isArray(a.sources) ? a.sources : []) };
      case "help_downed": {
        if (!ctx.db) return { ok: false, error: "no campaign" };
        const hr = getTableSettings(ctx.db, ctx.campaignId).houseRules;
        const n = String(a.target ?? "").toLowerCase().trim();
        const pc = listCharactersForCampaign(ctx.db, ctx.campaignId).find((c) => c.name.toLowerCase() === n || c.name.toLowerCase().split(" ")[0] === n.split(" ")[0]);
        if (!pc) return { ok: false, error: `No party member named ${a.target}` };
        const hp = Number((pc.sheet as any).currentHp ?? 0);
        const out = R.helpDowned(hr, { targetHp: hp, medicineTotal: a.medicineTotal == null ? null : num(a.medicineTotal), healersKit: Boolean(a.healersKit) });
        if (out.ok) {
          if (out.hp > hp) updateCharacterHp(ctx.db, pc.id, out.hp - hp);
          if (out.hp > 0) for (const c of ["unconscious", "prone"]) { try { characterRemoveCondition(ctx.db, pc.id, c); } catch { /* not set */ } }
          const live = activeCombat(ctx.campaignId);
          if (live?.combatants.some((c: any) => c.id === pc.id)) {
            try {
              let st: any = combatSvc.combatSetHp(live.id, pc.id, out.hp);
              if (out.hp > 0) st = combatSvc.combatRemoveCondition(live.id, pc.id, "unconscious");
              recordCombat(ctx.db, ctx.campaignId, st);
            } catch { /* tracker gone */ }
          }
        }
        return { ok: true, data: { target: pc.name, helper: a.helper ?? null, houseRule: hr.helpRevives, ...out, note: out.ok ? "Help uses the helper's action." : undefined } };
      }
      default:
        return { ok: false, error: "unknown op" };
    }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? "table_rule failed" };
  }
}
