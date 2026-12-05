/**
 * Headless SRD 5.2.1 spell and attack bench. No app build and no LLM.
 * One case per supported spell, in classic resolution and in a simultaneous round,
 * plus named weapon cases. Dice are forced: a constant 0.45 yields a d20 of 10
 * (attacks hit a bandit, saves fail DC 19) and a known face on every damage die.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { adjustedDamage, contestAttack, helpDowned, meleeAutoCrit, movementProvokes, offHandDamage, offHandLegal, pushRider, spellBeamCount, spellResolution, spellTargeting, standCostFt, tickRiders, type SpellEntity } from "@tableforge/shared";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import { createMap, saveMap, getActiveMap } from "../src/services/battlemap";
import * as combatSvc from "../src/services/combat";
import { getCharacter, saveSheet } from "../src/services/characters";
import { recordCombat } from "../src/routes/table";
import { damageToken } from "../src/services/world";
import { autoMonsterTurn } from "../src/services/tactics";
import {
  advanceBeat,
  establishGrapple,
  escapeGrapple,
  releaseReadied,
  settleGrapples,
  beginPlanning,
  buildReactions,
  buildResolve,
  clearSimPlan,
  resolveReaction,
  resolveSpellTargets,
  turnUndeadAction,
  upsertIntent,
  applyTick,
  rollCombatDeathSave,
  hurtCombatant,
  acOf,
  takeSpellRepeat,
  crossTurn,
  moveSpellZone,
} from "../src/services/simultaneous";
import { listEvents } from "../src/services/event-log";
import { applyRuleOfCool, resolveHouseFeature } from "../src/services/house-combat";
import { armCounterspell } from "../src/services/counterspell";
import { castFromSpellbook, endConcentration } from "../src/services/spellbook";
import { applyDisposition } from "../src/services/hostility";
import { recordStabilized } from "../src/services/shove-help";

const S521 = "dnd.srd521.ccby.v1";
const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const catalogRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const FACE = (10 - 1) / 20;
const face = () => FACE;
const HP = 5000;

const SPELLS: SpellEntity[] = JSON.parse(fs.readFileSync(path.join(catalogRoot, S521, "entities/spell.json"), "utf8"));

function forcedDie(sides: number) {
  return 1 + Math.floor(FACE * sides);
}
function forcedTotal(expr: string): number {
  const m = expr.replace(/\s+/g, "").match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  if (!m) return Number(expr) || 0;
  return Number(m[1]) * forcedDie(Number(m[2])) + (m[3] ? Number(m[3]) : 0);
}
/** scripted d20 faces, then 1s, so a crit or a miss still deals minimum dice. */
function scripted(faces: number[]): () => number {
  const q = [...faces];
  return () => (q.length ? q.shift()! - 1 : 0) / 20;
}
function raw(values: number[]): () => number {
  const q = [...values];
  return () => (q.length ? q.shift()! : 0);
}

const PROFILE = { level: 20, abilityMod: 5 };
function mechOf(spell: SpellEntity, castLevel?: number) {
  return spellResolution(spell, castLevel ?? Number(spell.data?.level ?? 0), PROFILE);
}
function supported(spell: SpellEntity) {
  return Boolean(spellResolution(spell, Number(spell.data?.level ?? 0), PROFILE).group);
}
const SUPPORTED = SPELLS.filter(supported);

let app: ReturnType<typeof createTestApp>;
let registry: CatalogRegistry;
let campaignId = "";
let sessionId = "";
let casterId = "";
let combatId = "";
let saveDC = 19;
let attackBonus = 11;

const BANDIT = "bandit";
const BANDIT_2 = "bandit-2";
const BANDIT_3 = "bandit-3";
const SHRUB = "shrub";
const BEETLE = "beetle";
const DRETCH = "dretch";

function sheet(extra: Record<string, unknown> = {}) {
  const cantrips = SPELLS.filter((s) => Number(s.data?.level ?? 0) === 0).map((s) => s.slug);
  const leveled = SPELLS.filter((s) => Number(s.data?.level ?? 0) > 0).map((s) => s.slug);
  return {
    classSlug: "wizard",
    level: 20,
    maxHp: 200,
    currentHp: 80,
    ac: 12,
    abilities: { str: 8, dex: 14, con: 10, int: 20, wis: 10, cha: 10 },
    proficiencyBonus: 6,
    saveProficiencies: ["int", "wis"],
    inventory: [
      { slug: "dagger", name: "Dagger", qty: 1 },
      { slug: "light-crossbow", name: "Light Crossbow", qty: 1 },
    ],
    spellbook: {
      cantrips,
      known: leveled,
      prepared: leveled,
      slotsUsed: {},
      pactUsed: 0,
      freeUsed: [],
      concentration: null,
    },
    ...extra,
  };
}

function resetSheet(extra?: Record<string, unknown>) {
  saveSheet(app.db, casterId, sheet(extra) as any);
}
function hpOf(id: string) {
  return combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === id)!.hp;
}
function setHp(id: string, hp: number) {
  combatSvc.combatSetHp(combatId, id, hp);
}
function tempOf(id: string) {
  return combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === id)!.tempHp ?? 0;
}
function maxOf(id: string) {
  return combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === id)!.maxHp;
}
function ready(hp = HP) {
  resetSheet();
  const summoned = new Set(combatSvc.getCombat(combatId)!.combatants.filter((c) => c.summonedBy).map((c) => c.id));
  combatSvc.mutateCombat(combatId, (s) => ({
    ...s,
    riders: [],
    combatants: s.combatants.filter((c) => !c.summonedBy).map((c) => ({ ...c, conditions: [], tempHp: 0, maxHp: c.isPc ? 200 : HP, grappledBy: null, grappling: null, used: undefined })),
  }));
  for (const id of [BANDIT, BANDIT_2, BANDIT_3, SHRUB, BEETLE, DRETCH, casterId]) setHp(id, hp);
  const map = getActiveMap(app.db, campaignId);
  if (map && (summoned.size || map.templates.some((t) => t.tickDamage) || map.tokens.some((t) => !t.combatantId))) {
    saveMap(app.db, { ...map, tokens: map.tokens.filter((t) => t.combatantId && !summoned.has(t.combatantId)), templates: map.templates.filter((t) => !t.tickDamage) }, "ready");
  }
}

const ctx = () => ({ db: app.db, registry, catalogId: S521, campaignId, rng: face, barks: false as const });

function castClassic(spell: SpellEntity, targetIds: string[], opts: { slotLevel?: number; rng?: () => number; choice?: string } = {}) {
  return resolveSpellTargets(combatId, casterId, spell.slug, targetIds, { ...ctx(), rng: opts.rng ?? face, sessionId, slotLevel: opts.slotLevel, choice: opts.choice });
}

function castSim(spell: SpellEntity, targetId: string, opts: { slotLevel?: number; rng?: () => number; choice?: string } = {}) {
  beginPlanning({ combatId, campaignId, sessionId, round: combatSvc.getCombat(combatId)!.round, timerSec: 30 });
  upsertIntent(combatId, {
    combatantId: casterId,
    name: "Mira",
    isPc: true,
    kind: "cast",
    label: spell.name,
    spellSlug: spell.slug,
    targetId,
    choice: opts.choice ?? null,
  });
  // slot level is chosen inside castFromSpellbook from the request; the intent path casts at base level.
  buildResolve(combatId);
  const st = advanceBeat(combatId, { ...ctx(), rng: opts.rng ?? face });
  const summary = st.beats[0]?.summary ?? "";
  clearSimPlan(combatId);
  return summary;
}

function assertSpell(spell: SpellEntity, text: string, before: number, after: number) {
  const m = mechOf(spell);
  const book = (getCharacter(app.db, casterId)!.sheet as any).spellbook;
  const lvl = Number(spell.data?.level ?? 0);
  if (lvl === 0) expect(book.slotsUsed?.[String(lvl)] ?? 0, spell.name).toBe(0);
  else expect(book.slotsUsed?.[String(lvl)], spell.name).toBe(1);
  if (spell.data?.concentration) expect(book.concentration?.slug, spell.name).toBe(spell.slug);
  else expect(book.concentration, spell.name).toBeFalsy();
  if (spell.slug === "magic-missile") {
    const per = forcedDie(4) + 1;
    expect(before - after, text).toBe(per * 3);
    expect(text.toLowerCase()).toContain("force");
    return;
  }
  if (m.heal) {
    const expr = String(m.heal).replace(/\s+/g, "").replace(/\+mod$/i, "+5");
    if (expr === "all") expect(after, text).toBe(HP);
    else expect(after - before, text).toBe(forcedTotal(expr));
    expect(text.toLowerCase()).toContain("heals");
    return;
  }
  if (m.attack) {
    const each = m.damage ? forcedTotal(String(m.damage)) : 0;
    const beams = spellBeamCount(spell.textMarkdown, 20);
    expect(text.toLowerCase(), text).toMatch(/hits/);
    expect(before - after, text).toBe(each * beams);
    if (m.damageType) expect(text.toLowerCase()).toContain(String(m.damageType));
    return;
  }
  if (m.save) {
    expect(text, text).toContain(`DC ${saveDC}`);
    expect(text.toLowerCase()).toContain("fails the save");
    if (m.damage) {
      expect(before - after, text).toBe(forcedTotal(String(m.damage)));
      if (m.damageType) expect(text.toLowerCase()).toContain(String(m.damageType));
    } else expect(after, text).toBe(before);
    return;
  }
  if (m.damage) {
    expect(before - after, text).toBe(forcedTotal(String(m.damage)));
    if (m.damageType) expect(text.toLowerCase()).toContain(String(m.damageType));
    return;
  }
  expect(text.toLowerCase(), text).toContain(spell.name.toLowerCase());
  if (!m.damage && !m.heal && !m.attack) expect(after, text).toBe(before);
}

