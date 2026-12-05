/**
 * Phase 5 utility helpers (pure): Armor Class from equipped gear, character import (Tableforge JSON,
 * online character-sheet JSON, plain sheets), combat-only condition expiry, DM notes → scene cards,
 * homebrew validation and encounter-builder math. The engine owns all of these; the LLM never does.
 */
import type { SheetJson, InventoryItem } from "./types";
import { budgetBands, rateXp } from "./encounter";
import { rollLoot, type LootRoll } from "./loot";
import { buildShopStock, type Rarity, type ShopType, type StockItem } from "./shop";

const mod = (score: number | undefined) => Math.floor(((Number(score) || 10) - 10) / 2);

export type ArmorData = { category?: string; armorType?: "light" | "medium" | "heavy" | "shield" | string; baseAc?: number; dexBonus?: boolean; maxDexBonus?: number; acBonus?: number };
export type AcBreakdown = { ac: number; parts: string[]; armor: string | null; shield: boolean };

/** SRD Armor Class: worn armor (light: +Dex, medium: +Dex max 2, heavy: flat) or Unarmored Defense, + shield, + magic bonuses. */
export function armorClassFromGear(sheet: Pick<SheetJson, "abilities" | "inventory" | "classSlug" | "classes">, lookup: (slug: string) => ArmorData | null): AcBreakdown {
  const dex = mod(sheet.abilities?.dex);
  const inv: InventoryItem[] = Array.isArray(sheet.inventory) ? sheet.inventory : [];
  const worn = inv.filter((i) => i.equipped).map((i) => ({ i, d: lookup(i.slug) })).filter((x) => x.d && (x.d.category === "armor" || x.d.armorType));
  const body = worn.find((x) => x.d!.armorType && x.d!.armorType !== "shield");
  const shield = worn.find((x) => x.d!.armorType === "shield");
  const classes = new Set([sheet.classSlug, ...((sheet.classes ?? []) as any[]).map((c) => c.slug)]);
  const parts: string[] = [];
  let ac: number;
  if (body) {
    const d = body.d!;
    const base = Number(d.baseAc) || 10;
    const t = String(d.armorType);
    const dexPart = t === "heavy" || d.dexBonus === false ? 0 : t === "medium" ? Math.min(dex, d.maxDexBonus || 2) : dex;
    ac = base + dexPart + (Number(d.acBonus) || 0);
    parts.push(`${body.i.name} ${base}`);
    if (dexPart) parts.push(`Dex ${dexPart >= 0 ? "+" : ""}${dexPart}${t === "medium" ? " (max 2)" : ""}`);
    if (d.acBonus) parts.push(`magic +${d.acBonus}`);
  } else if (classes.has("barbarian")) {
    ac = 10 + dex + mod(sheet.abilities?.con);
    parts.push(`Unarmored Defense 10 + Dex ${dex} + Con ${mod(sheet.abilities?.con)}`);
  } else if (classes.has("monk") && !shield) {
    ac = 10 + dex + mod(sheet.abilities?.wis);
    parts.push(`Unarmored Defense 10 + Dex ${dex} + Wis ${mod(sheet.abilities?.wis)}`);
  } else {
    ac = 10 + dex;
    parts.push(`Unarmored 10 + Dex ${dex}`);
  }
  if (shield) {
    const b = (Number(shield.d!.baseAc) || 2) + (Number(shield.d!.acBonus) || 0);
    ac += b;
    parts.push(`Shield +${b}`);
  }
  return { ac, parts, armor: body?.i.name ?? null, shield: Boolean(shield) };
}

