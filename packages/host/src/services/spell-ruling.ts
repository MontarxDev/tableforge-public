import { castableSpells, findEntities, gridDistanceFt, hasLineOfSight3d, type RuleOfCool, type Ruling, type WorldEffect } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { entityCite } from "../ai/lookup.js";
import { getCharacter } from "./characters.js";
import { getActiveMap } from "./battlemap.js";
import { castFromSpellbook, spellbookContext, SpellbookError } from "./spellbook.js";
import { getTableSettings } from "./table-settings.js";

/**
 * Creative spells done fairly. The AI (DM loop or referee) is handed a spell's exact SRD text and must keep any
 * unusual use inside its stated effects, range, duration and components. The server enforces what it can check:
 * the caster can act, the spell is castable (slot spent, Concentration tracked), the target is in range on the
 * battle map, harmless spells never deal damage, and edge effects follow the table's Rule of cool.
 */
export type SpellFacts = {
  slug: string;
  name: string;
  level: number;
  range: string;
  rangeFt: number | null; // null = unlimited / sight / special
  selfOnly: boolean;
  duration: string;
  concentration: boolean;
  components: string[];
  dealsDamage: boolean;
  text: string;
  cite: string;
};

/** Edge-effect envelope per Rule of cool (DC floor for a check that stretches a spell). */
export const COOL_ENVELOPE: Record<RuleOfCool, { edge: boolean; minDc: number; note: string }> = {
  strict: { edge: false, minDc: 30, note: "Strict RAW: only what the text plainly says — no edge effects." },
  balanced: { edge: true, minDc: 15, note: "Balanced: a small edge effect in the spell's spirit may be tried with a check (DC 15+)." },
  generous: { edge: true, minDc: 10, note: "Generous: bold edge effects get a fair shot (DC 10+), still never beyond range, duration, components or damage." },
};

const DAMAGE_RE = /\b\d+d\d+\b[^.]{0,40}\b(damage|acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\b|\btakes?\s+\d*d?\d*\s*\w*\s*damage\b/i;

export function parseRangeFt(range: string): { ft: number | null; self: boolean } {
  const r = String(range ?? "").toLowerCase();
  if (r.startsWith("self")) {
    const m = /(\d+)[- ]?(foot|feet|ft)/.exec(r); // "Self (15-foot cone)" → origin is the caster; area reaches 15 ft
    return { ft: m ? Number(m[1]) : 0, self: true };
  }
  if (r.startsWith("touch")) return { ft: 5, self: false };
  const ft = /(\d[\d,]*)\s*(feet|foot|ft)/.exec(r);
  if (ft) return { ft: Number(ft[1].replace(/,/g, "")), self: false };
  const mi = /(\d+)\s*mile/.exec(r);
  if (mi) return { ft: Number(mi[1]) * 5280, self: false };
  return { ft: null, self: false }; // sight, unlimited, special
}

export function spellFacts(registry: CatalogRegistry, catalogId: string, name: string): SpellFacts | null {
  const cat = registry.get(catalogId);
  const hit = findEntities(cat.index, "spell", name, 1)[0];
  if (!hit) return null;
  const d: any = hit.data ?? {};
  const range = String(d.range ?? "");
  const pr = parseRangeFt(range);
  const text = String(hit.textMarkdown ?? "");
  return {
    slug: hit.slug,
    name: hit.name,
    level: Number(d.level ?? 0),
    range,
    rangeFt: pr.ft,
    selfOnly: pr.self,
    duration: String(d.duration ?? ""),
    concentration: Boolean(d.concentration),
    components: Array.isArray(d.components) ? d.components : [],
    dealsDamage: DAMAGE_RE.test(text),
    text,
    cite: entityCite(registry, catalogId, hit),
  };
}

/** Prompt block for the referee / DM: the exact text plus the hard limits and the Rule-of-cool envelope. */
export function spellRulingPrompt(f: SpellFacts, cool: RuleOfCool): string {
  const env = COOL_ENVELOPE[cool];
  return [
    `SPELL — ${f.name} (${f.level ? `level ${f.level}` : "cantrip"}) [${f.cite}]`,
    `Range ${f.range} · Duration ${f.duration}${f.concentration ? " (Concentration)" : ""} · Components ${f.components.join(", ")}`,
    f.text,
    `Hard limits: stay within the text above — its range, duration, components and listed effects. ${f.dealsDamage ? "Damage only as the text states." : "This spell deals NO damage in any use."} ${env.note} Cite [${f.cite}] in the ruling.`,
  ].join("\n");
}

export type SpellUseInput = {
  campaignId: string;
  characterId: string | null;
  spell: string;
  /** What the player is trying to do with it. */
  use: string;
  /** The proposed ruling: what happens if it works (must be within the text). */
  effect: string;
  /** Optional check for an edge effect beyond the plain text. */
  edgeCheck?: { ability?: string; dc?: number; why?: string } | null;
  /** Proposed damage expression, if any. */
  damage?: string | null;
  /** Target token name (range is measured on the active battle map). */
  target?: string | null;
  /** Actually cast it now (spends the slot / starts Concentration). Default true. */
  cast?: boolean;
  slotLevel?: number;
  sessionId?: string | null;
};

const CANT_ACT = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];

