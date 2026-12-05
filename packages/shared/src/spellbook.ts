/**
 * Spellbook rules engine (pure; shared by host validation and client UI).
 *
 * Edition rules implemented (SRD 5.2.1 = "2024", SRD 5.1 = "2014"):
 *  - 2024: every spellcasting class prepares spells from its class list; counts come from the
 *    class table's Prepared Spells column. Wizards prepare from their spellbook (6 level 1 spells at
 *    level 1, +2 per Wizard level). Always-prepared spells don't count against the list.
 *    Rituals: a spell must be prepared to cast it as a Ritual (Wizard Ritual Adept: any Ritual in the spellbook).
 *  - 2014: Bard, Sorcerer, Warlock and Ranger have Spells Known (class table). Cleric, Druid and Paladin
 *    prepare (ability modifier + class level, Paladin half level; minimum 1) from the whole class list.
 *    Wizards prepare Int modifier + level from their spellbook. Rituals: Wizard from spellbook,
 *    Cleric/Druid if prepared, Bard if known; others can't ritual cast.
 *  - Spell slots per class table; Warlock Pact Magic slots are all of the pact level and return on a Short Rest.
 */

export type SpellEntity = { slug: string; name: string; data: any; textMarkdown?: string };
export type Edition = "2024" | "2014";
export type CastingMode = "prepared" | "known" | "spellbook";

export type SpellGrant = {
  slug: string;
  source: string;
  /** cantrip: known cantrip; prepared: always prepared; expanded: added to your class list only. */
  kind: "cantrip" | "prepared" | "expanded";
  /** Once per Long Rest without a slot (species/feat spells). */
  freeCast?: boolean;
  /** Level the free cast happens at (e.g. 2014 tiefling Hellish Rebuke as a 2nd-level spell). */
  freeCastLevel?: number;
};

/** A list of extra picks. maxLevel 0 = cantrips; with minLevel set, any level minLevel..maxLevel (multiclass class lists). */
export type SpellPickPool = { key: string; label: string; list: string; count: number; maxLevel: number; source: string; minLevel?: number };

export type SpellbookState = {
  cantrips: string[];
  /** Spells known (2014 known casters) or the Wizard's spellbook. */
  known: string[];
  /** Prepared list (prepared casters and wizards). */
  prepared: string[];
  favorites: string[];
  slotsUsed: Record<string, number>;
  pactUsed: number;
  concentration: { slug: string; name: string; level: number } | null;
  /** Grant keys (`source:slug`) whose once-per-Long-Rest free cast has been used. */
  freeUsed: string[];
  /** Extra picks: e.g. { "magic-initiate-cantrips": [...], "magic-initiate-spell": [...], "high-elf-cantrip": [...] } */
  picks: Record<string, string[]>;
  options: { land?: string | null; magicInitiateList?: string | null };
};

export type SpellcastingProfile = {
  edition: Edition;
  classSlug: string;
  className: string;
  level: number;
  isCaster: boolean;
  hasSpells: boolean;
  ability: string | null;
  abilityMod: number;
  proficiencyBonus: number;
  attackBonus: number | null;
  saveDC: number | null;
  mode: CastingMode | null;
  cantripsMax: number;
  /** Prepared-list size (prepared casters, wizards). */
  preparedMax: number;
  /** Spells known (2014 known casters). */
  knownMax: number;
  /** Wizard spellbook size (1st level: 6, +2 per level). */
  spellbookMax: number;
  maxSpellLevel: number;
  slots: Record<string, number>;
  pact: { level: number; count: number } | null;
  ritual: "prepared" | "spellbook" | "known" | "none";
  grants: SpellGrant[];
  pools: SpellPickPool[];
  landOptions: string[];
  notes: string[];
  /** Class level at which each spell level (1-9) first becomes available. */
  unlocks: Record<string, number>;
};

export const emptySpellbook = (): SpellbookState => ({
  cantrips: [],
  known: [],
  prepared: [],
  favorites: [],
  slotsUsed: {},
  pactUsed: 0,
  concentration: null,
  freeUsed: [],
  picks: {},
  options: {},
});

export function normalizeSpellbook(raw: any): SpellbookState {
  const e = emptySpellbook();
  if (!raw || typeof raw !== "object") return e;
  const arr = (v: any) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const picks: Record<string, string[]> = {};
  if (raw.picks && typeof raw.picks === "object") for (const [k, v] of Object.entries(raw.picks)) picks[k] = arr(v);
  return {
    cantrips: arr(raw.cantrips),
    known: arr(raw.known),
    prepared: arr(raw.prepared),
    favorites: arr(raw.favorites),
    slotsUsed: raw.slotsUsed && typeof raw.slotsUsed === "object" ? { ...raw.slotsUsed } : {},
    pactUsed: Number(raw.pactUsed) || 0,
    concentration: raw.concentration?.slug ? raw.concentration : null,
    freeUsed: arr(raw.freeUsed),
    picks,
    options: { land: raw.options?.land ?? null, magicInitiateList: raw.options?.magicInitiateList ?? null },
  };
}

const mod = (score: number | undefined) => Math.floor(((score ?? 10) - 10) / 2);
const pbFor = (level: number) => Math.ceil(Math.max(1, level) / 4) + 1;

// ----------------------------------------------------------------------------------------------
// Grants transcribed from the SRD class/species/feat text (SRD 5.2.1 and SRD 5.1).
type LevelTable = Array<[number, string[]]>;