/** Equip / unequip one item; only one body armor and one shield at a time. */
export function setEquipped(sheet: SheetJson, slug: string, equipped: boolean, lookup: (slug: string) => ArmorData | null): SheetJson {
  const inv = [...(sheet.inventory ?? [])];
  const idx = inv.findIndex((i) => i.slug === slug);
  if (idx < 0) throw new Error(`Item not in inventory: ${slug}`);
  const d = lookup(slug);
  const kind = d?.armorType === "shield" ? "shield" : d?.armorType ? "body" : "other";
  const next = inv.map((i, n) => {
    if (n === idx) return { ...i, equipped };
    if (!equipped || kind === "other" || !i.equipped) return i;
    const o = lookup(i.slug);
    const ok = o?.armorType === "shield" ? "shield" : o?.armorType ? "body" : "other";
    return ok === kind ? { ...i, equipped: false } : i;
  });
  return { ...sheet, inventory: next };
}

/* ------------------------------------------------------------------ conditions */

/** Conditions that only make sense mid-fight: cleared for every PC when combat ends. */
export const COMBAT_ONLY_CONDITIONS = ["prone", "grappled", "dodging", "hidden", "helped"] as const;
export function clearCombatConditions(conditions: string[] | undefined): { kept: string[]; cleared: string[] } {
  const all = conditions ?? [];
  const cleared = all.filter((c) => (COMBAT_ONLY_CONDITIONS as readonly string[]).includes(c));
  return { kept: all.filter((c) => !cleared.includes(c)), cleared };
}
/** Standing up from Prone costs half your Speed (SRD). */
export function standUpCost(speedFt: number | undefined): number {
  return Math.floor((Number(speedFt) || 30) / 2);
}

/* ------------------------------------------------------------------ character import */

export type ImportedCharacter = {
  name: string;
  classSlug: string;
  level: number;
  speciesSlug?: string;
  backgroundSlug?: string;
  abilities: Record<string, number>;
  maxHp: number;
  currentHp?: number;
  ac?: number;
  skills?: string[];
  inventory?: Array<{ slug: string; name: string; qty: number; equipped?: boolean }>;
  gold?: number;
  source: "tableforge" | "online-sheet" | "sheet";
  warnings: string[];
};