beforeAll(async () => {
  registry = new CatalogRegistry();
  const l = loadCatalogFromDisk(catalogRoot, S521);
  registry.register(S521, { manifest: l.manifest, index: l.index, rules: l.rules });
  app = createTestApp();
  const dm = await registerUser(app.app, { displayName: "DM" });
  const player = await registerUser(app.app, { displayName: "Pat" });
  const campaign = await createCampaign(app.app, dm.token, { catalogId: S521 });
  campaignId = campaign.id;
  const { code } = await (await app.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await app.app.request("/api/join", { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const character = await (
    await app.app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: H(player.token),
      body: JSON.stringify({ name: "Mira", speciesSlug: "human", classSlug: "wizard", level: 1, maxHp: 8, currentHp: 8, ac: 12, abilities: { int: 16 } }),
    })
  ).json();
  casterId = character.id;
  const session = await (await app.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  sessionId = session.id;
  resetSheet();
  const book = (await import("../src/services/spellbook")).spellbookContext(registry, getCharacter(app.db, casterId)! as any);
  saveDC = book.profile.saveDC ?? 19;
  attackBonus = book.profile.attackBonus ?? 11;
  const foe = (id: string, name: string, slug: string) => ({ id, name, initiative: 5, hp: HP, maxHp: HP, isPc: false, monsterSlug: slug });
  const combat = combatSvc.startCombat(sessionId, [
    { id: casterId, name: "Mira", initiative: 20, hp: 200, maxHp: 200, isPc: true },
    foe(BANDIT, "Bandit", "bandit"),
    foe(BANDIT_2, "Bandit 2", "bandit"),
    foe(BANDIT_3, "Bandit 3", "bandit"),
    foe(SHRUB, "Awakened Shrub", "awakened-shrub"),
    foe(BEETLE, "Giant Fire Beetle", "giant-fire-beetle"),
    foe(DRETCH, "Dretch", "dretch"),
  ], { combatMode: "classic" });
  combatId = combat.id;
  const map = createMap(app.db, campaignId, { mode: "blank", cols: 30, rows: 10, name: "Bench", biome: "road" }, { activate: true, placeParty: false, fog: false });
  saveMap(app.db, {
    ...map,
    tokens: [
      { id: "pc", name: "Mira", kind: "pc", x: 2, y: 2, size: 1, characterId: casterId, combatantId: casterId, hp: 200, maxHp: 200, speedFt: 30 },
      { id: "t1", name: "Bandit", kind: "monster", x: 3, y: 2, size: 1, combatantId: BANDIT, monsterSlug: "bandit", hp: HP, maxHp: HP, speedFt: 30 },
      { id: "t2", name: "Bandit 2", kind: "monster", x: 4, y: 2, size: 1, combatantId: BANDIT_2, monsterSlug: "bandit", hp: HP, maxHp: HP, speedFt: 30 },
      { id: "t3", name: "Bandit 3", kind: "monster", x: 5, y: 2, size: 1, combatantId: BANDIT_3, monsterSlug: "bandit", hp: HP, maxHp: HP, speedFt: 30 },
      { id: "ts", name: "Awakened Shrub", kind: "monster", x: 3, y: 4, size: 1, combatantId: SHRUB, monsterSlug: "awakened-shrub", hp: HP, maxHp: HP, speedFt: 0 },
      { id: "tb", name: "Giant Fire Beetle", kind: "monster", x: 3, y: 5, size: 1, combatantId: BEETLE, monsterSlug: "giant-fire-beetle", hp: HP, maxHp: HP, speedFt: 0 },
      { id: "td", name: "Dretch", kind: "monster", x: 3, y: 6, size: 1, combatantId: DRETCH, monsterSlug: "dretch", hp: HP, maxHp: HP, speedFt: 0 },
    ],
  }, "bench");
  recordCombat(app.db, campaignId, combat);
});

afterEach(() => {
  try { clearSimPlan(combatId); } catch { /* no window */ }
});
afterAll(() => app?.cleanup());

describe("SRD spell bench", () => {
  it("lists every SRD 5.2.1 spell and a supported subset", () => {
    expect(SPELLS.length).toBe(339);
    expect(SUPPORTED.length).toBe(339);
    expect(saveDC).toBe(19);
    expect(attackBonus).toBe(11);
  });

  for (const spell of SUPPORTED) {
    it(`${spell.name} (classic)`, () => {
      const m = mechOf(spell);
      ready(m.heal ? 100 : HP);
      const target = BANDIT;
      const before = hpOf(target);
      const out = castClassic(spell, [target]);
      assertSpell(spell, out.lines.join(" "), before, hpOf(target));
    });

    it(`${spell.name} (simultaneous)`, () => {
      const m = mechOf(spell);
      ready(m.heal ? 100 : HP);
      const target = BANDIT;
      const before = hpOf(target);
      const text = castSim(spell, target);
      assertSpell(spell, text, before, hpOf(target));
    });
  }
});

describe("spell cases", () => {
  it("Fireball fails the save for 8 fire damage", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    const before = hpOf(BANDIT);
    const out = castClassic(spell, [BANDIT], { rng: scripted([1]) });
    expect(out.lines.join(" ")).toMatch(/fails the save/);
    expect(out.lines.join(" ")).toContain("DC 19");
    expect(before - hpOf(BANDIT)).toBe(8);
  });

  it("a PC Dexterity save includes the ability modifier", () => {
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 200, maxHp: 200 } as any);
    setHp(casterId, 200);
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    const before = hpOf(casterId);
    const out = castClassic(spell, [casterId], { rng: scripted([17]) });
    expect(out.lines.join(" ")).toMatch(/saves/);
    expect(before - hpOf(casterId)).toBe(4);
  });

  it("Fireball on a successful save deals half", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    const before = hpOf(BANDIT);
    const out = castClassic(spell, [BANDIT], { rng: scripted([20]) });
    expect(out.lines.join(" ")).toMatch(/saves/);
    expect(before - hpOf(BANDIT)).toBe(4);
  });

  it("Fireball rolls damage once for every creature in the area", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    const out = castClassic(spell, [BANDIT, BANDIT_2, BANDIT_3], { rng: raw([0.99, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) });
    expect(HP - hpOf(BANDIT)).toBe(13);
    expect(hpOf(BANDIT_2)).toBe(hpOf(BANDIT));
    expect(hpOf(BANDIT_3)).toBe(hpOf(BANDIT));
    expect(out.lines).toHaveLength(3);
  });

  it("Fireball upcast to 4th level adds 1d6 and spends that slot", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    const before = hpOf(BANDIT);
    castClassic(spell, [BANDIT], { slotLevel: 4, rng: scripted([1]) });
    expect(before - hpOf(BANDIT)).toBe(9);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed["4"]).toBe(1);
  });

  it("Fire Bolt scales to 4d10 at level 17 and is 1d10 at level 1", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "fire-bolt")!;
    const before = hpOf(BANDIT);
    castClassic(spell, [BANDIT], { rng: scripted([10]) });
    expect(before - hpOf(BANDIT)).toBe(4);
    resetSheet({ level: 1 });
    setHp(BANDIT, HP);
    castClassic(spell, [BANDIT], { rng: scripted([10]) });
    expect(HP - hpOf(BANDIT)).toBe(1);
  });

  it("Magic Missile is three auto-hit darts of 1d4+1 force", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "magic-missile")!;
    const before = hpOf(BANDIT);
    const out = castClassic(spell, [BANDIT], { rng: scripted([]) });
    expect(before - hpOf(BANDIT)).toBe(6);
    expect(out.lines.join(" ").toLowerCase()).toContain("force");
  });

  it("Magic Missile upcast to 2nd level fires four darts", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "magic-missile")!;
    const before = hpOf(BANDIT);
    castClassic(spell, [BANDIT], { slotLevel: 2, rng: scripted([]) });
    expect(before - hpOf(BANDIT)).toBe(8);
  });

  it("Cure Wounds heals 2d8 plus the spellcasting modifier", () => {
    ready(100);
    const spell = SPELLS.find((s) => s.slug === "cure-wounds")!;
    const before = hpOf(BANDIT);
    const out = castClassic(spell, [BANDIT], { rng: scripted([]) });
    expect(hpOf(BANDIT) - before).toBe(7);
    expect(out.lines.join(" ").toLowerCase()).toContain("heals");
  });

  it("Acid Arrow splashes half the initial damage on a miss", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "acid-arrow")!;
    const before = hpOf(BANDIT);
    const out = castClassic(spell, [BANDIT], { rng: scripted([1]) });
    expect(out.lines.join(" ").toLowerCase()).toMatch(/splash|miss/);
    expect(before - hpOf(BANDIT)).toBe(2);
  });

  it("Eldritch Blast makes one attack per beam at level 17", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "eldritch-blast")!;
    const before = hpOf(BANDIT);
    castClassic(spell, [BANDIT], { rng: raw([0.45, 0, 0.45, 0, 0.45, 0, 0.45, 0]) });
    expect(before - hpOf(BANDIT)).toBe(4);
  });

  it("Fire Bolt against a fire-resistant beetle is halved", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "fire-bolt")!;
    const before = hpOf(BEETLE);
    castClassic(spell, [BEETLE], { rng: scripted([10]) });
    expect(before - hpOf(BEETLE)).toBe(2);
  });

  it("Fire Bolt against a fire-vulnerable shrub is doubled", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "fire-bolt")!;
    const before = hpOf(SHRUB);
    castClassic(spell, [SHRUB], { rng: scripted([10]) });
    expect(before - hpOf(SHRUB)).toBe(8);
  });

  it("Poison Spray deals nothing to a creature immune to poison", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "poison-spray")!;
    castClassic(spell, [DRETCH], { rng: scripted([10]) });
    expect(hpOf(DRETCH)).toBe(HP);
  });

  it("Bless starts concentration and damage can break it", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "bless")!;
    castClassic(spell, [casterId], { rng: scripted([]) });
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.concentration.slug).toBe("bless");
    const map = getActiveMap(app.db, campaignId)!;
    const tok = map.tokens.find((t) => t.characterId === casterId)!;
    damageToken({ db: app.db, registry, catalogId: S521, campaignId, sessionId, userId: "dm", characterId: casterId, rng: scripted([1]) }, map, tok, 22, "slashing");
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.concentration).toBeFalsy();
  });

  it("a successful Constitution save keeps concentration", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "bless")!;
    castClassic(spell, [casterId]);
    const map = getActiveMap(app.db, campaignId)!;
    const tok = map.tokens.find((t) => t.characterId === casterId)!;
    damageToken({ db: app.db, registry, catalogId: S521, campaignId, sessionId, userId: "dm", characterId: casterId, rng: scripted([20]) }, map, tok, 22, "slashing");
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.concentration.slug).toBe("bless");
  });
});

