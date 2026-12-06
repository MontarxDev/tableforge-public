/**
 * Rulebook text → structured catalog entities + searchable rules sections.
 * Heuristic and format-agnostic: it reads the stat lines every D&D book prints the same way
 * ("Level 3 Evocation (Wizard)", "Wondrous Item, Rare (Requires Attunement)", "Armor Class 15", …),
 * so the same parser works for Markdown, HTML, PDF text and OCR output.
 */
import { toSlug, type EntityType } from "@tableforge/shared";
import type { RuleChunk } from "../rules/rules-index.js";
import type { Block } from "./extract.js";

export type Edition = "2014" | "2024";
export type BookEntity = { entityType: EntityType; slug: string; name: string; data: Record<string, unknown>; textMarkdown: string; aliases?: string[] };
export type ParsedBook = { entities: BookEntity[]; rules: RuleChunk[]; counts: Record<string, number>; warnings: string[] };
export type BookMeta = { bookId: string; title: string; edition: Edition };

type Section = { title: string; level: number; path: string[]; lines: string[]; children: Section[]; parent: Section | null; used?: string };

export const CLASS_NAMES = ["artificer", "barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"];
const SCHOOLS = "abjuration|conjuration|divination|enchantment|evocation|illusion|necromancy|transmutation";
const ABIL: Record<string, string> = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha", str: "str", dex: "dex", con: "con", int: "int", wis: "wis", cha: "cha" };
const DAMAGE = "acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder";
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

// ── Section tree ────────────────────────────────────────────────────────────

export function buildSections(blocks: Block[], bookTitle: string): Section {
  const root: Section = { title: bookTitle, level: 0, path: [], lines: [], children: [], parent: null };
  const stack: Section[] = [root];
  for (const b of blocks) {
    if (b.kind === "h") {
      while (stack.length > 1 && stack[stack.length - 1].level >= b.level) stack.pop();
      const parent = stack[stack.length - 1];
      const sec: Section = { title: b.text.slice(0, 120), level: b.level, path: [...parent.path, ...(parent === root ? [] : [parent.title])], lines: [], children: [], parent };
      parent.children.push(sec);
      stack.push(sec);
    } else {
      const top = stack[stack.length - 1];
      top.lines.push(b.kind === "row" ? b.cells.join(" | ") : b.text);
    }
  }
  return root;
}

function* walk(s: Section): Generator<Section> {
  yield s;
  for (const c of s.children) yield* walk(c);
}

function descendants(s: Section, maxDepth = 9): Section[] {
  const out: Section[] = [];
  const go = (x: Section, d: number) => {
    if (d > maxDepth) return;
    for (const c of x.children) {
      out.push(c);
      go(c, d + 1);
    }
  };
  go(s, 1);
  return out;
}

/** Own lines plus every descendant (child titles included), as plain lines. */
function deepLines(s: Section, maxDepth = 9): string[] {
  const out = [...s.lines];
  for (const d of descendants(s, maxDepth)) out.push(d.title, ...d.lines);
  return out;
}

function markUsed(s: Section, tag: string) {
  for (const x of walk(s)) x.used ??= tag;
}

/** Split a PDF/Markdown table row or a two-column "Label    Value" line. */
function cellsOf(line: string): string[] {
  const t = line.trim();
  if (t.includes("|")) return t.split("|").map((c) => c.trim()).filter(Boolean);
  if (/\s{2,}/.test(t)) return t.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
  return [t];
}

/** Labels a BeyondPrinting-style property row may pack onto one line after PDF tools collapse spaces. */
const GRID_LABELS = ["Casting Time", "Range", "Components", "Duration", "Hit Dice", "Hit Point Die", "Primary Ability", "Saving Throw Proficiencies", "Saving Throws", "Skill Proficiencies", "Creature Type", "Size", "Speed"];

function labelsIn(line: string): string[] | null {
  const labels = [...GRID_LABELS].sort((a, b) => b.length - a.length);
  const found: string[] = [];
  let rest = line.trim();
  while (rest) {
    const hit = labels.find((l) => rest.toLowerCase().startsWith(l.toLowerCase()) && (rest.length === l.length || /^[\s|]/.test(rest.slice(l.length))));
    if (!hit) return found.length >= 2 ? found : null;
    found.push(hit);
    rest = rest.slice(hit.length).replace(/^[\s|]+/, "");
  }
  return found.length >= 2 ? found : null;
}

function splitGridValues(line: string, labels: string[]): string[] | null {
  if (labels.length !== 2) return null;
  const last = labels[1].toLowerCase();
  if (last === "range") {
    const m = /^(.*?)\s+(\d+\s+(?:feet|foot|miles?)|self|touch|sight|special|unlimited)\s*$/i.exec(line);
    if (m) return [m[1].trim(), m[2].trim()];
  }
  if (last === "duration") {
    const m = /^(.*?)\s+(instantaneous|concentration\b.*|until\b.*|\d+\s+\w+.*|up to\b.*)$/i.exec(line);
    if (m) return [m[1].trim(), m[2].trim()];
  }
  return null;
}

function field(lines: string[], label: string): string | null {
  const bullet = "(?:[-*•]\\s*)?";
  const same = new RegExp(`^${bullet}(?:${label})\\b\\s*(?:[:|.]\\s*|\\s+)(.+)$`, "i");
  const only = new RegExp(`^${bullet}(?:${label})\\s*[:.|]?$`, "i");
  const exact = new RegExp(`^(?:${label})$`, "i");
  const labeled = /^[A-Z][A-Za-z' ]{2,40}:\s/;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const m = same.exec(l);
    if (m) return m[1].replace(/\s*\|\s*$/, "").trim();
    const cells = cellsOf(l);
    if (cells.length >= 2) {
      const idx = cells.findIndex((c) => exact.test(c));
      const next = i + 1 < lines.length ? cellsOf(lines[i + 1]) : [];
      if (idx >= 0 && next.length === cells.length && next[idx] && !exact.test(next[idx])) return next[idx];
    }
    const labs = labelsIn(l);
    if (labs) {
      const idx = labs.findIndex((x) => exact.test(x));
      const vals = i + 1 < lines.length ? splitGridValues(lines[i + 1].trim(), labs) : null;
      if (idx >= 0 && vals?.[idx]) return vals[idx];
    }
    if (only.test(l)) {
      const next = (lines[i + 1] ?? "").trim();
      if (next && !labeled.test(next) && !only.test(next)) return next.replace(/\s*\|\s*$/, "").trim();
    }
  }
  return null;
}