/** Validate (and enforce) a creative spell ruling. Never throws for a bad ruling — returns ok:false with reasons. */
export function validateSpellUse(db: Db, registry: CatalogRegistry, catalogId: string, input: SpellUseInput) {
  const f = spellFacts(registry, catalogId, input.spell);
  if (!f) return { ok: false as const, error: `No spell named "${input.spell}" in this ruleset` };
  const cool = getTableSettings(db, input.campaignId).ruleOfCool;
  const env = COOL_ENVELOPE[cool];
  const adjustments: string[] = [];
  const srd = { cite: f.cite, range: f.range, duration: f.duration, components: f.components, concentration: f.concentration, text: f.text.slice(0, 1800) };
  const ch = input.characterId ? getCharacter(db, input.characterId) : null;
  if (ch) {
    const conds: string[] = ((ch.sheet as any)?.conditions ?? []).map((c: string) => String(c).toLowerCase());
    const blocked = conds.find((c) => CANT_ACT.includes(c));
    if (blocked) return { ok: false as const, error: `${ch.name} is ${blocked} and can't cast spells right now.`, srd };
  }
  // Range on the map: caster token → target token.
  let distanceFt: number | null = null;
  if (input.target && ch) {
    const map = getActiveMap(db, input.campaignId);
    if (map) {
      const me = map.tokens.find((t) => t.characterId === ch.id);
      const tgt = map.tokens.find((t) => t.name.toLowerCase() === String(input.target).toLowerCase()) ?? map.tokens.find((t) => t.name.toLowerCase().includes(String(input.target).toLowerCase()));
      if (me && tgt) {
        distanceFt = gridDistanceFt(me, tgt);
        if (f.selfOnly && tgt.id !== me.id && f.rangeFt === 0) return { ok: false as const, error: `${f.name} has a range of Self — it can't target ${tgt.name}.`, srd };
        if (f.rangeFt != null && distanceFt > f.rangeFt) return { ok: false as const, error: `${tgt.name} is ${distanceFt} ft away — out of ${f.name}'s range (${f.range}).`, srd, distanceFt };
      }
    }
  }
  // Damage: harmless spells never hurt anyone, however clever the use.
  let damage = input.damage ? String(input.damage).slice(0, 40) : null;
  if (damage && !f.dealsDamage) {
    adjustments.push(`${f.name} deals no damage — damage removed.`);
    damage = null;
  }
  let effect = String(input.effect ?? "").trim().slice(0, 400);
  if (!f.dealsDamage && /\b(damage|wound|kill|slay|burst|explode|injur)/i.test(effect)) {
    adjustments.push(`Effect trimmed: ${f.name} can't harm a creature.`);
    effect = `The spell works only as written: ${f.text.split(/(?<=\.)\s/)[0]}`;
  }
  // Edge effects follow the Rule of cool.
  let edge: { ability: string; dc: number; why: string } | null = null;
  if (input.edgeCheck) {
    if (!env.edge) adjustments.push("Strict RAW table: no edge effects — only what the text says.");
    else {
      const ability = String(input.edgeCheck.ability ?? "").toLowerCase().slice(0, 3);
      const dc = Math.max(env.minDc, Math.min(30, Math.round(Number(input.edgeCheck.dc) || env.minDc)));
      if (dc !== Number(input.edgeCheck.dc)) adjustments.push(`Edge DC set to ${dc} (${cool} table).`);
      edge = { ability: ABIL.includes(ability) ? ability : "cha", dc, why: String(input.edgeCheck.why ?? "").slice(0, 160) };
    }
  }
  // Spend the slot / start Concentration through the spellbook (refuses unprepared spells or empty slots).
  let cast: any = null;
  if (input.cast !== false && ch) {
    try {
      const out = castFromSpellbook(db, registry, ch.id, { slug: f.slug, slotLevel: input.slotLevel, sessionId: input.sessionId ?? null });
      cast = out.cast;
    } catch (e) {
      const msg = e instanceof SpellbookError ? (e as any).errors?.join("; ") ?? e.message : (e as Error).message;
      return { ok: false as const, error: msg || `${ch.name} can't cast ${f.name} now`, srd };
    }
  }
  return {
    ok: true as const,
    ruling: { spell: f.name, use: String(input.use ?? "").slice(0, 200), effect, edgeCheck: edge, damage, withinText: !adjustments.some((a) => /trimmed|removed/.test(a)), ruleOfCool: cool, cite: f.cite },
    cast,
    distanceFt,
    adjustments,
    srd,
    note: `Narrate only the validated effect${edge ? ` — the edge effect needs a ${edge.ability.toUpperCase()} check, DC ${edge.dc} (ask the player to roll)` : ""}, and cite [${f.cite}].`,
  };
}