describe("weapon attacks", () => {
  function swing(weapon: string, targetId: string, rng: () => number, extra: Record<string, unknown> = {}) {
    ready();
    if (Object.keys(extra).length) resetSheet(extra);
    setHp(targetId, HP);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: weapon, itemName: weapon, targetId });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng });
    const summary = st.beats[0]?.summary ?? "";
    clearSimPlan(combatId);
    return summary;
  }

  it("melee dagger uses Dexterity because it is finesse", () => {
    const text = swing("dagger", BANDIT, scripted([10]));
    expect(text).toMatch(/hits/i);
    expect(HP - hpOf(BANDIT)).toBe(3);
    expect(text.toLowerCase()).toContain("piercing");
  });

  it("a light crossbow in melee has Disadvantage", () => {
    const text = swing("light crossbow", BANDIT, scripted([10, 15]));
    expect(text).toMatch(/Disadvantage/);
    expect(text.toLowerCase()).toMatch(/ranged attack in melee/);
  });

  it("a light crossbow at range uses Dexterity", () => {
    ready();
    const map = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...map, tokens: map.tokens.map((t) => (t.combatantId === BANDIT ? { ...t, x: 6, y: 2 } : t.combatantId === casterId ? { ...t, speedFt: 0 } : t)) }, "range");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Light Crossbow", itemName: "light crossbow", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([10]) });
    clearSimPlan(combatId);
    const back = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...back, tokens: back.tokens.map((t) => (t.combatantId === BANDIT ? { ...t, x: 3, y: 2 } : t.combatantId === casterId ? { ...t, speedFt: 30, x: 2, y: 2 } : t)) }, "near");
    expect(st.beats[0]?.summary).toMatch(/hits/i);
    expect(HP - hpOf(BANDIT)).toBe(3);
    expect(st.beats[0]?.summary.toLowerCase()).toContain("piercing");
  });

  it("a natural 20 doubles the dagger's dice and not the modifier", () => {
    const text = swing("dagger", BANDIT, scripted([20]));
    expect(text.toLowerCase()).toMatch(/crit/);
    expect(HP - hpOf(BANDIT)).toBe(4);
  });

  it("a melee hit on an unconscious creature within 5 feet is a critical", () => {
    ready();
    combatSvc.combatAddCondition(combatId, BANDIT, "unconscious");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([10]) });
    clearSimPlan(combatId);
    combatSvc.combatRemoveCondition(combatId, BANDIT, "unconscious");
    expect(st.beats[0]?.summary.toLowerCase()).toMatch(/crit/);
    expect(HP - hpOf(BANDIT)).toBe(4);
  });

  it("advantage keeps the higher d20", () => {
    ready();
    combatSvc.combatAddCondition(combatId, BANDIT, "restrained");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([3, 15]) });
    clearSimPlan(combatId);
    combatSvc.combatRemoveCondition(combatId, BANDIT, "restrained");
    expect(st.beats[0]?.summary).toMatch(/Advantage/);
    expect(st.beats[0]?.summary).toMatch(/hits|CRITS/i);
  });

  it("disadvantage at long range keeps the lower d20 and can miss", () => {
    ready();
    const map = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...map, tokens: map.tokens.map((t) => (t.combatantId === BANDIT ? { ...t, x: 22, y: 2 } : t.combatantId === casterId ? { ...t, speedFt: 0 } : t)) }, "far");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Light Crossbow", itemName: "light crossbow", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([18, 2]) });
    clearSimPlan(combatId);
    const back = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...back, tokens: back.tokens.map((t) => (t.combatantId === BANDIT ? { ...t, x: 3, y: 2 } : t.combatantId === casterId ? { ...t, speedFt: 30 } : t)) }, "near");
    expect(st.beats[0]?.summary).toMatch(/Disadvantage/);
    expect(st.beats[0]?.summary.toLowerCase()).toMatch(/miss/);
    expect(hpOf(BANDIT)).toBe(HP);
  });

  it("half cover adds 2 to AC and turns a grazing hit into a miss", () => {
    ready();
    const map = getActiveMap(app.db, campaignId)!;
    const prop = { id: "low-wall", name: "Low wall", kind: "wall", x: 0, y: 0, cells: [{ x: 3, y: 3 }], material: "stone", size: "medium", ac: 15, hp: 20, maxHp: 20, flammable: false, movable: false, heightFt: 3, state: "intact", cover: "half" as const };
    saveMap(app.db, {
      ...map,
      world: { ...(map.world ?? {}), props: [prop] } as any,
      tokens: map.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 3, speedFt: 0 } : t.combatantId === BANDIT ? { ...t, x: 4, y: 3 } : t)),
    }, "cover");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Light Crossbow", itemName: "light crossbow", targetId: BANDIT });
    buildResolve(combatId);
    // d20 2 + 8 = 10, bandit AC 12 + 2 cover = 14, miss. Without cover the same roll still misses AC 12; use a 4 so 4+8=12 hits AC 12 and misses 14.
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([4]) });
    clearSimPlan(combatId);
    expect(st.beats[0]?.summary.toLowerCase()).toMatch(/miss/);
    expect(hpOf(BANDIT)).toBe(HP);
    const bare = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...bare, world: undefined, tokens: bare.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 2, speedFt: 30 } : t.combatantId === BANDIT ? { ...t, x: 3, y: 2 } : t)) }, "clear");
  });

  it("total cover makes the attack miss", () => {
    ready();
    resetSheet({ dmIgnoreLos: true });
    const map = getActiveMap(app.db, campaignId)!;
    const prop = { id: "wall", name: "Wall", kind: "wall", x: 3, y: 3, cells: [{ x: 3, y: 3 }], material: "stone", size: "medium", ac: 15, hp: 50, maxHp: 50, flammable: false, movable: false, heightFt: 10, state: "intact", cover: "total" as const };
    saveMap(app.db, {
      ...map,
      world: { ...(map.world ?? {}), props: [prop] } as any,
      tokens: map.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 3, speedFt: 0 } : t.combatantId === BANDIT ? { ...t, x: 4, y: 3 } : t)),
    }, "total");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Light Crossbow", itemName: "light crossbow", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([20]) });
    clearSimPlan(combatId);
    expect(st.beats[0]?.summary.toLowerCase()).toMatch(/total cover/);
    expect(hpOf(BANDIT)).toBe(HP);
    const bare = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...bare, world: undefined, tokens: bare.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 2, speedFt: 30 } : t.combatantId === BANDIT ? { ...t, x: 3, y: 2 } : t)) }, "clear");
  });

  it("piercing resistance halves a dagger", () => {
    const text = swing("dagger", SHRUB, scripted([10]));
    expect(text).toMatch(/hits/i);
    expect(HP - hpOf(SHRUB)).toBe(1);
  });

  it("an unarmed strike with a negative Strength modifier deals 0", () => {
    ready();
    resetSheet({ inventory: [] });
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Unarmed Strike", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([10]) });
    clearSimPlan(combatId);
    expect(st.beats[0]?.summary).toMatch(/hits|Unarmed/i);
    expect(hpOf(BANDIT)).toBe(HP);
  });

  it("Shield adds 5 AC and turns the bandit's hit into a miss", () => {
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 200, maxHp: 200 } as any);
    setHp(casterId, 200);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "attack", label: "Scimitar", targetId: casterId });
    buildResolve(combatId);
    const reactions = buildReactions(combatId, { db: app.db, campaignId });
    const shield = reactions.find((r) => r.kind === "shield");
    expect(shield).toBeTruthy();
    resolveReaction(combatId, shield!.id, "taken", ctx());
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([10]) });
    clearSimPlan(combatId);
    expect(st.beats[0]?.summary.toLowerCase()).toMatch(/miss/);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed["1"]).toBe(1);
  });

  it("the same bandit roll hits when Shield is not taken", () => {
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 200, maxHp: 200 } as any);
    setHp(casterId, 200);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "attack", label: "Scimitar", targetId: casterId });
    buildResolve(combatId);
    const before = hpOf(casterId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([10]) });
    clearSimPlan(combatId);
    expect(st.beats[0]?.summary, st.beats[0]?.summary).toMatch(/hits|CRITS/i);
    expect(before - hpOf(casterId), st.beats[0]?.summary).toBe(2);
  });

  it("a classic monster turn hits AC and applies typed damage", async () => {
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 200, maxHp: 200 } as any);
    setHp(casterId, 200);
    let guard = 0;
    while (combatSvc.getCombat(combatId)!.combatants[combatSvc.getCombat(combatId)!.turnIndex]?.id !== BANDIT && guard++ < 8) {
      combatSvc.combatNextTurn(combatId);
    }
    recordCombat(app.db, campaignId, combatSvc.getCombat(combatId)!);
    const map = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...map, tokens: map.tokens.map((t) => (t.combatantId === BANDIT ? { ...t, x: 3, y: 2 } : t.combatantId === casterId ? { ...t, x: 2, y: 2 } : t)) }, "classic");
    const before = hpOf(casterId);
    const turn = await autoMonsterTurn({ db: app.db, registry, catalogId: S521, campaignId, sessionId, userId: "dm", characterId: casterId, rng: scripted([10]) }, { silent: true });
    const line = (turn?.lines ?? []).join(" ");
    expect(line).toMatch(/hit/i);
    expect(before - hpOf(casterId)).toBe(2);
  });

  it("three-quarters cover adds 5 to AC", () => {
    ready();
    const map = getActiveMap(app.db, campaignId)!;
    const prop = { id: "high-wall", name: "High wall", kind: "wall", x: 0, y: 0, cells: [{ x: 3, y: 3 }], material: "stone", size: "medium", ac: 15, hp: 20, maxHp: 20, flammable: false, movable: false, heightFt: 5, state: "intact", cover: "three_quarters" as const };
    saveMap(app.db, {
      ...map,
      world: { ...(map.world ?? {}), props: [prop] } as any,
      tokens: map.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 3, speedFt: 0 } : t.combatantId === BANDIT ? { ...t, x: 4, y: 3 } : t)),
    }, "tq");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Light Crossbow", itemName: "light crossbow", targetId: BANDIT });
    buildResolve(combatId);
    // 8 + 8 = 16. That hits AC 14 (half cover) and misses AC 17 (three-quarters).
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([8]) });
    clearSimPlan(combatId);
    expect(st.beats[0]?.summary.toLowerCase()).toMatch(/miss/);
    expect(hpOf(BANDIT)).toBe(HP);
    const bare = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...bare, world: undefined, tokens: bare.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 2, speedFt: 30 } : t.combatantId === BANDIT ? { ...t, x: 3, y: 2 } : t)) }, "clear");
  });
});

describe("deferred rules", () => {
  it("nonmagical bludgeoning, piercing, and slashing is halved and a magical attack is not", () => {
    const phrase = ["bludgeoning, piercing, and slashing from nonmagical attacks"];
    expect(adjustedDamage(10, "slashing", { resistances: phrase }, { attack: true, magical: false })).toBe(5);
    expect(adjustedDamage(10, "piercing", { resistances: phrase }, { attack: true, magical: true })).toBe(10);
    expect(adjustedDamage(10, "slashing", { resistances: ["bludgeoning, piercing, and slashing from nonmagical weapons that aren't silvered"] }, { attack: true, magical: false, silvered: true })).toBe(10);
    ready();
    saveSheet(app.db, casterId, { ...sheet(), damageResistances: phrase, currentHp: 200, maxHp: 200 } as any);
    setHp(casterId, 200);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "attack", label: "Scimitar", targetId: casterId });
    buildResolve(combatId);
    const before = hpOf(casterId);
    advanceBeat(combatId, { ...ctx(), rng: scripted([10]) });
    clearSimPlan(combatId);
    expect(before - hpOf(casterId)).toBe(1);
  });

  it("Counterspell cancels the cast and does not spend the spell's slot", () => {
    ready();
    castFromSpellbook(app.db, registry, casterId, { slug: "counterspell", sessionId });
    armCounterspell({ combatId, casterId, dc: saveDC });
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    const before = hpOf(BANDIT);
    const out = castClassic(spell, [BANDIT], { rng: scripted([1]) });
    expect(out.lines.join(" ")).toMatch(/slot is not spent/);
    expect(hpOf(BANDIT)).toBe(before);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed["3"]).toBe(1);
  });

  it("Counterspell lets the spell through when the Constitution save succeeds", () => {
    ready();
    castFromSpellbook(app.db, registry, casterId, { slug: "counterspell", sessionId });
    armCounterspell({ combatId, casterId, dc: saveDC });
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    const before = hpOf(BANDIT);
    castClassic(spell, [BANDIT], { rng: scripted([20, 1]) });
    expect(before - hpOf(BANDIT)).toBe(8);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed["3"]).toBe(2);
  });

  it("Hold Person applies Paralyzed and a later save can end it", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "hold-person")!;
    const out = castClassic(spell, [BANDIT], { rng: scripted([1]) });
    expect(out.lines.join(" ").toLowerCase()).toMatch(/paralyzed/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions).toContain("paralyzed");
    const kept = applyTick(combatId, BANDIT, "end", { ...ctx(), rng: scripted([1]) });
    expect(kept.join(" ")).toMatch(/keeps paralyzed/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions).toContain("paralyzed");
    const ended = applyTick(combatId, BANDIT, "end", { ...ctx(), rng: scripted([20]) });
    expect(ended.join(" ")).toMatch(/ends paralyzed/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions).not.toContain("paralyzed");
  });

  it("Acid Arrow deals its later damage at the end of the target's next turn", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "acid-arrow")!;
    const before = hpOf(BANDIT);
    castClassic(spell, [BANDIT], { rng: scripted([15]) });
    expect(before - hpOf(BANDIT)).toBe(4);
    applyTick(combatId, BANDIT, "end", { ...ctx(), rng: scripted([]) });
    expect(before - hpOf(BANDIT)).toBe(6);
  });

  it("Conjure Celestial can choose searing light", () => {
    ready();
    const spell = SPELLS.find((s) => s.slug === "conjure-celestial")!;
    const before = hpOf(BANDIT);
    const out = castClassic(spell, [BANDIT], { rng: scripted([1]), choice: "searing" });
    expect(out.lines.join(" ").toLowerCase()).toMatch(/fails the save/);
    expect(before - hpOf(BANDIT)).toBe(6);
    ready(100);
    const healed = hpOf(BANDIT);
    castClassic(spell, [BANDIT], { rng: scripted([]), choice: "healing" });
    expect(hpOf(BANDIT) - healed).toBeGreaterThan(0);
  });

  it("death saves stabilize, kill, recover, and count damage at 0 HP", () => {
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 5, maxHp: 200, deathSaves: { success: 0, fail: 0 } } as any);
    setHp(casterId, 5);
    const spell = SPELLS.find((s) => s.slug === "fireball")!;
    castClassic(spell, [casterId], { rng: scripted([1]) });
    expect(hpOf(casterId)).toBe(0);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === casterId)!.conditions).toContain("unconscious");
    expect((getCharacter(app.db, casterId)!.sheet as any).deathSaves).toMatchObject({ success: 0, fail: 0 });
    const one = rollCombatDeathSave(combatId, casterId, { ...ctx(), rng: scripted([12]) });
    expect(one?.saves.success).toBe(1);
    rollCombatDeathSave(combatId, casterId, { ...ctx(), rng: scripted([10]) });
    const stable = rollCombatDeathSave(combatId, casterId, { ...ctx(), rng: scripted([10]) });
    expect(stable?.saves.stable).toBe(true);
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 0, maxHp: 200, deathSaves: { success: 0, fail: 0 } } as any);
    setHp(casterId, 0);
    const crit = hurtCombatant(combatId, casterId, 8, { ...ctx(), crit: true });
    expect(crit).toBe(0);
    expect((getCharacter(app.db, casterId)!.sheet as any).deathSaves.fail).toBe(2);
    expect(listEvents(app.db, sessionId).some((e) => /damaged at 0 hit points: two death save failures/.test(String(e.payload?.text ?? "")))).toBe(true);
    const nat1 = rollCombatDeathSave(combatId, casterId, { ...ctx(), rng: scripted([1]) });
    expect(nat1?.saves.dead).toBe(true);
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 0, maxHp: 200, deathSaves: { success: 0, fail: 0 } } as any);
    setHp(casterId, 0);
    const up = rollCombatDeathSave(combatId, casterId, { ...ctx(), rng: scripted([20]) });
    expect(up?.regain).toBe(1);
    expect(hpOf(casterId)).toBe(1);
    expect((getCharacter(app.db, casterId)!.sheet as any).deathSaves.dead).toBeFalsy();
  });
});