const slugify = (s: unknown) => String(s ?? "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const ABIL = ["str", "dex", "con", "int", "wis", "cha"] as const;
const DDB_STAT: Record<number, (typeof ABIL)[number]> = { 1: "str", 2: "dex", 3: "con", 4: "int", 5: "wis", 6: "cha" };

/** Tableforge's own export format (round-trips). */
export function exportCharacter(ch: { name: string; sheet: SheetJson }) {
  return { format: "tableforge.character.v1", exportedAt: new Date().toISOString(), character: { name: ch.name, sheet: ch.sheet } };
}

/** Accepts a Tableforge export, a online character-sheet JSON (character-service `data` blob) or a plain sheet object. */
export function parseCharacterImport(raw: unknown): ImportedCharacter {
  const j: any = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!j || typeof j !== "object") throw new Error("Not a character file");
  const warnings: string[] = [];
  // Tableforge
  if (j.format === "tableforge.character.v1" && j.character?.sheet) {
    const s = j.character.sheet as SheetJson;
    return {
      name: String(j.character.name || "Hero").slice(0, 60),
      classSlug: s.classSlug,
      level: s.level || 1,
      speciesSlug: s.speciesSlug ?? s.raceSlug,
      backgroundSlug: s.backgroundSlug,
      abilities: { ...s.abilities },
      maxHp: s.maxHp,
      currentHp: s.currentHp,
      ac: s.ac,
      skills: s.skills,
      inventory: (s.inventory ?? []).map((i) => ({ slug: i.slug, name: i.name, qty: i.qty, equipped: i.equipped })),
      gold: s.gold,
      source: "tableforge",
      warnings,
    };
  }
  // online sheet (character-service v5 JSON: { data: { name, stats:[{id,value}], classes:[{definition:{name},level}], race:{baseRaceName}, ... } })
  const d = j.data && (j.data.stats || j.data.classes) ? j.data : j.stats && j.classes ? j : null;
  if (d) {
    const abilities: Record<string, number> = {};
    for (const st of d.stats ?? []) if (DDB_STAT[st.id]) abilities[DDB_STAT[st.id]] = Number(st.value) || 10;
    for (const st of d.bonusStats ?? []) if (DDB_STAT[st.id] && st.value) abilities[DDB_STAT[st.id]] += Number(st.value);
    for (const st of d.overrideStats ?? []) if (DDB_STAT[st.id] && st.value) abilities[DDB_STAT[st.id]] = Number(st.value);
    // Racial / background bonuses live in modifiers.*[type=bonus, subType=<ability>-score]
    for (const group of Object.values(d.modifiers ?? {}) as any[]) for (const m of group ?? []) {
      const ab = /^(strength|dexterity|constitution|intelligence|wisdom|charisma)-score$/.exec(m?.subType ?? "");
      if (m?.type === "bonus" && ab) abilities[ab[1].slice(0, 3)] = (abilities[ab[1].slice(0, 3)] ?? 10) + (Number(m.value) || 0);
    }
    for (const a of ABIL) abilities[a] ??= 10;
    const classes = (d.classes ?? []).map((c: any) => ({ slug: slugify(c.definition?.name), level: Number(c.level) || 1 }));
    const level = classes.reduce((n: number, c: any) => n + c.level, 0) || 1;
    if (classes.length > 1) warnings.push("Multiclass imported as the first class at total level; adjust in the level-up wizard.");
    const conMod = mod(abilities.con);
    const maxHp = (Number(d.overrideHitPoints) || (Number(d.baseHitPoints) || 0) + conMod * level + (Number(d.bonusHitPoints) || 0)) || 8 + conMod;
    const inventory = (d.inventory ?? []).map((it: any) => ({ slug: slugify(it.definition?.name), name: String(it.definition?.name ?? "Item"), qty: Number(it.quantity) || 1, equipped: Boolean(it.equipped) })).filter((i: any) => i.slug);
    const skills: string[] = [];
    for (const group of Object.values(d.modifiers ?? {}) as any[]) for (const m of group ?? []) if (m?.type === "proficiency" && m?.subType && /^[a-z-]+$/.test(m.subType) && !/saving|armor|weapon|tools?|-score$/.test(m.subType)) skills.push(m.subType);
    const cur = d.removedHitPoints ? Math.max(0, maxHp - Number(d.removedHitPoints)) : maxHp;
    const gp = d.currencies ? (Number(d.currencies.gp) || 0) + (Number(d.currencies.pp) || 0) * 10 + (Number(d.currencies.sp) || 0) / 10 : undefined;
    warnings.push("Online-sheet import keeps names that are in this campaign's rules (the SRD plus any rulebooks you imported); anything else is skipped.");
    return {
      name: String(d.name || "Hero").slice(0, 60),
      classSlug: classes[0]?.slug || "fighter",
      level,
      speciesSlug: slugify(d.race?.baseRaceName ?? d.race?.fullName) || undefined,
      backgroundSlug: slugify(d.background?.definition?.name) || undefined,
      abilities,
      maxHp,
      currentHp: cur,
      skills: [...new Set(skills)],
      inventory,
      gold: gp,
      source: "online-sheet",
      warnings,
    };
  }
  // Plain sheet
  if (j.name && (j.classSlug || j.class)) {
    const abilities: Record<string, number> = {};
    for (const a of ABIL) abilities[a] = Number(j.abilities?.[a] ?? j[a]) || 10;
    return {
      name: String(j.name).slice(0, 60),
      classSlug: slugify(j.classSlug ?? j.class),
      level: Number(j.level) || 1,
      speciesSlug: slugify(j.speciesSlug ?? j.species ?? j.race) || undefined,
      backgroundSlug: j.backgroundSlug ? slugify(j.backgroundSlug) : undefined,
      abilities,
      maxHp: Number(j.maxHp ?? j.hp) || 8 + mod(abilities.con),
      currentHp: j.currentHp != null ? Number(j.currentHp) : undefined,
      ac: j.ac != null ? Number(j.ac) : undefined,
      skills: Array.isArray(j.skills) ? j.skills.map(slugify) : undefined,
      inventory: Array.isArray(j.inventory) ? j.inventory.map((i: any) => ({ slug: slugify(i.slug ?? i.name), name: String(i.name ?? i.slug), qty: Number(i.qty) || 1, equipped: Boolean(i.equipped) })) : undefined,
      gold: j.gold != null ? Number(j.gold) : undefined,
      source: "sheet",
      warnings,
    };
  }
  throw new Error("Unrecognised character file (expected a Tableforge export, a online character-sheet JSON, or a sheet with name + class)");
}