const SUBCLASS_SPELLS_2024: Record<string, { label: string; table: LevelTable }> = {
  "life-domain": { label: "Life Domain", table: [[3, ["aid", "bless", "cure-wounds", "lesser-restoration"]], [5, ["mass-healing-word", "revivify"]], [7, ["aura-of-life", "death-ward"]], [9, ["greater-restoration", "mass-cure-wounds"]]] },
  "draconic-sorcery": { label: "Draconic Spells", table: [[3, ["alter-self", "chromatic-orb", "command", "dragons-breath"]], [5, ["fear", "fly"]], [7, ["arcane-eye", "charm-monster"]], [9, ["legend-lore", "summon-dragon"]]] },
  "fiend-patron": { label: "Fiend Spells", table: [[3, ["burning-hands", "command", "scorching-ray", "suggestion"]], [5, ["fireball", "stinking-cloud"]], [7, ["fire-shield", "wall-of-fire"]], [9, ["geas", "insect-plague"]]] },
  "oath-of-devotion": { label: "Oath of Devotion", table: [[3, ["protection-from-evil-and-good", "shield-of-faith"]], [5, ["aid", "zone-of-truth"]], [9, ["beacon-of-hope", "dispel-magic"]], [13, ["freedom-of-movement", "guardian-of-faith"]], [17, ["commune", "flame-strike"]]] },
};
const LAND_2024: Record<string, LevelTable> = {
  arid: [[3, ["blur", "burning-hands", "fire-bolt"]], [5, ["fireball"]], [7, ["blight"]], [9, ["wall-of-stone"]]],
  polar: [[3, ["fog-cloud", "hold-person", "ray-of-frost"]], [5, ["sleet-storm"]], [7, ["ice-storm"]], [9, ["cone-of-cold"]]],
  temperate: [[3, ["misty-step", "shocking-grasp", "sleep"]], [5, ["lightning-bolt"]], [7, ["freedom-of-movement"]], [9, ["tree-stride"]]],
  tropical: [[3, ["acid-splash", "ray-of-sickness", "web"]], [5, ["stinking-cloud"]], [7, ["polymorph"]], [9, ["insect-plague"]]],
};
const SUBCLASS_SPELLS_2014: Record<string, { label: string; table: LevelTable; expanded?: boolean }> = {
  life: { label: "Life Domain", table: [[1, ["bless", "cure-wounds"]], [3, ["lesser-restoration", "spiritual-weapon"]], [5, ["beacon-of-hope", "revivify"]], [7, ["death-ward", "guardian-of-faith"]], [9, ["mass-cure-wounds", "raise-dead"]]] },
  "death-domain": { label: "Death Domain (house)", table: [[1, ["false-life", "ray-of-sickness"]], [3, ["blindness-deafness", "ray-of-enfeeblement"]], [5, ["animate-dead", "vampiric-touch"]], [7, ["blight", "death-ward"]], [9, ["antilife-shell", "cloudkill"]]] },
  devotion: { label: "Oath of Devotion", table: [[3, ["protection-from-evil-and-good", "sanctuary"]], [5, ["lesser-restoration", "zone-of-truth"]], [9, ["beacon-of-hope", "dispel-magic"]], [13, ["freedom-of-movement", "guardian-of-faith"]], [17, ["commune", "flame-strike"]]] },
  "oath-of-the-ancients": { label: "Oath of the Ancients (house)", table: [[3, ["ensnaring-strike", "speak-with-animals"]], [5, ["moonbeam", "misty-step"]], [9, ["plant-growth", "protection-from-energy"]], [13, ["ice-storm", "stoneskin"]], [17, ["commune-with-nature", "tree-stride"]]] },
  "oath-of-vengeance": { label: "Oath of Vengeance (house)", table: [[3, ["bane", "hunters-mark"]], [5, ["hold-person", "misty-step"]], [9, ["haste", "protection-from-energy"]], [13, ["banishment", "dimension-door"]], [17, ["hold-monster", "scrying"]]] },
  "oath-of-redemption": { label: "Oath of Redemption (house)", table: [[3, ["sanctuary", "sleep"]], [5, ["calm-emotions", "hold-person"]], [9, ["counterspell", "hypnotic-pattern"]], [13, ["resilient-sphere", "stoneskin"]], [17, ["hold-monster", "wall-of-force"]]] },
  // Fiend Expanded Spell List adds spells to the warlock list (by spell level / slot availability).
  fiend: { label: "Fiend Expanded Spells", expanded: true, table: [[1, ["burning-hands", "command"]], [3, ["blindness-deafness", "scorching-ray"]], [5, ["fireball", "stinking-cloud"]], [7, ["fire-shield", "wall-of-fire"]], [9, ["flame-strike", "hallow"]]] },
};
const LAND_2014: Record<string, LevelTable> = {
  arctic: [[3, ["hold-person", "spike-growth"]], [5, ["sleet-storm", "slow"]], [7, ["freedom-of-movement", "ice-storm"]], [9, ["commune-with-nature", "cone-of-cold"]]],
  coast: [[3, ["mirror-image", "misty-step"]], [5, ["water-breathing", "water-walk"]], [7, ["control-water", "freedom-of-movement"]], [9, ["conjure-elemental", "scrying"]]],
  desert: [[3, ["blur", "silence"]], [5, ["create-food-and-water", "protection-from-energy"]], [7, ["blight", "hallucinatory-terrain"]], [9, ["insect-plague", "wall-of-stone"]]],
  forest: [[3, ["barkskin", "spider-climb"]], [5, ["call-lightning", "plant-growth"]], [7, ["divination", "freedom-of-movement"]], [9, ["commune-with-nature", "tree-stride"]]],
  grassland: [[3, ["invisibility", "pass-without-trace"]], [5, ["daylight", "haste"]], [7, ["divination", "freedom-of-movement"]], [9, ["dream", "insect-plague"]]],
  mountain: [[3, ["spider-climb", "spike-growth"]], [5, ["lightning-bolt", "meld-into-stone"]], [7, ["stone-shape", "stoneskin"]], [9, ["passwall", "wall-of-stone"]]],
  swamp: [[3, ["acid-arrow", "darkness"]], [5, ["water-walk", "stinking-cloud"]], [7, ["freedom-of-movement", "locate-creature"]], [9, ["insect-plague", "scrying"]]],
};
/** Species/lineage spells: cantrip at level 1, spells at character levels 3 and 5 (free once per Long Rest). */
const LINEAGE_SPELLS_2024: Record<string, { label: string; cantrips: string[]; l3?: string; l5?: string; pbUses?: string }> = {
  "elven-lineage-drow": { label: "Drow", cantrips: ["dancing-lights"], l3: "faerie-fire", l5: "darkness" },
  "elven-lineage-high-elf": { label: "High Elf", cantrips: ["prestidigitation"], l3: "detect-magic", l5: "misty-step" },
  "elven-lineage-wood-elf": { label: "Wood Elf", cantrips: ["druidcraft"], l3: "longstrider", l5: "pass-without-trace" },
  "gnomish-lineage-forest-gnome": { label: "Forest Gnome", cantrips: ["minor-illusion"], pbUses: "speak-with-animals" },
  "gnomish-lineage-rock-gnome": { label: "Rock Gnome", cantrips: ["mending", "prestidigitation"] },
  "fiendish-legacy-abyssal": { label: "Abyssal Legacy", cantrips: ["poison-spray"], l3: "ray-of-sickness", l5: "hold-person" },
  "fiendish-legacy-chthonic": { label: "Chthonic Legacy", cantrips: ["chill-touch"], l3: "false-life", l5: "ray-of-enfeeblement" },
  "fiendish-legacy-infernal": { label: "Infernal Legacy", cantrips: ["fire-bolt"], l3: "hellish-rebuke", l5: "darkness" },
};