// ───────────── referee integration (docs/freeform-actions.md) ─────────────

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Spells from the actor's own spellbook that a freeform action mentions by name ("I use Prestidigitation to…"). */
export function spellsInAction(registry: CatalogRegistry, catalogId: string, ch: { catalogId?: string; sheet: any } | null, action: string, max = 2): SpellFacts[] {
  if (!ch) return [];
  let names: string[] = [];
  /** Spells this character can actually cast now: only these count on a bare mention. */
  let mine = new Set<string>();
  try {
    const ctx = spellbookContext(registry, { catalogId: ch.catalogId ?? catalogId, sheet: ch.sheet });
    names = [...ctx.spells.values()].map((s: any) => s.name).filter(Boolean);
    try {
      const slugs = new Set(castableSpells(ctx.profile, ctx.state).keys());
      mine = new Set([...ctx.spells.values()].filter((s: any) => slugs.has(s.slug)).map((s: any) => String(s.name)));
    } catch {
      /* no castable list: every name needs a claimed cast */
    }
  } catch {
    // No spellbook (a rogue, a fighter): spells named in the action still reach the spell gate, which refuses
    // them (playtest C04: a level-1 rogue was allowed Mage Hand).
    try {
      for (const [k, v] of registry.get(ch.catalogId ?? catalogId).index as Map<string, any>) if (k.startsWith("spell:") && v?.name) names.push(String(v.name));
    } catch {
      return [];
    }
  }
  const text = String(action ?? "");
  const out: SpellFacts[] = [];
  for (const n of names.sort((a, b) => b.length - a.length)) {
    if (out.length >= max) break;
    const nm = escapeRe(n);
    // Distinctive names (Prestidigitation, Mage Hand) count on any mention; everyday words (Shield, Light, Sleep)
    // only with casting context ("cast Shield", "my Light cantrip"), so "I bang my shield" isn't a spell.
    // A spell this character can't cast only counts when they claim to cast it ("I cast…", "my Mage Hand"),
    // not "I duck as Pip's Fire Bolt flies past" (playtest C04 + false refusals).
    const ownBook = mine.has(n);
    const distinctive = ownBook && (/\s/.test(n) || n.length >= 9);
    const longName = /\s/.test(n) || n.length >= 9;
    const re = !ownBook
      ? new RegExp(`\\b(?:cast|casts|casting)\\s+(?:my\\s+|a\\s+|the\\s+)?${nm}\\b|\\b${nm}\\s+(?:spell|cantrip)\\b${longName ? `|\\b(?:use|uses|using|my)\\s+(?:my\\s+)?${nm}\\b` : ""}`, "i")
      : distinctive
      ? new RegExp(`\\b${nm}\\b`, "i")
      : new RegExp(`\\b(?:cast|casts|casting)\\s+(?:my\\s+|a\\s+|the\\s+)?${nm}\\b|\\b${nm}\\s+(?:spell|cantrip)\\b`, "i");
    if (!re.test(text)) continue;
    const f = spellFacts(registry, catalogId, n);
    if (f && !out.some((o) => o.slug === f.slug)) out.push(f);
  }
  return out;
}

