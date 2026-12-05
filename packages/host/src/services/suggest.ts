import { listEntities } from "@tableforge/shared";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { OllamaClient } from "../ai/ollama.js";
import { describeCharacter } from "../ai/character-summary.js";
import { spellbookView } from "./spellbook.js";

/**
 * "I'm stuck" helper. Asks the AI DM for 2–3 concrete next actions for this character,
 * then checks them against the sheet: a suggestion that names a spell the character
 * can't cast right now (not known/prepared, or no slot left) is dropped. If the model is
 * unavailable or returns nothing usable, a rules-aware fallback set is built from the sheet.
 */
export type Suggestion = { label: string; why: string; rule?: string | null };

type Ctx = {
  registry: CatalogRegistry;
  ollama: OllamaClient;
  session: { id: string; sceneSummary: string };
  character: { id: string; name: string; catalogId: string; sheet: any } | null;
  events: { kind: string; payload: any }[];
  combat?: any;
  timeoutMs?: number;
  edition?: "2014" | "2024";
};

type SpellInfo = { slug: string; name: string; level: number; usable: boolean; ritualOnly?: boolean; concentration?: boolean; attackish: boolean; heal: boolean };

function castableInfo(registry: CatalogRegistry, ch: Ctx["character"]): SpellInfo[] {
  if (!ch) return [];
  try {
    const v = spellbookView(registry, ch as any);
    if (!v.profile.hasSpells) return [];
    const idx = registry.get(ch.catalogId).index;
    const slotLevels = Object.entries(v.remaining.slots).filter(([, n]) => (n as number) > 0).map(([l]) => Number(l));
    const pactLevel = v.profile.pact && v.remaining.pact > 0 ? v.profile.pact.level : 0;
    const maxSlot = Math.max(0, pactLevel, ...slotLevels);
    return v.castable.map((x: any) => {
      const e = idx.get(`spell:${x.slug}`) as any;
      const level = e?.data?.level ?? 0;
      const text = String(e?.textMarkdown ?? "");
      const freeLeft = x.freeCast && !(v.state.freeUsed ?? []).includes(x.slug);
      return {
        slug: x.slug,
        name: e?.name ?? x.slug,
        level,
        ritualOnly: x.ritualOnly,
        concentration: !!e?.data?.concentration,
        usable: !x.ritualOnly && (level === 0 || maxSlot >= level || !!freeLeft),
        attackish: /spell attack|saving throw|damage/i.test(text),
        heal: /regains? (a number of )?hit points/i.test(text),
      };
    });
  } catch {
    return [];
  }
}

function recentTranscript(events: Ctx["events"], max = 10) {
  return events
    .filter((e) => ["player_message", "assistant_message", "spell_cast", "roll", "hp_change"].includes(e.kind))
    .slice(-max)
    .map((e) => (e.kind === "player_message" ? `Player: ${e.payload?.text}` : e.kind === "assistant_message" ? `DM: ${e.payload?.text}` : `[table] ${e.payload?.text}`))
    .join("\n")
    .slice(-3500);
}

export function fallbackSuggestions(ctx: Pick<Ctx, "registry" | "character" | "combat" | "session" | "edition">): Suggestion[] {
  const ch = ctx.character;
  const s = ch?.sheet ?? {};
  const spells = castableInfo(ctx.registry, ch).filter((x) => x.usable);
  const out: Suggestion[] = [];
  if (ch && s.currentHp <= 0) {
    out.push({ label: "I make a death saving throw.", why: "At 0 HP you roll a d20 at the start of each turn: 10 or higher is a success.", rule: "Death Saving Throw" });
  }
  if (ctx.combat) {
    const healer = spells.find((x) => x.heal);
    const attack = spells.find((x) => x.attackish && x.level === 0) ?? spells.find((x) => x.attackish);
    if (attack) out.push({ label: `I cast ${attack.name} at the nearest enemy.`, why: attack.level === 0 ? "A cantrip — costs no spell slot." : `Uses a level ${attack.level}+ spell slot.`, rule: attack.level === 0 ? "Cantrip" : "Spell Slot" });
    else out.push({ label: "I attack the nearest enemy with my weapon.", why: "Your Action: roll d20 + your attack bonus against its Armor Class.", rule: "Attack Roll" });
    if (healer && s.currentHp < s.maxHp / 2) out.push({ label: `I cast ${healer.name} to patch up the wounded.`, why: "Healing keeps someone in the fight.", rule: null });
    out.push({ label: "I take the Help action to give an ally Advantage.", why: "Help: an ally gets Advantage on their next attack against a creature next to you.", rule: "Help" });
    out.push({ label: "I take the Dodge action and hold the line.", why: "Dodge: attacks against you have Disadvantage until your next turn.", rule: "Dodge" });
  } else {
    out.push({ label: "I look around carefully for anything out of place.", why: "Search action: usually a Wisdom (Perception) check.", rule: "Search" });
    const rules2024 = ctx.edition === "2024";
    out.push({
      label: "I talk to the nearest person and ask what's going on here.",
      why: rules2024
        ? "Talking costs nothing. If you want to persuade someone, the DM may ask for an Influence check."
        : "Talking costs nothing. If you want to persuade someone, the DM may ask for a Charisma (Persuasion) check.",
      rule: rules2024 ? "Influence" : "Persuasion",
    });
    const util = spells.find((x) => !x.attackish && x.level === 0) ?? spells.find((x) => x.ritualOnly === false && !x.attackish);
    if (util) out.push({ label: `I cast ${util.name} to help us find out more.`, why: util.level === 0 ? "A cantrip, so no spell slot needed." : `Spends a level ${util.level} spell slot.`, rule: util.level === 0 ? "Cantrip" : "Spell Slot" });
    out.push({
      label: "I recall what I know about this place.",
      why: rules2024
        ? "Study action: an Intelligence check (History, Arcana, Religion…)."
        : "An Intelligence check (History, Arcana, Religion…) to recall lore.",
      rule: rules2024 ? "Study" : "Intelligence Check",
    });
  }
  return out.slice(0, 3);
}