/** True when an imported class has enough of a level-1 row to build a character. */
export function classIsBuildable(data: Record<string, unknown> | null | undefined): boolean {
  if (!data || !data.hitDie) return false;
  const saves = data.savingThrows;
  if (!Array.isArray(saves) || !saves.length) return false;
  const l1 = (data.levels as Array<{ level?: number; features?: unknown[] }> | undefined)?.find((l) => l.level === 1);
  return Array.isArray(l1?.features) && l1.features.length > 0;
}

const CHAPTER = /^(chapter|appendix|part)\b|^\d+[.:]\s/i;
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const cap = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const titleCase = (s: string) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());

function md(name: string, lines: string[], depth = 3): string {
  return cap(`${"#".repeat(depth)} ${name}\n\n${lines.join("\n")}`.trim(), 12000);
}

function abilitiesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(strength|dexterity|constitution|intelligence|wisdom|charisma)\b/gi)) {
    const a = ABIL[m[1].toLowerCase()];
    if (!out.includes(a)) out.push(a);
  }
  return out;
}

function splitList(s: string): string[] {
  return s
    .replace(/\.$/, "")
    .split(/,\s*(?:and|or)?\s*|\s+(?:and|or)\s+/i)
    .map((x) => clean(x.replace(/^(?:and|or)\s+/i, "")))
    .filter((x) => x && x.length < 60);
}

/** "Name. Text" run-in paragraphs (how books print traits, features, and stat-block actions). */
function runIn(line: string): { name: string; text: string } | null {
  const m = /^([A-Z][A-Za-z0-9'’ ()/,+\-–]{1,60}?)\.\s+(.+)$/.exec(line);
  if (!m || m[1].split(" ").length > 8) return null;
  return { name: clean(m[1]), text: m[2] };
}

// ── Spells ──────────────────────────────────────────────────────────────────

const SPELL_2024 = new RegExp(`^level ([1-9]) (${SCHOOLS})(?:\\s*\\(([^)]*)\\))?$`, "i");
const CANTRIP_2024 = new RegExp(`^(${SCHOOLS}) cantrip(?:\\s*\\(([^)]*)\\))?$`, "i");
const SPELL_2014 = new RegExp(`^([1-9])(?:st|nd|rd|th)[- ]level (${SCHOOLS})(?:\\s*\\((ritual)\\))?$`, "i");

function parseSpell(s: Section): BookEntity | null {
  const head = s.lines.slice(0, 8);
  let level = -1;
  let school = "";
  let classes: string[] = [];
  let ritual = false;
  let sub = "";
  for (const l of head) {
    let m = SPELL_2024.exec(l);
    if (m) [level, school, classes, sub] = [Number(m[1]), m[2], splitList(m[3] ?? ""), l];
    else if ((m = CANTRIP_2024.exec(l))) [level, school, classes, sub] = [0, m[1], splitList(m[2] ?? ""), l];
    else if ((m = SPELL_2014.exec(l))) [level, school, ritual, sub] = [Number(m[1]), m[2], Boolean(m[3]), l];
    if (level >= 0) break;
  }
  if (level < 0) return null;
  const lines = [...s.lines, ...descendants(s).flatMap((d) => [d.title, ...d.lines])];
  const castingTime = field(lines.slice(0, 12), "Casting Time");
  if (!castingTime) return null;
  const range = field(lines.slice(0, 12), "Range");
  const comps = field(lines.slice(0, 12), "Components") ?? "";
  const duration = field(lines.slice(0, 12), "Duration") ?? "";
  const lastField = lines.findIndex((l) => /^Duration\s*[:|]/i.test(l));
  const desc = lines.slice(lastField >= 0 ? lastField + 1 : 1);
  const text = desc.join("\n");
  const material = /\bM\s*\(([^)]*)\)/.exec(comps)?.[1] ?? null;
  const components = (comps.replace(/\([^)]*\)/g, "").match(/\b[VSM]\b/g) ?? []).filter((v, i, a) => a.indexOf(v) === i);
  const dmg = new RegExp(`(\\d+d\\d+)(?:\\s*\\+\\s*\\d+)?\\s+(${DAMAGE})\\s+damage`, "i").exec(text);
  const save = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i.exec(text);
  const attack = /\b(melee|ranged) spell attack/i.exec(text);
  const higher = desc.find((l) => /^(At Higher Levels|Using a Higher-Level Spell Slot|Cantrip Upgrade)\b/i.test(l)) ?? null;
  return {
    entityType: "spell",
    slug: toSlug(s.title),
    name: s.title,
    data: {
      level,
      school: school.toLowerCase(),
      classes: classes.map((c) => toSlug(c)).filter((c) => CLASS_NAMES.includes(c) || /^[a-z][a-z-]{2,24}$/.test(c)),
      castingTime,
      ritual: ritual || /\britual\b/i.test(castingTime),
      range,
      components,
      material,
      duration,
      concentration: /^concentration/i.test(duration),
      attackType: attack ? attack[1].toLowerCase() : null,
      damageType: dmg ? dmg[2].toLowerCase() : null,
      damage: dmg ? dmg[1] : null,
      save: save ? { ability: ABIL[save[1].toLowerCase()] } : null,
      higherLevels: higher,
    },
    textMarkdown: md(s.title, [`*${sub}*`, `**Casting Time:** ${castingTime}`, `**Range:** ${range ?? ""}`, `**Components:** ${comps}`, `**Duration:** ${duration}`, "", ...desc]),
  };
}

