import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  spellcastingProfile,
  canPick,
  validateSpellbook,
  castSpell,
  longRest,
  shortRest,
  emptySpellbook,
  suggestedState,
  spellMechanics,
  slotsRemaining,
  castingTimeBucket,
  classSpellList,
  type SpellbookState,
} from "../src/spellbook";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const load = (cat: string, type: string) => JSON.parse(fs.readFileSync(path.join(root, cat, "entities", `${type}.json`), "utf8")) as any[];
const C24 = "dnd.srd521.ccby.v1";
const C14 = "dnd.srd51.ccby.v1";
const spells = { [C24]: load(C24, "spell"), [C14]: load(C14, "spell") };
const idx = (cat: string) => new Map(spells[cat].map((s) => [s.slug, s]));
const cls = (cat: string, slug: string) => load(cat, "class").find((c) => c.slug === slug);
const sp = (cat: string, slug: string) => idx(cat).get(slug)!;
const abil = { str: 8, dex: 14, con: 13, int: 16, wis: 16, cha: 16 };
const prof = (cat: string, c: string, level: number, extra: any = {}) =>
  spellcastingProfile({ edition: cat === C24 ? "2024" : "2014", cls: cls(cat, c), level, abilities: abil, ...extra });
const st = (p: Partial<SpellbookState>): SpellbookState => ({ ...emptySpellbook(), ...p });

describe("spellcasting profiles", () => {
  it("2024 classes all prepare; counts from the class table", () => {
    const wiz = prof(C24, "wizard", 1);
    expect(wiz).toMatchObject({ mode: "spellbook", cantripsMax: 3, preparedMax: 4, spellbookMax: 6, maxSpellLevel: 1, saveDC: 13, attackBonus: 5 });
    expect(prof(C24, "bard", 1)).toMatchObject({ mode: "prepared", cantripsMax: 2, preparedMax: 4 });
    expect(prof(C24, "sorcerer", 1)).toMatchObject({ mode: "prepared", preparedMax: 2 });
    expect(prof(C24, "paladin", 1)).toMatchObject({ mode: "prepared", preparedMax: 2, maxSpellLevel: 1, cantripsMax: 0 });
    expect(prof(C24, "fighter", 1)).toMatchObject({ isCaster: false, hasSpells: false });
  });
  it("2014 known vs prepared casters", () => {
    expect(prof(C14, "bard", 1)).toMatchObject({ mode: "known", knownMax: 4, ritual: "known" });
    expect(prof(C14, "sorcerer", 1)).toMatchObject({ mode: "known", knownMax: 2, ritual: "none" });
    expect(prof(C14, "warlock", 1)).toMatchObject({ mode: "known", knownMax: 2, pact: { level: 1, count: 1 } });
    expect(prof(C14, "cleric", 1)).toMatchObject({ mode: "prepared", preparedMax: 4 }); // Wis +3 + 1
    expect(prof(C14, "paladin", 2)).toMatchObject({ mode: "prepared", preparedMax: 4 }); // Cha +3 + 1
    expect(prof(C14, "paladin", 1)).toMatchObject({ preparedMax: 0, maxSpellLevel: 0 });
    expect(prof(C14, "wizard", 1)).toMatchObject({ mode: "spellbook", spellbookMax: 6, preparedMax: 4 });
    expect(prof(C14, "wizard", 5)).toMatchObject({ spellbookMax: 14, preparedMax: 8, maxSpellLevel: 3 });
  });
  it("warlock pact magic at level 5 is two 3rd-level slots", () => {
    expect(prof(C24, "warlock", 5).pact).toEqual({ level: 3, count: 2 });
  });
  it("subclass, species and feat grants", () => {
    const life = prof(C24, "cleric", 3, { subclassSlug: "life-domain" });
    expect(life.grants.map((g) => g.slug)).toEqual(expect.arrayContaining(["aid", "bless", "cure-wounds", "lesser-restoration"]));
    const life14 = prof(C14, "cleric", 1, { subclassSlug: "life" });
    expect(life14.grants.map((g) => g.slug)).toEqual(["bless", "cure-wounds"]);
    const drow = prof(C24, "fighter", 5, { lineageSlug: "elven-lineage-drow" });
    expect(drow.hasSpells).toBe(true);
    expect(drow.grants.find((g) => g.slug === "darkness")?.freeCast).toBe(true);
    const tief14 = prof(C14, "wizard", 3, { speciesSlug: "tiefling" });
    expect(tief14.grants.find((g) => g.slug === "hellish-rebuke")?.freeCastLevel).toBe(2);
    const sage = prof(C24, "fighter", 1, { feats: ["magic-initiate"], background: { slug: "sage", name: "Sage", data: { featNote: "Wizard" } } });
    expect(sage.pools.map((p) => p.key)).toEqual(["magic-initiate-cantrips", "magic-initiate-spell"]);
    const land = prof(C14, "druid", 3, { subclassSlug: "land", options: { land: "coast" } });
    expect(land.cantripsMax).toBe(3);
    expect(land.grants.map((g) => g.slug)).toEqual(["mirror-image", "misty-step"]);
    const fiend = prof(C14, "warlock", 1, { subclassSlug: "fiend" });
    expect(classSpellList(fiend, spells[C14]).some((s) => s.slug === "burning-hands")).toBe(true);
  });
});

