/**
 * Encounter scaling (Phase 3.2). SRD 5.2.1 "Combat Encounter Difficulty": an XP budget per
 * character by level for Low / Moderate / High difficulty. Tableforge maps its four table words onto
 * it — easy = Low, medium = Moderate, hard = High, deadly = 1.5 × High (beyond the SRD's High: a
 * fight the party should expect to flee or lose someone in). The engine trims (or, for authored
 * adventure fights, grows) the minions of a fight to fit the party actually at the table, never the
 * named boss.
 */

export type EncounterDifficulty = "easy" | "medium" | "hard" | "deadly";
export const ENCOUNTER_DIFFICULTIES: EncounterDifficulty[] = ["easy", "medium", "hard", "deadly"];

/** SRD 5.2.1 XP budget per character (Low, Moderate, High), levels 1–20. */
export const XP_BUDGET_TABLE: Record<number, [number, number, number]> = {
  1: [50, 75, 100],
  2: [100, 150, 200],
  3: [150, 225, 400],
  4: [250, 375, 500],
  5: [500, 750, 1100],
  6: [600, 1000, 1400],
  7: [750, 1300, 1700],
  8: [1000, 1700, 2100],
  9: [1300, 2000, 2600],
  10: [1600, 2300, 3100],
  11: [1900, 2900, 4100],
  12: [2200, 3700, 4700],
  13: [2600, 4200, 5400],
  14: [2900, 4900, 6200],
  15: [3300, 5400, 7800],
  16: [3800, 6100, 9800],
  17: [4500, 7200, 11700],
  18: [5000, 8700, 14200],
  19: [5500, 10700, 17200],
  20: [6400, 13200, 22000],
};

export function toDifficulty(v: unknown, fallback: EncounterDifficulty = "medium"): EncounterDifficulty {
  const s = String(v ?? "").toLowerCase().trim();
  if (s === "low" || s === "trivial" || s === "easy") return "easy";
  if (s === "moderate" || s === "medium" || s === "normal") return "medium";
  if (s === "high" || s === "hard" || s === "tough") return "hard";
  if (s === "deadly" || s === "extreme" || s === "boss") return "deadly";
  return fallback;
}

/** Per-character budget for one level. */
export function budgetPerCharacter(level: number, d: EncounterDifficulty): number {
  const row = XP_BUDGET_TABLE[Math.max(1, Math.min(20, Math.round(level) || 1))];
  if (d === "easy") return row[0];
  if (d === "medium") return row[1];
  if (d === "hard") return row[2];
  return Math.round(row[2] * 1.5);
}

/** The party's XP budget: the sum over every character (mixed levels count individually). */
export function partyBudget(levels: number[], d: EncounterDifficulty): number {
  return (levels.length ? levels : [1]).reduce((n, l) => n + budgetPerCharacter(l, d), 0);
}

export type BudgetBands = { easy: number; medium: number; hard: number; deadly: number };
export function budgetBands(levels: number[]): BudgetBands {
  return { easy: partyBudget(levels, "easy"), medium: partyBudget(levels, "medium"), hard: partyBudget(levels, "hard"), deadly: partyBudget(levels, "deadly") };
}

/** Where an XP total falls for this party ("trivial" below half the easy budget). */
export function rateXp(xp: number, levels: number[]): "trivial" | EncounterDifficulty | "beyond deadly" {
  const b = budgetBands(levels);
  if (xp < b.easy * 0.5) return "trivial";
  if (xp <= b.easy) return "easy";
  if (xp <= b.medium) return "medium";
  if (xp <= b.hard) return "hard";
  if (xp <= b.deadly) return "deadly";
  return "beyond deadly";
}

export type FoeGroup = { key: string; name: string; xp: number; count: number; boss?: boolean };
export type ScaleResult = {
  groups: FoeGroup[];
  xpBefore: number;
  xpAfter: number;
  budget: number;
  difficulty: EncounterDifficulty;
  changed: boolean;
  /** Plain words for the DM / log: "Goblin Warrior ×4 → ×3 (150 XP, medium for 2 level-1 characters)". */
  note: string;
};

const totalXp = (g: FoeGroup[]) => g.reduce((n, x) => n + x.xp * x.count, 0);

/**
 * Fit a fight to the budget for `levels` at `difficulty`.
 *  - Over budget: remove minions one at a time (largest group of the cheapest non-boss foes first;
 *    a boss and at least one creature always stay).
 *  - `grow` (authored adventure fights designed for `designParty` characters): scale minion counts
 *    by the party-size ratio first, then trim to the budget.
 */
export function scaleEncounter(
  groups: FoeGroup[],
  levels: number[],
  difficulty: EncounterDifficulty,
  opts: { grow?: boolean; designParty?: number; maxPerGroup?: number } = {},
): ScaleResult {
  const before = groups.map((g) => ({ ...g }));
  let out = groups.map((g) => ({ ...g, count: Math.max(0, Math.round(g.count)) }));
  const budget = partyBudget(levels, difficulty);
  const maxPer = opts.maxPerGroup ?? 10;
  if (opts.grow && opts.designParty && levels.length !== opts.designParty) {
    const ratio = levels.length / opts.designParty;
    out = out.map((g) => (g.boss ? g : { ...g, count: Math.max(1, Math.min(maxPer, Math.round(g.count * ratio))) }));
  }
  const alive = () => out.reduce((n, g) => n + g.count, 0);
  let guard = 200;
  while (totalXp(out) > budget && alive() > 1 && guard-- > 0) {
    const minions = out.filter((g) => !g.boss && g.count > 0 && (g.count > 1 || out.filter((x) => x.count > 0).length > 1));
    if (!minions.length) break;
    // Cut where it matters least to the story: the most numerous group, cheapest foes first.
    minions.sort((a, b) => b.count - a.count || a.xp - b.xp);
    const cut = minions[0];
    // Never remove the last creature of a group if a boss-less fight would end up empty.
    cut.count -= 1;
  }
  out = out.filter((g) => g.count > 0);
  const xpBefore = totalXp(before);
  const xpAfter = totalXp(out);
  const changed = before.some((b) => (out.find((g) => g.key === b.key)?.count ?? 0) !== b.count);
  const lv = levels.length ? [...new Set(levels)].join("/") : "1";
  const party = `${levels.length || 1} level-${lv} character${(levels.length || 1) === 1 ? "" : "s"}`;
  const diff = before
    .map((b) => {
      const a = out.find((g) => g.key === b.key)?.count ?? 0;
      return a === b.count ? null : `${b.name} ×${b.count} → ×${a}`;
    })
    .filter(Boolean)
    .join(", ");
  const note = changed
    ? `${diff} (${xpAfter} XP vs a ${budget} XP ${difficulty} budget for ${party})`
    : `${xpAfter} XP — ${rateXp(xpAfter, levels)} for ${party} (budget ${budget} XP ${difficulty})`;
  return { groups: out, xpBefore, xpAfter, budget, difficulty, changed, note };
}