/* ------------------------------------------------------------------ notes → scene cards */

export type SceneCard = { title: string; readAloud: string; notes: string; monsters: string[]; tags: string[] };

/** "## Scene" headings become cards; "> quote" lines are read-aloud; "Monsters: a, b" / "- 3 goblins" lines feed the encounter builder. */
export function notesToSceneCards(markdown: string, knownMonsters: string[] = []): SceneCard[] {
  const lines = String(markdown ?? "").replace(/\r/g, "").split("\n");
  const cards: SceneCard[] = [];
  let cur: SceneCard | null = null;
  const push = () => { if (cur && (cur.title || cur.notes || cur.readAloud)) cards.push({ ...cur, readAloud: cur.readAloud.trim(), notes: cur.notes.trim() }); };
  const known = knownMonsters.map((m) => m.toLowerCase());
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = /^#{1,3}\s+(.+)$/.exec(line);
    if (h) { push(); cur = { title: h[1].trim().slice(0, 120), readAloud: "", notes: "", monsters: [], tags: [] }; continue; }
    if (!cur) { if (!line.trim()) continue; cur = { title: "Opening", readAloud: "", notes: "", monsters: [], tags: [] }; }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) { cur.readAloud += (cur.readAloud ? " " : "") + q[1]; continue; }
    const mons = /^(monsters|foes|enemies|encounter)\s*:\s*(.+)$/i.exec(line.trim());
    if (mons) { cur.monsters.push(...mons[2].split(/[,;]/).map((x) => x.trim()).filter(Boolean)); continue; }
    const tag = /^tags?\s*:\s*(.+)$/i.exec(line.trim());
    if (tag) { cur.tags.push(...tag[1].split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean)); continue; }
    cur.notes += line + "\n";
    // Prose mentions only count when they read like a monster call-out: a number or article ("3 goblins", "a wolf") or a capitalised name ("the Ogre"),
    // so everyday words that happen to be stat blocks ("guards the door", "a bandit's map") don't spawn fights.
    for (const k of known) {
      if (k.length <= 3 || cur.monsters.some((m) => m.toLowerCase().includes(k))) continue;
      const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const hit = new RegExp(`\\b(\\d+|an?|the|two|three|four)\\s+${esc}(?:s|es)?\\b`, "i").exec(line) ?? new RegExp(`\\b${esc.replace(/(^|\s)([a-z])/g, (_m, a, b) => a + b.toUpperCase())}s?\\b`).exec(line);
      if (hit) cur.monsters.push(hit[1] && /^\d+$/.test(hit[1]) ? `${hit[1]} ${k}` : k);
    }
  }
  push();
  return cards.slice(0, 40);
}

/** "3 goblins" / "goblin x2" / "Bugbear" → { name, count }. */
export function parseMonsterMention(s: string): { name: string; count: number } {
  const t = s.trim();
  let m = /^(\d+)\s*[x×]?\s+(.+)$/i.exec(t);
  if (m) return { name: m[2].replace(/s$/i, ""), count: Math.min(20, Number(m[1])) };
  m = /^(.+?)\s*[x×]\s*(\d+)$/i.exec(t);
  if (m) return { name: m[1], count: Math.min(20, Number(m[2])) };
  return { name: t, count: 1 };
}