describe("picking rules", () => {
  it("enforces cantrip and prepared limits with reasons", () => {
    const p = prof(C24, "cleric", 1);
    const i = idx(C24);
    const s = st({ cantrips: ["guidance", "sacred-flame", "thaumaturgy"], prepared: ["bless", "cure-wounds", "guiding-bolt", "shield-of-faith"] });
    const r1 = canPick(p, s, sp(C24, "light"), "cantrips", i);
    expect(r1.ok).toBe(false);
    expect(r1.reason).toMatch(/3 cantrips/);
    const r2 = canPick(p, s, sp(C24, "healing-word"), "prepared", i);
    expect(r2.reason).toMatch(/full \(4\)/);
    expect(canPick(p, st({}), sp(C24, "spiritual-weapon"), "prepared", i).reason).toMatch(/up to level 1/);
    expect(canPick(p, st({}), sp(C24, "magic-missile"), "prepared", i).reason).toMatch(/Not on the Cleric/);
    expect(validateSpellbook(p, s, i)).toEqual([]);
  });
  it("wizards prepare only from their spellbook", () => {
    const p = prof(C24, "wizard", 1);
    const i = idx(C24);
    const s = st({ known: ["magic-missile", "shield"], prepared: [] });
    expect(canPick(p, s, sp(C24, "sleep"), "prepared", i).reason).toMatch(/spellbook first/);
    expect(canPick(p, s, sp(C24, "shield"), "prepared", i).ok).toBe(true);
    const tooMany = st({ known: ["magic-missile", "shield", "sleep", "mage-armor", "detect-magic", "feather-fall", "thunderwave"] });
    expect(validateSpellbook(p, tooMany, i)[0]).toMatch(/Spellbook full/);
  });
  it("2014 known casters have no prepared list", () => {
    const p = prof(C14, "sorcerer", 1);
    expect(validateSpellbook(p, st({ prepared: ["magic-missile"] }), idx(C14))[0]).toMatch(/knows spells/);
    expect(validateSpellbook(p, st({ known: ["magic-missile", "shield"], cantrips: ["fire-bolt"] }), idx(C14))).toEqual([]);
  });
  it("always-prepared spells don't count", () => {
    const p = prof(C24, "cleric", 3, { subclassSlug: "life-domain" });
    expect(canPick(p, st({}), sp(C24, "bless"), "prepared", idx(C24)).reason).toMatch(/Always prepared/);
  });
  it("suggested picks fill a legal starter set", () => {
    for (const [cat, c] of [[C24, "wizard"], [C24, "cleric"], [C24, "warlock"], [C14, "bard"], [C14, "wizard"], [C14, "druid"]] as const) {
      const p = prof(cat, c, 1);
      const s = suggestedState(p, emptySpellbook(), spells[cat]);
      expect(validateSpellbook(p, s, idx(cat))).toEqual([]);
      expect(s.cantrips.length).toBe(p.cantripsMax);
      if (p.mode === "spellbook") expect(s.known.length).toBe(p.spellbookMax);
      if (p.mode !== "known") expect(s.prepared.length).toBe(p.preparedMax);
      else expect(s.known.length).toBe(p.knownMax);
    }
    expect(suggestedState(prof(C24, "wizard", 1), emptySpellbook(), spells[C24]).cantrips).toEqual(["light", "mage-hand", "ray-of-frost"]);
  });

  it("suggested picks also fill feat and lineage pools (Sage's Magic Initiate, High Elf cantrip) without duplicates", () => {
    const bgs = load(C24, "background");
    const sage = bgs.find((b) => b.slug === "sage");
    const p = prof(C24, "wizard", 1, { background: sage, feats: [sage.data.feat], lineageSlug: "high-elf", speciesSlug: "elf" });
    expect(p.pools.length).toBeGreaterThan(0);
    const s = suggestedState(p, emptySpellbook(), spells[C24]);
    for (const pool of p.pools) expect(s.picks[pool.key]?.length ?? 0).toBe(pool.count);
    const all = [...s.cantrips, ...s.known, ...Object.values(s.picks).flat()];
    expect(new Set(all).size).toBe(all.length);
    expect(validateSpellbook(p, s, idx(C24))).toEqual([]);
  });
});