describe("SRD text that used to be simplified", () => {
  const spell = (slug: string) => SPELLS.find((s) => s.slug === slug)!;

  it("temporary hit points do not stack, absorb damage, and are not healing", () => {
    for (const mode of ["classic", "simultaneous"] as const) {
      ready();
      const cast = mode === "classic" ? castClassic(spell("false-life"), [BANDIT]) : null;
      if (mode === "simultaneous") castSim(spell("false-life"), BANDIT);
      else expect(cast!.lines.join(" ")).toMatch(/temporary/i);
      expect(tempOf(BANDIT)).toBe(8);
      expect(hpOf(BANDIT)).toBe(HP);
    }
    ready();
    castClassic(spell("false-life"), [BANDIT]);
    hurtCombatant(combatId, BANDIT, 3, ctx());
    expect(tempOf(BANDIT)).toBe(5);
    expect(hpOf(BANDIT)).toBe(HP);
    castClassic(spell("false-life"), [BANDIT]);
    expect(tempOf(BANDIT)).toBe(8);
    setHp(BANDIT, 100);
    const healed = hpOf(BANDIT);
    castClassic(spell("cure-wounds"), [BANDIT]);
    expect(hpOf(BANDIT)).toBeGreaterThan(healed);
    expect(tempOf(BANDIT)).toBe(8);
    const beforeHurt = hpOf(BANDIT);
    hurtCombatant(combatId, BANDIT, 20, ctx());
    expect(tempOf(BANDIT)).toBe(0);
    expect(hpOf(BANDIT)).toBe(beforeHurt - 12);
    ready();
    castClassic(spell("heroism"), [BANDIT]);
    expect(tempOf(BANDIT)).toBe(0);
    applyTick(combatId, BANDIT, "start", ctx());
    expect(tempOf(BANDIT)).toBe(5);
  });

  it("Bless adds 1d4 and Bane subtracts 1d4", () => {
    ready();
    castClassic(spell("bless"), [casterId]);
    const bolt = castClassic(spell("guiding-bolt"), [BANDIT], { rng: scripted([10, 20]) });
    expect(bolt.dmLines.join(" ")).toContain("25");
    ready();
    castSim(spell("bless"), casterId);
    const bolt2 = castClassic(spell("guiding-bolt"), [BANDIT], { rng: scripted([10, 20]) });
    expect(bolt2.dmLines.join(" ")).toContain("25");
    ready();
    castClassic(spell("bane"), [BANDIT], { rng: scripted([1]) });
    const saved = castClassic(spell("fireball"), [BANDIT], { rng: scripted([10, 20]) });
    expect(saved.lines.join(" ")).toContain("7 vs DC 19");
    ready();
    castSim(spell("bane"), BANDIT);
    const saved2 = castClassic(spell("fireball"), [BANDIT], { rng: scripted([10, 20]) });
    expect(saved2.lines.join(" ")).toContain("7 vs DC 19");
  });

  it("Mage Armor is 13 + Dex until armor is worn", () => {
    for (const mode of ["classic", "simultaneous"] as const) {
      ready();
      if (mode === "classic") castClassic(spell("mage-armor"), [casterId]);
      else castSim(spell("mage-armor"), casterId);
      expect(acOf(combatId, casterId, ctx())).toBe(15);
    }
    saveSheet(app.db, casterId, { ...sheet(), inventory: [{ slug: "leather-armor", name: "Leather Armor", qty: 1, equipped: true }] } as any);
    expect(acOf(combatId, casterId, ctx())).toBe(12);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === casterId)!.conditions).not.toContain("mage-armor");
  });

  it("summons place ally tokens and leave when concentration ends", () => {
    ready();
    castClassic(spell("find-familiar"), [casterId]);
    const cat = combatSvc.getCombat(combatId)!.combatants.find((c) => c.summonSpell === "find-familiar");
    expect(cat?.monsterSlug).toBe("cat");
    expect(cat?.side).toBe("ally");
    expect(cat?.hp).toBe(2);
    const map = getActiveMap(app.db, campaignId)!;
    const tok = map.tokens.find((t) => t.combatantId === cat!.id);
    expect(tok).toBeTruthy();
    expect(tok!.x).toBeGreaterThanOrEqual(0);
    expect(tok!.x).toBeLessThan(map.cols);
    expect(tok!.y).toBeGreaterThanOrEqual(0);
    expect(tok!.y).toBeLessThan(map.rows);
    castSim(spell("unseen-servant"), casterId);
    const servant = combatSvc.getCombat(combatId)!.combatants.find((c) => c.summonSpell === "unseen-servant");
    expect(servant?.hp).toBe(1);
    expect(servant?.side).toBe("ally");
    ready();
    castClassic(spell("summon-dragon"), [casterId]);
    const dragon = combatSvc.getCombat(combatId)!.combatants.find((c) => c.summonSpell === "summon-dragon");
    expect(dragon?.hp).toBe(50);
    expect(dragon?.side).toBe("ally");
    const placed = getActiveMap(app.db, campaignId)!.tokens.find((t) => t.combatantId === dragon!.id);
    expect(placed).toBeTruthy();
    endConcentration(app.db, registry, casterId, sessionId);
    expect(combatSvc.getCombat(combatId)!.combatants.some((c) => c.summonSpell === "summon-dragon")).toBe(false);
    expect(getActiveMap(app.db, campaignId)!.tokens.some((t) => t.combatantId === dragon!.id)).toBe(false);
    castSim(spell("summon-dragon"), casterId);
    expect(combatSvc.getCombat(combatId)!.combatants.some((c) => c.summonSpell === "summon-dragon")).toBe(true);
    endConcentration(app.db, registry, casterId, sessionId);
    expect(combatSvc.getCombat(combatId)!.combatants.some((c) => c.summonSpell === "summon-dragon")).toBe(false);
  });

  it("a zone damages a creature in it at the end of its turn, once", () => {
    for (const mode of ["classic", "simultaneous"] as const) {
      ready();
      const before = hpOf(BANDIT);
      if (mode === "classic") castClassic(spell("spirit-guardians"), [BANDIT], { rng: scripted([1]) });
      else castSim(spell("spirit-guardians"), BANDIT);
      const castDrop = before - hpOf(BANDIT);
      expect(castDrop).toBeGreaterThan(0);
      const mid = hpOf(BANDIT);
      applyTick(combatId, BANDIT, "end", { ...ctx(), rng: scripted([1]) });
      expect(mid - hpOf(BANDIT)).toBe(3);
      const held = hpOf(BANDIT);
      applyTick(combatId, BANDIT, "end", { ...ctx(), rng: scripted([1]) });
      expect(hpOf(BANDIT)).toBe(held);
    }
    ready();
    castClassic(spell("spirit-guardians"), [BANDIT], { rng: scripted([1]) });
    const map = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...map, tokens: map.tokens.map((t) => (t.combatantId === DRETCH ? { ...t, speedFt: 30 } : t)) }, "enter");
    const outside = hpOf(DRETCH);
    beginPlanning({ combatId, campaignId, sessionId, round: combatSvc.getCombat(combatId)!.round, timerSec: 30 });
    upsertIntent(combatId, { combatantId: DRETCH, name: "Dretch", isPc: false, kind: "move", label: "Move", path: [{ x: 3, y: 6 }, { x: 2, y: 5 }] });
    upsertIntent(combatId, { combatantId: DRETCH, name: "Dretch", isPc: false, kind: "move", label: "Move again", path: [{ x: 2, y: 5 }, { x: 2, y: 4 }] });
    buildResolve(combatId);
    advanceBeat(combatId, { ...ctx(), rng: scripted([1]) });
    expect(outside - hpOf(DRETCH)).toBe(3);
    const stayed = hpOf(DRETCH);
    advanceBeat(combatId, { ...ctx(), rng: scripted([1]) });
    clearSimPlan(combatId);
    expect(hpOf(DRETCH)).toBe(stayed);
    const back = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...back, tokens: back.tokens.map((t) => (t.combatantId === DRETCH ? { ...t, x: 3, y: 6, speedFt: 0 } : t)) }, "reset");
  });

  it("Heat Metal repeats when the caster spends the bonus action", () => {
    for (const mode of ["classic", "simultaneous"] as const) {
      ready();
      const before = hpOf(BANDIT);
      if (mode === "classic") castClassic(spell("heat-metal"), [BANDIT], { rng: scripted([1]) });
      else castSim(spell("heat-metal"), BANDIT);
      expect(before - hpOf(BANDIT)).toBeGreaterThan(0);
      const mid = hpOf(BANDIT);
      const again = takeSpellRepeat(combatId, casterId, { ...ctx(), rng: scripted([]) });
      expect(again?.damage).toBe(2);
      expect(mid - hpOf(BANDIT)).toBe(2);
      expect(takeSpellRepeat(combatId, casterId, ctx())?.damage).toBe(0);
    }
  });

  it("Aid raises current and maximum hit points, including the upcast", () => {
    ready(100);
    castClassic(spell("aid"), [BANDIT]);
    expect(hpOf(BANDIT)).toBe(105);
    expect(maxOf(BANDIT)).toBe(HP + 5);
    ready(100);
    castClassic(spell("aid"), [BANDIT], { slotLevel: 3 });
    expect(hpOf(BANDIT)).toBe(110);
    expect(maxOf(BANDIT)).toBe(HP + 10);
    ready(100);
    castSim(spell("aid"), BANDIT);
    expect(hpOf(BANDIT)).toBe(105);
    expect(maxOf(BANDIT)).toBe(HP + 5);
  });

  it("Vampiric Touch heals the caster for half the necrotic damage", () => {
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 40, maxHp: 200 } as any);
    setHp(casterId, 40);
    const before = hpOf(BANDIT);
    const out = castClassic(spell("vampiric-touch"), [BANDIT], { rng: scripted([15]) });
    expect(before - hpOf(BANDIT)).toBe(3);
    expect(hpOf(casterId)).toBe(41);
    expect(out.lines.join(" ")).toMatch(/regains 1/);
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 40, maxHp: 200 } as any);
    setHp(casterId, 40);
    const simBefore = hpOf(BANDIT);
    castSim(spell("vampiric-touch"), BANDIT);
    expect(simBefore - hpOf(BANDIT)).toBe(9);
    expect(hpOf(casterId)).toBe(44);
  });

  it("Mass Heal divides 700 hit points across the chosen creatures", () => {
    ready(100);
    castClassic(spell("mass-heal"), [BANDIT, BANDIT_2]);
    expect(hpOf(BANDIT)).toBe(450);
    expect(hpOf(BANDIT_2)).toBe(450);
    ready(100);
    castSim(spell("mass-heal"), BANDIT);
    expect(hpOf(BANDIT)).toBe(800);
  });
});