/** Official SRD 5.2.1 recommendations (class Spellcasting features); 2014 uses a curated beginner set. */
export const SUGGESTED_PICKS: Record<Edition, Record<string, { cantrips: string[]; spells: string[] }>> = {
  "2024": {
    bard: { cantrips: ["dancing-lights", "vicious-mockery"], spells: ["charm-person", "color-spray", "dissonant-whispers", "healing-word"] },
    cleric: { cantrips: ["guidance", "sacred-flame", "thaumaturgy"], spells: ["bless", "cure-wounds", "guiding-bolt", "shield-of-faith"] },
    druid: { cantrips: ["druidcraft", "produce-flame"], spells: ["animal-friendship", "cure-wounds", "faerie-fire", "thunderwave"] },
    paladin: { cantrips: [], spells: ["heroism", "searing-smite", "bless", "cure-wounds"] },
    ranger: { cantrips: [], spells: ["cure-wounds", "ensnaring-strike", "hunters-mark", "goodberry"] },
    sorcerer: { cantrips: ["light", "prestidigitation", "shocking-grasp", "sorcerous-burst"], spells: ["burning-hands", "detect-magic", "magic-missile", "shield"] },
    warlock: { cantrips: ["eldritch-blast", "prestidigitation"], spells: ["charm-person", "hex", "protection-from-evil-and-good"] },
    wizard: { cantrips: ["light", "mage-hand", "ray-of-frost"], spells: ["detect-magic", "feather-fall", "mage-armor", "magic-missile", "sleep", "thunderwave", "shield", "find-familiar"] },
  },
  "2014": {
    bard: { cantrips: ["vicious-mockery", "minor-illusion"], spells: ["healing-word", "faerie-fire", "charm-person", "sleep"] },
    cleric: { cantrips: ["guidance", "sacred-flame", "thaumaturgy"], spells: ["bless", "cure-wounds", "guiding-bolt", "shield-of-faith", "healing-word"] },
    druid: { cantrips: ["produce-flame", "guidance"], spells: ["healing-word", "entangle", "faerie-fire", "cure-wounds", "thunderwave"] },
    paladin: { cantrips: [], spells: ["bless", "cure-wounds", "shield-of-faith", "divine-favor", "heroism"] },
    ranger: { cantrips: [], spells: ["hunters-mark", "cure-wounds", "goodberry", "fog-cloud"] },
    sorcerer: { cantrips: ["fire-bolt", "mage-hand", "prestidigitation", "light"], spells: ["magic-missile", "shield"] },
    warlock: { cantrips: ["eldritch-blast", "minor-illusion"], spells: ["hellish-rebuke", "charm-person"] },
    wizard: { cantrips: ["fire-bolt", "mage-hand", "prestidigitation"], spells: ["magic-missile", "shield", "mage-armor", "sleep", "detect-magic", "find-familiar", "feather-fall", "thunderwave"] },
  },
};

const KNOWN_2014 = new Set(["bard", "sorcerer", "warlock", "ranger"]);
const MAGIC_INITIATE_LISTS = ["cleric", "druid", "wizard"];

function tableUpTo(table: LevelTable, level: number) {
  return table.filter(([l]) => level >= l).flatMap(([, s]) => s);
}

