import { addPurse, cpToCoins, cpToGp, emptyPurse, normalizePurse, payFromPurse, purseCp, purseFromGold, type Purse } from "./coins";
/** Shared domain types — extended across Phase 1 tasks. */
export type Id = string;

export type InventoryItem = {
  slug: string;
  name: string;
  qty: number;
  category?: string;
  /** Treasure / custom items: value each in copper (gems, art objects, tavern goods). */
  valueCp?: number;
  rarity?: string | null;
  note?: string;
  /** Worn / wielded (armor and shields feed Armor Class; Phase 5.1). */
  equipped?: boolean;
  /** Magic item not yet identified (short rest with it, or Identify). Missing = identified. */
  identified?: boolean;
  /** Bonded. At most three items. A required attunement grants its bonus only while this is set. */
  attuned?: boolean;
  requiresAttunement?: boolean;
  /** Armor Class bonus while the item grants its magic (attuned, when attunement is required). */
  bonusAc?: number;
};

export type SheetJson = {
  catalogId: string;
  /** SRD race slug; used for default portraits. */
  raceSlug?: string;
  classSlug: string;
  level: number;
  maxHp: number;
  currentHp: number;
  ac: number;
  abilities: Record<string, number>;
  /** Total coin value in gp (derived from `coins`; kept for older code — writers should set both via withPurse). */
  gold?: number;
  /** Multi-coin purse (cp/sp/ep/gp/pp). Missing on old sheets: migrated from `gold`. */
  coins?: Purse;
  inventory?: InventoryItem[];
  /** Active condition slugs from the locked catalog. */
  conditions?: string[];
  /** Condition slugs the DM marked secret: on the sheet for play, omitted from the shared table screen. */
  secretConditions?: string[];
  /** Host-served portrait path, e.g. /api/uploads/<file>. */
  portraitUrl?: string | null;
  /** SRD character options (slugs in the locked catalog). */
  speciesSlug?: string;
  lineageSlug?: string | null;
  backgroundSlug?: string;
  subclassSlug?: string | null;
  skills?: string[];
  savingThrows?: string[];
  /** Spell slugs known/prepared (cantrips included). */
  spells?: string[];
  feats?: string[];
  proficiencyBonus?: number;
  speed?: number;
  hitDie?: number;
  /** Spellbook: cantrips, known/spellbook, prepared, slots used, concentration, favorites. */
  spellbook?: import("./spellbook").SpellbookState;
  /** Class levels (multiclass). classes[0] is the starting class; classSlug/level mirror it/total. */
  classes?: import("./progression").ClassLevel[];
  /** Offline phone character (choices only; numbers are re-derived by offline-sheet). */
  offlineSheet?: unknown;
  /** Experience points (XP advancement campaigns). */
  xp?: number;
  /** Levels the DM granted (or XP earned) that the player hasn't completed in the level-up wizard yet. */
  pendingLevels?: number;
  /** Skills with Expertise (double Proficiency Bonus). */
  expertise?: string[];
  /** SRD 5.1 Fighting Style options (2024 Fighting Styles are feats). */
  fightingStyles?: string[];
  /** Sub-choices for feats, e.g. { "magic-initiate": { list: "wizard", ability: "int" }, "skilled": { skills: [...] } }. */
  featChoices?: Record<string, any>;
  /** One record per level gained (HP roll/average and choices). */
  levelHistory?: import("./progression").LevelRecord[];
  /** Extra proficiencies gained by multiclassing. */
  proficiencies?: string[];
  /** How the base ability scores were generated. */
  abilityMethod?: "standard" | "pointbuy" | "roll";
  /** Hit Dice spent (short rests); long rests return half the total. */
  hitDiceUsed?: number;
  /** Epoch ms of the last long rest (one per 24h). */
  lastLongRestAt?: number;
  /** Temporary hit points. A new pool replaces this only when it is higher. */
  tempHp?: number;
  /** 2014 exhaustion, 0–6. Effects stack. A long rest removes one level if the creature ate and drank. */
  exhaustion?: number;
  deathSaves?: { success: number; fail: number; stable?: boolean; dead?: boolean };
  /** Channel Divinity, Lay on Hands, and Divine Sense. */
  resources?: import("./house-2014").ClassResourcePools;
  /** House oath and domain uses that last past one roll. */
  houseMarks?: import("./house-2014").HouseMarks;
  /** 2014 Inspiration. The player spends it for advantage on one roll. */
  inspiration?: boolean;
  /** Rule of cool granted advantage on the next roll, then cleared. */
  coolAdvantage?: boolean;
};

export function normalizeSheet(sheet: SheetJson): SheetJson {
  const species =
    typeof sheet.speciesSlug === "string" && sheet.speciesSlug.length > 0
      ? sheet.speciesSlug
      : typeof sheet.raceSlug === "string" && sheet.raceSlug.length > 0
        ? sheet.raceSlug
        : "human";
  return {
    ...sheet,
    ...reconcilePurse(sheet),
    inventory: Array.isArray(sheet.inventory) ? sheet.inventory : [],
    conditions: Array.isArray(sheet.conditions) ? sheet.conditions : [],
    /** Portrait pipeline keys off species; raceSlug kept as alias for older clients. */
    speciesSlug: typeof sheet.speciesSlug === "string" && sheet.speciesSlug.length > 0 ? sheet.speciesSlug : species,
    raceSlug: species,
    portraitUrl:
      typeof sheet.portraitUrl === "string" && sheet.portraitUrl.length > 0
        ? sheet.portraitUrl
        : null,
  };
}

/**
 * Purse migration + reconciliation: old gp-only sheets get a purse built from `gold`; if some older
 * writer changed `gold` without touching `coins`, the difference is applied to the purse (with change).
 */
function reconcilePurse(sheet: SheetJson): { gold: number; coins: Purse } {
  const gold = typeof sheet.gold === "number" && Number.isFinite(sheet.gold) ? Math.max(0, sheet.gold) : 0;
  if (!sheet.coins || typeof sheet.coins !== "object") {
    const coins = purseFromGold(gold);
    return { coins, gold: cpToGp(purseCp(coins)) };
  }
  let coins = normalizePurse(sheet.coins);
  // gold is floored gp for display; ignore sub-gp drift so copper in the purse is not wiped.
  const diff = Math.round(gold * 100) - purseCp(coins);
  if (typeof sheet.gold === "number" && Math.abs(diff) >= 100) {
    coins = diff > 0 ? addPurse(coins, cpToCoins(diff)) : (payFromPurse(coins, -diff)?.purse ?? emptyPurse());
  }
  return { coins, gold: cpToGp(purseCp(coins)) };
}

/** Set the purse and its gp total together (always use this when changing coins). */
export function withPurse<S extends SheetJson>(sheet: S, purse: Purse): S {
  const coins = normalizePurse(purse);
  return { ...sheet, coins, gold: cpToGp(purseCp(coins)) };
}