function parseSuggestions(content: string): Suggestion[] {
  const t = content.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
  const start = t.indexOf("{");
  const arrStart = t.indexOf("[");
  let json: any = null;
  try {
    json = JSON.parse(start >= 0 && (arrStart < 0 || start < arrStart) ? t.slice(start, t.lastIndexOf("}") + 1) : t.slice(arrStart, t.lastIndexOf("]") + 1));
  } catch {
    return [];
  }
  const list = Array.isArray(json) ? json : json?.suggestions;
  if (!Array.isArray(list)) return [];
  return list
    .map((x: any) => ({ label: String(x?.label ?? x?.action ?? "").trim().slice(0, 140), why: String(x?.why ?? x?.reason ?? "").trim().slice(0, 220), rule: x?.rule ? String(x.rule).slice(0, 40) : null }))
    .filter((x: Suggestion) => x.label.length > 3);
}

/** Drop suggestions that name a catalog spell the character can't cast now. */
export function validateSuggestions(registry: CatalogRegistry, ch: Ctx["character"], list: Suggestion[]): Suggestion[] {
  if (!ch) return list;
  let names: { name: string; slug: string }[] = [];
  try {
    names = listEntities(registry.get(ch.catalogId).index, "spell")
      .filter((e) => e.catalogId === ch.catalogId)
      .map((e) => ({ name: e.name, slug: e.slug }));
  } catch {
    return list;
  }
  const usable = new Set(castableInfo(registry, ch).filter((x) => x.usable).map((x) => x.slug));
  return list.filter((sug) => {
    const lower = sug.label.toLowerCase();
    const mentioned = names.filter((n) => n.name.length > 3 && new RegExp(`\\b${n.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower));
    if (!/\bcast/i.test(sug.label)) return true;
    return mentioned.every((m) => usable.has(m.slug));
  });
}

export async function suggestActions(ctx: Ctx): Promise<{ suggestions: Suggestion[]; source: "ai" | "rules" }> {
  const ch = ctx.character;
  const spells = castableInfo(ctx.registry, ch);
  const usable = spells.filter((x) => x.usable).map((x) => `${x.name} (${x.level === 0 ? "cantrip" : `level ${x.level}`}${x.concentration ? ", concentration" : ""})`);
  const system = [
    "You help a NEW tabletop RPG player who is stuck. Suggest exactly 3 short, concrete actions THEIR character could take next in the current scene.",
    "Rules: only suggest things the character can actually do under D&D 5e SRD rules. Only suggest casting spells from the 'Can cast now' list. Don't decide outcomes, don't narrate results, and don't act for the player.",
    "Don't invent rolls the rules don't call for (e.g. standing up from Prone costs half your Speed — no check; talking is free). Respect the character's conditions using the SRD text given.",
    "Mix it up: e.g. one investigative/social option, one bold option, one cautious or teamwork option (in combat: attack/spell, Help/Dodge/Disengage, positioning).",
    'Reply with JSON only: {"suggestions":[{"label":"first-person action, <= 14 words","why":"one plain sentence naming the roll or rule involved","rule":"optional rules term like Help, Dodge, Advantage, Search"}]}',
  ].join("\n");
  const user = [
    ch ? `Character: ${describeCharacter(ch as any, ctx.registry)}` : "Character: (none yet)",
    `Can cast now: ${usable.join(", ") || "none"}`,
    conditionRules(ctx),
    ctx.combat ? `In combat: round ${ctx.combat.round}; turn order ${(ctx.combat.combatants ?? []).map((c: any) => c.name).join(", ")}.` : "Not in combat.",
    `Scene so far: ${ctx.session.sceneSummary || "(the adventure is just starting)"}`,
    `Recent table talk:\n${recentTranscript(ctx.events) || "(nothing yet)"}`,
  ].join("\n\n");
  try {
    const res = await Promise.race([
      ctx.ollama.chatCompletion({ messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ctx.timeoutMs ?? 25000)),
    ]);
    const parsed = validateSuggestions(ctx.registry, ch, parseSuggestions(res.choices?.[0]?.message?.content ?? ""));
    if (parsed.length >= 2) return { suggestions: parsed.slice(0, 3), source: "ai" };
    const fill = fallbackSuggestions(ctx).filter((f) => !parsed.some((p) => p.label === f.label));
    if (parsed.length) return { suggestions: [...parsed, ...fill].slice(0, 3), source: "ai" };
  } catch {
    /* model offline / slow: fall through to the rules-based set */
  }
  return { suggestions: fallbackSuggestions(ctx), source: "rules" };
}

/** SRD text for the character's active conditions, so suggestions respect them. */
function conditionRules(ctx: Ctx): string {
  const ch = ctx.character;
  const conds: string[] = ch?.sheet?.conditions ?? [];
  if (!ch || !conds.length) return "Active conditions: none";
  const lines = conds.map((slug) => {
    try {
      const e = ctx.registry.get(ch.catalogId).index.get(`condition:${slug}`) as any;
      const text = String(e?.textMarkdown ?? "").replace(/^#.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 600);
      return `- ${e?.name ?? slug}: ${text}`;
    } catch {
      return `- ${slug}`;
    }
  });
  return `Active conditions (SRD):\n${lines.join("\n")}`;
}
