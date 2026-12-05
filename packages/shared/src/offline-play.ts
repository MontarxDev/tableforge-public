/**
 * Play-time rules for the offline sheet (5e 2014 / SRD 5.1): rolls with advantage, damage + death saves,
 * conditions + exhaustion, rests (hit dice, slots, feature uses), inventory weight / encumbrance /
 * attunement, currency, file export, and merging changes from a DM's game. Pure functions.
 */
import { ABS, deriveSheet, gear, levelRow, mod, srd, validateCharacter, type Ab, type Derived, type InvItem, type OfflineCharacter } from "./offline-sheet";

export type RollMode = "normal" | "advantage" | "disadvantage";
export type D20Roll = { dice: number[]; kept: number; modifier: number; total: number; mode: RollMode; nat20: boolean; nat1: boolean; expr: string; label: string; sources: { label: string; kind: "adv" | "dis" }[] };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const d = (sides: number, rng: () => number) => 1 + Math.floor(rng() * sides);

// ---------------------------------------------------------------------------------------------
// Conditions + exhaustion → roll modes and derived changes (SRD 5.1 Appendix: Conditions)

export const EXHAUSTION_EFFECTS = [
  "", "Disadvantage on ability checks", "Speed halved", "Disadvantage on attack rolls and saving throws", "Hit point maximum halved", "Speed reduced to 0", "Death",
];
export type RollKind = "check" | "save" | "attack" | "initiative" | "death";
export function rollSources(c: OfflineCharacter, kind: RollKind, ability?: Ab): { label: string; kind: "adv" | "dis" }[] {
  const out: { label: string; kind: "adv" | "dis" }[] = [];
  const has = (x: string) => (c.conditions ?? []).includes(x);
  const ex = c.exhaustion ?? 0;
  if ((kind === "check" || kind === "initiative") && ex >= 1) out.push({ label: "Exhaustion 1", kind: "dis" });
  if ((kind === "attack" || kind === "save") && ex >= 3) out.push({ label: "Exhaustion 3", kind: "dis" });
  if (kind === "attack") {
    if (has("poisoned")) out.push({ label: "Poisoned", kind: "dis" });
    if (has("blinded")) out.push({ label: "Blinded", kind: "dis" });
    if (has("frightened")) out.push({ label: "Frightened (source in sight)", kind: "dis" });
    if (has("prone")) out.push({ label: "Prone", kind: "dis" });
    if (has("restrained")) out.push({ label: "Restrained", kind: "dis" });
    if (has("invisible")) out.push({ label: "Invisible", kind: "adv" });
  }
  if ((kind === "check" || kind === "initiative") && (has("poisoned") || has("frightened"))) out.push({ label: has("poisoned") ? "Poisoned" : "Frightened", kind: "dis" });
  if (kind === "save" && ability === "dex" && has("restrained")) out.push({ label: "Restrained", kind: "dis" });
  const g = gear(c);
  if (g.armor && srd.armor[g.armor].stealthDisadvantage && kind === "check" && ability === "dex") { /* stealth only: handled by caller with skill */ }
  return out;
}
/** Paralyzed / stunned / unconscious / petrified: automatically fail STR and DEX saves. */
export function autoFailSave(c: OfflineCharacter, ability: Ab) {
  return (ability === "str" || ability === "dex") && ["paralyzed", "stunned", "unconscious", "petrified"].some((x) => (c.conditions ?? []).includes(x));
}
/** Advantage + disadvantage cancel out (SRD: any number of each still gives a single normal roll). */
export function resolveMode(chosen: RollMode, sources: { kind: "adv" | "dis" }[]): RollMode {
  const adv = chosen === "advantage" || sources.some((s) => s.kind === "adv");
  const dis = chosen === "disadvantage" || sources.some((s) => s.kind === "dis");
  return adv && dis ? "normal" : adv ? "advantage" : dis ? "disadvantage" : "normal";
}
export function rollD20(label: string, modifier: number, mode: RollMode, sources: D20Roll["sources"] = [], rng: () => number = Math.random): D20Roll {
  const m = resolveMode(mode, sources);
  const dice = m === "normal" ? [d(20, rng)] : [d(20, rng), d(20, rng)];
  const kept = m === "advantage" ? Math.max(...dice) : m === "disadvantage" ? Math.min(...dice) : dice[0];
  return { dice, kept, modifier, total: kept + modifier, mode: m, nat20: kept === 20, nat1: kept === 1, expr: `${m === "normal" ? "1d20" : "2d20"}${modifier ? (modifier > 0 ? `+${modifier}` : `${modifier}`) : ""}`, label, sources: sources as any };
}
/** Damage: crit doubles the dice, not the modifier (SRD). */
export function rollDamage(label: string, dice: string, modifier: number, crit = false, rng: () => number = Math.random) {
  const parts = dice.split("+").map((x) => x.trim()).filter(Boolean);
  const rolls: number[] = [];
  let sides = 6;
  for (const p of parts) {
    const m = p.match(/^(\d*)d(\d+)$/i);
    if (!m) { modifier += Number(p) || 0; continue; }
    const n = (Number(m[1] || 1)) * (crit ? 2 : 1);
    sides = Number(m[2]);
    for (let i = 0; i < n; i++) rolls.push(d(sides, rng));
  }
  const total = Math.max(0, rolls.reduce((a, b) => a + b, 0) + modifier);
  return { label, dice: rolls, modifier, total, expr: `${crit ? "crit " : ""}${dice}${modifier ? (modifier > 0 ? `+${modifier}` : modifier) : ""}`, sides };
}