export function spellcastingProfile(input: {
  edition: Edition;
  cls: SpellEntity;
  level: number;
  abilities?: Record<string, number>;
  subclassSlug?: string | null;
  lineageSlug?: string | null;
  speciesSlug?: string | null;
  feats?: string[];
  background?: SpellEntity | null;
  options?: SpellbookState["options"];
}): SpellcastingProfile {
  const { edition, cls } = input;
  const level = Math.max(1, Math.min(20, input.level || 1));
  const d = cls.data ?? {};
  const row = (d.levels ?? []).find((l: any) => l.level === level)?.spellcasting ?? null;
  const ability: string | null = d.spellcasting?.ability ?? null;
  const am = ability ? mod(input.abilities?.[ability]) : 0;
  const pb = pbFor(level);
  const slots: Record<string, number> = {};
  if (row) for (let i = 1; i <= 9; i++) if (Number(row[`spell_slots_level_${i}`]) > 0) slots[String(i)] = Number(row[`spell_slots_level_${i}`]);
  const isWarlock = cls.slug === "warlock";
  let pact: SpellcastingProfile["pact"] = null;
  if (isWarlock && Object.keys(slots).length) {
    const lv = Math.max(...Object.keys(slots).map(Number));
    pact = { level: lv, count: slots[String(lv)] };
    for (const k of Object.keys(slots)) delete slots[k];
  }
  const maxSpellLevel = pact ? pact.level : Object.keys(slots).length ? Math.max(...Object.keys(slots).map(Number)) : 0;
  const isCaster = Boolean(ability);
  let mode: CastingMode | null = null;
  let preparedMax = 0;
  let knownMax = 0;
  let spellbookMax = 0;
  let ritual: SpellcastingProfile["ritual"] = "none";
  const notes: string[] = [];
  if (isCaster) {
    if (cls.slug === "wizard") {
      mode = "spellbook";
      spellbookMax = 6 + 2 * (level - 1);
      preparedMax = edition === "2024" ? Number(row?.prepared_spells ?? 0) : Math.max(1, am + level);
      ritual = "spellbook";
      notes.push(
        edition === "2024"
          ? "Wizard: your spellbook holds 6 level 1 spells, plus 2 more each Wizard level. Prepare spells from it; you can change the list after a Long Rest. Ritual Adept lets you cast any Ritual in your spellbook without preparing it."
          : "Wizard: your spellbook holds 6 1st-level spells, plus 2 more each level. Prepare Intelligence modifier + wizard level spells from it after a long rest. Rituals in your spellbook can be cast without preparing them.",
      );
    } else if (edition === "2024") {
      mode = "prepared";
      preparedMax = Number(row?.prepared_spells ?? 0);
      ritual = "prepared";
      if (["cleric", "druid"].includes(cls.slug)) notes.push("You can change your prepared spells whenever you finish a Long Rest.");
      else if (["paladin", "ranger"].includes(cls.slug)) notes.push("When you finish a Long Rest, you can replace one prepared spell with another from your list.");
      else notes.push("Whenever you gain a level in this class, you can replace one prepared spell with another from your list.");
    } else if (KNOWN_2014.has(cls.slug)) {
      mode = "known";
      knownMax = Number(row?.spells_known ?? 0);
      ritual = cls.slug === "bard" ? "known" : "none";
      notes.push("Spells known: when you gain a level, you can replace one spell you know with another of a level you can cast.");
    } else {
      mode = "prepared";
      const half = cls.slug === "paladin" ? Math.floor(level / 2) : level;
      preparedMax = maxSpellLevel ? Math.max(1, am + half) : 0;
      ritual = cls.slug === "paladin" ? "none" : "prepared";
      notes.push("Prepare your spells from the full class list when you finish a long rest.");
    }
    if (!maxSpellLevel && !Number(row?.cantrips_known ?? 0)) notes.push(`${cls.name}s gain spellcasting at a higher level.`);
  }
  let cantripsMax = Number(row?.cantrips_known ?? 0);

  // Grants
  const grants: SpellGrant[] = [];
  const pools: SpellPickPool[] = [];
  let landOptions: string[] = [];
  const sub = input.subclassSlug ?? null;
  if (edition === "2024") {
    const t = sub ? SUBCLASS_SPELLS_2024[sub] : undefined;
    if (t) for (const s of tableUpTo(t.table, level)) grants.push({ slug: s, source: t.label, kind: "prepared" });
    if (sub === "circle-of-the-land") {
      landOptions = Object.keys(LAND_2024);
      const land = input.options?.land && LAND_2024[input.options.land] ? input.options.land : null;
      if (land) for (const s of tableUpTo(LAND_2024[land], level)) grants.push({ slug: s, source: `Circle of the Land (${land})`, kind: "prepared" });
      else if (level >= 3) notes.push("Circle of the Land: choose a land type to get your circle spells.");
    }
    const lin = input.lineageSlug ? LINEAGE_SPELLS_2024[input.lineageSlug] : undefined;
    if (lin) {
      for (const c of lin.cantrips) grants.push({ slug: c, source: lin.label, kind: "cantrip" });
      if (lin.l3 && level >= 3) grants.push({ slug: lin.l3, source: lin.label, kind: "prepared", freeCast: true });
      if (lin.l5 && level >= 5) grants.push({ slug: lin.l5, source: lin.label, kind: "prepared", freeCast: true });
      if (lin.pbUses) grants.push({ slug: lin.pbUses, source: lin.label, kind: "prepared", freeCast: true });
    }
    if (input.speciesSlug === "tiefling") grants.push({ slug: "thaumaturgy", source: "Otherworldly Presence", kind: "cantrip" });
    if ((input.feats ?? []).includes("magic-initiate")) {
      const bgList = String(input.background?.data?.featNote ?? "").toLowerCase();
      const list = MAGIC_INITIATE_LISTS.includes(bgList) ? bgList : (input.options?.magicInitiateList ?? null);
      if (list && MAGIC_INITIATE_LISTS.includes(list)) {
        pools.push({ key: "magic-initiate-cantrips", label: `Magic Initiate (${cap(list)}) cantrips`, list, count: 2, maxLevel: 0, source: "Magic Initiate" });
        pools.push({ key: "magic-initiate-spell", label: `Magic Initiate (${cap(list)}) level 1 spell`, list, count: 1, maxLevel: 1, source: "Magic Initiate" });
      } else notes.push("Magic Initiate: choose the Cleric, Druid, or Wizard spell list.");
    }
  } else {
    const t = sub ? SUBCLASS_SPELLS_2014[sub] : undefined;
    if (t) {
      const lv = t.expanded ? maxSpellLevel : level; // Fiend: by spell level you can cast
      for (const [l, ss] of t.table) {
        if (t.expanded ? l <= Math.max(0, 2 * lv - 1) : level >= l) {
          for (const s of ss) grants.push({ slug: s, source: t.label, kind: t.expanded ? "expanded" : "prepared" });
        }
      }
    }
    if (sub === "land") {
      landOptions = Object.keys(LAND_2014);
      if (level >= 2) cantripsMax += 1; // Bonus Cantrip
      const land = input.options?.land && LAND_2014[input.options.land] ? input.options.land : null;
      if (land) for (const s of tableUpTo(LAND_2014[land], level)) grants.push({ slug: s, source: `Circle of the Land (${land})`, kind: "prepared" });
      else if (level >= 3) notes.push("Circle of the Land: choose the land where you became a druid.");
    }
    if (input.speciesSlug === "tiefling") {
      grants.push({ slug: "thaumaturgy", source: "Infernal Legacy", kind: "cantrip" });
      if (level >= 3) grants.push({ slug: "hellish-rebuke", source: "Infernal Legacy", kind: "prepared", freeCast: true, freeCastLevel: 2 });
      if (level >= 5) grants.push({ slug: "darkness", source: "Infernal Legacy", kind: "prepared", freeCast: true });
    }
    if (input.lineageSlug === "high-elf") pools.push({ key: "high-elf-cantrip", label: "High Elf cantrip (Wizard list)", list: "wizard", count: 1, maxLevel: 0, source: "High Elf" });
  }
  // Species/feat innate spells (not class spells) can only be cast free or with your slots; no extra validation needed.
  const hasSpells = isCaster || grants.length > 0 || pools.length > 0 || notes.some((n) => n.startsWith("Magic Initiate"));
  const unlocks: Record<string, number> = {};
  for (const r of d.levels ?? []) {
    const sc = r.spellcasting;
    if (!sc) continue;
    for (let i = 1; i <= 9; i++) if (Number(sc[`spell_slots_level_${i}`]) > 0 && !unlocks[String(i)]) unlocks[String(i)] = r.level;
    if (isWarlock) for (let i = 1; i <= 9; i++) if (Number(sc[`spell_slots_level_${i}`]) > 0) for (let j = 1; j <= i; j++) if (!unlocks[String(j)]) unlocks[String(j)] = r.level;
  }
  return {
    edition,
    classSlug: cls.slug,
    className: cls.name,
    level,
    isCaster,
    hasSpells,
    ability,
    abilityMod: am,
    proficiencyBonus: pb,
    attackBonus: ability ? pb + am : null,
    saveDC: ability ? 8 + pb + am : null,
    mode,
    cantripsMax,
    preparedMax,
    knownMax,
    spellbookMax,
    maxSpellLevel,
    slots,
    pact,
    ritual,
    grants,
    pools,
    landOptions,
    notes,
    unlocks,
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Spells the character may pick for their class (class list + expanded list). */
export function classSpellList(profile: SpellcastingProfile, spells: SpellEntity[]): SpellEntity[] {
  const expanded = new Set(profile.grants.filter((g) => g.kind === "expanded").map((g) => g.slug));
  return spells.filter((s) => (s.data?.classes ?? []).includes(profile.classSlug) || expanded.has(s.slug));
}

export type PickCheck = { ok: boolean; reason?: string };

/** Why a spell can/can't be added to a given list right now (for UI disabling + explanations). */
export function canPick(
  profile: SpellcastingProfile,
  state: SpellbookState,
  spell: SpellEntity,
  target: "cantrips" | "known" | "prepared" | string,
  spellIndex: Map<string, SpellEntity>,
): PickCheck {
  const lvl = Number(spell.data?.level ?? 0);
  const inClass = (spell.data?.classes ?? []).includes(profile.classSlug) || profile.grants.some((g) => g.kind === "expanded" && g.slug === spell.slug);
  const granted = profile.grants.find((g) => g.slug === spell.slug && g.kind !== "expanded");
  const pool = profile.pools.find((p) => p.key === target);
  if (pool) {
    const cur = state.picks[pool.key] ?? [];
    if (cur.includes(spell.slug)) return { ok: true };
    if (!(spell.data?.classes ?? []).includes(pool.list)) return { ok: false, reason: `Not on the ${cap(pool.list)} spell list` };
    if (pool.minLevel != null) {
      if (lvl < pool.minLevel || lvl > pool.maxLevel) return { ok: false, reason: pool.maxLevel < pool.minLevel ? `No ${cap(pool.list)} spell slots yet` : `Must be a level ${pool.minLevel}–${pool.maxLevel} spell` };
    } else if (lvl !== pool.maxLevel) return { ok: false, reason: pool.maxLevel === 0 ? "Must be a cantrip" : `Must be a level ${pool.maxLevel} spell` };
    if (cur.length >= pool.count) return { ok: false, reason: `${pool.label}: ${pool.count} max — remove one first` };
    return { ok: true };
  }
  if (target === "cantrips") {
    if (lvl !== 0) return { ok: false, reason: "Not a cantrip" };
    if (state.cantrips.includes(spell.slug)) return { ok: true };
    if (!inClass) return { ok: false, reason: `Not on the ${profile.className} spell list` };
    if (granted) return { ok: false, reason: `Already known from ${granted.source}` };
    if (state.cantrips.length >= profile.cantripsMax)
      return { ok: false, reason: profile.cantripsMax ? `You know ${profile.cantripsMax} cantrips — remove one to learn another` : `${profile.className}s don't learn cantrips` };
    return { ok: true };
  }
  if (lvl === 0) return { ok: false, reason: "Cantrips go in the cantrip list" };
  if (lvl > profile.maxSpellLevel)
    return { ok: false, reason: profile.maxSpellLevel ? `Level ${lvl} — you can prepare up to level ${profile.maxSpellLevel} spells at ${profile.className} ${profile.level}` : `No spell slots yet at ${profile.className} ${profile.level}` };
  if (target === "known") {
    if (state.known.includes(spell.slug)) return { ok: true };
    if (!inClass) return { ok: false, reason: `Not on the ${profile.className} spell list` };
    if (granted && profile.mode !== "spellbook") return { ok: false, reason: `Always prepared from ${granted.source}` };
    const max = profile.mode === "spellbook" ? profile.spellbookMax : profile.knownMax;
    if (state.known.length >= max)
      return { ok: false, reason: profile.mode === "spellbook" ? `Spellbook full (${max}) — you add 2 spells per Wizard level` : `You know ${max} spells — swap one out when you level up` };
    return { ok: true };
  }
  // prepared
  if (state.prepared.includes(spell.slug)) return { ok: true };
  if (granted) return { ok: false, reason: `Always prepared from ${granted.source} — doesn't count against your list` };
  if (profile.mode === "spellbook" && !state.known.includes(spell.slug)) return { ok: false, reason: "Copy it into your spellbook first" };
  if (profile.mode !== "spellbook" && !inClass) return { ok: false, reason: `Not on the ${profile.className} spell list` };
  if (state.prepared.length >= profile.preparedMax)
    return { ok: false, reason: `Prepared list full (${profile.preparedMax}) — unprepare a spell first` };
  return { ok: true };
}

/** Full validation used by the server; returns human-readable errors. */
export function validateSpellbook(profile: SpellcastingProfile, state: SpellbookState, spellIndex: Map<string, SpellEntity>): string[] {
  const errors: string[] = [];
  const check = (list: string[], target: string, label: string) => {
    const seen: string[] = [];
    for (const slug of list) {
      const sp = spellIndex.get(slug);
      if (!sp) {
        errors.push(`${label}: unknown spell "${slug}"`);
        continue;
      }
      if (seen.includes(slug)) {
        errors.push(`${label}: ${sp.name} listed twice`);
        continue;
      }
      const partial: SpellbookState = { ...state, cantrips: [], known: target === "prepared" ? state.known : [], prepared: [], picks: { ...state.picks, [target]: [] } };
      if (target === "cantrips") partial.cantrips = seen.slice();
      else if (target === "known") partial.known = seen.slice();
      else if (target === "prepared") partial.prepared = seen.slice();
      else partial.picks[target] = seen.slice();
      const r = canPick(profile, partial, sp, target, spellIndex);
      if (!r.ok) errors.push(`${label}: ${sp.name} — ${r.reason}`);
      seen.push(slug);
    }
  };
  check(state.cantrips, "cantrips", "Cantrips");
  if (profile.mode === "known" || profile.mode === "spellbook") check(state.known, "known", profile.mode === "spellbook" ? "Spellbook" : "Spells known");
  else if (state.known.length) errors.push("This class prepares spells; it has no spells-known list");
  if (profile.mode === "prepared" || profile.mode === "spellbook") check(state.prepared, "prepared", "Prepared");
  else if (state.prepared.length) errors.push("This class knows spells rather than preparing them");
  for (const [k, v] of Object.entries(state.picks)) {
    if (!profile.pools.find((p) => p.key === k)) {
      if (v.length) errors.push(`No ${k} choice available`);
      continue;
    }
    check(v, k, profile.pools.find((p) => p.key === k)!.label);
  }
  if (state.options.land && !profile.landOptions.includes(state.options.land)) errors.push(`Unknown land type ${state.options.land}`);
  if (state.options.magicInitiateList && !MAGIC_INITIATE_LISTS.includes(state.options.magicInitiateList)) errors.push("Magic Initiate list must be Cleric, Druid, or Wizard");
  return errors;
}

/** Spells the character can cast right now, with how. */
export function castableSpells(profile: SpellcastingProfile, state: SpellbookState): Map<string, { source: string; freeCast?: boolean; freeCastLevel?: number; ritualOnly?: boolean }> {
  const out = new Map<string, { source: string; freeCast?: boolean; freeCastLevel?: number; ritualOnly?: boolean }>();
  for (const c of state.cantrips) out.set(c, { source: profile.className });
  const active = profile.mode === "known" ? state.known : state.prepared;
  for (const s of active) out.set(s, { source: profile.className });
  for (const g of profile.grants) if (g.kind !== "expanded") out.set(g.slug, { source: g.source, freeCast: g.freeCast, freeCastLevel: g.freeCastLevel });
  for (const p of profile.pools)
    for (const s of state.picks[p.key] ?? []) out.set(s, { source: p.source, freeCast: p.maxLevel > 0 && p.source === "Magic Initiate" });
  if (profile.mode === "spellbook") for (const s of state.known) if (!out.has(s)) out.set(s, { source: "Spellbook", ritualOnly: true });
  return out;
}

export function slotsRemaining(profile: SpellcastingProfile, state: SpellbookState) {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(profile.slots)) out[k] = Math.max(0, n - (state.slotsUsed[k] ?? 0));
  return { slots: out, pact: profile.pact ? Math.max(0, profile.pact.count - state.pactUsed) : 0 };
}

export type CastRequest = { slug: string; slotLevel?: number; ritual?: boolean; free?: boolean };
export type CastResult =
  | { ok: true; state: SpellbookState; castLevel: number; method: "cantrip" | "slot" | "pact" | "ritual" | "free"; endedConcentration: string | null; summary: string }
  | { ok: false; error: string };

export function castSpell(profile: SpellcastingProfile, state: SpellbookState, spell: SpellEntity, req: CastRequest): CastResult {
  const lvl = Number(spell.data?.level ?? 0);
  const how = castableSpells(profile, state).get(spell.slug);
  if (!how) return { ok: false, error: `${spell.name} isn't ${profile.mode === "known" ? "known" : "prepared"}` };
  const next: SpellbookState = { ...state, slotsUsed: { ...state.slotsUsed }, freeUsed: [...state.freeUsed] };
  let castLevel = lvl;
  let method: "cantrip" | "slot" | "pact" | "ritual" | "free";
  if (lvl === 0) method = "cantrip";
  else if (req.ritual) {
    if (!spell.data?.ritual) return { ok: false, error: `${spell.name} doesn't have the Ritual tag` };
    const ritualOk =
      how.source === "Spellbook" ? profile.ritual === "spellbook" : profile.ritual !== "none" || profile.edition === "2024";
    if (!ritualOk) return { ok: false, error: `${profile.className}s can't cast rituals${profile.edition === "2014" ? " (SRD 5.1)" : ""}` };
    method = "ritual";
  } else if (how.ritualOnly) {
    return { ok: false, error: `${spell.name} is in your spellbook but not prepared${spell.data?.ritual ? " — you can cast it as a ritual" : ""}` };
  } else if (req.free) {
    const key = `${how.source}:${spell.slug}`;
    if (!how.freeCast) return { ok: false, error: `${spell.name} has no free casting` };
    if (next.freeUsed.includes(key)) return { ok: false, error: `Free casting of ${spell.name} already used — it returns after a Long Rest` };
    next.freeUsed.push(key);
    castLevel = how.freeCastLevel ?? lvl;
    method = "free";
  } else if (profile.pact) {
    if (profile.pact.level < lvl) return { ok: false, error: `Your Pact Magic slots are level ${profile.pact.level}` };
    if (state.pactUsed >= profile.pact.count) return { ok: false, error: "No Pact Magic slots left — they return on a Short or Long Rest" };
    next.pactUsed = state.pactUsed + 1;
    castLevel = profile.pact.level;
    method = "pact";
  } else {
    castLevel = req.slotLevel ?? lvl;
    if (castLevel < lvl) return { ok: false, error: `${spell.name} needs a level ${lvl}+ slot` };
    const have = (profile.slots[String(castLevel)] ?? 0) - (state.slotsUsed[String(castLevel)] ?? 0);
    if (have <= 0) return { ok: false, error: `No level ${castLevel} slots left` };
    next.slotsUsed[String(castLevel)] = (state.slotsUsed[String(castLevel)] ?? 0) + 1;
    method = "slot";
  }
  let ended: string | null = null;
  if (spell.data?.concentration) {
    if (state.concentration && state.concentration.slug !== spell.slug) ended = state.concentration.name;
    next.concentration = { slug: spell.slug, name: spell.name, level: castLevel };
  }
  const m = spellMechanics(spell, castLevel, profile);
  const bits = [
    method === "cantrip" ? "cantrip" : method === "ritual" ? "as a ritual (no slot)" : method === "free" ? `free casting (level ${castLevel})` : method === "pact" ? `Pact Magic slot (level ${castLevel})` : `level ${castLevel} slot${castLevel > lvl ? " (upcast)" : ""}`,
    m.attack && profile.attackBonus != null ? `spell attack +${profile.attackBonus}` : "",
    m.save && profile.saveDC != null ? `${m.save.toUpperCase()} save DC ${profile.saveDC}` : "",
    m.damage ? `${m.damage}${m.damageType ? ` ${m.damageType}` : ""}` : "",
    m.heal ? `heals ${m.heal}` : "",
    spell.data?.concentration ? "concentration" : "",
    ended ? `ends concentration on ${ended}` : "",
  ].filter(Boolean);
  return { ok: true, state: next, castLevel, method, endedConcentration: ended, summary: `${spell.name} — ${bits.join(" · ")}` };
}

export function longRest(state: SpellbookState): SpellbookState {
  return { ...state, slotsUsed: {}, pactUsed: 0, freeUsed: [], concentration: null };
}
export function shortRest(state: SpellbookState): SpellbookState {
  return { ...state, pactUsed: 0 };
}

// ----------------------------------------------------------------------------------------------
// Mechanics parsed from the spell (structured fields first, then SRD text).

const ABIL: Record<string, string> = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha" };

/**
 * The saving throw a spell always asks for, read from its text — ignoring saves that only apply to an object
 * "held or worn by a hostile creature" (Light, playtest C11: a save was demanded for lighting a lantern).
 */
export function spellSaveFromText(body: string): RegExpMatchArray | null {
  for (const sentence of String(body ?? "").split(/(?<=[.!?])\s+/)) {
    if (/held or worn by a hostile creature/i.test(sentence)) continue;
    const m = sentence.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i);
    if (m) return m;
  }
  return null;
}