const BRANCHES = ["always", "success", "failure", "failBy5"] as const;

/**
 * Keep a referee ruling inside the spell's text: harmless spells lose damage effects, an edge-effect check follows the
 * table's Rule of cool (Strict: not allowed; Balanced DC 15+; Generous DC 10+), and the ruling cites the spell.
 */
export function constrainRulingForSpells(ruling: Ruling, facts: SpellFacts[], cool: RuleOfCool): { ruling: Ruling; notes: string[] } {
  if (!facts.length) return { ruling, notes: [] };
  const notes: string[] = [];
  const r: Ruling = structuredClone(ruling);
  const env = COOL_ENVELOPE[cool];
  const names = facts.map((f) => f.name).join(" / ");
  if (!facts.some((f) => f.dealsDamage)) {
    let stripped = 0;
    for (const b of BRANCHES) {
      const before = r.effects[b].length;
      r.effects[b] = r.effects[b].filter((e: WorldEffect) => e.type !== "damage");
      stripped += before - r.effects[b].length;
    }
    if (stripped) notes.push(`${names} deals no damage — ${stripped} damage effect(s) removed.`);
  }
  if (r.verdict === "check" && r.check && r.check.type !== "save") {
    if (!env.edge) {
      r.verdict = "impossible";
      r.reason = `Strict RAW: ${names} only does what its text says — ${facts[0].text.split(/(?<=\.)\s/)[0]}`;
      r.check = undefined;
      notes.push("Strict RAW table: edge effect refused.");
    } else if (r.check.dc < env.minDc) {
      notes.push(`Edge DC raised ${r.check.dc} → ${env.minDc} (${cool} table).`);
      r.check.dc = env.minDc;
      r.check.difficulty = env.minDc <= 10 ? "Easy" : env.minDc <= 15 ? "Medium" : "Hard";
    }
  }
  const cites = facts.map((f) => `[${f.cite}]`).join(" ");
  if (!r.reason.includes(cites)) r.reason = `${r.reason} ${cites}`.trim().slice(0, 400);
  return { ruling: r, notes };
}

/** Range on the map for the effects' token targets (caster token → target token). Returns a problem or null. */
export function spellRangeProblem(db: Db, campaignId: string, characterId: string | null, f: SpellFacts, ruling: Ruling): string | null {
  if (!characterId || f.rangeFt == null) return null;
  const map = getActiveMap(db, campaignId);
  const me = map?.tokens.find((t) => t.characterId === characterId);
  if (!map || !me) return null;
  const ch = getCharacter(db, characterId);
  const ignoreRange = Boolean((ch?.sheet as any)?.dmIgnoreRange);
  const ignoreLos = Boolean((ch?.sheet as any)?.dmIgnoreLos);
  const names = new Set<string>();
  for (const b of BRANCHES) for (const e of ruling.effects[b] as any[]) for (const t of [e.target, e.at]) if (t?.token && !t.self) names.add(String(t.token).toLowerCase());
  for (const n of names) {
    const tgt = map.tokens.find((t) => t.name.toLowerCase() === n);
    if (!tgt || tgt.id === me.id) continue;
    const d = gridDistanceFt(me, tgt);
    if (f.selfOnly && f.rangeFt === 0 && !ignoreRange) return `${f.name} has a range of Self — it can't reach ${tgt.name}.`;
    if (!ignoreRange && d > f.rangeFt) return `${tgt.name} is ${d} ft away — beyond ${f.name}'s range (${f.range}).`;
    const los = hasLineOfSight3d(map, { x: me.x, y: me.y, z: me.elevationFt ?? 0 }, { x: tgt.x, y: tgt.y, z: tgt.elevationFt ?? 0 });
    if (!ignoreLos && !los) return `${tgt.name} is out of sight — no line of sight for ${f.name}.`;
  }
  return null;
}