// ── Magic items ─────────────────────────────────────────────────────────────

const ITEM_RE = /^(weapon|armor|wondrous item|ring|rod|staff|wand|potion|scroll|ammunition|shield)\b([^,]{0,50}),\s*(common|uncommon|rare|very rare|legendary|artifact|rarity varies)\b(.*)$/i;

function parseItem(s: Section): BookEntity | null {
  for (const l of s.lines.slice(0, 6)) {
    const m = ITEM_RE.exec(l);
    if (!m) continue;
    const kind = m[1].toLowerCase();
    const att = /\(requires attunement(?: by ([^)]+))?\)/i.exec(m[4] ?? "");
    const rarity = m[3].toLowerCase() === "rarity varies" ? "varies" : m[3].toLowerCase();
    const body = s.lines.slice(s.lines.indexOf(l) + 1);
    return {
      entityType: "item",
      slug: toSlug(s.title),
      name: s.title,
      data: {
        category: kind === "potion" ? "potion" : "magic-item",
        magic: true,
        itemType: titleCase(clean(`${m[1]}${m[2]}`)),
        rarity,
        attunement: Boolean(att),
        attunementBy: att?.[1] ? clean(att[1]) : null,
      },
      textMarkdown: md(s.title, [`*${l}*`, "", ...body, ...descendants(s).flatMap((d) => [`**${d.title}.**`, ...d.lines])]),
    };
  }
  return null;
}

// ── Monsters ────────────────────────────────────────────────────────────────

const SIZE_TYPE = /^(tiny|small|medium|large|huge|gargantuan)(?: or (?:tiny|small|medium|large|huge|gargantuan))? ([a-z][a-z ]*?)(?:\s*\(([^)]*)\))?,\s*([a-z][a-z -]*)$/i;
const CR_XP: Record<string, number> = { "0": 10, "1/8": 25, "1/4": 50, "1/2": 100, "1": 200, "2": 450, "3": 700, "4": 1100, "5": 1800, "6": 2300, "7": 2900, "8": 3900, "9": 5000, "10": 5900, "11": 7200, "12": 8400, "13": 10000, "14": 11500, "15": 13000, "16": 15000, "17": 18000, "18": 20000, "19": 22000, "20": 25000, "21": 33000, "22": 41000, "23": 50000, "24": 62000, "25": 75000, "26": 90000, "27": 105000, "28": 120000, "29": 135000, "30": 155000 };
const crNum = (cr: string) => (cr.includes("/") ? Number(cr.split("/")[0]) / Number(cr.split("/")[1]) : Number(cr));
const pbFor = (cr: number) => (cr < 5 ? 2 : cr < 9 ? 3 : cr < 13 ? 4 : cr < 17 ? 5 : cr < 21 ? 6 : cr < 25 ? 7 : cr < 29 ? 8 : 9);

function parseAction(name: string, desc: string) {
  const hit = /Attack Roll:\s*([+\-−]\d+)/i.exec(desc) ?? /([+\-−]\d+) to hit/i.exec(desc);
  const damage = [...desc.matchAll(new RegExp(`\\((\\d+d\\d+(?:\\s*[+\\-−]\\s*\\d+)?)\\)\\s+(${DAMAGE})\\s+damage`, "gi"))].map((m) => ({ dice: m[1].replace(/\s+/g, "").replace("−", "-"), type: titleCase(m[2].toLowerCase()) }));
  return { name, desc, ...(hit ? { attackBonus: Number(hit[1].replace("−", "-")) } : {}), ...(damage.length ? { damage } : {}) };
}