// ---------------------------------------------------------------------------------------------
// Derived with play state (exhaustion, encumbrance)

export type PlayDerived = Derived & {
  effectiveMaxHp: number; effectiveSpeed: number; speedWhy: string[];
  weight: { items: number; coins: number; total: number; capacity: number; pushDrag: number; status: "ok" | "encumbered" | "heavily" | "over" };
  attuned: number; resources: Resource[];
};
export function coinWeight(c: OfflineCharacter) {
  const k = c.coins ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
  return (k.cp + k.sp + k.ep + k.gp + k.pp) / 50; // SRD: 50 coins weigh a pound
}
export function derivePlay(c: OfflineCharacter): PlayDerived {
  const base = deriveSheet(c);
  const ex = c.exhaustion ?? 0;
  const items = (c.inventory ?? []).reduce((n, i) => n + i.weight * i.qty, 0);
  const coins = coinWeight(c);
  const total = Math.round((items + coins) * 100) / 100;
  const str = base.abilities.str;
  const size = srd.races[c.race]?.size;
  const capacity = str * 15; // Small creatures use the same carrying capacity in 2014 (only Tiny halves)
  const pushDrag = str * 30;
  let status: PlayDerived["weight"]["status"] = total > capacity ? "over" : "ok";
  const speedWhy: string[] = [];
  let speed = base.speed;
  if (c.variantEncumbrance && status !== "over") status = total > str * 10 ? "heavily" : total > str * 5 ? "encumbered" : "ok";
  if ((c as any).dmIgnoreEncumbrance) {
    status = "ok";
    speedWhy.push("DM waived carrying limits");
  } else {
    if (status === "encumbered") (speed -= 10), speedWhy.push("Encumbered −10 ft");
    if (status === "heavily") (speed -= 20), speedWhy.push("Heavily encumbered −20 ft");
    if (status === "over") (speed = Math.min(speed, 5)), speedWhy.push("Over carrying capacity: 5 ft");
  }
  if (ex >= 2) (speed = Math.floor(speed / 2)), speedWhy.push("Exhaustion 2: speed halved");
  if (ex >= 5 || ["grappled", "restrained", "paralyzed", "stunned", "unconscious", "petrified"].some((x) => (c.conditions ?? []).includes(x))) (speed = 0), speedWhy.push(ex >= 5 ? "Exhaustion 5" : "Condition: speed 0");
  void size;
  return {
    ...base,
    effectiveMaxHp: ex >= 4 ? Math.floor(base.maxHp / 2) : base.maxHp,
    effectiveSpeed: Math.max(0, speed), speedWhy,
    weight: { items, coins, total, capacity, pushDrag, status },
    attuned: (c.inventory ?? []).filter((i) => i.attuned).length,
    resources: resources(c, base),
  };
}

// ---------------------------------------------------------------------------------------------
// Feature uses (SRD class tables)

