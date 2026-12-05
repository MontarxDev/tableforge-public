import { listEntities, type Entity, type EntityType } from "@tableforge/shared";
import type { CatalogRegistry } from "../catalog/loader.js";
import { entityCite } from "../ai/lookup.js";
import type { RuleChunk } from "./rules-index.js";

/**
 * Server-enforced rules grounding. Before every DM turn the app classifies the player's message,
 * looks the relevant SRD text up itself and injects it into the prompt (for every model, local or
 * cloud). After generation, rules claims in the reply (DCs, dice, ranges, durations, action costs)
 * are checked against the retrieved text; unsupported claims trigger one "answer only from these
 * rules" rewrite, then the official text is appended. Explicit rules questions always carry a
 * citation, and when the SRD has nothing the DM says so instead of inventing a rule.
 */

export type RulesSourceKind = "rule" | "condition" | "spell" | "item" | "monster";

export type RulesSource = {
  kind: RulesSourceKind;
  /** Rules chunk id, or the entity slug. */
  key: string;
  title: string;
  cite: string;
  text: string;
  /** Why it was retrieved: a matched term, "question", "tool:cast_spell", "model:lookup_rule"… */
  via: string;
};

export type RulesIntent = {
  /** Anything rules-related worth grounding (a mechanic, condition or spell, or a rules question). */
  relevant: boolean;
  /** An explicit out-of-character rules question: the answer must cite the SRD. */
  explicit: boolean;
  mechanics: string[];
  conditions: string[];
  spells: string[];
  items: string[];
  monsters: string[];
  /** Salient words of a rules question that appear nowhere in this SRD (e.g. "flanking"). */
  unknown: string[];
};

type Mechanic = { key: string; re: RegExp; titles: string[]; query: string; conditions?: string[] };