/* ------------------------------------------------------------------ homebrew */

export type HomebrewKind = "monster" | "item" | "spell";
export function validateHomebrew(kind: HomebrewKind, data: any): { ok: true; value: any } | { ok: false; errors: string[] } {
  const e: string[] = [];
  const name = String(data?.name ?? "").trim();
  if (!name) e.push("name is required");
  const num = (k: string, lo: number, hi: number, req = true) => {
    const v = data?.[k];
    if (v == null || v === "") { if (req) e.push(`${k} is required`); return undefined; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) e.push(`${k} must be ${lo}–${hi}`);
    return n;
  };
  let value: any;
  if (kind === "monster") {
    const ac = num("ac", 1, 30), hp = num("hp", 1, 999), xp = num("xp", 0, 155000);
    const attackBonus = num("attackBonus", -5, 20, false);
    value = { name, ac, hp, xp, attackBonus: attackBonus ?? 3, damage: String(data.damage ?? "1d6+1").slice(0, 20), speed: Number(data.speed) || 30, cr: String(data.cr ?? ""), type: String(data.type ?? "monstrosity").slice(0, 30), notes: String(data.notes ?? "").slice(0, 2000) };
    if (value.damage && !/^\d*d\d+([+-]\d+)?$/.test(value.damage.replace(/\s/g, ""))) e.push("damage must be dice like 1d8+2");
  } else if (kind === "item") {
    const cat = String(data.category ?? "gear");
    if (!["weapon", "armor", "gear", "potion", "wondrous", "treasure"].includes(cat)) e.push("category must be weapon/armor/gear/potion/wondrous/treasure");
    value = { name, category: cat, rarity: String(data.rarity ?? "common"), costGp: Number(data.costGp) || 0, notes: String(data.notes ?? "").slice(0, 2000) };
    if (cat === "armor") { value.armorType = String(data.armorType ?? "light"); value.baseAc = num("baseAc", 1, 25); value.acBonus = Number(data.acBonus) || 0; value.dexBonus = value.armorType !== "heavy" && value.armorType !== "shield"; }
    if (cat === "weapon") { value.damage = String(data.damage ?? "1d6"); value.damageType = String(data.damageType ?? "slashing"); }
  } else if (kind === "spell") {
    const level = num("level", 0, 9);
    value = { name, level, school: String(data.school ?? "evocation"), castingTime: String(data.castingTime ?? "Action"), range: String(data.range ?? "60 feet"), damage: data.damage ? String(data.damage) : null, save: data.save ? String(data.save).toLowerCase().slice(0, 3) : null, concentration: Boolean(data.concentration), text: String(data.text ?? "").slice(0, 4000) };
  } else e.push("kind must be monster, item or spell");
  return e.length ? { ok: false, errors: e } : { ok: true, value: { ...value, homebrew: true, slug: `hb-${slugify(name)}` } };
}

/* ------------------------------------------------------------------ encounter builder */

export type BuilderFoe = { slug: string; name: string; xp: number; count: number; homebrew?: boolean };
export function encounterPreview(foes: BuilderFoe[], levels: number[]) {
  const total = foes.reduce((n, f) => n + f.xp * f.count, 0);
  const bands = budgetBands(levels.length ? levels : [1]);
  return { totalXp: total, bands, rating: rateXp(total, levels.length ? levels : [1]), creatures: foes.reduce((n, f) => n + f.count, 0) };
}