describe("playtest retest of 600160d", () => {
  const spell = (slug: string) => SPELLS.find((s) => s.slug === slug)!;
  const used = (level: string) => (getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed?.[level] ?? 0;
  const deathRolls = () => listEvents(app.db, sessionId).filter((e) => e.kind === "roll" && /death save/i.test(String(e.payload?.text ?? "")));

  it("Shield is not offered for the caster's own spell, and declining spends no slot", () => {
    for (const slug of ["false-life", "find-familiar"] as const) {
      ready();
      beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
      upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "cast", label: spell(slug).name, spellSlug: slug, targetId: casterId });
      buildResolve(combatId);
      const offered = buildReactions(combatId, { db: app.db, campaignId });
      expect(offered.some((r) => r.kind === "shield"), slug).toBe(false);
      advanceBeat(combatId, ctx());
      clearSimPlan(combatId);
      expect(used("1"), slug).toBe(1);
    }
    ready();
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "attack", label: "Scimitar", targetId: casterId });
    buildResolve(combatId);
    const attack = buildReactions(combatId, { db: app.db, campaignId }).find((r) => r.kind === "shield");
    expect(attack).toBeTruthy();
    resolveReaction(combatId, attack!.id, "skipped", ctx());
    clearSimPlan(combatId);
    expect(used("1")).toBe(0);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "cast", label: "Magic Missile", spellSlug: "magic-missile", targetId: casterId });
    buildResolve(combatId);
    expect(buildReactions(combatId, { db: app.db, campaignId }).some((r) => r.kind === "shield")).toBe(true);
    clearSimPlan(combatId);
    expect(used("1")).toBe(0);
  });

  it("a creature at 0 HP rolls a death save at the start of each turn, and the roll is in the log", () => {
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 0, maxHp: 200, deathSaves: { success: 0, fail: 0 } } as any);
    setHp(casterId, 0);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatMode: "classic", turnIndex: s.combatants.length - 1, announcements: [] }));
    const before = deathRolls().length;
    for (const face of [4, 4, 9]) {
      crossTurn(combatId, { ...ctx(), rng: scripted([face]) });
      combatSvc.mutateCombat(combatId, (s) => ({ ...s, turnIndex: s.combatants.length - 1 }));
    }
    const rolls = deathRolls().slice(before);
    expect(rolls.map((e) => String(e.payload?.text))).toEqual([
      "Mira death save: 4 — failure (1 failed).",
      "Mira death save: 4 — failure (2 failed).",
      "Mira death save: 9 — failure, and dies.",
    ]);
    expect((getCharacter(app.db, casterId)!.sheet as any).deathSaves.dead).toBe(true);
    ready();
    saveSheet(app.db, casterId, { ...sheet(), currentHp: 0, maxHp: 200, deathSaves: { success: 0, fail: 0 } } as any);
    setHp(casterId, 0);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatMode: "simultaneous", announcements: [] }));
    beginPlanning({ combatId, campaignId, sessionId, round: combatSvc.getCombat(combatId)!.round, timerSec: 30 });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([12]) });
    clearSimPlan(combatId);
    expect(st.beats.some((b) => /death save: 12 — success/i.test(b.summary))).toBe(true);
    expect(deathRolls().at(-1)?.payload?.text).toMatch(/death save: 12 — success/);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatMode: "classic" }));
  });

  it("Flaming Sphere stays on the map, ticks at end of turn, rams, and leaves with concentration", () => {
    for (const mode of ["classic", "simultaneous"] as const) {
      ready();
      const before = hpOf(BANDIT);
      if (mode === "classic") castClassic(spell("flaming-sphere"), [BANDIT]);
      else castSim(spell("flaming-sphere"), BANDIT);
      const map = getActiveMap(app.db, campaignId)!;
      const zone = map.templates.find((t) => t.spellSlug === "flaming-sphere");
      expect(zone?.shape, mode).toBe("sphere");
      expect(zone?.sizeFt, mode).toBe(5);
      expect(map.tokens.some((t) => t.name === "Flaming Sphere"), mode).toBe(true);
      expect(hpOf(BANDIT), mode).toBe(before);
    }
    const bandit = getActiveMap(app.db, campaignId)!.tokens.find((t) => t.combatantId === BANDIT)!;
    const before = hpOf(BANDIT);
    const ram = moveSpellZone(combatId, casterId, bandit.x, bandit.y, { ...ctx(), rng: scripted([1]) });
    expect(ram?.damage).toBe(2);
    expect(ram?.note).toMatch(/rams/);
    expect(moveSpellZone(combatId, casterId, bandit.x, bandit.y, ctx())?.damage).toBe(0);
    applyTick(combatId, BANDIT, "end", { ...ctx(), rng: scripted([1]) });
    expect(before - hpOf(BANDIT)).toBe(4);
    const held = hpOf(BANDIT);
    applyTick(combatId, BANDIT, "end", { ...ctx(), rng: scripted([1]) });
    expect(hpOf(BANDIT)).toBe(held);
    endConcentration(app.db, registry, casterId, sessionId);
    const after = getActiveMap(app.db, campaignId)!;
    expect(after.templates.some((t) => t.spellSlug === "flaming-sphere")).toBe(false);
    expect(after.tokens.some((t) => t.name === "Flaming Sphere")).toBe(false);
    expect(mechOf(spell("wall-of-fire")).zoneTick?.when).toBe("end");
    expect(mechOf(spell("moonbeam")).zoneTick?.when).toBe("end");
  });
});

function park() {
  const map = getActiveMap(app.db, campaignId);
  if (!map) return;
  const home: Record<string, [number, number]> = { [casterId]: [2, 2], [BANDIT]: [3, 2], [BANDIT_2]: [4, 2], [BANDIT_3]: [5, 2] };
  saveMap(app.db, { ...map, tokens: map.tokens.map((t) => (t.combatantId && home[t.combatantId] ? { ...t, x: home[t.combatantId]![0], y: home[t.combatantId]![1], movedFt: 0 } : t)) }, "park");
  combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => ({ ...c, used: undefined })) }));
}

function spell(slug: string) {
  const s = SPELLS.find((x) => x.slug === slug);
  if (!s) throw new Error(slug);
  return s;
}

function addAlly(id: string, name: string, x: number, y: number, extra: Record<string, unknown> = {}) {
  combatSvc.combatAddCombatant(combatId, {
    id, name, initiative: 1, hp: 30, maxHp: 30, isPc: false, side: "ally", summonedBy: casterId, disposition: "friendly", ...extra,
  });
  const map = getActiveMap(app.db, campaignId)!;
  saveMap(app.db, { ...map, tokens: [...map.tokens.filter((t) => t.id !== `tok-${id}`), { id: `tok-${id}`, name, kind: "npc", x, y, size: 1, combatantId: id, hp: 30, maxHp: 30, disposition: "friendly", side: "ally", speedFt: 30 }] }, "ally");
}

describe("chosen targets", () => {
  it("blesses three companions and leaves the caster out", () => {
    ready();
    for (const [id, name, x] of [["ally-a", "Ana", 6], ["ally-b", "Bo", 7], ["ally-c", "Cy", 8]] as const) addAlly(id, name, x, 2);
    const out = resolveSpellTargets(combatId, casterId, "bless", ["ally-a", "ally-b", "ally-c"], { ...ctx(), sessionId, strictTargets: true });
    expect(out.lines.join(" ")).toMatch(/Ana/);
    for (const id of ["ally-a", "ally-b", "ally-c"]) expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === id)!.conditions).toContain("bless");
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === casterId)!.conditions).not.toContain("bless");
  });

  it("rejects a fourth Bless target without spending the slot, and an upcast allows four", () => {
    ready();
    for (const [id, name, x] of [["ally-a", "Ana", 6], ["ally-b", "Bo", 7], ["ally-c", "Cy", 8], ["ally-d", "Dee", 9]] as const) addAlly(id, name, x, 2);
    expect(() => resolveSpellTargets(combatId, casterId, "bless", ["ally-a", "ally-b", "ally-c", "ally-d"], { ...ctx(), sessionId, strictTargets: true })).toThrow(/up to 3/);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed["1"] ?? 0).toBe(0);
    resolveSpellTargets(combatId, casterId, "bless", ["ally-a", "ally-b", "ally-c", "ally-d"], { ...ctx(), sessionId, strictTargets: true, slotLevel: 2 });
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "ally-d")!.conditions).toContain("bless");
  });

  it("splits three magic missiles two and one, and does not add the caster", () => {
    ready();
    const beforeA = hpOf(BANDIT);
    const beforeB = hpOf(BANDIT_2);
    const beforeMe = hpOf(casterId);
    resolveSpellTargets(combatId, casterId, "magic-missile", [BANDIT, BANDIT_2], { ...ctx(), rng: scripted([]), sessionId });
    expect(beforeA - hpOf(BANDIT)).toBe(4);
    expect(beforeB - hpOf(BANDIT_2)).toBe(2);
    expect(hpOf(casterId)).toBe(beforeMe);
  });
});

describe("npc hostility", () => {
  it("an attack on a friendly merchant turns them hostile and puts them on the enemy side", () => {
    ready();
    addAlly("merchant", "Shopkeep", 8, 2);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: "merchant" });
    buildResolve(combatId);
    advanceBeat(combatId, { ...ctx(), rng: scripted([1]) });
    const who = combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "merchant")!;
    expect(who.disposition).toBe("hostile");
    expect(who.side).toBe("enemy");
    expect(listEvents(app.db, sessionId).some((e) => String((e.payload as any)?.text ?? "").includes("Shopkeep turns hostile"))).toBe(true);
  });

  it("an unprovoked friendly stays friendly, the DM can flip one, and healing does not", () => {
    ready();
    addAlly("merchant", "Shopkeep", 8, 2);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "attack", label: "Scimitar", targetId: casterId });
    buildResolve(combatId);
    advanceBeat(combatId, ctx());
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "merchant")!.disposition).toBe("friendly");
    resolveSpellTargets(combatId, casterId, "cure-wounds", ["merchant"], { ...ctx(), sessionId });
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "merchant")!.disposition).toBe("friendly");
    const flipped = applyDisposition(app.db, campaignId, combatId, sessionId, "merchant", "hostile");
    expect(flipped?.turned).toBe(true);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "merchant")!.side).toBe("enemy");
  });

  it("area spillover turns a friendly NPC hostile only when they are actually harmed", () => {
    ready();
    addAlly("bystander", "Bystander", 8, 2, { damageImmunities: ["fire"] });
    addAlly("clerk", "Clerk", 9, 2);
    resolveSpellTargets(combatId, casterId, "fireball", ["bystander", "clerk", BANDIT], { ...ctx(), sessionId, areaSpillover: true });
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "bystander")!.disposition).toBe("friendly");
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "clerk")!.disposition).toBe("hostile");
  });
});