/** Eldritch Blast (and any spell written the same way): one attack per beam, scaling at 5/11/17. */
export function spellBeamCount(text: string | null | undefined, level: number): number {
  if (!/two beams at level 5/i.test(text ?? "")) return 1;
  return level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
}

export function spellMechanics(spell: SpellEntity, castLevel?: number, profile?: { level: number; abilityMod?: number }) {
  const d = spell.data ?? {};
  const text = spell.textMarkdown ?? "";
  const lvl = Number(d.level ?? 0);
  const body = text.split(/\*{0,2}(?:Using a Higher-Level Spell Slot|At Higher Levels|Cantrip Upgrade)\.\*{0,2}/)[0];
  const saveM = spellSaveFromText(body);
  // A save that only applies to a hostile creature's held/worn object (Light) is not the spell's save.
  const conditionalSaveOnly = !saveM && /held or worn by a hostile creature/i.test(body);
  const save = conditionalSaveOnly ? null : d.save?.ability ?? (saveM ? ABIL[saveM[1].toLowerCase()] : null);
  const attack = d.attackType ?? (/(make|makes) a (ranged|melee) spell attack/i.test(body) ? (/ranged spell attack/i.test(body) ? "ranged" : "melee") : null);
  const types = "Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder";
  const dmgM =
    body.match(new RegExp(`(\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?)\\s+(${types})\\s+damage`, "i")) ??
    body.match(/damage equal to (\d+d\d+)(?:\s*plus your spellcasting ability modifier)?/i) ??
    body.match(/takes (\d+d\d+(?:\s*[+-]\s*\d+)?) damage/i) ??
    body.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)\s+damage of the chosen type/i);
  const typeM = body.match(new RegExp(`\\b(${types})\\s+damage`, "i"));
  const damageType = d.damageType ?? (dmgM && dmgM[2] && /[a-z]/i.test(dmgM[2]) ? dmgM[2].toLowerCase() : typeM ? typeM[1].toLowerCase() : null);
  let damage: string | null = null;
  const cl = castLevel ?? lvl;
  const upcastM = text.match(/\*{0,2}(?:Using a Higher-Level Spell Slot|At Higher Levels)\.\*{0,2}\s*([^\n]+)/);
  const upcast = upcastM ? upcastM[1].trim() : null;
  const cantripM = text.match(/\*{0,2}Cantrip Upgrade\.\*{0,2}\s*([^\n]+)/);
  const table = d.damageAtSlotLevel as Record<string, string> | null;
  const withMod = (expr: string | null) => {
    if (!expr) return null;
    const raw = expr.replace(/\s+/g, "");
    if (/spellcasting ability modifier/i.test(String(dmgM?.[0] ?? body)) && !/[+-]\d+$/.test(raw)) {
      const am = profile?.abilityMod;
      return am == null ? `${raw}+mod` : `${raw}${am >= 0 ? "+" : ""}${am}`;
    }
    return raw;
  };
  if (lvl === 0 && d.damageAtCharacterLevel && profile) {
    const keys = Object.keys(d.damageAtCharacterLevel).map(Number).filter((k) => k <= profile.level).sort((a, b) => b - a);
    if (keys.length) damage = d.damageAtCharacterLevel[String(keys[0])];
  } else if (table && table[String(cl)]) damage = table[String(cl)];
  else {
    const base = (table && table[String(lvl)]) ?? (d.damage ? String(d.damage).replace(/\s+/g, "") : null) ?? withMod(dmgM ? dmgM[1] : null);
    damage = base;
    const inc = upcast?.match(/increases by (\d+)d(\d+) for each (?:spell )?slot level above (\d+)/i);
    const dm = base?.match(/^(\d+)d(\d+)(.*)$/);
    if (base && inc && dm && cl > lvl && Number(inc[2]) === Number(dm[2])) {
      damage = `${Number(dm[1]) + Number(inc[1]) * (cl - Number(inc[3]))}d${dm[2]}${dm[3]}`;
    }
  }
  if (lvl === 0 && profile && damage && /damage increases by \d+d\d+ when you reach/i.test(text)) {
    const tier = profile.level >= 17 ? 4 : profile.level >= 11 ? 3 : profile.level >= 5 ? 2 : 1;
    const dm = damage.match(/^(\d+)d(\d+)(.*)$/);
    if (dm) damage = `${Number(dm[1]) * tier}d${dm[2]}${dm[3]}`;
  }
  let heal: string | null = null;
  if (d.healAtSlotLevel && d.healAtSlotLevel[String(cl)]) {
    const am = profile?.abilityMod;
    heal = String(d.healAtSlotLevel[String(cl)]).replace(/\s*\+\s*MOD/i, am == null ? " + mod" : am >= 0 ? `+${am}` : `${am}`);
  } else {
    const hm = body.match(/regains? (?:a number of )?Hit Points equal to (\d+)d(\d+)( plus your spellcasting ability modifier)?/i);
    if (hm) {
      let n = Number(hm[1]);
      const hi = upcast?.match(/healing increases by (\d+)d(\d+) for each (?:spell )?slot level above (\d+)/i);
      if (hi && cl > lvl) n += Number(hi[1]) * (cl - Number(hi[3]));
      const am = profile?.abilityMod;
      heal = `${n}d${hm[2]}${hm[3] ? (am == null ? " + mod" : am >= 0 ? `+${am}` : `${am}`) : ""}`;
    }
  }
  if (!heal) {
    const dice = body.match(/regains? (\d+)d(\d+)(?:\s*\+\s*(\d+))? Hit Points\b/i);
    if (dice) {
      let n = Number(dice[1]);
      const hi = upcast?.match(/healing increases by (\d+)d(\d+) for each (?:spell )?slot level above (\d+)/i);
      if (hi && cl > lvl && Number(hi[2]) === Number(dice[2])) n += Number(hi[1]) * (cl - Number(hi[3]));
      heal = `${n}d${dice[2]}${dice[3] ? `+${dice[3]}` : ""}`;
    }
  }
  if (!heal && /regains all its Hit Points|with all its Hit Points/i.test(body)) heal = "all";
  if (!heal) {
    const flat = body.match(/(?:restoring|restore up to) (\d+) Hit Points/i);
    if (flat) {
      let n = Number(flat[1]);
      const hi = upcast?.match(/healing increases by (\d+) for each (?:spell )?slot level above (\d+)/i);
      if (hi && cl > lvl) n += Number(hi[1]) * (cl - Number(hi[3]));
      heal = String(n);
    }
  }
  const cantripUpgrade = cantripM ? cantripM[1].trim() : lvl === 0 ? (text.match(/[^\n.]*when you reach 5th level[^\n]*/i)?.[0]?.trim() ?? null) : null;
  return { save, attack, damage, damageType, heal, upcast, cantripUpgrade };
}

