import type { ToolContext, ToolResult } from "./tools.js";
import { recordDeed, ConsequenceError } from "../services/consequences.js";
import { validateSpellUse } from "../services/spell-ruling.js";

/** AI DM tools for consequences that stick (record_deed) and fair creative spell use (rule_spell_use). */
const RECORD_DEED = {
  type: "function",
  function: {
    name: "record_deed",
    description:
      "CALL WHEN the party does something in public that people will talk about — a heroic rescue, unmasking a swindler in the market, a scandal, a stunt, a crime (e.g. 'peed off the mayor's roof to lure goblins'). tags and witnesses are JSON arrays of strings; reputation is an array of {name, kind, delta}. Example: {\"deed\":\"Put out the granary fire before the whole town\",\"tags\":[\"fire brigade\"],\"notoriety\":2,\"public\":true,\"reputation\":[{\"name\":\"Harrowgate\",\"kind\":\"settlement\",\"delta\":2}]}. Shifts reputation with factions, settlements or NPCs (SRD attitudes hostile / indifferent / friendly), adds notoriety tags and a rumor NPCs may repeat later, and can set a bounty / wanted level for crimes. Don't use for routine actions.",
    parameters: {
      type: "object",
      properties: {
        deed: { type: "string", description: "Short past-tense description, e.g. 'Peed off the mayor's roof to lure the goblins out'" },
        tags: { type: "array", items: { type: "string" }, description: "1-3 short notoriety tags, e.g. ['roof incident']" },
        notoriety: { type: "integer", description: "0 barely noticed · 1 local gossip · 2 the talk of the town · 3 legendary" },
        public: { type: "boolean", description: "false if nobody but the party (and you) knows — a secret deed" },
        rumor: { type: "string", description: "How townsfolk retell it (slightly exaggerated), for NPCs to bring up later" },
        witnesses: { type: "array", items: { type: "string" }, description: "Named NPCs who saw it (they remember)" },
        reputation: {
          type: "array",
          description: "Reputation shifts, -3..+3 each",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Faction, settlement or NPC name" },
              kind: { type: "string", enum: ["faction", "settlement", "npc"] },
              delta: { type: "integer", description: "-3 (outraged) .. +3 (delighted)" },
              private: { type: "boolean", description: "true: the DM's secret — players don't see this reputation" },
            },
            required: ["name", "delta"],
          },
        },
        bounty: {
          type: "object",
          description: "For crimes: who wants the party and how badly",
          properties: { name: { type: "string" }, kind: { type: "string", enum: ["faction", "settlement", "npc"] }, wanted: { type: "integer", description: "1 watched · 2 wanted · 3 hunted" }, gp: { type: "integer" }, reason: { type: "string" } },
          required: ["name"],
        },
      },
      required: ["deed"],
    },
  },
} as const;

const RULE_SPELL_USE = {
  type: "function",
  function: {
    name: "rule_spell_use",
    description:
      "Use when a player uses a spell in an unusual or creative way (Prestidigitation to fake a smell, Mage Hand to lift keys, Thaumaturgy to boom like a god). Pass your proposed ruling; the host checks it against the spell's exact SRD text, range on the map, slots and Concentration, the table's Rule of cool, and returns the validated ruling plus the SRD text to cite. Narrate ONLY the validated effect. A harmless spell never deals damage. For an edge effect beyond the plain text, propose edge_check and then ask the player to roll.",
    parameters: {
      type: "object",
      properties: {
        spell: { type: "string" },
        use: { type: "string", description: "What the player is trying to do" },
        effect: { type: "string", description: "What happens if it works — within the spell's text" },
        edge_check: { type: "object", properties: { ability: { type: "string", enum: ["str", "dex", "con", "int", "wis", "cha"] }, dc: { type: "integer" }, why: { type: "string" } }, description: "Only for an edge effect beyond the plain text" },
        damage: { type: "string", description: "Damage dice if the spell's text deals damage" },
        target: { type: "string", description: "Target token name (range is checked on the battle map)" },
        cast: { type: "boolean", description: "false if the spell is already running (no new slot)" },
        slot_level: { type: "integer" },
      },
      required: ["spell", "use", "effect"],
    },
  },
} as const;

export const CONSEQUENCE_TOOLS = [RECORD_DEED, RULE_SPELL_USE] as const;
export const CONSEQUENCE_TOOL_NAMES = new Set<string>(CONSEQUENCE_TOOLS.map((t) => t.function.name));

export function executeConsequenceTool(name: string, args: any, ctx: ToolContext): ToolResult {
  if (!ctx.db) return { ok: false, error: "db required" };
  const a = args ?? {};
  if (name === "record_deed") {
    try {
      const out = recordDeed(ctx.db, ctx.campaignId, ctx.sessionId, {
        text: String(a.deed ?? ""),
        tags: Array.isArray(a.tags) ? a.tags : [],
        notoriety: a.notoriety,
        public: a.public,
        rumor: a.rumor,
        witnesses: Array.isArray(a.witnesses) ? a.witnesses : [],
        reputation: Array.isArray(a.reputation) ? a.reputation : [],
        bounty: a.bounty && typeof a.bounty === "object" ? a.bounty : null,
      });
      return { ok: true, data: { recorded: out.deed.text, notoriety: out.deed.notoriety, reputation: out.reputation.map((r) => `${r.name} ${r.delta >= 0 ? "+" : ""}${r.delta}`), note: "It's in the journal; NPCs will remember. Don't announce the bookkeeping — show it in how people react." } };
    } catch (e) {
      return { ok: false, error: e instanceof ConsequenceError ? e.message : String((e as Error).message ?? e) };
    }
  }
  if (name === "rule_spell_use") {
    if (!ctx.registry || !ctx.catalogId) return { ok: false, error: "catalog not available" };
    const out = validateSpellUse(ctx.db, ctx.registry, ctx.catalogId, {
      campaignId: ctx.campaignId,
      characterId: ctx.characterId,
      spell: String(a.spell ?? ""),
      use: String(a.use ?? ""),
      effect: String(a.effect ?? ""),
      edgeCheck: a.edge_check ?? null,
      damage: a.damage ?? null,
      target: a.target ?? null,
      cast: a.cast !== false,
      slotLevel: typeof a.slot_level === "number" ? a.slot_level : undefined,
      sessionId: ctx.sessionId,
    });
    return out.ok ? { ok: true, data: out } : { ok: false, error: out.error, ...(out as any).srd ? { data: { srd: (out as any).srd } } : {} } as any;
  }
  return { ok: false, error: `unknown tool ${name}` };
}