describe("2014 combat gaps", () => {
  it("pauses for Shield before damage, and the shield turns 16 into a miss", () => {
    ready();
    saveSheet(app.db, casterId, sheet({ ac: 15, currentHp: 40 }) as any);
    setHp(casterId, 40);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "attack", label: "Longsword", targetId: casterId });
    buildResolve(combatId);
    buildReactions(combatId, { db: app.db, campaignId });
    const paused = advanceBeat(combatId, { ...ctx(), rng: scripted([13]) });
    expect(paused.phase).toBe("reactions");
    expect(hpOf(casterId)).toBe(40);
    const shield = paused.reactions.find((r) => r.kind === "shield")!;
    resolveReaction(combatId, shield.id, "taken", ctx());
    const done = advanceBeat(combatId, { ...ctx(), rng: scripted([13]) });
    expect(done.beats[0]?.summary.toLowerCase()).toMatch(/miss/);
    expect(hpOf(casterId)).toBe(40);
  });

  it("forced movement and Disengage do not provoke; walking out does", () => {
    ready();
    park();
    const leave = [{ x: 2, y: 2 }, { x: 2, y: 4 }];
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "move", label: "shove", path: leave, forced: true });
    expect(buildReactions(combatId, { db: app.db, campaignId }).some((r) => r.kind === "opportunity_attack")).toBe(false);
    clearSimPlan(combatId);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "disengage", label: "Disengage", path: leave });
    expect(buildReactions(combatId, { db: app.db, campaignId }).some((r) => r.kind === "opportunity_attack")).toBe(false);
    clearSimPlan(combatId);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "move", label: "walk", path: leave });
    expect(buildReactions(combatId, { db: app.db, campaignId }).some((r) => r.kind === "opportunity_attack")).toBe(true);
    expect(movementProvokes({ leavesReach: true, forced: true })).toBe(false);
    expect(standCostFt(30)).toBe(15);
    expect(movementProvokes({ leavesReach: false, voluntary: true })).toBe(false);
  });

  it("makes one concentration save per damage source and prone does not break Bless", () => {
    ready();
    saveSheet(app.db, casterId, sheet({ abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 10, cha: 10 } }) as any);
    resolveSpellTargets(combatId, casterId, "bless", [BANDIT], { ...ctx(), sessionId });
    hurtCombatant(combatId, casterId, 22, { ...ctx(), rng: scripted([10]) }, "slashing");
    hurtCombatant(combatId, casterId, 8, { ...ctx(), rng: scripted([1]) }, "fire");
    const text = listEvents(app.db, sessionId).map((e) => String((e.payload as any)?.text ?? "")).join("\n");
    expect(text).toMatch(/DC 11/);
    expect(text).toMatch(/DC 10/);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.concentration).toBeFalsy();
    ready();
    saveSheet(app.db, casterId, sheet({ abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 10, cha: 10 } }) as any);
    resolveSpellTargets(combatId, casterId, "bless", [BANDIT], { ...ctx(), sessionId });
    combatSvc.combatAddCondition(combatId, casterId, "prone");
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.concentration?.slug).toBe("bless");
  });

  it("kills on massive damage, crits a melee hit on an unconscious creature, and stabilises on Medicine", () => {
    ready();
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === casterId ? { ...c, hp: 3, maxHp: 40 } : c)) }));
    saveSheet(app.db, casterId, sheet({ maxHp: 40, currentHp: 3 }) as any);
    hurtCombatant(combatId, casterId, 45, ctx(), "slashing");
    expect((getCharacter(app.db, casterId)!.sheet as any).deathSaves?.dead).toBe(true);
    ready();
    park();
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === casterId ? { ...c, hp: 0, conditions: ["unconscious"] } : c)) }));
    saveSheet(app.db, casterId, sheet({ currentHp: 0, deathSaves: { success: 0, fail: 1, stable: false } }) as any);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "attack", label: "Longsword", targetId: casterId });
    buildResolve(combatId);
    advanceBeat(combatId, { ...ctx(), rng: scripted([15]) });
    expect((getCharacter(app.db, casterId)!.sheet as any).deathSaves?.dead).toBe(true);
    ready();
    setHp(casterId, 0);
    saveSheet(app.db, casterId, sheet({ currentHp: 0, deathSaves: { success: 0, fail: 1, stable: false } }) as any);
    const med = helpDowned({ helpRevives: false }, { targetHp: 0, medicineTotal: 15 });
    expect(med.stable).toBe(true);
    expect(med.hp).toBe(0);
    saveSheet(app.db, casterId, recordStabilized(sheet({ currentHp: 0, conditions: ["unconscious"] }) as any, 0) as any);
    expect(rollCombatDeathSave(combatId, casterId, ctx())?.saves?.stable).toBe(true);
    expect(meleeAutoCrit({ hit: true, ranged: false, distFt: 5, unconscious: true })).toBe(true);
  });

  it("includes allies in a fireball and does not cap the sphere", () => {
    ready();
    addAlly("ally-a", "Ana", 3, 3);
    const before = hpOf("ally-a");
    const out = resolveSpellTargets(combatId, casterId, "fireball", [BANDIT, "ally-a"], { ...ctx(), sessionId });
    expect(out.lines.join(" ")).toMatch(/Ana/);
    expect(hpOf("ally-a")).toBeLessThan(before);
    expect(spellTargeting(spell("fireball"), 3).limit).toBeNull();
    expect(spellTargeting(spell("fireball"), 3).area).toBe(true);
  });

  it("a hidden attacker has advantage and is then seen; Hold Person needs a creature you can see", () => {
    ready();
    combatSvc.combatAddCondition(combatId, casterId, "hidden");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([10]) });
    expect(st.beats[0]?.summary).toMatch(/Advantage/);
    expect(st.beats[0]?.summary).toMatch(/no longer hidden/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === casterId)!.conditions).not.toContain("hidden");
    ready();
    combatSvc.combatAddCondition(combatId, BANDIT, "invisible");
    expect(() => resolveSpellTargets(combatId, casterId, "hold-person", [BANDIT], { ...ctx(), sessionId, strictTargets: true })).toThrow(/cannot see/);
  });

  it("a surprised creature cannot act or react until its turn ends", () => {
    ready();
    park();
    combatSvc.combatAddCombatant(combatId, { id: "scout", name: "Scout", initiative: 1, hp: 20, maxHp: 20, isPc: true, side: "ally", summonedBy: casterId });
    const map = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...map, tokens: [...map.tokens.filter((t) => t.id !== "tok-scout"), { id: "tok-scout", name: "Scout", kind: "pc", x: 2, y: 3, size: 1, combatantId: "scout", hp: 20, maxHp: 20 }] }, "scout");
    combatSvc.combatAddCondition(combatId, BANDIT, "surprised");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "dodge", label: "Dodge" });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "move", label: "step", path: [{ x: 3, y: 2 }, { x: 3, y: 3 }] });
    upsertIntent(combatId, { combatantId: "scout", name: "Scout", isPc: true, kind: "move", label: "walk", path: [{ x: 2, y: 3 }, { x: 2, y: 5 }] });
    buildResolve(combatId);
    const offered = buildReactions(combatId, { db: app.db, campaignId });
    const oa = offered.find((r) => r.kind === "opportunity_attack" && r.reactorId === BANDIT)!;
    expect(oa).toBeTruthy();
    const refused = resolveReaction(combatId, oa.id, "taken", ctx());
    expect(refused.reactions.find((r) => r.id === oa.id)!.summary).toMatch(/surprised/);
    advanceBeat(combatId, ctx());
    const goblin = advanceBeat(combatId, ctx());
    expect(goblin.beats.find((b) => b.combatantId === BANDIT)?.summary).toMatch(/surprised/);
    const taken = resolveReaction(combatId, oa.id, "taken", ctx());
    expect(taken.reactions.find((r) => r.id === oa.id)!.status).toBe("taken");
  });

  it("a paralyzed creature is auto-crit from 5 feet and a second Hold Person keeps them held", () => {
    ready();
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === BANDIT ? { ...c, concentrating: "bless" } : c)) }));
    resolveSpellTargets(combatId, casterId, "hold-person", [BANDIT], { ...ctx(), sessionId });
    const held = combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!;
    expect(held.conditions).toContain("paralyzed");
    expect(held.concentrating).toBeFalsy();
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([12]) });
    expect(st.beats[0]?.summary).toMatch(/CRIT/);
    let state = combatSvc.getCombat(combatId)!;
    state = { ...state, riders: [], combatants: state.combatants.map((c) => (c.id === BANDIT ? { ...c, conditions: ["paralyzed"] } : c)) };
    state = pushRider(state, { kind: "condition", combatantId: BANDIT, name: "paralyzed", until: "end", rounds: 1, casterId });
    state = pushRider(state, { kind: "condition", combatantId: BANDIT, name: "paralyzed", until: "end", rounds: 2, casterId: "other" });
    const once = tickRiders(state, BANDIT, "end", () => 1, () => 0);
    expect(once.state.combatants.find((c) => c.id === BANDIT)!.conditions).toContain("paralyzed");
    const twice = tickRiders(once.state, BANDIT, "end", () => 1, () => 0);
    expect(twice.state.combatants.find((c) => c.id === BANDIT)!.conditions).not.toContain("paralyzed");
  });

  it("prone is attacked with advantage in melee and disadvantage at range, and standing costs half speed", () => {
    ready();
    combatSvc.combatAddCondition(combatId, BANDIT, "prone");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    expect(advanceBeat(combatId, { ...ctx(), rng: scripted([10]) }).beats[0]?.summary).toMatch(/Advantage/);
    clearSimPlan(combatId);
    const map = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...map, tokens: map.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 8 } : t)) }, "far");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Light Crossbow", itemName: "light crossbow", targetId: BANDIT });
    buildResolve(combatId);
    expect(advanceBeat(combatId, { ...ctx(), rng: scripted([18, 4]) }).beats[0]?.summary).toMatch(/Disadvantage/);
    const back = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...back, tokens: back.tokens.map((t) => (t.combatantId === casterId ? { ...t, x: 2, y: 2 } : t)) }, "back");
    expect(standCostFt(30)).toBe(15);
  });

  it("shove replaces an attack and is not a free bonus action", () => {
    expect(contestAttack({ asBonus: false, houseBonus: false, level: 5 })).toMatchObject({ ok: true, attacksLeft: 1 });
    expect(contestAttack({ asBonus: true, houseBonus: false, level: 5 }).ok).toBe(false);
    expect(contestAttack({ asBonus: true, houseBonus: true, level: 5 }).ok).toBe(true);
  });

  it("off-hand damage omits a positive ability modifier unless the fighting style is taken", () => {
    expect(offHandDamage(4, 3, false)).toBe(4);
    expect(offHandDamage(4, -1, false)).toBe(3);
    expect(offHandDamage(4, 3, true)).toBe(7);
    expect(offHandLegal({ tookAttackAction: false, bothLight: true }).ok).toBe(false);
    expect(offHandLegal({ tookAttackAction: true, bothLight: true }).ok).toBe(true);
    expect(offHandLegal({ tookAttackAction: false, bothLight: true, houseFree: true }).ok).toBe(true);
  });

  it("a ranged spell within 5 feet of a conscious foe has disadvantage, and not if that foe is unconscious", () => {
    ready();
    park();
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "cast", label: "Fire Bolt", spellSlug: "fire-bolt", targetId: BANDIT });
    buildResolve(combatId);
    expect(advanceBeat(combatId, { ...ctx(), rng: scripted([18, 4]) }).beats[0]?.summary).toMatch(/Disadvantage/);
    clearSimPlan(combatId);
    ready();
    combatSvc.combatAddCondition(combatId, BANDIT, "unconscious");
    setHp(BANDIT, 10);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "cast", label: "Fire Bolt", spellSlug: "fire-bolt", targetId: BANDIT });
    buildResolve(combatId);
    const st = advanceBeat(combatId, { ...ctx(), rng: scripted([18, 4]) });
    expect(st.beats[0]?.summary).not.toMatch(/ranged attack in melee/);
    expect(st.beats[0]?.summary).toMatch(/Advantage/);
  });

  it("Help advantages the first attack only, and Dodge advantages Dexterity saves", () => {
    ready();
    park();
    combatSvc.combatAddCondition(combatId, BANDIT, "distracted");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    expect(advanceBeat(combatId, { ...ctx(), rng: scripted([10]) }).beats[0]?.summary).toMatch(/Advantage/);
    clearSimPlan(combatId);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    expect(advanceBeat(combatId, { ...ctx(), rng: scripted([10]) }).beats[0]?.summary).not.toMatch(/Advantage/);
    clearSimPlan(combatId);
    ready();
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "dodge", label: "Dodge" });
    const saved = resolveSpellTargets(combatId, casterId, "fireball", [casterId], { ...ctx(), rng: scripted([1, 18]), sessionId });
    expect(saved.lines.join(" ")).toMatch(/saves/);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === casterId ? { ...c, speedFt: 0 } : c)) }));
    const dropped = resolveSpellTargets(combatId, casterId, "burning-hands", [casterId], { ...ctx(), rng: scripted([1, 18]), sessionId });
    expect(dropped.lines.join(" ")).toMatch(/fails/);
  });

  it("a readied fire bolt is concentration, and a failed save loses it", () => {
    ready();
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "ready", label: "fire bolt when a goblin steps through", spellSlug: "fire-bolt", targetId: BANDIT });
    buildResolve(combatId);
    const held = advanceBeat(combatId, ctx());
    expect(held.beats[0]?.summary).toMatch(/readies/);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.concentration?.slug).toBe("fire-bolt");
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === casterId)!.readied).toBe("fire-bolt");
    const released = releaseReadied(combatId, casterId, BANDIT, { ...ctx(), rng: scripted([15]) });
    expect(released.ok).toBe(true);
    ready();
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "ready", label: "fire bolt", spellSlug: "fire-bolt" });
    buildResolve(combatId);
    advanceBeat(combatId, ctx());
    hurtCombatant(combatId, casterId, 10, { ...ctx(), rng: scripted([1]) }, "slashing");
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === casterId)!.readied).toBeFalsy();
    expect(releaseReadied(combatId, casterId, BANDIT, ctx()).ok).toBe(false);
  });

  it("a grapple sets speed to 0, and escaping is an action contest", () => {
    ready();
    park();
    const held = establishGrapple(combatId, casterId, BANDIT, { grapplerTotal: 17, targetTotal: 12 });
    expect(held.success).toBe(true);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions).toContain("grappled");
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "move", label: "step away", path: [{ x: 3, y: 2 }, { x: 3, y: 6 }] });
    buildResolve(combatId);
    expect(advanceBeat(combatId, ctx()).beats[0]?.summary).toMatch(/speed 0/);
    expect(getActiveMap(app.db, campaignId)!.tokens.find((t) => t.combatantId === BANDIT)!.y).toBe(2);
    clearSimPlan(combatId);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, turnIndex: s.combatants.findIndex((c) => c.id === BANDIT) }));
    const stuck = escapeGrapple(combatId, BANDIT, { grapplerTotal: 15, targetTotal: 8, skill: "acrobatics" });
    expect(stuck.escaped).toBe(false);
    expect(stuck.summary).toMatch(/Acrobatics/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.used?.action).toBe(1);
    park();
    const out = escapeGrapple(combatId, BANDIT, { grapplerTotal: 10, targetTotal: 16, skill: "athletics" });
    expect(out.escaped).toBe(true);
    expect(out.summary).toMatch(/Athletics/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions ?? []).not.toContain("grappled");
  });

  it("a grapple ends when the grappler is incapacitated or the target is shoved or thunderwaved out of reach", () => {
    ready();
    park();
    establishGrapple(combatId, casterId, BANDIT, { grapplerTotal: 18, targetTotal: 9 });
    combatSvc.combatAddCondition(combatId, casterId, "paralyzed");
    expect(settleGrapples(combatId, ctx()).join(" ")).toMatch(/no longer grappled/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.grappledBy ?? null).toBeFalsy();
    combatSvc.combatRemoveCondition(combatId, casterId, "paralyzed");
    park();
    establishGrapple(combatId, casterId, BANDIT, { grapplerTotal: 18, targetTotal: 9 });
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: BANDIT, name: "Bandit", isPc: false, kind: "move", label: "shoved", path: [{ x: 3, y: 2 }, { x: 8, y: 2 }], forced: true });
    buildResolve(combatId);
    advanceBeat(combatId, ctx());
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === casterId)!.grappling ?? null).toBeFalsy();
    clearSimPlan(combatId);
    park();
    establishGrapple(combatId, casterId, BANDIT, { grapplerTotal: 18, targetTotal: 9 });
    const wave = resolveSpellTargets(combatId, casterId, "thunderwave", [BANDIT], { ...ctx(), rng: scripted([1]), sessionId });
    expect(wave.lines.join(" ")).toMatch(/pushed 10 ft/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions ?? []).not.toContain("grappled");
    const tok = getActiveMap(app.db, campaignId)!.tokens.find((t) => t.combatantId === BANDIT)!;
    expect(Math.max(Math.abs(tok.x - 2), Math.abs(tok.y - 2)) * 5).toBeGreaterThan(5);
  });

  it("the grappler drags at half speed and the grapple holds", () => {
    ready();
    park();
    establishGrapple(combatId, casterId, BANDIT, { grapplerTotal: 16, targetTotal: 8 });
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "move", label: "drag", path: [{ x: 2, y: 2 }, { x: 2, y: 6 }] });
    buildResolve(combatId);
    expect(advanceBeat(combatId, ctx()).beats[0]?.summary).toMatch(/15 ft/);
    const map = getActiveMap(app.db, campaignId)!;
    const mira = map.tokens.find((t) => t.combatantId === casterId)!;
    const bandit = map.tokens.find((t) => t.combatantId === BANDIT)!;
    expect(mira.y).toBe(5);
    expect(Math.max(Math.abs(mira.x - bandit.x), Math.abs(mira.y - bandit.y))).toBe(1);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions).toContain("grappled");
  });

  it("a bonus-action spell allows only a cantrip cast with 1 action, in either order", () => {
    ready();
    resolveSpellTargets(combatId, casterId, "healing-word", [casterId], { ...ctx(), rng: scripted([4]), sessionId });
    expect(() => resolveSpellTargets(combatId, casterId, "fireball", [BANDIT], { ...ctx(), sessionId })).toThrow(/cantrip/);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed?.["3"] ?? 0).toBe(0);
    const bolt = resolveSpellTargets(combatId, casterId, "fire-bolt", [BANDIT], { ...ctx(), rng: scripted([15]), sessionId });
    expect(bolt.lines.join(" ")).toMatch(/Fire Bolt/);
    ready();
    resolveSpellTargets(combatId, casterId, "fireball", [BANDIT], { ...ctx(), sessionId });
    expect(() => resolveSpellTargets(combatId, casterId, "healing-word", [casterId], { ...ctx(), sessionId })).toThrow(/cantrip/);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed?.["1"] ?? 0).toBe(0);
    ready();
    resolveSpellTargets(combatId, casterId, "fire-bolt", [BANDIT], { ...ctx(), rng: scripted([15]), sessionId });
    const word = resolveSpellTargets(combatId, casterId, "healing-word", [casterId], { ...ctx(), rng: scripted([4]), sessionId });
    expect(word.lines.join(" ")).toMatch(/Healing Word|heals/);
  });
});