/** Casting time bucket for filters. */
export function castingTimeBucket(ct: string | undefined): "action" | "bonus" | "reaction" | "long" {
  const s = String(ct ?? "").toLowerCase();
  if (s.startsWith("bonus") || s.includes("bonus action")) return "bonus";
  if (s.startsWith("reaction") || s.includes("reaction")) return "reaction";
  if (/minute|hour/.test(s) && !/^action|^1 action/.test(s)) return "long";
  return "action";
}

/** Fill empty lists with suggested picks (respecting limits); returns a new state. */
export function suggestedState(profile: SpellcastingProfile, state: SpellbookState, spells: SpellEntity[]): SpellbookState {
  const idx = new Map(spells.map((s) => [s.slug, s]));
  const sug = SUGGESTED_PICKS[profile.edition][profile.classSlug] ?? { cantrips: [], spells: [] };
  const next: SpellbookState = { ...state, cantrips: [...state.cantrips], known: [...state.known], prepared: [...state.prepared] };
  const add = (slug: string, target: "cantrips" | "known" | "prepared") => {
    const sp = idx.get(slug);
    if (!sp) return;
    if (canPick(profile, next, sp, target, idx).ok && !next[target].includes(slug)) next[target].push(slug);
  };
  const classList = classSpellList(profile, spells).sort((a, b) => a.name.localeCompare(b.name));
  for (const c of sug.cantrips) add(c, "cantrips");
  for (const c of classList.filter((s) => s.data.level === 0)) if (next.cantrips.length < profile.cantripsMax) add(c.slug, "cantrips");
  if (profile.mode === "known" || profile.mode === "spellbook") {
    for (const s of sug.spells) add(s, "known");
    for (const s of classList.filter((x) => x.data.level === 1)) add(s.slug, "known");
  }
  if (profile.mode === "prepared" || profile.mode === "spellbook") {
    for (const s of sug.spells) add(s, "prepared");
    const pool = profile.mode === "spellbook" ? next.known.map((k) => idx.get(k)!).filter(Boolean) : classList.filter((x) => x.data.level === 1);
    for (const s of pool) add(s.slug, "prepared");
  }
  // Feat / lineage pools (Magic Initiate, High Elf cantrip…): suggested picks for that list first,
  // skipping anything the character already knows.
  next.picks = { ...state.picks };
  for (const pool of profile.pools) {
    const cur = [...(next.picks[pool.key] ?? [])];
    const listSug = SUGGESTED_PICKS[profile.edition][pool.list] ?? { cantrips: [], spells: [] };
    const owned = () => new Set([...next.cantrips, ...next.known, ...Object.values(next.picks).flat(), ...cur]);
    const candidates = [
      ...(pool.maxLevel === 0 && pool.minLevel == null ? listSug.cantrips : listSug.spells),
      ...spells
        .filter((x) => (x.data?.classes ?? []).includes(pool.list) && (pool.minLevel != null ? Number(x.data?.level ?? 0) >= pool.minLevel && Number(x.data?.level ?? 0) <= pool.maxLevel : Number(x.data?.level ?? 0) === pool.maxLevel))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => x.slug),
    ];
    for (const slug of candidates) {
      if (cur.length >= pool.count) break;
      const sp = idx.get(slug);
      if (!sp || owned().has(slug)) continue;
      if (canPick(profile, { ...next, picks: { ...next.picks, [pool.key]: cur } }, sp, pool.key, idx).ok) cur.push(slug);
    }
    next.picks[pool.key] = cur;
  }
  return next;
}

/** Keep the legacy flat `sheet.spells` list in sync (cantrips + castable leveled spells). */
export function flatSpellList(profile: SpellcastingProfile, state: SpellbookState): string[] {
  return [...castableSpells(profile, state).entries()].filter(([, v]) => !v.ritualOnly).map(([k]) => k);
}
