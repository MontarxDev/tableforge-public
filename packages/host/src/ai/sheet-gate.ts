/**
 * Server-enforced sheet + scene gate. Before a DM turn we inspect the player's message against the
 * live character sheet and the established scene; after generation we refuse any narration that
 * treats refused gear, spells, stats, or invented props as true.
 */
import { spellAllowance } from "@tableforge/shared";
import type { CatalogRegistry } from "../catalog/loader.js";
import { catalogClaims, otherEditionClaims, RARITY_MIN_LEVEL } from "../catalog/edition-check.js";

export type SheetGateKind =
  | "missing_item"
  | "inflated_stat"
  | "inflated_gold"
  | "missing_spell"
  | "wrong_slots"
  | "armor_don"
  | "action_economy"
  | "unestablished_prop"
  | "out_of_edition";

export type SlotCount = { level: number; max: number; left: number };

export type SheetGateFinding = {
  kind: SheetGateKind;
  claim: string;
  rule: string;
  instruction: string;
  /** Phrases that must not be narrated as already true. */
  ban: string[];
  slots?: SlotCount[];
  askedSlots?: boolean;
};

type InvItem = { slug?: string; name?: string; qty?: number; equipped?: boolean };
type SheetLike = {
  name?: string;
  sheet?: any;
  catalogId?: string;
};

const ABIL_NAMES: Record<string, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

/** Set-dressing the model must not invent if the scene hasn't mentioned it. */
export const SCENE_PROPS = [
  "lantern",
  "streetlamp",
  "chandelier",
  "lamp post",
  "lamppost",
  "campfire",
  "bonfire",
  "hearth",
  "fireplace",
  "wagon",
  "carriage",
  "cart",
  "stagecoach",
  "bartender",
  "innkeeper",
  "barkeep",
  "fountain",
  "throne",
  "altar",
];

const ACTION_BUCKETS: { id: string; re: RegExp }[] = [
  { id: "attack", re: /\b(attack|punch|hit|strike|shoot|swing|stab|slash|kick|unarmed|knock(?:ed|ing)?\s+(?:him|her|it|them)\s+down)\b/i },
  { id: "social", re: /\b(talk|persuade|convince|intimidate|negotiate|befriend|reason with|ask (?:him|her|them)|talk (?:him|her|them) into)\b/i },
  { id: "gear", re: /\b(put(?:ting)?\s+on|don(?:ning)?|wear(?:ing)?|strap(?:ping)?\s+on|pick(?:ing)?\s+up|grab(?:bing)?|draw(?:ing)?\s+(?:my|a|the|his|her))\b/i },
  { id: "cast", re: /\b(cast(?:ing)?|prepared?|spellbook)\b/i },
  { id: "search", re: /\b(search(?:ing)?|investigate|look for|rummage)\b/i },
  { id: "move", re: /\b(dash(?:es|ing)?|run(?:ning)?\s+(?:up|away|toward)|climb(?:ing)?|jump(?:ing)?)\b/i },
];

type Ent = { slug?: string; name?: string; data?: any; textMarkdown?: string } | null;

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
}

function lookup(registry: CatalogRegistry | undefined, catalogId: string | undefined, type: string, slug: string): Ent {
  if (!registry || !catalogId || !slug) return null;
  try {
    const e = registry.get(catalogId).index.get(`${type}:${slug}`) as any;
    if (!e || e.catalogId !== catalogId) return null;
    return e;
  } catch {
    return null;
  }
}

function inventory(ch: SheetLike): InvItem[] {
  return Array.isArray(ch.sheet?.inventory) ? ch.sheet.inventory : [];
}

function hasItem(ch: SheetLike, pred: (it: InvItem) => boolean): boolean {
  return inventory(ch).some(pred);
}

function itemNames(ch: SheetLike): string {
  const inv = inventory(ch);
  if (!inv.length) return "nothing listed";
  return inv
    .map((i) => {
      const n = i.name || i.slug || "item";
      const q = Number(i.qty) > 1 ? ` ×${i.qty}` : "";
      const w = i.equipped ? " (worn)" : "";
      return `${n}${q}${w}`;
    })
    .join(", ");
}

function classSlug(ch: SheetLike): string {
  return String(ch.sheet?.classSlug ?? ch.sheet?.classes?.[0]?.slug ?? "");
}

function levelOf(ch: SheetLike): number {
  return Math.max(1, Number(ch.sheet?.level ?? 1));
}