/** Rules vocabulary players use, mapped to the SRD section titles that define it (both editions). */
export const MECHANICS: Mechanic[] = [
  { key: "grapple", re: /\b(grappl\w*|grab(?:s|bing)?\s+(?:hold of\s+|onto\s+)?(?:him|her|it|them|the\s+\w+)|wrestl\w*|headlock|pin(?:s|ning)?\s+(?:him|her|it|them|the\s+\w+)\s+down)\b/i, titles: ["Grappling"], query: "grappling grapple escape", conditions: ["grappled"] },
  { key: "shove", re: /\b(shov\w*|push(?:es|ing)?\s+(?:him|her|it|them|the\s+\w+)\s+(?:back|away|over|down|prone|off)|knock(?:s|ing)?\s+(?:him|her|it|them|the\s+\w+)\s+(?:prone|down|over))\b/i, titles: ["Shoving a Creature", "Unarmed Strike"], query: "shove push prone", conditions: ["prone"] },
  { key: "opportunity attack", re: /\b(opportunity\s+attacks?|attacks?\s+of\s+opportunity|aoo|provok\w*|leav\w*\s+(?:its|his|her|their|your|the\s+\w+'?s?)\s+reach|run\s+past)\b/i, titles: ["Opportunity Attacks"], query: "opportunity attack leaving reach" },
  { key: "disengage", re: /\bdisengag\w*/i, titles: ["Disengage", "Disengage [Action]"], query: "disengage action" },
  { key: "concentration", re: /\bconcentrat\w*/i, titles: ["Concentration"], query: "concentration damage constitution saving throw" },
  { key: "cover", re: /\b(cover|half\s+cover|three-quarters\s+cover|total\s+cover)\b/i, titles: ["Cover"], query: "cover half three-quarters total" },
  { key: "advantage", re: /\b(advantage|disadvantage)\b/i, titles: ["Advantage", "Advantage and Disadvantage", "Disadvantage"], query: "advantage disadvantage" },
  { key: "death saves", re: /\b(death\s+sav\w*|dying|stabiliz\w*|0\s*hp|zero\s+hit\s+points|0\s+hit\s+points|drop(?:s|ped)?\s+to\s+0|down(?:ed)?\s+at\s+0)\b/i, titles: ["Death Saving Throw", "Death Saving Throws"], query: "death saving throws 0 hit points" },
  { key: "two-weapon fighting", re: /\b(two[- ]weapon|dual[- ]wield\w*|off[- ]hand|second\s+weapon)\b/i, titles: ["Two-Weapon Fighting", "Light"], query: "two-weapon fighting light weapon bonus action extra attack" },
  { key: "dash", re: /\bdash(?:es|ing)?\b/i, titles: ["Dash", "Dash [Action]"], query: "dash action" },
  { key: "dodge", re: /\bdodg\w*/i, titles: ["Dodge", "Dodge [Action]"], query: "dodge action" },
  { key: "help", re: /\b(help\s+action|aid\s+another|help(?:ing)?\s+(?:my|an?)\s+(?:ally|friend|companion))\b/i, titles: ["Help", "Help [Action]"], query: "help action" },
  { key: "hide", re: /\b(hid(?:e|es|ing)|stealth\w*|sneak\w*)\b/i, titles: ["Hide [Action]", "Hide", "Hiding"], query: "hide action stealth" },
  { key: "ready", re: /\b(ready\s+(?:an?\s+|my\s+)?(?:action|attack|spell)|readied)\b/i, titles: ["Ready [Action]", "Ready"], query: "ready action trigger" },
  { key: "initiative", re: /\binitiative\b/i, titles: ["Initiative"], query: "initiative" },
  { key: "surprise", re: /\bsurprised?\b/i, titles: ["Surprise"], query: "surprise initiative" },
  { key: "critical hit", re: /\b(critical\s+hits?|crits?|critical|natural\s+20|nat\s*20)\b/i, titles: ["Critical Hit", "Critical Hits"], query: "critical hit damage dice" },
  { key: "difficult terrain", re: /\bdifficult\s+terrain\b/i, titles: ["Difficult Terrain"], query: "difficult terrain" },
  { key: "jumping", re: /\b(jump\w*|leap\w*)\b/i, titles: ["Jumping", "Long Jump", "High Jump"], query: "long jump high jump" },
  { key: "falling", re: /\b(fall(?:ing)?\s+damage|falls?\s+\d+\s*(?:feet|ft)|falling)\b/i, titles: ["Falling [Hazard]", "Falling"], query: "falling damage" },
  { key: "suffocation", re: /\b(suffocat\w*|hold(?:ing)?\s+(?:my|your|their|his|her)\s+breath|drown\w*)\b/i, titles: ["Suffocation [Hazard]", "Suffocating"], query: "suffocation holding breath" },
  { key: "climbing and swimming", re: /\b(climb\w*|swim\w*)\b/i, titles: ["Climbing", "Swimming", "Climbing, Swimming, and Crawling"], query: "climbing swimming extra movement" },
  { key: "vision and light", re: /\b(darkvision|dim\s+light|darkness|heavily\s+obscured|lightly\s+obscured)\b/i, titles: ["Vision and Light", "Darkvision"], query: "vision light darkvision obscured" },
  { key: "resistance", re: /\b(resistan(?:ce|t)|vulnerab\w*|immunity|immune)\b/i, titles: ["Resistance", "Resistance and Vulnerability", "Vulnerability", "Immunity"], query: "resistance vulnerability damage" },
  { key: "temporary hit points", re: /\btemp(?:orary)?\s+(?:hp|hit\s+points)\b/i, titles: ["Temporary Hit Points"], query: "temporary hit points" },
  { key: "resting", re: /\b(short\s+rest|long\s+rest|hit\s+(?:point\s+)?dice|hit\s+die)\b/i, titles: ["Short Rest", "Long Rest", "Hit Point Dice"], query: "short rest long rest hit point dice" },
  { key: "bonus action", re: /\bbonus\s+actions?\b/i, titles: ["Bonus Action", "Bonus Actions"], query: "bonus action" },
  { key: "reaction", re: /\breactions?\b/i, titles: ["Reaction", "Reactions"], query: "reaction" },
  { key: "actions on your turn", re: /\b(how\s+many\s+(?:actions|attacks)|action\s+economy|extra\s+attack|attack\s+twice|two\s+attacks|on\s+my\s+turn)\b/i, titles: ["Your Turn", "Actions"], query: "your turn action movement" },
  { key: "ritual casting", re: /\britual\w*/i, titles: ["Ritual", "Rituals"], query: "ritual casting" },
  { key: "spell slots", re: /\b(upcast\w*|higher[- ]level\s+(?:slot|spell)|at\s+higher\s+levels?|spell\s+slots?)\b/i, titles: ["Spell Slots"], query: "spell slots casting at higher level" },
  { key: "spell components", re: /\b(somatic|verbal\s+component|material\s+component|components?\b|spellcasting\s+focus)\b/i, titles: ["Components", "Spellcasting Focus"], query: "spell components verbal somatic material" },
  { key: "attunement", re: /\battun\w*/i, titles: ["Attunement"], query: "attunement magic item" },
  { key: "heroic inspiration", re: /\binspiration\b/i, titles: ["Heroic Inspiration", "Inspiration"], query: "heroic inspiration" },
  { key: "unarmed strike", re: /\b(unarmed|punch\w*|kick\w*|headbutt\w*)\b/i, titles: ["Unarmed Strike"], query: "unarmed strike damage" },
  { key: "improvised weapons", re: /\bimprovised\s+weapons?\b/i, titles: ["Improvised Weapons"], query: "improvised weapons" },
  { key: "ranged attacks", re: /\b(long\s+range|ranged\s+attacks?\s+(?:in|at)\s+(?:close|melee)|point[- ]blank|into\s+melee)\b/i, titles: ["Ranged Attacks in Close Combat", "Range"], query: "ranged attacks close combat long range disadvantage" },
  { key: "interacting with objects", re: /\b(object\s+interaction|interact\s+with\s+an?\s+object|draw(?:ing)?\s+(?:my|a)\s+(?:weapon|sword|blade|bow)|stow\w*)\b/i, titles: ["Interacting with Objects", "Interacting with Objects Around You"], query: "interacting with objects free" },
  { key: "passive perception", re: /\bpassive\s+(?:perception|wisdom|checks?|score)\b/i, titles: ["Passive Perception", "Passive Checks"], query: "passive perception" },
  { key: "saving throws", re: /\bsaving\s+throws?\b/i, titles: ["Saving Throw", "Saving Throws"], query: "saving throw" },
  { key: "ability checks", re: /\b(ability\s+checks?|skill\s+checks?|contests?|contested)\b/i, titles: ["Ability Check", "Ability Checks", "Contests"], query: "ability check contest" },
  { key: "spell attacks", re: /\b(spell\s+attacks?|spell\s+save\s+dc)\b/i, titles: ["Spell Attack", "Spell Attack Rolls"], query: "spell attack roll spell save dc" },
];

/** Single-word spell names that are everyday English: only matched when Capitalized or right after "cast". */
const COMMON_SPELL_WORDS = new Set(
  "light shield bless command sleep fly wish guidance sanctuary message alarm knock mending resistance heroism jump identify augury confusion fear slow haste darkness daylight silence sending scrying aid bane blur harm heal grease friends regenerate foresight mirage weird catapult shatter glyph invisibility suggestion telepathy earthquake web contagion imprisonment symbol commune dream seeming maze divination gate tsunami befuddlement antipathy sympathy etherealness reincarnate resurrection teleport banishment awaken darkvision entangle polymorph thaumaturgy prestidigitation fabricate creation sunburst sunbeam"
    .split(" "),
);

const STOP = new Set(
  "a an the and or but if then than that this these those there their they them i me my mine we us our you your yours he him his she her it its is are am was were be been being do does did doing done have has had having can could would should will shall may might must how what when where which who whom why whose about above after again against all also any as at because before between both by during each few for from further here into just like more most much no nor not now of off on once only other out over own same so some such too under until up very with while yeah yes ok okay hey quick question rule rules work works working happen happens mean means want need use using get gets got make makes made take takes say says said tell know think really still even let lets go going thing things way something anything does doesnt dont isnt cant wouldnt guys dm sir please thanks thank long last lasts short ever".split(" "),
);

const RULESY = /\b(rules?|raw|d20|dc|saves?|saving|checks?|damage|ac|armou?r\s+class|hit\s+points|hp|actions?|bonus|reactions?|slots?|cantrips?|range|reach|duration|modifier|proficien\w*|conditions?|speed|rests?|crit\w*|initiative|stack|stacks|dice)\b/i;
const QUESTION_START = /^(?:\(?\s*ooc\s*\)?\s*[:\-–]?\s*|\/\/\s*|rules?\s+question\s*[:\-–]?\s*)?(how|what|whats|what's|when|which|why|can|could|do|does|did|is|are|am|if|would|will|should|may|must|explain|remind)\b/i;
const EXPLICIT_MARKERS = /\b(ooc|rules?\s+(?:for|on|about|say|says|question)|raw|rules[- ]as[- ]written|according\s+to\s+the\s+(?:rules|srd|book)|is\s+it\s+(?:legal|allowed)|am\s+i\s+allowed)\b/i;
/** Question shapes that are rules questions only when they name a mechanic (or a term the SRD lacks). */
const SOFT_MARKERS = /\b(how\s+(?:does|do)\s+.{1,40}\s+work|what\s+happens\s+(?:if|when)|how\s+(?:many|far|long|much))\b/i;
const MONSTER_STAT_WORDS = /\b(ac|armou?r\s+class|hp|hit\s+points|stat(?:s|\s+block)?|cr|challenge|speed|resist\w*|immun\w*|vulnerab\w*|multiattack|how\s+(?:strong|tough|dangerous|fast))\b/i;
const ITEM_STAT_WORDS = /\b(cost|price|weight|weigh|damage|ac|armou?r\s+class|propert\w*|mastery|how\s+much|stats?)\b/i;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normTitle = (s: string) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/\s*\[[^\]]*\]\s*$/, "")
    .replace(/\s*\((?:condition)\)\s*$/, "")
    .replace(/[’']/g, "'")
    .trim();

type NameMatcher = { re: RegExp | null; byLower: Map<string, Entity> };

type CatalogMatcher = {
  conditions: NameMatcher;
  spells: NameMatcher;
  items: NameMatcher;
  monsters: NameMatcher;
  vocab: Set<string>;
  titles: Map<string, RuleChunk[]>;
};

// Keyed by catalog id, but rebuilt whenever the registry swaps in a new index (e.g. imported rulebooks).
const matcherCache = new Map<string, { index: unknown; m: CatalogMatcher }>();

function nameMatcher(entities: Entity[], plural: boolean): NameMatcher {
  const byLower = new Map<string, Entity>();
  for (const e of entities) {
    const k = e.name.toLowerCase().replace(/[’]/g, "'");
    if (k.length < 3 || byLower.has(k)) continue;
    byLower.set(k, e);
  }
  const names = [...byLower.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
  const suffix = plural ? "(?:e?s)?" : "";
  return { byLower, re: names.length ? new RegExp(`(?<![\\w'])(${names.join("|")})${suffix}(?![\\w'])`, "gi") : null };
}

function stem(w: string) {
  return w.length > 5 ? w.slice(0, 5) : w;
}

export function catalogMatcher(registry: CatalogRegistry, catalogId: string): CatalogMatcher {
  const { index } = registry.get(catalogId);
  const hit = matcherCache.get(catalogId);
  if (hit && hit.index === index) return hit.m;
  const rules = registry.rules(catalogId);
  const of = (t: EntityType) => listEntities(index, t).filter((e) => e.catalogId === catalogId);
  const vocab = new Set<string>();
  const add = (txt: string) => {
    for (const w of String(txt ?? "").toLowerCase().match(/[a-z]{3,}/g) ?? []) vocab.add(stem(w));
  };
  for (const c of rules.chunks) add(`${c.section} ${c.text}`);
  for (const e of index.values()) add(`${e.name} ${e.textMarkdown ?? ""}`);
  const titles = new Map<string, RuleChunk[]>();
  for (const c of rules.chunks) {
    const k = normTitle(c.title);
    const arr = titles.get(k) ?? [];
    arr.push(c);
    titles.set(k, arr);
  }
  const m: CatalogMatcher = {
    conditions: nameMatcher(of("condition"), false),
    spells: nameMatcher(of("spell"), false),
    items: nameMatcher(of("item"), true),
    monsters: nameMatcher(of("monster"), true),
    vocab,
    titles,
  };
  matcherCache.set(catalogId, { index, m });
  return m;
}

function matchNames(text: string, nm: NameMatcher, accept: (word: string, index: number, e: Entity) => boolean): string[] {
  if (!nm.re) return [];
  const out: string[] = [];
  nm.re.lastIndex = 0;
  for (let m = nm.re.exec(text); m; m = nm.re.exec(text)) {
    const e = nm.byLower.get(m[1].toLowerCase().replace(/[’]/g, "'"));
    if (e && accept(m[1], m.index, e) && !out.includes(e.slug)) out.push(e.slug);
  }
  return out;
}

const atSentenceStart = (text: string, i: number) => {
  const before = text.slice(0, i).trimEnd();
  return !before || /[.!?:"“(]$/.test(before);
};

/** Cheap, deterministic rules-relevance classifier (no model call). */
export function classifyRulesIntent(text: string, registry?: CatalogRegistry, catalogId?: string): RulesIntent {
  const t = String(text ?? "").trim();
  // In-character speech ("Where was he headed?") is not a rules question: questions, soft markers
  // and unknown words are only read outside quotes. Mechanics/spells still count anywhere.
  const ooc = t.replace(/["“][^"”]*["”]/g, " ").replace(/(^|[\s(])'.+?'(?=[\s.,!?;:)]|$)/g, "$1 ");
  const mechanics = MECHANICS.filter((m) => m.re.test(t)).map((m) => m.key);
  const question = /\?/.test(ooc) || QUESTION_START.test(ooc.trim());
  const explicitMarker = EXPLICIT_MARKERS.test(ooc);
  let conditions: string[] = [];
  let spells: string[] = [];
  let items: string[] = [];
  let monsters: string[] = [];
  let unknown: string[] = [];
  const m = registry && catalogId && registry.has(catalogId) ? catalogMatcher(registry, catalogId) : null;
  if (m) {
    conditions = matchNames(t, m.conditions, () => true);
    spells = matchNames(t, m.spells, (word, i) => {
      if (/\s/.test(word)) return true;
      const lower = word.toLowerCase();
      if (!COMMON_SPELL_WORDS.has(lower)) return true;
      if (/\b(cast(?:s|ing)?|spell)\s+(?:a\s+|the\s+|my\s+)?$/i.test(t.slice(Math.max(0, i - 20), i))) return true;
      return word[0] === word[0].toUpperCase() && word[0] !== word[0].toLowerCase() && !atSentenceStart(t, i);
    });
  }
  const rulesy = RULESY.test(t) || mechanics.length > 0 || conditions.length > 0 || spells.length > 0;
  const asking = question || explicitMarker || SOFT_MARKERS.test(ooc);
  if (m && asking) {
    // Items/monsters only when asked about their numbers ("what's a goblin's AC?", "how much does a potion of healing cost?").
    items = matchNames(t, m.items, (word) => /\s/.test(word) && ITEM_STAT_WORDS.test(t));
    if (MONSTER_STAT_WORDS.test(t)) {
      monsters = matchNames(t, m.monsters, () => true);
      if (!monsters.length) {
        // "goblin" → Goblin Warrior (SRD 5.2.1 has no plain Goblin).
        for (const w of t.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
          if (STOP.has(w) || RULESY.test(w)) continue;
          const base = w.replace(/(?:e?s)$/, "");
          const cr = (e: Entity) => Number(String((e.data as any)?.cr ?? 99).replace(/^1\/(\d)$/, (_x, d) => String(1 / Number(d)))) || 0;
          const found = [...m.monsters.byLower.entries()].filter(([n]) => n === base || n === w || n.startsWith(`${base} `)).map(([, e]) => e).sort((a, b) => cr(a) - cr(b));
          if (found.length) {
            monsters = [found[0].slug];
            break;
          }
        }
      }
    }
    // Salient lowercase words that this SRD never mentions ("flanking") — proper nouns are skipped.
    for (const w of ooc.match(/[A-Za-z][a-z'-]{3,}/g) ?? []) {
      if (w[0] !== w[0].toLowerCase()) continue;
      const lw = w.toLowerCase().replace(/'s$/, "");
      if (STOP.has(lw) || unknown.includes(lw)) continue;
      if (!m.vocab.has(stem(lw.replace(/[^a-z]/g, "")))) unknown.push(lw);
    }
  }
  // Unknown fiction words ("wax", "innkeeper", "squints") alone must NOT make a story question a
  // rules query — that stapled "I couldn't find that in the SRD" onto examining a fence.
  // Only soft "how does X work" / "what happens if" shapes treat unknown terms as rules (flanking).
  const softAsk = SOFT_MARKERS.test(ooc);
  const softRulesAsk = /\b(how\s+(?:does|do)\s+.{1,40}\s+work|what\s+happens\s+(?:if|when))\b/i.test(ooc);
  const explicitAll =
    asking &&
    (explicitMarker ||
      ((question || softAsk) && (rulesy || monsters.length > 0 || items.length > 0)) ||
      (softRulesAsk && unknown.length > 0));
  return {
    relevant: explicitAll || mechanics.length > 0 || conditions.length > 0 || spells.length > 0,
    explicit: explicitAll,
    mechanics,
    conditions,
    spells,
    items,
    monsters,
    unknown,
  };
}

const clip = (s: string, n: number) => {
  const t = String(s ?? "").trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"));
  return `${end > n * 0.6 ? cut.slice(0, end + 1) : cut}…`;
};

function rankChunk(c: RuleChunk): number {
  const top = c.path?.[0] ?? c.section.split(" > ")[0];
  if (top === "Rules Glossary" || top === "Appendix A: Conditions") return 0;
  if (top === "Playing the Game" || top === "Spells") return 1;
  if (top === "Classes" || top === "Equipment" || top === "Feats" || top === "Monsters" || top === "Magic Items") return 3;
  return 2;
}

function ruleSource(c: RuleChunk, via: string, max = 1500): RulesSource {
  return { kind: "rule", key: c.id, title: c.title.replace(/\s*\[[^\]]*\]\s*$/, ""), cite: c.cite, text: clip(c.text, max), via };
}

function entitySource(registry: CatalogRegistry, catalogId: string, kind: RulesSourceKind, e: Entity, via: string): RulesSource {
  const d = (e.data ?? {}) as any;
  let text = String(e.textMarkdown ?? "").replace(/^#+\s.*\n+/, "");
  let max = 1400;
  if (kind === "spell") {
    const head = [
      d.level === 0 ? "Cantrip" : d.level != null ? `Level ${d.level}` : "",
      d.castingTime && `Casting Time: ${d.castingTime}`,
      d.range && `Range: ${d.range}`,
      d.duration && `Duration: ${d.concentration && !/concentration/i.test(d.duration) ? `Concentration, ${d.duration}` : d.duration}`,
    ]
      .filter(Boolean)
      .join(" · ");
    text = `${head}\n${text}`;
    max = 1800;
  } else if (kind === "monster") {
    text = `AC ${d.ac ?? "?"} · HP ${d.hp ?? "?"}${d.hpRoll ? ` (${d.hpRoll})` : ""} · CR ${d.cr ?? "?"}\n${text}`;
    max = 1600;
  } else if (kind === "item") {
    max = 900;
  }
  return { kind, key: e.slug, title: e.name, cite: entityCite(registry, catalogId, e), text: clip(text, max), via };
}

export type Grounding = {
  intent: RulesIntent;
  sources: RulesSource[];
  /** Explicit rules question with no SRD text found. */
  notFound: boolean;
  rulesetLabel: string;
};

const MAX_SOURCES = 6;
const MAX_CHARS = 7000;

function salientTokens(text: string): string[] {
  return (String(text).toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []).map((w) => w.replace(/'s$/, "")).filter((w) => !STOP.has(w));
}

/** Resolve one mechanic to its defining SRD chunk (exact section title first, then BM25). */
export async function mechanicSource(registry: CatalogRegistry, catalogId: string, key: string, via = key): Promise<RulesSource | null> {
  const mech = MECHANICS.find((m) => m.key === key);
  if (!mech) return null;
  const m = catalogMatcher(registry, catalogId);
  const cands: RuleChunk[] = [];
  for (const title of mech.titles) cands.push(...(m.titles.get(normTitle(title)) ?? []));
  cands.sort((a, b) => rankChunk(a) - rankChunk(b) || mech.titles.findIndex((t) => normTitle(t) === normTitle(a.title)) - mech.titles.findIndex((t) => normTitle(t) === normTitle(b.title)));
  let best = cands.find((c) => rankChunk(c) < 3) ?? cands[0];
  if (!best) {
    const hits = await registry.rules(catalogId).search(mech.query, 1);
    best = hits[0];
  }
  return best ? ruleSource(best, via) : null;
}

export function entitySourceBySlug(registry: CatalogRegistry, catalogId: string, kind: RulesSourceKind, slug: string, via: string): RulesSource | null {
  const type: EntityType = kind === "rule" ? "condition" : (kind as EntityType);
  const e = registry.get(catalogId).index.get(`${type}:${slug}`);
  return e ? entitySource(registry, catalogId, kind, e, via) : null;
}

export function rulesetLabel(registry: CatalogRegistry, catalogId: string): string {
  try {
    const mf = registry.get(catalogId).manifest;
    return mf.srd_version ? `SRD ${mf.srd_version}` : mf.rules_name ?? mf.display_name;
  } catch {
    return catalogId;
  }
}

/**
 * Classify + retrieve. `context` (last DM line, table log) is used when an explicit question has no
 * terms of its own ("does that break it?").
 */
export async function groundRules(
  registry: CatalogRegistry,
  catalogId: string,
  playerText: string,
  opts: { context?: string; tableLog?: string } = {},
): Promise<Grounding> {
  const label = rulesetLabel(registry, catalogId);
  const intent = classifyRulesIntent(playerText, registry, catalogId);
  // Spells/conditions cast or applied at the table since the DM last spoke.
  const logIntent = opts.tableLog ? classifyRulesIntent(opts.tableLog, registry, catalogId) : null;
  // Only lean on the previous beat for deictic follow-ups ("does that break it?"), never for a new topic.
  const deictic = /\b(that|this|it|those|them|these)\b/i.test(playerText) && !intent.unknown.length;
  const ctxIntent =
    intent.explicit && deictic && !intent.mechanics.length && !intent.conditions.length && !intent.spells.length && opts.context
      ? classifyRulesIntent(opts.context, registry, catalogId)
      : null;
  const sources: RulesSource[] = [];
  let chars = 0;
  const push = (s: RulesSource | null) => {
    if (!s || sources.length >= MAX_SOURCES) return;
    if (sources.some((x) => x.key === s.key || x.cite === s.cite || (x.kind !== s.kind && normTitle(x.title) === normTitle(s.title)))) return;
    if (chars + s.text.length > MAX_CHARS && sources.length) return;
    sources.push(s);
    chars += s.text.length;
  };
  if (!registry.has(catalogId)) return { intent, sources, notFound: false, rulesetLabel: label };

  const mechs = [...intent.mechanics, ...(ctxIntent?.mechanics ?? [])].slice(0, 3);
  for (const k of mechs) {
    push(await mechanicSource(registry, catalogId, k));
    for (const cond of MECHANICS.find((x) => x.key === k)?.conditions ?? []) {
      if (intent.explicit || intent.conditions.includes(cond)) push(entitySourceBySlug(registry, catalogId, "condition", cond, k));
    }
  }
  for (const c of [...intent.conditions, ...(ctxIntent?.conditions ?? [])].slice(0, 2)) push(entitySourceBySlug(registry, catalogId, "condition", c, "condition"));
  for (const s of [...intent.spells, ...(ctxIntent?.spells ?? []), ...(logIntent?.spells ?? [])].slice(0, 2)) push(entitySourceBySlug(registry, catalogId, "spell", s, "spell"));

  if (intent.explicit) {
    for (const it of intent.items.slice(0, 1)) push(entitySourceBySlug(registry, catalogId, "item", it, "item"));
    for (const mo of intent.monsters.slice(0, 1)) push(entitySourceBySlug(registry, catalogId, "monster", mo, "monster"));
    // Free-text retrieval for the question itself; keep only hits that share a salient word.
    const sal = [...new Set(salientTokens(playerText).map(stem))];
    // Core rules before class/equipment text on free-text questions.
    const hits = (await registry.rules(catalogId).search(playerText, 6)).sort((a, b) => Number(rankChunk(a) >= 3) - Number(rankChunk(b) >= 3));
    const fromTerms = sources.length;
    let added = 0;
    for (const h of hits) {
      if (sources.length >= 4 || added >= 2) break;
      const head = `${h.section}`.toLowerCase();
      const body = `${h.section} ${h.text}`.toLowerCase();
      const shared = sal.filter((w) => body.includes(w)).length;
      const inHead = sal.filter((w) => head.includes(w)).length;
      // With term sources already in hand, only add free-text hits that clearly match the question.
      if (fromTerms ? inHead === 0 || shared < Math.min(2, sal.length) : sal.length && shared === 0) continue;
      if (sources.some((x) => normTitle(x.title) === normTitle(h.title))) continue;
      added++;
      if (intent.unknown.length && !intent.mechanics.length && !intent.spells.length && !intent.conditions.length) continue;
      if (rankChunk(h) >= 3 && sources.length) continue;
      push(ruleSource(h, "question", 1200));
    }
  }
  const notFound = intent.explicit && sources.length === 0;
  return { intent, sources, notFound, rulesetLabel: label };
}

/** The system message the app injects into every DM turn that touches the rules. */
export function groundingPrompt(g: Grounding): string {
  if (!g.sources.length && !g.notFound) return "";
  const lines: string[] = [];
  if (g.sources.length) {
    lines.push(
      `RULES REFERENCE — official ${g.rulesetLabel} text the app retrieved for this turn. It is authoritative: it overrides anything you remember from other editions, books or house rules.`,
    );
    g.sources.forEach((s, i) => lines.push(`[${i + 1}] ${s.cite}\n${s.text}`));
    lines.push(
      "Adjudicate strictly by this text. Never state a DC, range, distance, duration, damage dice, bonus, or action cost unless it is written above or returned by a function. If the text above does not settle a detail, say it is a DM ruling.",
    );
  }
  if (g.intent.explicit && g.sources.length) {
    lines.push(
      `The player asked how a rule works: answer plainly and briefly from the text above (in-world flavor is optional), and end with the citation in square brackets exactly as given, e.g. [${g.sources[0].cite}].`,
    );
  }
  if (g.notFound) {
    const about = g.intent.unknown.length ? ` (the ${g.rulesetLabel} never mentions "${g.intent.unknown.join('", "')}")` : "";
    lines.push(
      `The player asked a rules question, and nothing in the ${g.rulesetLabel} covers it${about}. Say plainly that you couldn't find that in the SRD. Do not present any rule for it as official; you may offer a quick, clearly-labelled DM ruling.`,
    );
  }
  return lines.join("\n\n");
}

/* ----------------------------- validation ----------------------------- */

export type RulesClaim = { kind: "dc" | "dice" | "distance" | "duration" | "action" | "bonus"; text: string; key: string };

const NUM_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", fifteen: "15", twenty: "20", thirty: "30", sixty: "60", hundred: "100",
};

export function normalizeRulesText(s: string): string {
  let t = String(s ?? "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[*_`]/g, "")
    .replace(/\u00a0/g, " ");
  t = t.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|sixty|hundred)\b/g, (w) => NUM_WORDS[w]);
  t = t.replace(/(\d+)\s*-\s*(?:foot|feet|ft\.?)(?![a-z])/g, "$1 feet").replace(/(\d+)\s*(?:foot|ft\.?)(?![a-z])/g, "$1 feet");
  t = t.replace(/(\d+)\s*(minute|hour|round|day|turn)s?\b/g, "$1 $2");
  t = t.replace(/"?(?:save_?dc|savedc|dc)"?\s*[:=]\s*"?(\d+)/g, "dc $1");
  t = t.replace(/\bdc\s+(?:equals|is|of)\s+(\d+)/g, "dc $1 dc").replace(/\bdc\s*(\d+)/g, "dc $1");
  t = t.replace(/"?speed"?\s*[:=]?\s*"?(\d+)/g, "speed $1 $1 feet");
  return t.replace(/\s+/g, " ");
}

const RULES_SENTENCE = /\b(range|reach|speed|within|move|moving|movement|radius|cone|line|cube|sphere|emanation|up\s+to|lasts?|duration|until|for\s+up\s+to|ends?|concentrat\w*|spell|condition|save|saving\s+throw|check|attack|damage|action|turn|round|escape|grappl\w*|prone|cover|rest)\b/i;

/** Pull checkable rules claims (numbers + action costs) out of a DM reply. */
export function extractRulesClaims(reply: string): RulesClaim[] {
  const text = String(reply ?? "").replace(/<\/?npc\b[^>]*>/gi, "").replace(/\[[^\]]*SRD[^\]]*\]/g, "");
  const out: RulesClaim[] = [];
  const seen = new Set<string>();
  const add = (c: RulesClaim) => {
    if (seen.has(c.key)) return;
    seen.add(c.key);
    out.push(c);
  };
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const raw of sentences) {
    const s = normalizeRulesText(raw);
    const rulesy = RULES_SENTENCE.test(s);
    for (const m of s.matchAll(/\bdc (\d{1,2})\b(?!\s*(?:strength|dexterity|constitution|intelligence|wisdom|charisma|\(|check|athletics|acrobatics|stealth|perception|investigation|insight|arcana|history|nature|religion|survival|medicine|persuasion|deception|intimidation|performance|sleight|animal))/g)) {
      add({ kind: "dc", text: `DC ${m[1]}`, key: `dc ${m[1]}` });
    }
    for (const m of s.matchAll(/\b(\d{0,2})d(4|6|8|10|12|100)\b/g)) add({ kind: "dice", text: `${m[1] || "1"}d${m[2]}`, key: `${m[1] || "1"}d${m[2]}` });
    if (rulesy) {
      for (const m of s.matchAll(/\b(\d{1,4}) feet\b/g)) if (m[1] !== "5" && m[1] !== "0") add({ kind: "distance", text: `${m[1]} feet`, key: `${m[1]} feet` });
      for (const m of s.matchAll(/\b(\d{1,3}) (minute|hour|round|day)\b/g)) add({ kind: "duration", text: `${m[1]} ${m[2]}${m[1] === "1" ? "" : "s"}`, key: `${m[1]} ${m[2]}` });
      for (const m of s.matchAll(/([+-]\d{1,2}) (?:bonus )?to (?:your |its |their )?(ac|armor class|dexterity saving throws?|attack rolls?|saving throws?)/g))
        add({ kind: "bonus", text: `${m[1]} to ${m[2]}`, key: `bonus ${m[1].replace("+", "")}` });
    }
    if (/\bbonus action\b/.test(s)) add({ kind: "action", text: "bonus action", key: "bonus action" });
    if (/\bfree action\b/.test(s)) add({ kind: "action", text: "free action", key: "free action" });
    if (/\breaction\b/.test(s) && rulesy) add({ kind: "action", text: "reaction", key: "reaction" });
    if (/\b(?:provokes?|provoking|draws?) (?:an |any )?opportunity attacks?\b|\bopportunity attack\b/.test(s)) add({ kind: "action", text: "opportunity attack", key: "opportunity attack" });
  }
  return out;
}

/** Claims not backed by the retrieved SRD text, function results or the sheet. */
export function unsupportedClaims(claims: RulesClaim[], corpusRaw: string): RulesClaim[] {
  const corpus = normalizeRulesText(corpusRaw);
  const has = (re: RegExp) => re.test(corpus);
  return claims.filter((c) => {
    switch (c.kind) {
      case "dc": {
        const n = c.key.split(" ")[1];
        return !has(new RegExp(`\\bdc ${n}\\b`));
      }
      case "dice": {
        const [n, d] = c.key.split("d");
        const re = n === "1" ? new RegExp(`(?:^|[^\\d])1?d${d}\\b`) : new RegExp(`\\b${n}d${d}\\b`);
        return !has(re);
      }
      case "distance": {
        const n = c.key.split(" ")[0];
        return !has(new RegExp(`\\b${n} feet\\b`)) && !has(new RegExp(`\\bspeed ${n}\\b`));
      }
      case "duration":
        return !has(new RegExp(`\\b${c.key}`));
      case "bonus": {
        const n = c.key.split(" ")[1];
        return !has(new RegExp(`\\+${n}\\b`)) && !has(new RegExp(`\\b${n} bonus\\b`)) && !has(new RegExp(`\\bplus ${n}\\b`));
      }
      case "action":
        if (c.key === "free action") return true;
        return !corpus.includes(c.key);
    }
  });
}

const CITE_RE = /\[[^\]]*\bSRD\b[^\]]*\]/i;
const NOT_FOUND_RE = /\b(couldn'?t|could not|can'?t|cannot|didn'?t|did not|unable to)\s+find\b|\bnot\s+a\s+rule\s+in\s+the\b|\bno\s+matching\s+rule\b|\bnot\s+(?:in|covered\s+(?:by|in)|part\s+of|found\s+in)\s+the\s+(?:srd|rules|system reference)|\bsrd\s+(?:doesn'?t|does\s+not|has\s+no|says\s+nothing)|\bno\s+(?:official\s+)?(?:srd\s+)?rule\s+for\b/i;

export function hasCitation(text: string): boolean {
  return CITE_RE.test(text);
}

/** The single best sentence(s) of official text to append when the reply over-reaches. */
export function officialExcerpt(g: Grounding, claims: RulesClaim[]): { cite: string; text: string } | null {
  if (!g.sources.length) return null;
  let best: { cite: string; text: string; score: number } | null = null;
  for (const s of g.sources) {
    const sents = s.text.replace(/\n+/g, " ").split(/(?<=[.!?])\s+/);
    for (let i = 0; i < sents.length; i++) {
      const sn = normalizeRulesText(sents[i]);
      let score = 0;
      for (const c of claims) {
        const word = c.kind === "dc" ? "dc" : c.kind === "dice" ? "damage" : c.kind === "distance" ? "feet" : c.kind === "duration" ? c.key.split(" ")[1] : c.kind === "bonus" ? "bonus" : c.key;
        if (sn.includes(word)) score += 2;
      }
      if (s === g.sources[0]) score += 0.5;
      if (!best || score > best.score) best = { cite: s.cite, text: [sents[i], sents[i + 1]].filter(Boolean).join(" "), score };
    }
  }
  return best ? { cite: best.cite, text: clip(best.text, 320) } : null;
}

export type FinalizeResult = { text: string; citationAdded: boolean; notFoundLabelled: boolean; excerptAdded: boolean };

/** Deterministic last pass: citations for rules questions, honest "not in the SRD", official text when needed. */
export function finalizeRulesReply(text: string, g: Grounding, stillUnsupported: RulesClaim[]): FinalizeResult {
  let out = String(text ?? "").trim();
  let citationAdded = false;
  let notFoundLabelled = false;
  let excerptAdded = false;
  if (g.notFound && !NOT_FOUND_RE.test(out)) {
    out = `I couldn't find that in the ${g.rulesetLabel}, so this is a DM ruling, not an official rule. ${out}`;
    notFoundLabelled = true;
  }
  if (stillUnsupported.length && g.sources.length) {
    const ex = officialExcerpt(g, stillUnsupported);
    if (ex) {
      out = `${out}\n\nOfficial SRD text [${ex.cite}]: “${ex.text}”`;
      excerptAdded = true;
      citationAdded = true;
    }
  }
  if (g.intent.explicit && g.sources.length && !hasCitation(out)) {
    out = `${out}\n\n[${g.sources[0].cite}]`;
    citationAdded = true;
  }
  return { text: out, citationAdded, notFoundLabelled, excerptAdded };
}

export function recheckPrompt(claims: RulesClaim[], g: Grounding): string {
  return [
    `Rules check: your reply states ${claims.map((c) => `"${c.text}"`).join(", ")}, which is not in the ${g.rulesetLabel} text retrieved for this turn or in any function result.`,
    "Rewrite the whole reply answering only from the RULES REFERENCE above: copy its numbers exactly, and if it doesn't give a number, don't state one (call it a DM ruling instead).",
    "Keep the same scene, tone and npc markup.",
    g.intent.explicit ? "End with the citation in square brackets." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Rules sources the model fetched itself through lookup tools (shown to players alongside the reply). */
export function sourcesFromToolResult(name: string, result: any): RulesSource[] {
  if (!result?.ok || !result.data) return [];
  const d = result.data;
  if (name === "lookup_rule" && Array.isArray(d.results))
    return d.results.slice(0, 2).map((r: any) => ({ kind: "rule" as const, key: String(r.id ?? r.cite), title: String(r.section ?? "").split(" > ").pop() ?? "", cite: r.cite, text: String(r.text ?? ""), via: "model:lookup_rule" }));
  const kind: RulesSourceKind | null =
    name === "lookup_spell" ? "spell" : name === "lookup_monster" ? "monster" : name === "lookup_item" ? "item" : name === "lookup_character_option" && d.cite ? "condition" : null;
  if (!kind || !d.cite) return [];
  return [{ kind, key: String(d.slug ?? d.name), title: String(d.name ?? ""), cite: d.cite, text: clip(String(d.text ?? ""), 1400), via: `model:${name}` }];
}

/** SRD text for mechanics put into play by a tool call this turn (a spell cast, a condition applied, a grapple roll). */
export async function sourceForToolCall(registry: CatalogRegistry, catalogId: string, name: string, args: any, result: any): Promise<RulesSource | null> {
  if (!result?.ok || !registry.has(catalogId)) return null;
  try {
    if (name === "cast_spell" && typeof args?.spell === "string") {
      const m = catalogMatcher(registry, catalogId);
      const e = m.spells.byLower.get(args.spell.toLowerCase()) ?? listEntities(registry.get(catalogId).index, "spell").find((x) => x.slug === args.spell);
      return e ? entitySource(registry, catalogId, "spell", e, "tool:cast_spell") : null;
    }
    if (name === "apply_condition" && typeof args?.slug === "string") return entitySourceBySlug(registry, catalogId, "condition", args.slug, "tool:apply_condition");
    if (name === "roll_dice" && typeof args?.reason === "string") {
      const mech = MECHANICS.find((m) => m.re.test(args.reason) && ["grapple", "shove", "opportunity attack", "concentration", "death saves", "two-weapon fighting", "hide", "falling", "jumping", "suffocation"].includes(m.key));
      return mech ? mechanicSource(registry, catalogId, mech.key, "tool:roll_dice") : null;
    }
  } catch {
    /* best-effort */
  }
  return null;
}