/** Greedy fill toward a target band using the given pool (highest XP that still fits first, then repeats). */
export function suggestEncounter(pool: Array<{ slug: string; name: string; xp: number }>, levels: number[], difficulty: "easy" | "medium" | "hard" | "deadly", maxCreatures = 8): BuilderFoe[] {
  const target = budgetBands(levels.length ? levels : [1])[difficulty];
  const sorted = [...pool].filter((p) => p.xp > 0 && p.xp <= target).sort((a, b) => b.xp - a.xp);
  const out: BuilderFoe[] = [];
  let left = target, n = 0;
  for (const p of sorted) {
    while (left >= p.xp && n < maxCreatures) {
      const hit = out.find((o) => o.slug === p.slug);
      if (hit) hit.count++;
      else out.push({ ...p, count: 1 });
      left -= p.xp;
      n++;
      if (out.length >= 3 && left < p.xp) break;
    }
    if (n >= maxCreatures || left < (sorted[sorted.length - 1]?.xp ?? 1)) break;
  }
  return out;
}


/* ------------------------------------------------------------------ one-shot prep */

type CatalogItem = { slug: string; name: string; data: any };

/** Magic-item rarity cap by typical party level, so generated loot stays on the treasure tables. */
export function rarityCapForLevel(level: number): Rarity {
  const n = Math.max(1, Math.min(20, Math.round(Number(level) || 1)));
  if (n >= 17) return "legendary";
  if (n >= 11) return "very rare";
  if (n >= 5) return "rare";
  return "uncommon";
}

export type OneShotScene = {
  title: string;
  readAloud: string;
  notes: string;
  encounter?: { foes: BuilderFoe[]; xp: number; rating: string } | null;
};

export type OneShotPlan = {
  title: string;
  tagline: string;
  hook: string;
  setting: string;
  levels: number[];
  partySize: number;
  difficulty: "easy" | "medium" | "hard" | "deadly";
  scenes: OneShotScene[];
  treasure: LootRoll;
  shop: { type: ShopType; name: string; rarityMax: Rarity; stock: StockItem[] };
};

const ONE_SHOT_TEMPLATES = [
  {
    setting: "ruined mill",
    shop: "general" as ShopType,
    shopName: "The Mill Yard Outfitter",
    title: "The Last Grind",
    tagline: "Clear a cellar before the grain wagons arrive at dusk.",
    hook: "Old Tam the miller will pay 15 gp and a loft for the night if the party drives whatever lives under the mill back into the dark.",
    open: {
      title: "The mill yard",
      readAloud: "Sails creak on a broken mill. Sacks of last season's grain lean against the door to the cellar, and a nervous miller wrings a cloth in his hands.",
      notes: "Old Tam offers 15 gp and a warm loft. The cellar door is barred from this side. A travelling merchant is packing a cart in the yard.",
    },
    fight: {
      title: "The cellar",
      readAloud: "The steps drop into a low, damp room of sacks and barrels. Something has nested here. A locked chest sits under the far stairs.",
      notes: "The rolled encounter plays here. The chest holds the treasure. Difficult terrain: spilled grain.",
    },
    close: {
      title: "What was stored here",
      readAloud: "The last of the noise fades. The miller unbars the yard door and the merchant is still packing, happy to buy or sell before the road.",
      notes: "Award the rolled treasure from the chest. The yard merchant uses the generated shop stock.",
    },
  },
  {
    setting: "forest shrine",
    shop: "alchemist" as ShopType,
    shopName: "Sister Brin's Remedies",
    title: "The Hollow Shrine",
    tagline: "A shrine on the forest road has gone silent, and a pilgrim will not go on alone.",
    hook: "A pilgrim on the road asks the party to see why the shrine's bell has not rung since yesterday, and offers a pouch of herbs in thanks.",
    open: {
      title: "The forest road",
      readAloud: "The road narrows between wet pines. A pilgrim sits on a stump, looking toward a stone shrine whose bell hangs still.",
      notes: "The pilgrim, Lira, knows the shrine well. She will not enter first. A herbalist has a stall at the next bend.",
    },
    fight: {
      title: "Inside the shrine",
      readAloud: "Moss covers the offering bowl. The bell-rope has been chewed through, and something waits in the side chapel.",
      notes: "The rolled encounter plays in the chapel. Offerings in the bowl are the treasure.",
    },
    close: {
      title: "The bell rings again",
      readAloud: "Lira rings the repaired bell once. The herbalist at the bend will trade with anyone coming back down the path.",
      notes: "Award the rolled treasure. Sister Brin's stall uses the generated shop stock.",
    },
  },
  {
    setting: "toll road",
    shop: "tavern" as ShopType,
    shopName: "The Lantern & Hound",
    title: "The Unpaid Toll",
    tagline: "Someone has taken the crossing, and the village will not send its wagons through.",
    hook: "The village reeve will cover a night at the inn and 20 gp if the party reopens the stone bridge before morning.",
    open: {
      title: "The inn by the crossing",
      readAloud: "The Lantern & Hound is loud with stuck travellers. Across the river, a makeshift barricade blocks the old stone bridge.",
      notes: "The reeve, Marta, explains the barricade went up at dusk. The inn stays open and will serve the party.",
    },
    fight: {
      title: "The stone bridge",
      readAloud: "Boards and a wagon have been dragged across the crown of the bridge. Figures wait behind them, and the river runs loud below.",
      notes: "The rolled encounter holds the bridge. A coffer under the wagon is the treasure. The boards are half cover.",
    },
    close: {
      title: "The road is open",
      readAloud: "The first wagon rolls onto the boards. Marta settles the promised coin at the inn, which is still serving.",
      notes: "Award the rolled treasure. The inn uses the generated tavern menu.",
    },
  },
];