function parseMonster(s: Section): BookEntity | null {
  const head = s.lines.slice(0, 3);
  const st = head.map((l) => SIZE_TYPE.exec(l)).find(Boolean);
  if (!st) return null;
  const lines = [...s.lines, ...descendants(s).flatMap((d) => [d.title, ...d.lines])];
  const first = lines.slice(0, 40);
  const acL = first.find((l) => /^(armor class|ac)\b\s*:?\s*\d/i.test(l));
  const hpL = first.find((l) => /^(hit points|hp)\b\s*:?\s*\d/i.test(l));
  if (!acL || !hpL) return null;
  const ac = Number(/(\d+)/.exec(acL)![1]);
  const hpM = /(\d+)\s*(?:\(([^)]+)\))?/.exec(hpL.replace(/^(hit points|hp)\s*:?\s*/i, ""))!;
  const speedL = field(first, "Speed") ?? "";
  const speed: Record<string, string> = {};
  for (const part of speedL.split(",")) {
    const m = /^\s*(walk|fly|swim|climb|burrow)?\s*(\d+ ft\.?)(.*)$/i.exec(part);
    if (m) speed[(m[1] ?? "walk").toLowerCase()] = m[2].endsWith(".") ? m[2] : `${m[2]}.`;
  }
  const joined = first.join("\n");
  const abilities: Record<string, number> = {};
  for (const m of joined.matchAll(/\b(STR|DEX|CON|INT|WIS|CHA)\b[\s|:]*(\d{1,2})\b/gi)) abilities[m[1].toLowerCase()] ??= Number(m[2]);
  if (Object.keys(abilities).length < 6) {
    const at = joined.search(/\bSTR\b/i);
    const vals = [...joined.slice(Math.max(0, at)).matchAll(/\b(\d{1,2})\s*\(\s*[+\-−–]\s*\d+\s*\)/g)].map((m) => Number(m[1]));
    if (vals.length >= 6) ["str", "dex", "con", "int", "wis", "cha"].forEach((k, i) => (abilities[k] = vals[i]));
  }
  const crL = first.map((l) => /^(?:challenge|cr)\s*:?\s*(\d+(?:\/\d+)?)\s*(?:\((?:xp\s*)?([\d,]+))?/i.exec(l)).find(Boolean);
  if (!crL && Object.keys(abilities).length < 6) return null;
  const cr = crL?.[1] ?? "0";
  const crValue = crNum(cr);
  const xp = crL?.[2] ? Number(crL[2].replace(/,/g, "")) : CR_XP[cr] ?? 0;
  const groups: Record<string, Array<{ name: string; desc: string }>> = { traits: [], actions: [], bonusActions: [], reactions: [], legendaryActions: [] };
  let group: string | null = null;
  const crIdx = lines.findIndex((l) => /^(?:challenge|cr)\s*:?\s*\d/i.test(l));
  for (let i = Math.max(crIdx + 1, 0); i < lines.length; i++) {
    const l = lines[i];
    const g = /^(traits|actions|bonus actions|reactions|legendary actions)$/i.exec(l.trim());
    if (g) {
      group = { traits: "traits", actions: "actions", "bonus actions": "bonusActions", reactions: "reactions", "legendary actions": "legendaryActions" }[g[1].toLowerCase()]!;
      continue;
    }
    if (/^(proficiency bonus|languages|senses|skills|saving throws|damage|condition|gear)\b/i.test(l)) continue;
    const r = runIn(l);
    const arr = groups[group ?? "traits"];
    if (r) arr.push({ name: r.name, desc: r.text });
    else if (arr.length) arr[arr.length - 1].desc += ` ${l}`;
  }
  const skills: Record<string, number> = {};
  for (const m of (field(first, "Skills") ?? "").matchAll(/([A-Z][a-z]+(?: [A-Z][a-z]+)?)\s*([+\-−]\d+)/g)) skills[m[1]] = Number(m[2].replace("−", "-"));
  const savingThrows: Record<string, number> = {};
  for (const m of (field(first, "Saving Throws") ?? "").matchAll(/\b(Str|Dex|Con|Int|Wis|Cha)\w*\s*([+\-−]\d+)/gi)) savingThrows[m[1].toLowerCase()] = Number(m[2].replace("−", "-"));
  const sensesL = field(first, "Senses") ?? "";
  const senses: Record<string, string | number> = {};
  for (const m of sensesL.matchAll(/(darkvision|blindsight|tremorsense|truesight)\s+(\d+ ft\.?)/gi)) senses[m[1].toLowerCase()] = m[2];
  const pp = /passive perception\s*(\d+)/i.exec(sensesL);
  if (pp) senses.passive_perception = Number(pp[1]);
  const init = /initiative\s*([+\-−]\d+(?:\s*\(\d+\))?)/i.exec(joined);
  const list = (label: string) => splitList(field(first, label) ?? "").map((x) => x.toLowerCase());
  return {
    entityType: "monster",
    slug: toSlug(s.title),
    name: s.title,
    data: {
      size: titleCase(st[1].toLowerCase()),
      type: st[2].toLowerCase().trim(),
      alignment: st[4].toLowerCase().trim(),
      ac,
      hp: Number(hpM[1]),
      hitDice: /\d+d\d+/.exec(hpM[2] ?? "")?.[0] ?? null,
      hpRoll: hpM[2] ? clean(hpM[2]) : null,
      speed: Object.keys(speed).length ? speed : { walk: "30 ft." },
      abilities: Object.keys(abilities).length >= 6 ? abilities : { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      savingThrows,
      skills,
      senses,
      languages: field(first, "Languages") ?? "—",
      cr,
      crValue,
      xp,
      proficiencyBonus: pbFor(crValue),
      damageVulnerabilities: list("Damage Vulnerabilities|Vulnerabilities"),
      damageResistances: list("Damage Resistances|Resistances"),
      damageImmunities: list("Damage Immunities"),
      conditionImmunities: list("Condition Immunities"),
      traits: groups.traits,
      actions: groups.actions.map((a) => parseAction(a.name, a.desc)),
      bonusActions: groups.bonusActions,
      reactions: groups.reactions,
      legendaryActions: groups.legendaryActions,
      ...(init ? { initiative: init[1] } : {}),
    },
    textMarkdown: md(s.title, lines),
  };
}

// ── Feats ───────────────────────────────────────────────────────────────────

const FEAT_2024 = /^(origin|general|fighting style|epic boon) feat\b(?:\s*\((?:prerequisite:?\s*)?([^)]*)\))?/i;

function parseFeat(s: Section): BookEntity | null {
  if (CHAPTER.test(s.title)) return null;
  if (/^(feats?|origin feats|general feats|fighting style feats|epic boon feats|feat descriptions)$/i.test(s.title)) return null;
  const bodyLines = s.lines.filter((l) => !/^source\s*:/i.test(l));
  const head = bodyLines[0] ?? "";
  const m = FEAT_2024.exec(head);
  let category: string | null = null;
  let prerequisite: string | null = null;
  if (m) {
    category = toSlug(m[1]);
    prerequisite = m[2] ? clean(m[2]) : null;
  } else {
    const inFeats = s.path.some((p) => /\bfeats?\b/i.test(p));
    const pre = bodyLines.map((l) => /^prerequisites?\s*:\s*(.+)$/i.exec(l)).find(Boolean);
    const benefits = /you gain the following benefits/i.test(bodyLines.join(" "));
    const classy = CLASS_NAMES.includes(s.title.toLowerCase()) || LEVEL_FEATURE.test(s.title);
    // Markdown Export often exports a feat as a top-level page (Source + "you gain the following benefits") with no Feats chapter.
    const standalone = Boolean(benefits && !classy && (pre || /^source\s*:/i.test(s.lines[0] ?? "") || s.path.length <= 1));
    if (!(inFeats && bodyLines.length) && !standalone) return null;
    if (s.children.length > 2 && !pre && !standalone) return null;
    prerequisite = pre ? clean(pre[1]) : null;
  }
  const text = deepLines(s).join("\n");
  return {
    entityType: "feat",
    slug: toSlug(s.title),
    name: s.title,
    data: { ...(category ? { category } : {}), prerequisite, repeatable: /\brepeatable\b/i.test(text) },
    textMarkdown: md(s.title, deepLines(s), 2),
  };
}

// ── Backgrounds ─────────────────────────────────────────────────────────────