describe("casting and rests", () => {
  it("spends slots, upcasts, tracks concentration, and long rest restores", () => {
    const p = prof(C24, "wizard", 3);
    let s = st({ cantrips: ["fire-bolt"], known: ["magic-missile", "hold-person", "detect-magic", "sleep"], prepared: ["magic-missile", "hold-person"] });
    const r = castSpell(p, s, sp(C24, "magic-missile"), { slug: "magic-missile", slotLevel: 2 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.castLevel).toBe(2);
    expect(r.summary).toMatch(/upcast/);
    s = r.state;
    expect(slotsRemaining(p, s).slots).toEqual({ "1": 4, "2": 1 });
    const h = castSpell(p, s, sp(C24, "hold-person"), { slug: "hold-person" });
    expect(h.ok && h.state.concentration?.slug).toBe("hold-person");
    if (!h.ok) return;
    expect(h.summary).toMatch(/WIS save DC 13/);
    const none = castSpell(p, h.state, sp(C24, "hold-person"), { slug: "hold-person" });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.error).toMatch(/No level 2 slots/);
    const notPrepared = castSpell(p, s, sp(C24, "sleep"), { slug: "sleep" });
    expect(!notPrepared.ok && notPrepared.error).toMatch(/not prepared/);
    const ritual = castSpell(p, s, sp(C24, "detect-magic"), { slug: "detect-magic", ritual: true });
    expect(ritual.ok && ritual.method).toBe("ritual"); // Ritual Adept: from spellbook
    const rested = longRest(h.state);
    expect(rested.slotsUsed).toEqual({});
    expect(rested.concentration).toBeNull();
  });
  it("2014 sorcerers can't ritual cast; warlock pact slots return on short rest", () => {
    const sorc = prof(C14, "sorcerer", 1);
    const s = st({ known: ["detect-magic"] });
    const r = castSpell(sorc, s, sp(C14, "detect-magic"), { slug: "detect-magic", ritual: true });
    expect(r.ok).toBe(false);
    const wl = prof(C24, "warlock", 5);
    let w = st({ cantrips: ["eldritch-blast"], prepared: ["hex"] });
    const c1 = castSpell(wl, w, sp(C24, "hex"), { slug: "hex" });
    expect(c1.ok && c1.castLevel).toBe(3);
    if (!c1.ok) return;
    w = c1.state;
    expect(w.pactUsed).toBe(1);
    expect(shortRest(w).pactUsed).toBe(0);
  });
  it("free once-per-long-rest species casts", () => {
    const p = prof(C14, "wizard", 3, { speciesSlug: "tiefling" });
    const r = castSpell(p, st({}), sp(C14, "hellish-rebuke"), { slug: "hellish-rebuke", free: true });
    expect(r.ok && r.castLevel).toBe(2);
    if (!r.ok) return;
    const again = castSpell(p, r.state, sp(C14, "hellish-rebuke"), { slug: "hellish-rebuke", free: true });
    expect(again.ok).toBe(false);
    expect(longRest(r.state).freeUsed).toEqual([]);
  });
  it("mechanics from SRD text", () => {
    expect(spellMechanics(sp(C24, "fireball"), 5)).toMatchObject({ save: "dex", damage: "10d6", damageType: "fire" });
    expect(spellMechanics(sp(C24, "fire-bolt"), 0, { level: 5 }).damage).toBe("2d10");
    expect(spellMechanics(sp(C14, "cure-wounds"), 2, { level: 3, abilityMod: 3 }).heal).toBe("2d8+3");
    expect(castingTimeBucket("Bonus Action")).toBe("bonus");
    expect(castingTimeBucket("1 reaction, which you take when")).toBe("reaction");
    expect(castingTimeBucket("10 minutes")).toBe("long");
  });
});