/** A short, level-tuned one-shot: hook, scenes, a budgeted fight, catalog treasure, and a shop. */
export function buildOneShot(input: {
  levels: number[];
  pool: Array<{ slug: string; name: string; xp: number }>;
  items: CatalogItem[];
  edition?: "2024" | "2014";
  difficulty?: "easy" | "medium" | "hard" | "deadly";
  theme?: string;
  kind?: "individual" | "hoard";
  rng?: () => number;
}): OneShotPlan {
  const rng = input.rng ?? Math.random;
  const levels = (input.levels.length ? input.levels : [1]).map((n) => Math.max(1, Math.min(20, Math.round(Number(n) || 1))));
  const difficulty = input.difficulty ?? "medium";
  const level = levels.reduce((a, b) => a + b, 0) / levels.length;
  const rarityMax = rarityCapForLevel(level);
  let pool = input.pool.filter((p) => p.xp > 0);
  const theme = input.theme?.trim().toLowerCase();
  if (theme) {
    const filtered = pool.filter((p) => p.name.toLowerCase().includes(theme) || p.slug.toLowerCase().includes(theme));
    if (filtered.length) pool = filtered;
  }
  const foes = suggestEncounter(pool, levels, difficulty);
  const preview = encounterPreview(foes, levels);
  const pick = ONE_SHOT_TEMPLATES[Math.floor(rng() * ONE_SHOT_TEMPLATES.length)] ?? ONE_SHOT_TEMPLATES[0];
  const treasure = rollLoot({ kind: input.kind === "individual" ? "individual" : "hoard", cr: Math.max(1, Math.round(level)), items: input.items, maxRarity: rarityMax, rng });
  const shopType = pick.shop;
  const stock = buildShopStock({ edition: input.edition ?? "2024", type: shopType, items: input.items, rarityMax, rng });
  const fight: OneShotScene = {
    ...pick.fight,
    encounter: foes.length ? { foes, xp: preview.totalXp, rating: String(preview.rating) } : null,
  };
  return {
    title: pick.title,
    tagline: pick.tagline,
    hook: pick.hook,
    setting: pick.setting.trim(),
    levels,
    partySize: levels.length,
    difficulty,
    scenes: [{ ...pick.open, encounter: null }, fight, { ...pick.close, encounter: null }],
    treasure,
    shop: { type: shopType, name: pick.shopName, rarityMax, stock },
  };
}