function parseBackground(s: Section, edition: Edition): BookEntity | null {
  if (/^backgrounds?$/i.test(s.title) || s.title.split(" ").length > 5 || CHAPTER.test(s.title)) return null;
  const lines = deepLines(s, 1);
  const skillsL = field(s.lines, "Skill Proficiencies");
  if (!skillsL) return null;
  if (!lines.some((l) => /^(tool proficienc(?:y|ies)|languages|equipment|feat|ability scores)\s*[:|]/i.test(l))) return null;
  const data: Record<string, unknown> = { skillProficiencies: splitList(skillsL).map((x) => titleCase(x.toLowerCase())) };
  const tool = field(lines, "Tool Proficienc(?:y|ies)");
  const equipment = field(lines, "Equipment");
  if (equipment) data.equipment = [equipment];
  if (edition === "2024") {
    const abil = field(lines, "Ability Scores");
    if (abil) data.abilityScores = abilitiesIn(abil);
    const feat = field(lines, "Feat");
    if (feat) {
      const fm = /^([^(]+?)(?:\s*\(([^)]*)\))?(?:\s*\(see.*)?$/i.exec(feat);
      data.feat = toSlug(fm?.[1] ?? feat);
      if (fm?.[2] && !/^see\b/i.test(fm[2])) data.featNote = fm[2];
    }
    if (tool) data.toolProficiency = [tool];
  } else {
    if (tool) data.toolProficiencies = [tool];
    const lang = field(lines, "Languages");
    if (lang) data.languages = NUM_WORDS[(/^(one|two|three)\b/i.exec(lang)?.[1] ?? "").toLowerCase()] ?? splitList(lang);
    const gp = /(\d+)\s*gp\b/i.exec(equipment ?? "");
    if (gp) data.gold = Number(gp[1]);
    const featureSec = s.children.find((c) => /^feature:/i.test(c.title));
    const featureLine = lines.find((l) => /^feature:\s*/i.test(l));
    if (featureSec) data.feature = { name: clean(featureSec.title.replace(/^feature:\s*/i, "")), text: featureSec.lines.join("\n") };
    else if (featureLine) data.feature = { name: clean(featureLine.replace(/^feature:\s*/i, "")), text: "" };
  }
  return { entityType: "background", slug: toSlug(s.title), name: s.title, data, textMarkdown: md(s.title, lines, 2) };
}

// ── Species / races ─────────────────────────────────────────────────────────

const SPECIES_SKIP_TRAITS = /^(ability score increases?|age|alignment|size|speed|languages?|creature type|subraces?)$/i;

function traitsOf(lines: string[]): Array<{ name: string; text: string }> {
  const out: Array<{ name: string; text: string }> = [];
  for (const l of lines) {
    const r = runIn(l);
    if (r && !SPECIES_SKIP_TRAITS.test(r.name)) out.push(r);
    else if (r) out.push({ name: "", text: "" });
    else if (out.length && out[out.length - 1].name) out[out.length - 1].text += `\n${l}`;
  }
  return out.filter((t) => t.name);
}

function abilityBonusesOf(text: string): Array<{ ability: string; bonus: number }> {
  const out: Array<{ ability: string; bonus: number }> = [];
  const all = /(?:your )?ability scores each increase by (\d)/i.exec(text);
  if (all) return (["str", "dex", "con", "int", "wis", "cha"] as const).map((ability) => ({ ability, bonus: Number(all[1]) }));
  for (const m of text.matchAll(/\b(strength|dexterity|constitution|intelligence|wisdom|charisma) score (?:increases|increase) by (\d)/gi)) out.push({ ability: ABIL[m[1].toLowerCase()], bonus: Number(m[2]) });
  const pair = /\b(strength|dexterity|constitution|intelligence|wisdom|charisma) and (strength|dexterity|constitution|intelligence|wisdom|charisma) scores (?:each )?increase by (\d)/i.exec(text);
  if (pair) out.push({ ability: ABIL[pair[1].toLowerCase()], bonus: Number(pair[3]) }, { ability: ABIL[pair[2].toLowerCase()], bonus: Number(pair[3]) });
  return out;
}

function speciesMarkers(lines: string[]) {
  const has = (re: RegExp) => lines.some((l) => re.test(l));
  return {
    y2024: has(/^creature type\s*[:.]/i) && has(/^size\s*[:.]/i) && has(/^speed\s*[:.]/i),
    y2014: has(/^ability score increase\.\s/i) && has(/^speed\.\s/i) && (has(/^size\.\s/i) || has(/^age\.\s/i)),
  };
}

const COMPACT_SPECIES = /^(humanoid|fey|dragon|elemental|construct|fiend|undead|celestial|giant|monstrosity|plant|beast|ooze|aberration)\b[^,]*,\s*(.+?),\s*speed\s+(\d+)\s*(?:ft\.?|feet)\.?$/i;

function compactSpecies(lines: string[]) {
  for (const l of lines.slice(0, 6)) {
    const m = COMPACT_SPECIES.exec(l.replace(/^\(|\)$/g, ""));
    if (m) return { creatureType: titleCase(m[1].toLowerCase()), sizeLine: m[2], speed: Number(m[3]) };
  }
  return null;
}

function parseSpecies(s: Section, edition: Edition): BookEntity | null {
  if (CHAPTER.test(s.title)) return null;
  if (/^(races?|species|racial traits|species traits|subraces?|origins?)$/i.test(s.title) || s.title.split(" ").length > 4 || /\b(document|sourcebook|compendium|handbook)$/i.test(s.title)) return null;
  // The trait block may sit in "<Name> Traits" right under the species heading.
  const traitKids = s.children.filter((c) => /\btraits$/i.test(c.title));
  const holder = [s, ...traitKids].find((x) => {
    const mk = speciesMarkers(x.lines);
    return mk.y2024 || mk.y2014;
  });
  // Only this section and its "Traits" child — never a later sibling like Human under a book title.
  const compact = compactSpecies(s.lines) ?? compactSpecies(traitKids.flatMap((c) => c.lines));
  if (!holder && !compact) return null;
  const tm = holder ? /^(.+?) traits$/i.exec(holder.title) : null;
  const name = !holder || holder === s ? s.title : tm && toSlug(tm[1]) !== toSlug(s.title) && s.level === 0 ? tm[1] : s.title;
  const lines = holder ? holder.lines : [...s.lines, ...traitKids.flatMap((c) => c.lines)];
  const all = lines.join("\n");
  const sizeL = field(lines, "Size") ?? compact?.sizeLine ?? "";
  const sizes = (sizeL.match(/\b(Tiny|Small|Medium|Large)\b/g) ?? []).filter((v, i, a) => a.indexOf(v) === i);
  const sizeIs = /your size is (small|medium|large)/i.exec(sizeL)?.[1];
  const speed = Number(/(\d+)\s*(?:feet|ft\.?)/i.exec(field(lines, "Speed") ?? "")?.[1] ?? compact?.speed ?? 30);
  const data: Record<string, unknown> = {
    size: sizeIs ? titleCase(sizeIs.toLowerCase()) : sizes.length > 1 ? "Medium" : sizes[0] ?? "Medium",
    speed,
    traits: traitsOf(lines),
    lineages: [] as unknown[],
  };
  if (edition === "2024" || (!holder && compact)) {
    data.creatureType = field(lines, "Creature Type") ?? compact?.creatureType ?? "Humanoid";
    data.sizeOptions = sizes.length > 1 ? sizes : null;
  } else {
    data.term = "race";
    data.abilityBonuses = abilityBonusesOf(field(lines, "Ability Score Increase") ?? "");
    data.abilityBonusOptions = /two (?:different )?(?:other )?ability scores of your choice/i.test(all) ? { choose: 2 } : null;
    const lang = /speak, read, and write ([^.]+)/i.exec(field(lines, "Languages") ?? "");
    if (lang) data.languages = splitList(lang[1]).map((x) => x.replace(/^one extra language.*$/i, "One extra language"));
    const age = field(lines, "Age");
    if (age) data.age = age;
    const al = field(lines, "Alignment");
    if (al) data.alignment = al;
    // Subraces: descendant sections with their own Ability Score Increase.
    const lineages = descendants(s)
      .filter((d) => d !== holder && d.lines.some((l) => /^ability score increase\.\s/i.test(l)))
      .map((d) => ({ slug: toSlug(d.title), name: d.title, abilityBonuses: abilityBonusesOf(field(d.lines, "Ability Score Increase") ?? ""), traits: traitsOf(d.lines) }));
    data.lineages = lineages;
  }
  return { entityType: "species", slug: toSlug(name), name, data, textMarkdown: md(name, deepLines(s), 2) };
}

// ── Classes & subclasses ────────────────────────────────────────────────────

const GROUP_LABELS: Array<[RegExp, string]> = [
  [/primal paths?/i, "barbarian"], [/bard colleges?/i, "bard"], [/divine domains?/i, "cleric"], [/druid circles?|druidic circles?/i, "druid"],
  [/martial archetypes?/i, "fighter"], [/monastic traditions?/i, "monk"], [/sacred oaths?/i, "paladin"], [/ranger (?:archetypes?|conclaves?)/i, "ranger"],
  [/roguish archetypes?/i, "rogue"], [/sorcerous origins?/i, "sorcerer"], [/otherworldly patrons?/i, "warlock"], [/arcane traditions?/i, "wizard"],
  [/artificer specialists?/i, "artificer"],
];
const NAME_PREFIX: Array<[RegExp, string]> = [
  [/^path of\b/i, "barbarian"], [/^college of\b/i, "bard"], [/\bdomain$|^domain of\b/i, "cleric"], [/^circle of\b/i, "druid"],
  [/^oath of\b/i, "paladin"], [/^(way of|warrior of)\b/i, "monk"], [/^school of\b/i, "wizard"], [/\bpatron$|^the (archfey|fiend|great old one|celestial|hexblade|fathomless|genie|undying)$/i, "warlock"],
  [/\b(sorcery|bloodline)$/i, "sorcerer"], [/\bconclave$/i, "ranger"],
];
const LEVEL_FEATURE = /^level (\d{1,2})\s*:\s*(.+)$/i;
// "At 3rd level" / "Beginning at 1st level", but not labels like "Hit Points at 1st Level:".
const LEVEL_PHRASE = /(?:^|\.\s+)(?:starting at|beginning at|at|when you reach|by|upon reaching)\s+(\d{1,2})(?:st|nd|rd|th) level\b|\bwhen you choose this \w+ at\s+(\d{1,2})(?:st|nd|rd|th) level\b/i;
const GENERIC_FEATURE = /^(hit points|proficiencies|equipment|class features|core .+ traits|creating an? .+|becoming an? .+)$/i;

function classOfContext(s: Section): string | null {
  const sub = [s.title, ...s.lines.slice(0, 3)].map((l) => /\(?(\w+) subclass\)?/i.exec(l)?.[1]?.toLowerCase()).find((c) => c && CLASS_NAMES.includes(c));
  if (sub) return sub;
  for (const [re, c] of NAME_PREFIX) if (re.test(s.title)) return c;
  for (const [re, c] of GROUP_LABELS) {
    if (re.test(s.title) || s.lines.slice(0, 3).some((l) => re.test(l))) return c;
  }
  for (const p of [...s.path].reverse()) {
    for (const [re, c] of GROUP_LABELS) if (re.test(p)) return c;
    const named = /^(\w+)(?: subclasses| options)?$/i.exec(p)?.[1]?.toLowerCase();
    if (named && CLASS_NAMES.includes(named)) return named;
    const sub2 = /^(\w+) subclasses?$/i.exec(p)?.[1]?.toLowerCase();
    if (sub2 && CLASS_NAMES.includes(sub2)) return sub2;
  }
  const text = s.lines.join(" ").toLowerCase();
  let best: [string, number] | null = null;
  for (const c of CLASS_NAMES) {
    const n = (text.match(new RegExp(`\\b${c}\\b`, "g")) ?? []).length;
    if (n >= 2 && (!best || n > best[1])) best = [c, n];
  }
  return best?.[0] ?? null;
}

function featuresOf(s: Section): Array<{ level: number; name: string; text: string }> {
  const out: Array<{ level: number; name: string; text: string }> = [];
  for (const c of descendants(s, 2)) {
    const lf = LEVEL_FEATURE.exec(c.title);
    if (lf) {
      out.push({ level: Number(lf[1]), name: clean(lf[2]), text: deepLines(c).join("\n") });
      continue;
    }
    if (c.parent !== s) continue;
    const lp = LEVEL_PHRASE.exec(c.lines.slice(0, 2).join(" "));
    if (lp && !GENERIC_FEATURE.test(c.title)) out.push({ level: Number(lp[1] ?? lp[2]), name: c.title, text: deepLines(c).join("\n") });
  }
  // Run-in "Level 3: Feature." lines when the export flattened headings.
  for (const l of s.lines) {
    const m = /^level (\d{1,2})\s*:\s*([^.]{2,60})\.\s+(.+)$/i.exec(l);
    if (m) out.push({ level: Number(m[1]), name: clean(m[2]), text: m[3] });
  }
  return out.sort((a, b) => a.level - b.level);
}

const SUBCLASS_NAME_STRIP = /^(path of the|path of|college of|circle of the|circle of|oath of the|oath of|way of the|way of|warrior of the|warrior of|school of)\s+|\s+(domain|patron|sorcery|conclave)$|^the\s+/gi;

function parseSubclass(s: Section): BookEntity | null {
  if (CHAPTER.test(s.title)) return null;
  if (s.level === 0 || CLASS_NAMES.includes(s.title.toLowerCase()) || s.title.split(" ").length > 7) return null;
  if (GROUP_LABELS.some(([re]) => re.test(s.title)) || /subclass(es)?$/i.test(s.title)) return null;
  if (/^(class features|core .+ traits|hit points|proficiencies|equipment|.+ class features)$/i.test(s.title)) return null;
  const features = featuresOf(s);
  if (!features.length || features.every((f) => f.level < 2)) return null;
  const cls = classOfContext(s);
  if (!cls) return null;
  const name = clean(s.title.replace(/\s*\((\w+) subclass\)\s*$/i, ""));
  const intro = s.lines.filter((l) => !/subclass$/i.test(l));
  const short = toSlug(name.replace(SUBCLASS_NAME_STRIP, ""));
  const slug = toSlug(name);
  return {
    entityType: "subclass",
    slug,
    name,
    aliases: short && short !== slug ? [short] : undefined,
    data: { class: cls, summary: intro[0] && intro[0].length < 90 ? intro[0] : "", description: intro.slice(intro[0]?.length < 90 ? 1 : 0).join("\n").slice(0, 1500), features },
    textMarkdown: md(`${name} (${titleCase(cls)} subclass)`, deepLines(s), 2),
  };
}

function parseClass(s: Section): BookEntity | null {
  const generic = /^(class features|core .+ traits|hit points|proficiencies|equipment|creating an? .+|becoming an? .+|.+ class features|the .+)$/i;
  if (generic.test(s.title) || CHAPTER.test(s.title) || s.title.split(" ").length > 3 || s.level === 0) return null;
  const lines = deepLines(s, 2);
  const hitRaw = field(lines, "Hit (?:Dice|Point Die|Points? Die)") ?? "";
  const hd = /(?:1)?d(\d{1,2})/i.exec(hitRaw) ?? lines.map((l) => /hit (?:dice|point die)\s*[:|]\s*1?d(\d{1,2})/i.exec(l)).find(Boolean);
  if (!hd) return null;
  const saves = abilitiesIn(field(lines, "Saving Throws?(?: Proficiencies)?") ?? "");
  if (!saves.length) return null;
  const skillL = field(lines, "Skills?(?: Proficiencies)?") ?? "";
  const sk = /choose (one|two|three|four|\d)\b(?: skills)?(?: from)?:?\s*(.+)$/i.exec(skillL);
  const prim = field(lines, "Primary Ability");
  const features = featuresOf(s);
  // Level table rows: "1st | +2 | Rage, Unarmored Defense" / "1 | +2 | Rage, ..."
  const table: Array<{ level: number; name: string; text: string }> = [];
  for (const l of lines) {
    const cells = l.split("|").map((c) => c.trim());
    const lv = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(cells[0] ?? "");
    if (!lv || cells.length < 3) continue;
    const feat = cells.find((c, i) => i >= 2 && /[A-Za-z]{3}/.test(c) && !/^[+\-—–]?\d/.test(c));
    for (const f of splitList(feat ?? "")) if (!/^[—–-]$/.test(f)) table.push({ level: Number(lv[1]), name: f, text: "" });
  }
  for (const t of table) if (!features.some((f) => toSlug(f.name) === toSlug(t.name))) features.push(t);
  features.sort((a, b) => a.level - b.level);
  const byLevel = new Map<number, string[]>();
  for (const f of features) {
    if (f.level < 1 || f.level > 20) continue;
    const row = byLevel.get(f.level) ?? [];
    if (!row.some((n) => toSlug(n) === toSlug(f.name))) row.push(f.name);
    byLevel.set(f.level, row);
  }
  const maxLv = Math.max(0, ...byLevel.keys());
  const levels = [];
  for (let lv = 1; lv <= maxLv; lv++) levels.push({ level: lv, profBonus: 2 + Math.floor((lv - 1) / 4), features: byLevel.get(lv) ?? [] });
  const skillChoices = sk ? { choose: NUM_WORDS[sk[1].toLowerCase()] ?? Number(sk[1]), options: splitList(sk[2]).map((x) => titleCase(x.toLowerCase())) } : null;
  const data: Record<string, unknown> = {
    hitDie: Number(hd[1]),
    primaryAbility: prim ? abilitiesIn(prim) : [],
    savingThrows: saves,
    skillChoices,
    features,
    levels,
    spellcasting: null,
  };
  // Incomplete class pages stay searchable for the DM and anti-cheat, but the builder marks them clearly.
  if (!classIsBuildable(data)) data.partial = true;
  return {
    entityType: "class",
    slug: toSlug(s.title),
    name: s.title,
    data,
    textMarkdown: md(s.title, lines.slice(0, 400), 2),
  };
}

// ── Edition detection ───────────────────────────────────────────────────────

export function detectEdition(text: string): { edition: Edition | null; score2014: number; score2024: number } {
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  const score2024 =
    count(new RegExp(`\\blevel [1-9] (?:${SCHOOLS})\\b`, "gi")) * 2 +
    count(/\b(origin|general|epic boon) feat\b/gi) * 3 +
    count(/\bweapon mastery\b/gi) * 2 +
    count(/^creature type\s*:/gim) * 3 +
    count(/^level \d{1,2}:/gim) * 2 +
    count(/\bhit point die\b/gi) * 2 +
    count(/\battack roll:\s*[+\-−]\d/gi) +
    count(/\bheroic inspiration\b/gi);
  const score2014 =
    count(new RegExp(`\\b[1-9](?:st|nd|rd|th)-level (?:${SCHOOLS})\\b`, "gi")) * 2 +
    count(/\bability score increase\.\s/gi) * 3 +
    count(/\bsubraces?\b/gi) * 2 +
    count(/\bto hit, reach\b/gi) +
    count(/\b(starting|beginning) at \d{1,2}(?:st|nd|rd|th) level\b/gi) * 2 +
    count(/\bhit dice:\s*1d/gi) * 2 +
    count(/^challenge \d/gim);
  if (score2014 === score2024) return { edition: null, score2014, score2024 };
  return { edition: score2024 > score2014 ? "2024" : "2014", score2014, score2024 };
}

// ── Whole book ──────────────────────────────────────────────────────────────

function rulesChunks(root: Section, meta: BookMeta): RuleChunk[] {
  const out: RuleChunk[] = [];
  const ids = new Set<string>();
  for (const s of walk(root)) {
    const text = s.lines.join("\n").trim();
    if (text.replace(/\s/g, "").length < 40) continue;
    const pathTitles = [...s.path, ...(s.level === 0 ? [] : [s.title])];
    const parts: string[] = [];
    let cur = "";
    for (const l of s.lines) {
      if (cur.length + l.length > 2400 && cur) {
        parts.push(cur);
        cur = "";
      }
      cur += (cur ? "\n" : "") + l;
    }
    if (cur) parts.push(cur);
    parts.forEach((p, i) => {
      let id = `${meta.bookId}:${toSlug(pathTitles.join(" ")) || "intro"}${parts.length > 1 ? `-${i + 1}` : ""}`;
      while (ids.has(id)) id += "x";
      ids.add(id);
      out.push({ id, title: s.level === 0 ? meta.title : s.title, section: pathTitles.join(" › ") || meta.title, path: [meta.title, ...pathTitles], text: p, cite: `${meta.title} (${meta.edition}), “${s.level === 0 ? "Introduction" : s.title}”` });
    });
  }
  return out;
}

export function parseBook(blocks: Block[], meta: BookMeta): ParsedBook {
  const root = buildSections(blocks, meta.title);
  const warnings: string[] = [];
  const found = new Map<string, BookEntity>();
  const add = (e: BookEntity | null, s: Section) => {
    if (!e || !e.slug || !/[a-z]/i.test(e.name) || e.name.length > 80) return false;
    const k = `${e.entityType}:${e.slug}`;
    if (!found.has(k)) found.set(k, e);
    markUsed(s, e.entityType);
    return true;
  };
  const sections = [...walk(root)].filter((s) => s.level > 0);
  // Pass 1: stat-block entities identified by their subtitle line.
  for (const s of sections) {
    if (s.used) continue;
    add(parseSpell(s), s) || add(parseItem(s), s) || add(parseMonster(s), s);
  }
  // Pass 2: options (feats, backgrounds, species), then subclasses before the classes that contain them.
  for (const s of sections) if (!s.used) add(parseFeat(s), s) || add(parseBackground(s, meta.edition), s) || add(parseSpecies(s, meta.edition), s);
  for (const s of sections) if (!s.used) add(parseSubclass(s), s);
  for (const s of sections) {
    if (s.used) continue;
    const c = parseClass(s);
    if (c) {
      found.set(`class:${c.slug}`, c);
      s.used = "class";
    }
  }
  // 2014 books list each class's spells separately ("Wizard Spells"): attach classes to spells.
  const spellsByName = new Map([...found.values()].filter((e) => e.entityType === "spell").map((e) => [toSlug(e.name), e]));
  for (const s of sections) {
    const cm = /^(\w+) spells?(?: list)?$/i.exec(s.title);
    const cls = cm?.[1]?.toLowerCase();
    if (!cls || !CLASS_NAMES.includes(cls)) continue;
    for (const l of deepLines(s)) {
      for (const cell of l.split(/\s*[|,]\s*/)) {
        const sp = spellsByName.get(toSlug(cell));
        if (!sp) continue;
        const classes = sp.data.classes as string[];
        if (!classes.includes(cls)) classes.push(cls);
      }
    }
  }
  const entities = [...found.values()].map((e) => ({ ...e, data: { ...e.data, source: meta.title, bookId: meta.bookId, edition: meta.edition, imported: true } }));
  const rules = rulesChunks(root, meta);
  const counts: Record<string, number> = { rule_chunk: rules.length };
  for (const e of entities) counts[e.entityType] = (counts[e.entityType] ?? 0) + 1;
  if (!rules.length && !entities.length) warnings.push("No readable rules text was found in this file.");
  else if (!entities.length) warnings.push("No spells, species, classes, items, or monsters were recognized, but the text was saved so the DM can search it.");
  return { entities, rules, counts, warnings };
}