describe("house 2014 at the table", () => {
  it("offers Divine Smite after a melee hit and adds the radiant dice only when used", () => {
    ready();
    park();
    saveSheet(app.db, casterId, sheet({ classSlug: "paladin", level: 2, abilities: { str: 18, dex: 10, con: 14, int: 10, wis: 10, cha: 14 } }) as any);
    const before = hpOf(BANDIT);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const paused = advanceBeat(combatId, { ...ctx(), rng: scripted([18]) });
    const smite = paused.reactions.find((r) => r.kind === "divine_smite");
    expect(smite?.summary).toMatch(/radiant/);
    expect(paused.phase).toBe("reactions");
    const mid = hpOf(BANDIT);
    expect(mid).toBeLessThan(before);
    resolveReaction(combatId, smite!.id, "skipped", ctx());
    expect(hpOf(BANDIT)).toBe(mid);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed?.["1"] ?? 0).toBe(0);
    clearSimPlan(combatId);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const again = advanceBeat(combatId, { ...ctx(), rng: scripted([18]) });
    const use = again.reactions.find((r) => r.kind === "divine_smite")!;
    const at = hpOf(BANDIT);
    resolveReaction(combatId, use.id, "taken", { ...ctx(), rng: raw([0, 0]) });
    expect(at - hpOf(BANDIT)).toBe(2);
    expect((getCharacter(app.db, casterId)!.sheet as any).spellbook.slotsUsed["1"]).toBe(1);
    ready();
  });

  it("offers Touch of Death for a Death cleric and adds 5 + twice the cleric level", () => {
    ready();
    park();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 2, abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 10 } }) as any);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const paused = advanceBeat(combatId, { ...ctx(), rng: scripted([18]) });
    const touch = paused.reactions.find((r) => r.kind === "touch_of_death")!;
    expect(touch.summary).toMatch(/9 necrotic/);
    const mid = hpOf(BANDIT);
    resolveReaction(combatId, touch.id, "taken", ctx());
    expect(mid - hpOf(BANDIT)).toBe(9);
    expect((getCharacter(app.db, casterId)!.sheet as any).resources.channelDivinity.used).toBe(1);
    ready();
  });

  it("Toll the Dead deals a d12 when the target is hurt and a d8 when it is not", () => {
    ready();
    registry.get(S521).index.set("spell:toll-the-dead", {
      catalogId: S521,
      entityType: "spell",
      slug: "toll-the-dead",
      name: "Toll the Dead",
      data: { level: 0, school: "necromancy", classes: ["cleric"], houseRule: "toll-the-dead", source: "tableforge-house" },
      textMarkdown: "Choose one creature that can hear you. It makes a Wisdom saving throw. On a failure it takes necrotic damage.",
    } as any);
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", level: 1, spellbook: { cantrips: ["toll-the-dead"], known: [], prepared: [], slotsUsed: {}, pactUsed: 0, freeUsed: [], concentration: null } }) as any);
    setHp(BANDIT, HP - 10);
    const hurt = resolveSpellTargets(combatId, casterId, "toll-the-dead", [BANDIT], { ...ctx(), rng: raw([0.05, 0.99]), sessionId });
    expect(hurt.lines.join(" ")).toMatch(/1d12/);
    expect(hpOf(BANDIT)).toBe(HP - 10 - 12);
    ready();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", level: 1, spellbook: { cantrips: ["toll-the-dead"], known: [], prepared: [], slotsUsed: {}, pactUsed: 0, freeUsed: [], concentration: null } }) as any);
    const full = resolveSpellTargets(combatId, casterId, "toll-the-dead", [BANDIT], { ...ctx(), rng: raw([0.05, 0.99]), sessionId });
    expect(full.lines.join(" ")).toMatch(/1d8/);
    expect(HP - hpOf(BANDIT)).toBe(8);
    ready();
  });

  it("Reaper lets a necromancy cantrip catch a second creature within 5 feet", () => {
    ready();
    park();
    registry.get(S521).index.set("spell:toll-the-dead", {
      catalogId: S521,
      entityType: "spell",
      slug: "toll-the-dead",
      name: "Toll the Dead",
      data: { level: 0, school: "necromancy", classes: ["cleric"], houseRule: "toll-the-dead", source: "tableforge-house" },
      textMarkdown: "Choose one creature that can hear you. It makes a Wisdom saving throw.",
    } as any);
    const book = { cantrips: ["toll-the-dead"], known: [], prepared: [], slotsUsed: {}, pactUsed: 0, freeUsed: [], concentration: null };
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 2, spellbook: book }) as any);
    const both = resolveSpellTargets(combatId, casterId, "toll-the-dead", [BANDIT, BANDIT_2], { ...ctx(), rng: raw([0.05, 0.5, 0.05, 0.5]), sessionId });
    expect(both.lines.join(" ")).toMatch(/Bandit/);
    expect(both.lines.join(" ")).toMatch(/Bandit 2/);
    ready();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: null, level: 2, spellbook: book }) as any);
    expect(() => resolveSpellTargets(combatId, casterId, "toll-the-dead", [BANDIT, BANDIT_2], { ...ctx(), sessionId })).toThrow(/up to 1/);
    ready();
  });

  it("turns undead within 30 feet and destroys a zombie at cleric level 5", () => {
    ready();
    park();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 5, abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 18, cha: 12 } }) as any);
    combatSvc.mutateCombat(combatId, (s) => ({
      ...s,
      turnIndex: s.combatants.findIndex((c) => c.id === casterId),
      combatants: [...s.combatants.filter((c) => c.id !== "zombie"), { id: "zombie", name: "Zombie", initiative: 1, hp: 22, maxHp: 22, isPc: false, monsterSlug: "zombie" }],
    }));
    const map = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...map, tokens: [...map.tokens.filter((t) => t.combatantId !== "zombie"), { id: "tz", name: "Zombie", kind: "monster", x: 3, y: 2, size: 1, combatantId: "zombie", monsterSlug: "zombie", hp: 22, maxHp: 22, speedFt: 20 }] }, "zombie");
    const out = turnUndeadAction(combatId, casterId, { ...ctx(), rng: raw([0.05]) });
    expect(out.ok).toBe(true);
    expect(out.lines.join(" ")).toMatch(/destroyed/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === "zombie")!.hp).toBe(0);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.filter((c) => c.id !== "zombie") }));
    const cleaned = getActiveMap(app.db, campaignId)!;
    saveMap(app.db, { ...cleaned, tokens: cleaned.tokens.filter((t) => t.combatantId !== "zombie") }, "zombie-off");
    ready();
  });

  it("exhaustion 3 imposes disadvantage on the attack", () => {
    ready();
    park();
    saveSheet(app.db, casterId, sheet({ exhaustion: 3 }) as any);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const beat = advanceBeat(combatId, { ...ctx(), rng: scripted([18, 4]) });
    expect(beat.beats[0]?.summary).toMatch(/Disadvantage/);
    expect(beat.beats[0]?.summary).toMatch(/exhaustion/);
    ready();
  });

  it("Nature's Wrath restrains on a failed save the creature chose, and Turn the Faithless reveals a fiend", () => {
    ready();
    park();
    saveSheet(app.db, casterId, sheet({ classSlug: "paladin", subclassSlug: "oath-of-the-ancients", level: 3, abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 } }) as any);
    const wrath = resolveHouseFeature({ ctx: { ...ctx(), sessionId, rng: raw([0.01]) }, combatId, characterId: casterId, slug: "natures-wrath", targetId: BANDIT, choice: "dex" });
    expect(wrath.ok).toBe(true);
    expect(wrath.text).toMatch(/DEX/);
    expect(wrath.text).toMatch(/restrained/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions).toContain("restrained");
    const turned = resolveHouseFeature({ ctx: { ...ctx(), sessionId, rng: raw([0.01]) }, combatId, characterId: casterId, slug: "turn-the-faithless" });
    expect(turned.ok).toBe(false);
    saveSheet(app.db, casterId, sheet({ classSlug: "paladin", subclassSlug: "oath-of-the-ancients", level: 3, abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 }, resources: { channelDivinity: { max: 1, used: 0 }, layOnHands: { max: 15, used: 0 }, divineSense: { max: 1, used: 0 } } }) as any);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === casterId ? { ...c, used: undefined } : c)) }));
    const faith = resolveHouseFeature({ ctx: { ...ctx(), sessionId, rng: raw([0.01]) }, combatId, characterId: casterId, slug: "turn-the-faithless" });
    expect(faith.ok).toBe(true);
    expect(faith.text).toMatch(/true form/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === DRETCH)!.conditions).toEqual(expect.arrayContaining(["turned", "revealed"]));
    ready();
  });

  it("Aura of Warding halves spell damage on a friend, and Inescapable Destruction ignores necrotic resistance", () => {
    ready();
    park();
    saveSheet(app.db, casterId, sheet({ classSlug: "paladin", subclassSlug: "oath-of-the-ancients", level: 7 }) as any);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === BANDIT ? { ...c, side: "ally" } : c)) }));
    setHp(BANDIT, 100);
    hurtCombatant(combatId, BANDIT, 10, { ...ctx(), spellDamage: true, attackerId: casterId }, "fire");
    expect(hpOf(BANDIT)).toBe(95);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === BANDIT ? { ...c, side: "enemy" } : c)) }));
    hurtCombatant(combatId, BANDIT, 10, { ...ctx(), spellDamage: true, attackerId: casterId }, "fire");
    expect(hpOf(BANDIT)).toBe(85);
    ready();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 6, damageResistances: ["necrotic"], currentHp: 100, maxHp: 100 }) as any);
    setHp(casterId, 100);
    hurtCombatant(combatId, casterId, 10, { ...ctx(), spellDamage: true, attackerId: casterId }, "necrotic");
    expect(hpOf(casterId)).toBe(90);
    ready();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 2, damageResistances: ["necrotic"], currentHp: 100, maxHp: 100 }) as any);
    setHp(casterId, 100);
    hurtCombatant(combatId, casterId, 10, { ...ctx(), spellDamage: true, attackerId: casterId }, "necrotic");
    expect(hpOf(casterId)).toBe(95);
    ready();
  });

  it("Divine Strike adds necrotic once per turn, and Improved Reaper needs cleric 17 for a leveled spell", () => {
    ready();
    park();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 8, abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 16, cha: 10 } }) as any);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const hit = advanceBeat(combatId, { ...ctx(), rng: scripted([18, 4, 8]) });
    expect(hit.beats[0]?.summary).toMatch(/Divine Strike/);
    clearSimPlan(combatId);
    beginPlanning({ combatId, campaignId, sessionId, round: 1, timerSec: 30 });
    upsertIntent(combatId, { combatantId: casterId, name: "Mira", isPc: true, kind: "attack", label: "Dagger", itemName: "dagger", targetId: BANDIT });
    buildResolve(combatId);
    const again = advanceBeat(combatId, { ...ctx(), rng: scripted([18, 4, 8]) });
    expect(again.beats[0]?.summary ?? "").not.toMatch(/Divine Strike/);
    clearSimPlan(combatId);
    ready();
    registry.get(S521).index.set("spell:grave-bolt", {
      catalogId: S521, entityType: "spell", slug: "grave-bolt", name: "Grave Bolt",
      data: { level: 1, school: "necromancy", classes: ["cleric"] },
      textMarkdown: "Choose one creature. It makes a Constitution saving throw. On a failure it takes necrotic damage.",
    } as any);
    const book = { cantrips: [], known: ["grave-bolt"], prepared: ["grave-bolt"], slotsUsed: {}, pactUsed: 0, freeUsed: [], concentration: null };
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 17, spellbook: book }) as any);
    const both = resolveSpellTargets(combatId, casterId, "grave-bolt", [BANDIT, BANDIT_2], { ...ctx(), rng: raw([0.99]), sessionId });
    expect(both.lines.join(" ")).toMatch(/Bandit 2/);
    ready();
    saveSheet(app.db, casterId, sheet({ classSlug: "cleric", subclassSlug: "death-domain", level: 2, spellbook: book }) as any);
    expect(() => resolveSpellTargets(combatId, casterId, "grave-bolt", [BANDIT, BANDIT_2], { ...ctx(), sessionId })).toThrow(/up to 1/);
    ready();
  });

  it("Undying Sentinel drops to 1, Elder Champion heals 10, and Rule of cool only logs", () => {
    ready();
    saveSheet(app.db, casterId, sheet({ classSlug: "paladin", subclassSlug: "oath-of-the-ancients", level: 15, currentHp: 8, maxHp: 40 }) as any);
    combatSvc.mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === casterId ? { ...c, hp: 8, maxHp: 40 } : c)) }));
    hurtCombatant(combatId, casterId, 10, ctx(), "slashing");
    expect(hpOf(casterId)).toBe(1);
    expect((getCharacter(app.db, casterId)!.sheet as any).houseMarks.undyingUsed).toBe(true);
    ready();
    saveSheet(app.db, casterId, sheet({ classSlug: "paladin", subclassSlug: "oath-of-the-ancients", level: 20, currentHp: 40, maxHp: 80, houseMarks: { elderRounds: 10 } }) as any);
    setHp(casterId, 40);
    const notes = applyTick(combatId, casterId, "start", ctx());
    expect(notes.join(" ")).toMatch(/Elder Champion/);
    expect(hpOf(casterId)).toBe(50);
    const before = hpOf(casterId);
    const slots = JSON.stringify((getCharacter(app.db, casterId)!.sheet as any).spellbook?.slotsUsed ?? {});
    const cool = applyRuleOfCool({ db: app.db, registry, campaignId, sessionId, userId: "dm", op: "advantage", who: "Mira" });
    expect(cool.ok && cool.line.startsWith("Rule of cool:")).toBe(true);
    expect((getCharacter(app.db, casterId)!.sheet as any).coolAdvantage).toBe(true);
    expect(hpOf(casterId)).toBe(before);
    expect(JSON.stringify((getCharacter(app.db, casterId)!.sheet as any).spellbook?.slotsUsed ?? {})).toBe(slots);
    const logged = listEvents(app.db, sessionId).some((e) => String((e.payload as any)?.text ?? "").startsWith("Rule of cool:"));
    expect(logged).toBe(true);
    saveSheet(app.db, casterId, sheet({ classSlug: "paladin", subclassSlug: "oath-of-vengeance", level: 20, abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 }, houseMarks: { angelRounds: 600 } }) as any);
    park();
    const fear = applyTick(combatId, BANDIT, "start", { ...ctx(), rng: raw([0.01]) });
    expect(fear.join(" ")).toMatch(/frightened/);
    expect(combatSvc.getCombat(combatId)!.combatants.find((c) => c.id === BANDIT)!.conditions).toContain("angel-fear");
    ready();
  });
});