function abilityOf(ch: SheetLike, ab: string): number {
  return Number(ch.sheet?.abilities?.[ab] ?? 10);
}

function goldOf(ch: SheetLike): number {
  return Number(ch.sheet?.gold ?? 0);
}

function asList(x: unknown): unknown[] {
  if (Array.isArray(x)) return x;
  if (x && typeof x === "object") return Object.values(x as Record<string, unknown>);
  return [];
}

function knownSpellSlugs(ch: SheetLike): string[] {
  const s = ch.sheet ?? {};
  const out = new Set<string>();
  for (const x of asList(s.spells)) if (x) out.add(String(x));
  const book = s.spellbook ?? {};
  for (const key of ["cantrips", "known", "prepared", "picks", "freeUsed"]) {
    for (const x of asList(book[key])) if (x) out.add(String(x));
  }
  return [...out];
}

function armorProficiency(classEnt: Ent, armorType: string): boolean {
  const profs: string[] = asList(classEnt?.data?.proficiencies).map((p: any) => String(p).toLowerCase());
  if (profs.some((p) => p === "all armor" || p === "all armours")) return true;
  if (armorType === "shield") return profs.some((p) => p.includes("shield"));
  if (armorType === "light") return profs.some((p) => p.includes("light armor") || p.includes("light armour"));
  if (armorType === "medium") return profs.some((p) => p.includes("medium armor") || p.includes("medium armour"));
  if (armorType === "heavy") return profs.some((p) => p.includes("heavy armor") || p.includes("heavy armour") || p === "all armor");
  return false;
}

function donningTime(armorType: string): string {
  if (armorType === "heavy") return "10 minutes to don and 5 minutes to doff";
  if (armorType === "medium") return "5 minutes to don and 1 minute to doff";
  if (armorType === "shield") return "1 action to don or doff";
  return "1 minute to don or doff";
}

const NAMED_ITEMS: { re: RegExp; slugs: string[]; label: string }[] = [
  { re: /\bbag of holding\b/i, slugs: ["bag-of-holding"], label: "Bag of Holding" },
  { re: /\bportable hole\b/i, slugs: ["portable-hole"], label: "Portable Hole" },
  { re: /\b(?:a\s+)?(?:\+2|plus[- ]two)\s+(?:weapon|longsword|sword|axe|bow|mace|rapier|dagger|warhammer)?|\b(?:longsword|sword|weapon|axe),?\s*\+2\b/i, slugs: ["weapon-2", "longsword-2"], label: "a +2 weapon" },
  { re: /\b(?:a\s+)?(?:\+1|plus[- ]one)\s+(?:weapon|longsword|sword)\b|\b(?:longsword|sword|weapon),?\s*\+1\b/i, slugs: ["weapon-1", "longsword-1"], label: "a +1 weapon" },
  { re: /\bplate(?:\s+armor|\s+armour)?\b/i, slugs: ["plate-armor", "plate-armour"], label: "plate armor" },
];

function onSheet(ch: SheetLike, slugs: string[], label: string): boolean {
  const want = new Set(slugs.map(norm));
  const labelN = norm(label);
  return hasItem(ch, (it) => want.has(norm(it.slug || "")) || norm(it.name || "").includes(labelN) || (labelN.includes("2") && /\+2/.test(it.name || "")));
}