export type Resource = { key: string; name: string; max: number; recharge: "short" | "long"; used: number; note?: string };
export function resources(c: OfflineCharacter, dd: Derived = deriveSheet(c)): Resource[] {
  const out: Resource[] = [];
  const add = (key: string, name: string, max: number, recharge: "short" | "long", note?: string) => { if (max > 0) out.push({ key, name, max, recharge, used: Math.min(max, c.uses?.[key] ?? 0), note }); };
  for (const k of c.classes) {
    const cs = levelRow(k.slug, k.level).classSpecific as Record<string, any>;
    const L = k.level;
    switch (k.slug) {
      case "barbarian": add("rage", "Rage", cs.rage_count >= 99 || L >= 20 ? 0 : cs.rage_count, "long", L >= 20 ? "Unlimited" : `+${cs.rage_damage_bonus} damage`); break;
      case "bard": add("bardic-inspiration", `Bardic Inspiration (d${cs.bardic_inspiration_die})`, Math.max(1, dd.mods.cha), L >= 5 ? "short" : "long"); break;
      case "cleric": add("channel-divinity", "Channel Divinity", cs.channel_divinity_charges, "short"); if (L >= 10) add("divine-intervention", "Divine Intervention", 1, "long", "7 days on success"); break;
      case "druid": if (L >= 2) add("wild-shape", "Wild Shape", L >= 20 ? 0 : 2, "short"); if (k.subclass === "land" && L >= 2) add("natural-recovery", "Natural Recovery", 1, "long"); break;
      case "fighter": add("second-wind", "Second Wind", 1, "short"); add("action-surge", "Action Surge", cs.action_surges, "short"); add("indomitable", "Indomitable", cs.indomitable_uses, "long"); break;
      case "monk": if (L >= 2) add("ki", "Ki points", cs.ki_points, "short"); break;
      case "paladin": add("divine-sense", "Divine Sense", 1 + Math.max(0, dd.mods.cha), "long"); add("lay-on-hands", "Lay on Hands (HP pool)", 5 * L, "long"); if (L >= 3) add("channel-divinity-paladin", "Channel Divinity", 1, "short"); break;
      case "sorcerer": if (L >= 2) add("sorcery-points", "Sorcery points", cs.sorcery_points, "long"); break;
      case "warlock": break;
      case "wizard": add("arcane-recovery", `Arcane Recovery (${Math.ceil(L / 2)} slot levels)`, 1, "long"); break;
      case "rogue": if (L >= 20) add("stroke-of-luck", "Stroke of Luck", 1, "short"); break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// HP, death saves

export function applyDamage(c: OfflineCharacter, amount: number, opts: { crit?: boolean } = {}): OfflineCharacter {
  const n = clone(c);
  const dd = derivePlay(n);
  let hp = n.currentHp ?? dd.effectiveMaxHp;
  let left = Math.max(0, Math.floor(amount));
  const temp = n.tempHp ?? 0;
  const fromTemp = Math.min(temp, left);
  n.tempHp = temp - fromTemp;
  left -= fromTemp;
  if (hp === 0 && left > 0) {
    // Damage at 0 HP: a failed death save (two on a crit); massive damage = instant death
    if (left >= dd.effectiveMaxHp) return { ...n, deathSaves: { success: 0, fail: 3, dead: true } };
    const ds = { ...(n.deathSaves ?? { success: 0, fail: 0 }), stable: false };
    ds.fail = Math.min(3, ds.fail + (opts.crit ? 2 : 1));
    if (ds.fail >= 3) ds.dead = true;
    n.deathSaves = ds;
    return n;
  }
  const after = hp - left;
  if (after <= 0) {
    if (-after >= dd.effectiveMaxHp) return { ...n, currentHp: 0, deathSaves: { success: 0, fail: 3, dead: true } };
    n.currentHp = 0;
    n.deathSaves = { success: 0, fail: 0 };
    n.conditions = [...new Set([...(n.conditions ?? []), "unconscious"])];
  } else n.currentHp = after;
  void hp;
  return n;
}
export function heal(c: OfflineCharacter, amount: number): OfflineCharacter {
  const n = clone(c);
  if (n.deathSaves?.dead) return n;
  const max = derivePlay(n).effectiveMaxHp;
  const was = n.currentHp ?? max;
  n.currentHp = Math.min(max, was + Math.max(0, Math.floor(amount)));
  if (was === 0 && n.currentHp > 0) { n.deathSaves = { success: 0, fail: 0 }; n.conditions = (n.conditions ?? []).filter((x) => x !== "unconscious"); }
  return n;
}
export function setTempHp(c: OfflineCharacter, amount: number): OfflineCharacter {
  return { ...clone(c), tempHp: Math.max(c.tempHp ?? 0, Math.max(0, Math.floor(amount))) }; // temp HP don't stack: keep the higher
}
/** Death saving throw: 10+ success, 20 = regain 1 HP, 1 = two failures; 3 successes = stable. */
export function deathSave(c: OfflineCharacter, roll: number): OfflineCharacter {
  const n = clone(c);
  const ds = { ...(n.deathSaves ?? { success: 0, fail: 0 }) };
  if (roll === 20) return { ...heal(n, 1), deathSaves: { success: 0, fail: 0 } };
  if (roll === 1) ds.fail += 2;
  else if (roll >= 10) ds.success += 1;
  else ds.fail += 1;
  ds.fail = Math.min(3, ds.fail);
  if (ds.success >= 3) { ds.success = 3; ds.stable = true; }
  if (ds.fail >= 3) ds.dead = true;
  n.deathSaves = ds;
  return n;
}

// ---------------------------------------------------------------------------------------------
// Rests

/** Short rest: spend hit dice (each = roll + CON, min 0 per die), recover pact slots + short-rest features. */
export function shortRest(c: OfflineCharacter, spend: { die: number; roll: number }[] = []): { c: OfflineCharacter; healed: number; errors: string[] } {
  const n = clone(c);
  const dd = derivePlay(n);
  const errors: string[] = [];
  let healed = 0;
  const spent = { ...(n.hitDiceSpent ?? {}) };
  for (const s of spend) {
    const have = (dd.hitDice[s.die] ?? 0) - (spent[s.die] ?? 0);
    if (have <= 0) { errors.push(`No d${s.die} hit dice left`); continue; }
    if (!(s.roll >= 1 && s.roll <= s.die)) { errors.push(`A d${s.die} can't roll ${s.roll}`); continue; }
    spent[s.die] = (spent[s.die] ?? 0) + 1;
    healed += Math.max(0, s.roll + dd.mods.con);
  }
  n.hitDiceSpent = spent;
  const before = n.currentHp ?? dd.effectiveMaxHp;
  n.currentHp = Math.min(dd.effectiveMaxHp, before + healed);
  healed = n.currentHp - before;
  n.pactUsed = 0;
  const uses = { ...(n.uses ?? {}) };
  for (const r of dd.resources) if (r.recharge === "short") delete uses[r.key];
  n.uses = uses;
  return { c: n, healed, errors };
}
/** Long rest: full HP, regain spent hit dice up to half your level (min 1), all slots + uses, −1 exhaustion. */
export function longRest(c: OfflineCharacter): OfflineCharacter {
  const n = clone(c);
  if (n.deathSaves?.dead) return n;
  const ex = Math.max(0, (n.exhaustion ?? 0) - 1);
  n.exhaustion = ex;
  const dd = derivePlay(n);
  n.currentHp = dd.effectiveMaxHp;
  n.tempHp = 0;
  n.slotsUsed = [];
  n.pactUsed = 0;
  n.uses = {};
  n.deathSaves = { success: 0, fail: 0 };
  n.conditions = (n.conditions ?? []).filter((x) => x !== "unconscious");
  let regain = Math.max(1, Math.floor(dd.totalLevel / 2));
  const spent = { ...(n.hitDiceSpent ?? {}) };
  for (const die of Object.keys(spent).map(Number).sort((a, b) => b - a)) {
    const back = Math.min(spent[die], regain);
    spent[die] -= back; regain -= back;
    if (!spent[die]) delete spent[die];
  }
  n.hitDiceSpent = spent;
  return n;
}
export function useResource(c: OfflineCharacter, key: string, delta = 1): OfflineCharacter {
  const r = resources(c).find((x) => x.key === key);
  if (!r) return c;
  const n = clone(c);
  n.uses = { ...(n.uses ?? {}), [key]: Math.max(0, Math.min(r.max, (n.uses?.[key] ?? 0) + delta)) };
  return n;
}
/** Spend a slot of level `lvl` (1-9). Returns null if none left. */
export function spendSlot(c: OfflineCharacter, lvl: number): OfflineCharacter | null {
  const dd = deriveSheet(c);
  const used = [...(c.slotsUsed ?? [])];
  if ((used[lvl - 1] ?? 0) >= (dd.slots[lvl - 1] ?? 0)) return null;
  used[lvl - 1] = (used[lvl - 1] ?? 0) + 1;
  return { ...clone(c), slotsUsed: used };
}

// ---------------------------------------------------------------------------------------------
// Inventory + currency

let seq = 0;
export const itemId = () => `it_${Date.now().toString(36)}${(seq++).toString(36)}`;
export function itemFromSrd(name: string, qty = 1): InvItem {
  const clean = name.replace(/^(\d+) × /, "");
  const q = Number(name.match(/^(\d+) × /)?.[1] ?? qty);
  const slug = Object.keys(srd.items).find((k) => srd.items[k].name.toLowerCase() === clean.toLowerCase());
  if (slug) return { id: itemId(), name: srd.items[slug].name, qty: q, weight: srd.items[slug].weight ?? 0, ref: { kind: "item", slug } };
  const m = Object.keys(srd.magicItems).find((k) => srd.magicItems[k].name.toLowerCase() === clean.toLowerCase());
  if (m) return { id: itemId(), name: srd.magicItems[m].name, qty: q, weight: 0, ref: { kind: "magic", slug: m }, requiresAttunement: srd.magicItems[m].attune };
  return { id: itemId(), name: clean, qty: q, weight: 0, ref: { kind: "custom" } };
}
const weaponSlugOf = (i: InvItem) => (i.ref?.slug && srd.weapons[i.ref.slug] ? i.ref.slug : Object.keys(srd.weapons).find((k) => srd.weapons[k].name.toLowerCase() === i.name.toLowerCase()));
/** 1.1.0 saves: "Crossbow, light" was split in two and no weapon was equipped. Join it back and equip carried weapons. */
const AMMO = ["arrow", "crossbow-bolt", "sling-bullet", "blowgun-needle"];
function repairWeapons(c0: OfflineCharacter): OfflineCharacter {
  // 1.1.0/1.1.1 stored a whole bundle's weight per piece of ammunition (20 bolts = 30 lb).
  const badAmmo = c0.inventory!.some((i) => i.ref?.kind === "item" && AMMO.includes(i.ref.slug ?? "") && i.weight > (srd.items[i.ref.slug!]?.weight ?? 0) + 1e-9);
  const c = badAmmo ? { ...c0, inventory: c0.inventory!.map((i) => (i.ref?.kind === "item" && AMMO.includes(i.ref.slug ?? "") ? { ...i, weight: srd.items[i.ref.slug!]?.weight ?? i.weight } : i)) } : c0;
  const inv = c.inventory!;
  const split = inv.findIndex((i, k) => i.ref?.kind === "custom" && /^(crossbow|clothes)$/i.test(i.name) && /^(light|heavy|hand|common|fine|costume|traveler's)$/i.test(inv[k + 1]?.name ?? ""));
  const anyEquipped = inv.some((i) => i.equipped && weaponSlugOf(i));
  if (split < 0 && (anyEquipped || !inv.some((i) => weaponSlugOf(i)))) return c;
  const n = clone(c);
  for (let k = n.inventory!.length - 2; k >= 0; k--) {
    const a = n.inventory![k], b = n.inventory![k + 1];
    if (a.ref?.kind === "custom" && /^(crossbow|clothes)$/i.test(a.name) && /^(light|heavy|hand|common|fine|costume|traveler's)$/i.test(b.name)) {
      const joined = itemFromSrd(`${a.qty > 1 ? `${a.qty} × ` : ""}${a.name}, ${b.name}`);
      n.inventory!.splice(k, 2, { ...joined, id: a.id });
    }
  }
  if (!anyEquipped) for (const i of n.inventory!) if (weaponSlugOf(i)) i.equipped = true;
  return n;
}
/** Move a legacy `equipment` list into an inventory; equips the chosen armor/shield and all weapons. */
export function ensureInventory(c: OfflineCharacter): OfflineCharacter {
  if (c.inventory) return repairWeapons(c);
  const n = clone(c);
  n.inventory = n.equipment.map((x) => itemFromSrd(x));
  for (const i of n.inventory) {
    if (n.armor && i.ref?.slug === n.armor) i.equipped = true;
    if (n.shield && /^shield$/i.test(i.name)) i.equipped = true;
    if (i.ref?.slug && srd.weapons[i.ref.slug]) i.equipped = true;
  }
  n.coins = n.coins ?? { cp: 0, sp: 0, ep: 0, gp: n.gold ?? 0, pp: 0 };
  return n;
}
export function setEquipped(c: OfflineCharacter, id: string, on: boolean): { c: OfflineCharacter; errors: string[] } {
  const n = ensureInventory(clone(c));
  const it = n.inventory!.find((i) => i.id === id);
  if (!it) return { c, errors: ["Item not found"] };
  if (on && it.ref?.slug && srd.armor[it.ref.slug] && srd.armor[it.ref.slug].category !== "shield") for (const o of n.inventory!) if (o !== it && o.ref?.slug && srd.armor[o.ref.slug] && srd.armor[o.ref.slug].category !== "shield") o.equipped = false;
  it.equipped = on;
  const errors = validateCharacter(n).filter((e) => /armor|shield|attune/i.test(e));
  return errors.length ? { c, errors } : { c: n, errors: [] };
}
export function setAttuned(c: OfflineCharacter, id: string, on: boolean): { c: OfflineCharacter; errors: string[] } {
  const n = ensureInventory(clone(c));
  const it = n.inventory!.find((i) => i.id === id);
  if (!it) return { c, errors: ["Item not found"] };
  if (on && !it.requiresAttunement && !(n as any).dmAllowExtraAttunement) return { c, errors: ["This item doesn't require attunement"] };
  if (on && n.inventory!.filter((i) => i.attuned).length >= 3 && !(n as any).dmAllowExtraAttunement) return { c, errors: ["You can be attuned to at most 3 magic items (short rest to attune)"] };
  it.attuned = on;
  return { c: n, errors: [] };
}
export const COIN_CP: Record<string, number> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };
export function coinsTotalGp(c: OfflineCharacter) {
  const k = c.coins ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
  return Object.entries(k).reduce((n, [x, v]) => n + v * COIN_CP[x], 0) / 100;
}

// ---------------------------------------------------------------------------------------------
// File export / import

export const FILE_FORMAT = "tableforge-character";
export function exportFile(c: OfflineCharacter) {
  return JSON.stringify({ format: FILE_FORMAT, version: 1, exportedAt: new Date().toISOString(), srd: "SRD 5.1 CC-BY-4.0", character: c }, null, 2);
}
export function importFile(text: string): { c: OfflineCharacter | null; errors: string[] } {
  let j: any;
  try { j = JSON.parse(text); } catch { return { c: null, errors: ["Not a JSON file"] }; }
  const c = j?.format === FILE_FORMAT ? j.character : j?.v === 1 ? j : null;
  if (!c || !Array.isArray(c.classes)) return { c: null, errors: ["Not a Tableforge character file"] };
  const errors = validateCharacter(c);
  return { c: errors.length ? null : c, errors };
}

// ---------------------------------------------------------------------------------------------
// Sync with a DM's game

/** Host → phone: DM-side HP, conditions and new loot win; the build (choices) stays the phone's. */
export function mergeFromHost(c: OfflineCharacter, sheet: { currentHp?: number; conditions?: string[]; inventory?: { slug: string; name: string; qty: number; equipped?: boolean; identified?: boolean }[]; coins?: Record<string, number> }): OfflineCharacter {
  const n = ensureInventory(clone(c));
  if (typeof sheet.currentHp === "number") n.currentHp = sheet.currentHp;
  if (Array.isArray(sheet.conditions)) {
    const ex = sheet.conditions.find((x) => /^exhaustion/.test(x));
    n.conditions = sheet.conditions.filter((x) => !/^exhaustion/.test(x));
    if (ex) n.exhaustion = Number(ex.match(/\d/)?.[0] ?? n.exhaustion ?? 1);
  }
  for (const h of sheet.inventory ?? []) {
    const mine = n.inventory!.find((i) => i.hostSlug === h.slug || (!i.hostSlug && i.name.toLowerCase() === h.name.toLowerCase()));
    if (mine) { mine.qty = h.qty; mine.hostSlug = h.slug; if (h.identified === false) mine.notes = "Unidentified (short rest with it to learn its properties)"; continue; }
    const it = itemFromSrd(h.name, h.qty);
    it.hostSlug = h.slug; it.fromHost = true;
    if (h.identified === false) { it.notes = "Unidentified (short rest with it to learn its properties)"; it.name = h.name; }
    n.inventory!.push(it);
  }
  // Items the DM took away (only ones that came from the game)
  const hostSlugs = new Set((sheet.inventory ?? []).map((h) => h.slug));
  n.inventory = n.inventory!.filter((i) => !i.fromHost || hostSlugs.has(i.hostSlug!));
  if (sheet.coins) n.coins = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0, ...(sheet.coins as any) };
  return n;
}
/**
 * Game → phone after a session: the phone's offline copy catches up with what happened at the table
 * (HP, conditions, spell slots and other spent resources, loot and coins, levels the DM granted).
 * The host's `offlineSheet` is the last state the phone pushed in the game; the host fields layered on
 * top are what the DM changed. Returns what changed, for a one-line notice.
 */
export function pullFromGame(local: OfflineCharacter, host: { level?: number; offlineSheet?: any; currentHp?: number; conditions?: string[]; inventory?: any[]; coins?: Record<string, number> }, now = new Date().toISOString()): { c: OfflineCharacter; changed: string[] } {
  const hostOs = host.offlineSheet && host.offlineSheet.id === local.id && validateCharacter(host.offlineSheet).length === 0 ? (host.offlineSheet as OfflineCharacter) : null;
  const base: OfflineCharacter = hostOs ? { ...clone(hostOs), portrait: hostOs.portrait ?? local.portrait, link: local.link ?? hostOs.link, inventory: hostOs.inventory ?? local.inventory } : local;
  const n = mergeFromHost(base, host);
  const before = derivePlay(ensureInventory(local)), after = derivePlay(n);
  const changed: string[] = [];
  if ((local.currentHp ?? before.effectiveMaxHp) !== (n.currentHp ?? after.effectiveMaxHp)) changed.push("HP");
  if (JSON.stringify([local.conditions ?? [], local.exhaustion ?? 0]) !== JSON.stringify([n.conditions ?? [], n.exhaustion ?? 0])) changed.push("conditions");
  if (JSON.stringify([local.slotsUsed ?? [], local.pactUsed ?? 0]) !== JSON.stringify([n.slotsUsed ?? [], n.pactUsed ?? 0])) changed.push("spell slots");
  if (JSON.stringify(local.uses ?? {}) !== JSON.stringify(n.uses ?? {}) || (local.hitDiceSpent ?? 0) !== (n.hitDiceSpent ?? 0)) changed.push("resources");
  const invKey = (c: OfflineCharacter) => JSON.stringify((ensureInventory(c).inventory ?? []).map((i) => [i.name, i.qty]).sort());
  if (invKey(local) !== invKey(n) || JSON.stringify(ensureInventory(local).coins ?? {}) !== JSON.stringify(n.coins ?? {})) changed.push("items");
  const total = n.classes.reduce((a, k) => a + k.level, 0);
  if (after.totalLevel !== before.totalLevel) changed.push("level");
  const owed = Math.max(0, Math.min(20, Number(host.level) || 0) - total);
  if (owed !== (local.pendingLevelUps ?? 0) && owed) changed.push(`${owed} level${owed > 1 ? "s" : ""} to spend`);
  if (owed) n.pendingLevelUps = owed; else delete n.pendingLevelUps; // the host copy never carries it
  if (n.link) n.link = { ...n.link, syncedAt: now };
  return { c: n, changed };
}
/** Phone → host: the numbers the game needs (re-derived on the server too). */
export function hostMirror(c: OfflineCharacter) {
  const dd = derivePlay(c);
  return {
    level: dd.totalLevel, maxHp: dd.maxHp, currentHp: Math.min(c.currentHp ?? dd.effectiveMaxHp, dd.effectiveMaxHp), ac: dd.ac, abilities: dd.abilities,
    proficiencyBonus: dd.pb, speed: dd.effectiveSpeed,
    skills: Object.entries(dd.skills).filter(([, v]) => v.proficient).map(([s]) => s),
    savingThrows: ABS.filter((a) => dd.saves[a].proficient),
    conditions: [...(c.conditions ?? []), ...(c.exhaustion ? [`exhaustion-${c.exhaustion}`] : [])].filter((x) => !/^exhaustion/.test(x) || true),
    coins: c.coins,
  };
}
export { mod };