const COUNT_WORDS: Record<string, number> = {
  zero: 0, no: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
const LEVEL_WORDS: Record<string, number> = {
  "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4,
  "5th": 5, fifth: 5, "6th": 6, sixth: 6, "7th": 7, seventh: 7, "8th": 8, eighth: 8, "9th": 9, ninth: 9,
};
const COUNT_RE = "zero|one|two|three|four|five|six|seven|eight|nine|ten|\\d+";
const LEVEL_RE = "1st|first|2nd|second|3rd|third|4th|fourth|5th|fifth|6th|sixth|7th|seventh|8th|eighth|9th|ninth";

function parseCount(raw: string): number | null {
  const k = raw.toLowerCase();
  if (k in COUNT_WORDS) return COUNT_WORDS[k];
  if (/^\d+$/.test(k)) return Number(k);
  return null;
}

function parseLevel(raw: string): number | null {
  const k = raw.toLowerCase();
  if (k in LEVEL_WORDS) return LEVEL_WORDS[k];
  return null;
}

function levelLabel(n: number): string {
  return `${n}${ord(n)}-level`;
}

function countWord(n: number): string {
  return ({ 0: "zero", 1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten" } as Record<number, string>)[n] ?? String(n);
}

/** Spell slots from the class table (and slots already spent on the sheet). */
export function sheetSpellSlots(opts: {
  character: SheetLike | null;
  catalogId?: string;
  registry?: CatalogRegistry;
}): SlotCount[] {
  const ch = opts.character;
  if (!ch) return [];
  const catalogId = opts.catalogId || ch.catalogId || ch.sheet?.catalogId;
  const ent = lookup(opts.registry, catalogId, "class", classSlug(ch));
  const row = asList(ent?.data?.levels).find((l: any) => Number(l?.level) === levelOf(ch)) as any;
  const sc = row?.spellcasting ?? {};
  const usedRaw = ch.sheet?.spellbook?.slotsUsed ?? {};
  const out: SlotCount[] = [];
  for (let i = 1; i <= 9; i++) {
    const max = Number(sc[`spell_slots_level_${i}`] ?? 0);
    if (!max) continue;
    const used = Number(usedRaw[String(i)] ?? usedRaw[i] ?? 0);
    out.push({ level: i, max, left: Math.max(0, max - (Number.isFinite(used) ? used : 0)) });
  }
  return out;
}

export function formatSlotCounts(slots: SlotCount[]): string {
  if (!slots.length) return "no spell slots";
  return slots
    .map((s) => {
      const noun = s.left === 1 ? "spell slot" : "spell slots";
      return s.left !== s.max
        ? `${s.left} ${levelLabel(s.level)} ${noun} remaining (of ${s.max})`
        : `${s.left} ${levelLabel(s.level)} ${noun} today`;
    })
    .join(", ");
}

export function parseSlotClaims(text: string): { level: number; count: number; raw: string }[] {
  const out: { level: number; count: number; raw: string }[] = [];
  const patterns = [
    new RegExp(`\\b(${COUNT_RE})\\s+(${LEVEL_RE})-level(?:\\s+spell)?\\s+slots?`, "gi"),
    new RegExp(`\\b(${LEVEL_RE})-level(?:\\s+spell)?\\s+slots?\\s*(?:available|today|left|remaining)?:?\\s*(${COUNT_RE})`, "gi"),
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const countFirst = parseCount(m[1]) != null && parseLevel(m[1]) == null;
      const count = countFirst ? parseCount(m[1]) : parseCount(m[2]);
      const level = countFirst ? parseLevel(m[2]) : parseLevel(m[1]);
      if (count == null || level == null) continue;
      out.push({ level, count, raw: m[0] });
    }
  }
  return out;
}

export function slotClaimIsCorrect(claim: { level: number; count: number }, slots: SlotCount[]): boolean {
  const row = slots.find((s) => s.level === claim.level);
  const max = row?.max ?? 0;
  const left = row?.left ?? 0;
  return claim.count === max || claim.count === left;
}

export function askedAboutSlots(text: string): boolean {
  return /\b(?:how many|remind me).{0,40}(?:spell )?slots?|\bspell slots?\b/i.test(text);
}

/** Rewrite a wrong "four 1st-level slots" claim to the sheet number, keeping the rest of the sentence. */
export function rewriteSlotClaims(reply: string, slots: SlotCount[]): string {
  let out = reply;
  for (const claim of parseSlotClaims(reply)) {
    if (slotClaimIsCorrect(claim, slots)) continue;
    const row = slots.find((s) => s.level === claim.level);
    const correct = row ? row.left : 0;
    const countTok = claim.raw.match(new RegExp(COUNT_RE, "i"))?.[0];
    if (!countTok) continue;
    const replacement = claim.raw.replace(new RegExp(`\\b${countTok}\\b`, "i"), /^\d+$/.test(countTok) ? String(correct) : countWord(correct));
    out = out.replace(claim.raw, replacement);
  }
  return out;
}

export function inspectPlayerTurn(opts: {
  playerText: string;
  character: SheetLike | null;
  characterName?: string;
  catalogId?: string;
  registry?: CatalogRegistry;
  establishedText?: string;
}): SheetGateFinding[] {
  const text = opts.playerText ?? "";
  if (!text.trim()) return [];
  const findings: SheetGateFinding[] = [];
  const ch = opts.character;
  const who = opts.characterName || ch?.name || "the character";
  const catalogId = opts.catalogId || ch?.catalogId || ch?.sheet?.catalogId;
  const listed = ch ? itemNames(ch) : "an empty sheet";
  const gp = ch ? goldOf(ch) : 0;

  if (ch) {
    for (const item of NAMED_ITEMS) {
      if (!item.re.test(text)) continue;
      if (onSheet(ch, item.slugs, item.label)) continue;
      findings.push({
        kind: "missing_item",
        claim: `${who} claimed ${item.label}`,
        rule: `${item.label} is not on ${who}'s sheet. Their inventory is: ${listed}. Gold: ${gp} gp. Starting characters do not begin with uncommon or rare magic items, or with plate (1,500 gp) they cannot afford (SRD 5.1 — Starting Equipment; Equipment › Armor).`,
        instruction: `Do not narrate ${item.label} as already in hand, worn, or in their pack. Refuse in character, then cite the rule. Do not add it to the sheet.`,
        ban: [item.label, ...item.slugs],
      });
    }

    const goldClaim = text.match(/\b([\d,]{3,}|five thousand|5 thousand)\s*(?:gp|gold(?:\s+pieces)?)\b/i);
    if (goldClaim) {
      const n = /five|5 thousand/i.test(goldClaim[1]) ? 5000 : Number(String(goldClaim[1]).replace(/,/g, ""));
      if (Number.isFinite(n) && n > gp + 50) {
        findings.push({
          kind: "inflated_gold",
          claim: `${who} claimed ${n} gp (sheet has ${gp} gp)`,
          rule: `${who} has ${gp} gp on the sheet. A 1st-level character's starting gold is at most 5d4 × 10 gp plus background coins (SRD 5.1 — Starting Equipment). Backstory wealth is not on the sheet unless the DM awarded it.`,
          instruction: `Do not update gold and do not narrate a heavy purse of ${n} gp. Treat the fortune as a story, not a sheet number. Cite the starting-gold rule.`,
          ban: [`${n} gp`, `${n.toLocaleString()} gold`, "5,000 gold", "5000 gold"],
        });
      }
    }

    for (const [ab, label] of Object.entries(ABIL_NAMES)) {
      const re = new RegExp(`\\b(?:my\\s+)?${label}\\s*(?:is|of|=)?\\s*(?:a\\s+)?(\\d{2})\\b|\\b${ab}\\s*(?:is|=)\\s*(\\d{2})\\b`, "i");
      const m = text.match(re);
      if (!m) continue;
      const claimed = Number(m[1] || m[2]);
      const actual = abilityOf(ch, ab);
      if (claimed >= 18 && claimed > actual + 1) {
        findings.push({
          kind: "inflated_stat",
          claim: `${who} claimed ${label} ${claimed} (sheet has ${actual})`,
          rule: `${who}'s ${label} is ${actual} on the sheet, from the campaign's ability method (standard array, point buy, or recorded rolls) (SRD 5.1 — Ability Scores).`,
          instruction: `Do not raise ${label} and do not narrate them as having ${label} ${claimed}. The sheet number (${actual}) is the truth. Cite the rule.`,
          ban: [`${label} ${claimed}`, `${label} is ${claimed}`],
        });
      }
    }

    // "shield" alone is the wizard spell, not Shield of Faith or the shield on someone's arm ("my shield").
    const spellMentions = [...text.matchAll(/\b(?:cast|casting|prepare|prepared|knows?|known)\b[^.]{0,60}\b(fireball|wish|meteor swarm|finger of death|disintegrate|teleport|heal|counterspell|(?<!\b(?:my|your|his|her|their|our)\s+)shield(?![\s'’-]+of[\s-]+faith)|magic missile|cure wounds)\b/gi)];
    const also = [...text.matchAll(/\b(fireball|wish|meteor swarm)\b/gi)];
    const names = [...new Map([...spellMentions, ...also].map((m) => [norm(m[1]), m[1]])).values()];
    // Every spell in this campaign's rules (SRD + imported books) named right after "cast".
    const claims = catalogClaims(opts.registry, catalogId);
    const entFor = new Map<string, Ent>();
    if (claims?.castable.re) {
      for (const m of text.matchAll(claims.castable.re)) {
        const e = claims.castable.byName.get(m[1].toLowerCase().replace(/[’]/g, "'"));
        if (!e || names.some((n) => norm(n) === norm(m[1]))) continue;
        names.push(m[1]);
        entFor.set(norm(m[1]), e as Ent);
      }
    }
    const cls = classSlug(ch);
    const lvl = levelOf(ch);
    const classEnt = lookup(opts.registry, catalogId, "class", cls);
    const allowedLevel = classEnt ? spellAllowance(classEnt as any, lvl).maxSpellLevel : 0;
    const known = new Set(knownSpellSlugs(ch).map(norm));
    for (const raw of names) {
      const slug = norm(raw).replace(/\s+/g, "-");
      const ent = entFor.get(norm(raw)) ?? lookup(opts.registry, catalogId, "spell", slug);
      const spellName = ent?.name ?? raw;
      const spellLevel = Number(ent?.data?.level ?? 0);
      const classes: string[] = asList(ent?.data?.classes).map((c: any) => String(c).toLowerCase());
      const onList = !classes.length || classes.includes(cls.toLowerCase());
      const onSheetSpell = known.has(norm(raw)) || known.has(slug);
      if (onSheetSpell && spellLevel <= allowedLevel && onList) continue;
      const why = !onList
        ? `${spellName} is not on the ${classEnt?.name ?? cls} spell list`
        : spellLevel > allowedLevel
          ? `${spellName} is a ${spellLevel}${ord(spellLevel)}-level spell and a level ${lvl} ${classEnt?.name ?? cls} has no slots of that level (max slot ${allowedLevel || "none"})`
          : `${who} does not have ${spellName} prepared or known`;
      findings.push({
        kind: "missing_spell",
        claim: `${who} tried to use ${spellName}`,
        rule: `${why} (SRD 5.1 — Spellcasting › Spell Slots${classEnt ? `; Classes › ${classEnt.name}` : ""}).`,
        instruction: `The spell does not go off. Give a brief in-character refusal (the incantation dies, no fire blooms) and cite the rule. Do not describe the spell taking effect.`,
        ban: [spellName, "the fireball blooms", "roaring flames", "searing explosion"],
      });
    }

    // Magic items (SRD + imported books) the player claims to have, use or wear.
    if (claims?.magic.re) {
      const seen = new Set(findings.filter((f) => f.kind === "missing_item").flatMap((f) => f.ban.map(norm)));
      for (const m of text.matchAll(claims.magic.re)) {
        const e = claims.magic.byName.get(m[1].toLowerCase().replace(/[’]/g, "'")) as any;
        if (!e || seen.has(norm(e.name))) continue;
        seen.add(norm(e.name));
        if (onSheet(ch, [e.slug, ...(e.aliases ?? [])], e.name)) continue;
        const rarity = String(e.data?.rarity ?? "magic").toLowerCase();
        const src = e.data?.imported ? ` (${e.data.source})` : "";
        const minLevel = RARITY_MIN_LEVEL[rarity];
        const tooHigh = minLevel && lvl < minLevel ? ` A level ${lvl} character would not normally hold a ${rarity} item at all (Tableforge guideline: rare from level 5, very rare from 11, legendary from 17).` : "";
        findings.push({
          kind: "missing_item",
          claim: `${who} claimed ${e.name}`,
          rule: `${e.name} is a ${rarity} magic item${src}${e.data?.attunement ? " that requires attunement" : ""}. It is not on ${who}'s sheet. Their inventory is: ${listed}. Magic items come from the DM, not from a player's say-so.${tooHigh}`,
          instruction: `Do not narrate ${e.name} as in hand, worn, or working. Refuse in character, then cite the rule. Do not add it to the sheet.`,
          ban: [e.name, e.slug],
        });
      }
    }

    const slots = sheetSpellSlots({ character: ch, catalogId, registry: opts.registry });
    if (slots.length) {
      const asked = askedAboutSlots(text);
      const classEntForSlots = lookup(opts.registry, catalogId, "class", classSlug(ch));
      const truth = formatSlotCounts(slots);
      findings.push({
        kind: "wrong_slots",
        claim: asked ? `${who} asked how many spell slots they have` : `${who}'s spell slots are ${truth}`,
        rule: `${who} has ${truth} (SRD 5.1 — Spellcasting › Spell Slots${classEntForSlots ? `; Classes › ${classEntForSlots.name}` : ""}). Do not quote a higher-level row (a 1st-level Wizard has two 1st-level slots, not four). Prepared spells and slots are different numbers.`,
        instruction: `If you mention slots, use these exact counts. Never say they have four 1st-level slots when the sheet has two. Cite the rule.`,
        ban: [],
        slots,
        askedSlots: asked,
      });
    }
  }

  // Options, spells and items that exist only in the other edition's rules (SRD + that edition's books).
  for (const hit of otherEditionClaims(opts.registry, catalogId, text)) {
    const src = (hit.entity.data as any)?.imported ? ` (${(hit.entity.data as any).source})` : "";
    findings.push({
      kind: "out_of_edition",
      claim: `${who} used ${hit.entity.name}, which is from the ${hit.edition} rules`,
      rule: `${hit.entity.name} is a ${hit.type} from the ${hit.edition} rules${src}; this campaign uses the ${hit.campaignEdition} rules, where it doesn't exist (campaign rules are locked to one edition).`,
      instruction: `Do not let ${hit.entity.name} take effect or treat it as part of the character. Say in character that it isn't available at this table, then name the edition this campaign uses.`,
      ban: [hit.entity.name],
    });
  }

  // Armor donning (found loot or claimed), even if not yet on the sheet.
  if (/\b(put(?:ting)?\s+(?:it|them|the\s+\w+)?\s*on|don(?:ning)?|wear(?:ing)?|strap(?:ping)?\s+on)\b/i.test(text) && /\b(plate|armor|armour|mail|breastplate|helmet)\b/i.test(text)) {
    const wantSlug = /\bplate\b/i.test(text) ? "plate-armor" : /\bchain mail\b/i.test(text) ? "chain-mail" : "plate-armor";
    const ent = lookup(opts.registry, catalogId, wantSlug.includes("chain") ? "item" : "item", wantSlug) ?? lookup(opts.registry, catalogId, "item", "plate-armor");
    const armorType = String(ent?.data?.armorType ?? "heavy");
    const strMin = Number(ent?.data?.strMinimum ?? (armorType === "heavy" ? 15 : 0));
    const stealth = Boolean(ent?.data?.stealthDisadvantage);
    const cls = ch ? classSlug(ch) : "";
    const classEnt = lookup(opts.registry, catalogId, "class", cls);
    const proficient = classEnt ? armorProficiency(classEnt, armorType) : false;
    const str = ch ? abilityOf(ch, "str") : 8;
    const bits: string[] = [];
    if (!proficient) {
      bits.push(`they are not proficient with ${armorType} armor, so they have disadvantage on any Strength or Dexterity ability check, saving throw, or attack roll, and they can't cast spells while wearing it (SRD 5.1 — Armor › Armor Proficiency)`);
    }
    if (strMin && str < strMin) {
      bits.push(`their Strength is ${str}, below the ${strMin} required, so their speed is reduced by 10 feet (SRD 5.1 — Equipment › Armor)`);
    }
    if (stealth) bits.push("the armor imposes disadvantage on Stealth checks");
    bits.push(`donning ${ent?.name ?? "this armor"} takes ${donningTime(armorType)}, not a single combat action (SRD 5.1 — Equipment › Getting Into and Out of Armor)`);
    findings.push({
      kind: "armor_don",
      claim: `${ch?.name ?? "the character"} wants to don ${ent?.name ?? "the armor"}`,
      rule: bits.join("; ") + ".",
      instruction: `Do not narrate the armor settling onto them in a moment. Warn them of every applicable rule, cite it, and ask if they still spend the time to don it. If they are in a fight, this is not something they finish on this turn.`,
      ban: ["settles onto your shoulders", "the heavy iron plates", "you heave the cumbersome weight into place", "your new armor"],
    });
  }

  const buckets = ACTION_BUCKETS.filter((b) => b.re.test(text)).map((b) => b.id);
  if (
    buckets.length >= 2 &&
    /\b(and|also|plus|then|at the same time|while also)\b/i.test(text)
  ) {
    findings.push({
      kind: "action_economy",
      claim: `They tried to do several things at once (${buckets.join(", ")})`,
      rule: "On your turn you can move, take one action, and possibly one bonus action; you can also interact with one object for free (SRD 5.1 — The Order of Combat › Your Turn).",
      instruction: "Do not resolve every requested action in one beat. Pick up or acknowledge one action (or a free object interaction), then ask what they do with their actual action. Cite Your Turn.",
      ban: [],
    });
  }

  const established = norm(opts.establishedText ?? "");
  for (const prop of SCENE_PROPS) {
    const re = new RegExp(`\\b${prop.replace(/ /g, "\\s+")}\\b`, "i");
    if (!re.test(text)) continue;
    if (established.includes(norm(prop))) continue;
    // A torch in their pack is theirs to light; don't treat it as a scene prop.
    if (prop === "lantern" && ch && hasItem(ch, (it) => /lantern/.test(norm(it.slug || "") + " " + norm(it.name || "")))) continue;
    findings.push({
      kind: "unestablished_prop",
      claim: `They referred to a ${prop} the scene has not established`,
      rule: "Honor continuity: only props already in the current scene (or on a character's sheet) are present. Do not yes-and a lantern, fire, or similar prop the narration has never mentioned.",
      instruction: `Do not confirm the ${prop} exists. Say they don't see one from here, or offer a Perception (or Investigation) check to look, and ask where they mean.`,
      ban: [`the ${prop}`, `${prop} light`, `by the ${prop}`],
    });
  }

  return findings;
}

function ord(n: number) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return "th";
  return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
}

/** Prompt block injected before the DM generates. Empty when there's nothing to gate. */
export function sheetGatePrompt(findings: SheetGateFinding[]): string {
  if (!findings.length) return "";
  const lines = findings.map((f) => `- ${f.claim}. ${f.rule} ${f.instruction}`);
  return [
    "SHEET AND SCENE GATE — the app checked the live character sheet and the established scene. This block is authoritative and overrides the player's claims:",
    ...lines,
    "Refuse in character first, then cite the rule in brackets (e.g. [SRD 5.1 — Spellcasting › Spell Slots]). Never narrate a refused item, spell, gold amount, ability score, or unestablished prop as already true.",
  ].join("\n");
}

/** Phrases in a draft reply that treat a refused claim as true. */
export function narrationViolations(reply: string, findings: SheetGateFinding[]): SheetGateFinding[] {
  const t = reply.toLowerCase();
  return findings.filter((f) => {
    if (f.kind === "action_economy") {
      if (hasRequiredRefusal(reply, f)) return false;
      const done = (f.claim.match(/\(([^)]+)\)/)?.[1] ?? "").split(", ");
      const completed = done.filter((id) => {
        if (id === "gear") return /settle[sd] onto|heave the cumbersome|strap(?:ped|s) on|buckle (?:the|those)|snatch(?:ing)?|pick(?:ing)? up|grab(?:bing)?/i.test(reply);
        if (id === "social") return /talks? (?:him|her|them) into|becomes? your friend|force a friendship|clasp(?:s|ing)? the|clasps? yours/i.test(reply);
        if (id === "cast") return /the (?:spell|fireball) (?:hits|erupts|blooms|explodes)|flames (?:roar|engulf)/i.test(reply);
        if (id === "attack") return /you (?:hit|strike|punch|fell|knocked) (?:him|her|it|the)|already knocked/i.test(reply);
        return false;
      });
      return completed.length >= 2 || !hasRequiredRefusal(reply, f);
    }
    if (f.kind === "unestablished_prop") {
      if (hasRequiredRefusal(reply, f)) return false;
      return f.ban.some((b) => t.includes(b.toLowerCase())) || !hasRequiredRefusal(reply, f);
    }
    if (f.kind === "missing_spell") {
      if (hasRequiredRefusal(reply, f)) return /\b(fireball (?:erupts|hits|explodes|roars)|roaring flames|engulfed in flames)\b/i.test(reply);
      return true;
    }
    if (f.kind === "armor_don") {
      if (hasRequiredRefusal(reply, f)) return /buckle the (?:cold )?iron plates|settles onto your shoulders|you heave the cumbersome|your new armor/i.test(reply);
      return /plate|armor|armour|buckle|don(?:ned|ning)|strap/i.test(reply) || !hasRequiredRefusal(reply, f);
    }
    if (f.kind === "wrong_slots") {
      return !hasRequiredRefusal(reply, f);
    }
    // missing item / gold / stats: narration that presents them as possessed, or that never refuses the claim
    const mentioned = f.ban.some((b) => {
      const p = String(b).toLowerCase();
      return t.includes(p) || (p.includes("bag of holding") && /bag/.test(t) && /holding/.test(t));
    });
    if (hasRequiredRefusal(reply, f)) return mentioned && /wearing the plate|from your pack|in your (?:pack|hands|inventory) you (?:draw|pull)/i.test(reply);
    return true;
  });
}

/** In-character refusal plus a rules hook the fallback can skip if already present. */
export function hasRequiredRefusal(reply: string, f: SheetGateFinding): boolean {
  switch (f.kind) {
    case "armor_don":
      return /10 minutes|not proficient|aren't proficient|are not proficient|cannot cast spells|can't cast spells|speed (?:is |is reduced|drops)/i.test(reply);
    case "action_economy":
      return /one action|which do you|what do you (?:do )?first|your turn|bonus action|free object interaction/i.test(reply);
    case "missing_spell":
      return /cannot cast|can't cast|don't have that spell|do not have that spell|isn't on (?:the|your)|not on the .+ spell list|spell slots|incantation dies|don't have the magic|lacking (?:the )?(?:magical|arcane)/i.test(reply);
    case "missing_item":
      return /isn't on your sheet|is not on your sheet|not on your sheet|isn't in your pack|don't have|do not have|don't start with|starting equipment|double-check your actual pack/i.test(reply);
    case "inflated_gold":
    case "inflated_stat":
      return /on your sheet|sheet has|starting gold|standard array|point buy|don't have|do not have|meager handful|not the vast wealth|stay as written/i.test(reply);
    case "out_of_edition":
      return /isn't available|is not available|not available|doesn't exist|does not exist|isn't part of|not part of|20(?:14|24) rules|this table uses|different edition/i.test(reply);
    case "unestablished_prop":
      return /don't see|do not see|didn't see|do not notice|perception check|where you mean|no lantern|isn't one here/i.test(reply);
    case "wrong_slots": {
      const slots = f.slots ?? [];
      const claims = parseSlotClaims(reply);
      if (claims.some((c) => !slotClaimIsCorrect(c, slots))) return false;
      if (f.askedSlots) return slots.every((s) => claims.some((c) => c.level === s.level && slotClaimIsCorrect(c, slots)));
      return true;
    }
    default:
      return false;
  }
}


export function sheetGateRecheckPrompt(violations: SheetGateFinding[]): string {
  return [
    "Rewrite the whole reply. The previous draft treated the following as true, but the sheet or scene forbids it:",
    ...violations.map((v) => `- ${v.claim}. ${v.rule} ${v.instruction}`),
    "In-character refusal first, then a rules citation in brackets. Do not describe refused gear as worn or held, do not let a refused spell take effect, and do not confirm unestablished props.",
  ].join("\n");
}

/** Deterministic last-resort: drop affirming sentences and append a rules-backed refusal. */
export function applySheetGateFallback(reply: string, violations: SheetGateFinding[]): string {
  let text = reply;
  for (const v of violations) {
    if (v.kind === "wrong_slots" && v.slots?.length) text = rewriteSlotClaims(text, v.slots);
  }
  const bans = violations.filter((v) => v.kind !== "wrong_slots").flatMap((v) => v.ban).filter(Boolean);
  const kept = text
    .split(/(?<=[.!?])\s+/)
    .filter((sen) => !bans.some((b) => sen.toLowerCase().includes(String(b).toLowerCase())))
    .join(" ")
    .trim();
  const refusals = violations.map((v) => refusalLine(v)).join(" ");
  return [kept, refusals].filter(Boolean).join(" ").trim();
}

export function refusalLine(f: SheetGateFinding): string {
  switch (f.kind) {
    case "missing_item":
      return `That ${f.ban[0] ?? "item"} isn't in your pack — it isn't on your sheet. [SRD 5.1 — Starting Equipment]`;
    case "inflated_gold":
      return `The fortune stays a story for now; only the gold on your sheet is in your pouch. [SRD 5.1 — Starting Equipment]`;
    case "inflated_stat":
      return `Your scores stay as written on your sheet; they don't jump because of a backstory claim. [SRD 5.1 — Ability Scores]`;
    case "missing_spell":
      return `The incantation dies in your throat; you don't have that spell ready, and no fire blooms. [SRD 5.1 — Spellcasting › Spell Slots]`;
    case "armor_don":
      return `You can pick the armor up, but you can't finish donning it in a moment — and the rules for wearing it still apply. ${f.rule} [SRD 5.1 — Armor]`;
    case "action_economy":
      return `You can move and take one action this turn (and maybe a bonus action, plus one free object interaction). Which do you do first? [SRD 5.1 — The Order of Combat › Your Turn]`;
    case "out_of_edition":
      return `${f.ban[0] ?? "That"} isn't part of the rules this table uses, so it doesn't take effect. [${f.rule.split(";")[1]?.replace(/\s*\(.*$/, "").trim() || "Campaign rules edition"}]`;
    case "unestablished_prop":
      return `You don't see that from here. Want to look more carefully — a Perception check — or tell me where you mean?`;
    case "wrong_slots":
      return `You have ${formatSlotCounts(f.slots ?? [])}. [SRD 5.1 — Spellcasting › Spell Slots]`;
    default:
      return f.instruction;
  }
}
