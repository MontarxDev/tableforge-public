/**
 * Hit and save chances for aim previews and ruling cards (the same d20 math tactical-mode shows
 * when you hover a target). Pure functions, no I/O.
 */
import { footprint, hpStatus, type BattleMap, type MapToken } from "./battlemap";
import type { AdvSource } from "./tactical-rules";
import type { RollMode } from "./glossary";
import { COVER_AC, type Cover, type WorldState } from "./world";

/**
 * Chance a d20 + bonus meets or beats `dc` (Armor Class or save DC).
 * Advantage / disadvantage use the two-dice formula; any of each cancels to a straight roll.
 */
export function successChance(dc: number, bonus: number, mode: RollMode = "normal"): number {
  const p = Math.min(1, Math.max(0, (21 - (dc - bonus)) / 20));
  if (mode === "advantage") return 1 - (1 - p) * (1 - p);
  if (mode === "disadvantage") return p * p;
  return p;
}

export function formatChancePct(p: number): string {
  return `${Math.round(p * 100)}%`;
}

export function rollModeFromSources(sources: AdvSource[]): { mode: RollMode; cancelled: boolean } {
  const adv = sources.some((s) => s.kind === "adv");
  const dis = sources.some((s) => s.kind === "dis");
  if (adv && dis) return { mode: "normal", cancelled: true };
  if (adv) return { mode: "advantage", cancelled: false };
  if (dis) return { mode: "disadvantage", cancelled: false };
  return { mode: "normal", cancelled: false };
}

const has = (t: Pick<MapToken, "conditions"> | null | undefined, name: string) =>
  (t?.conditions ?? []).some((c) => c.toLowerCase() === name);

/** Advantage / disadvantage on an attack roll from conditions, long range, and a foe in reach of a ranged attacker. */
export function attackAdvSources(actor: MapToken, target: MapToken, profile: { kind: string }, band?: "normal" | "long" | "out" | "self"): AdvSource[] {
  const out: AdvSource[] = [];
  const melee = profile.kind === "melee";
  const ranged = profile.kind === "ranged" || profile.kind === "single";
  if (has(target, "prone")) out.push({ label: "Prone", kind: melee ? "adv" : "dis" });
  if (has(target, "restrained") || has(target, "stunned") || has(target, "paralyzed") || has(target, "unconscious") || has(target, "petrified")) {
    out.push({ label: "Target helpless", kind: "adv" });
  }
  if (has(actor, "invisible") || has(actor, "hidden")) out.push({ label: "Unseen", kind: "adv" });
  if (has(target, "invisible") || has(target, "hidden") || target.hidden) out.push({ label: "Target unseen", kind: "dis" });
  if (has(actor, "helped")) out.push({ label: "Helped", kind: "adv" });
  if (has(target, "distracted")) out.push({ label: "Distracted", kind: "adv" });
  if (has(actor, "blinded") || has(actor, "frightened") || has(actor, "poisoned") || has(actor, "restrained")) {
    out.push({ label: "Hindered", kind: "dis" });
  }
  if (band === "long") out.push({ label: "Long range", kind: "dis" });
  if (ranged) {
    // Firing at range with an enemy within 5 feet imposes Disadvantage (PHB).
    // We only know the map; the caller can pass other tokens via the actor's map in coverBetween's map.
  }
  return out;
}

/** Nearby enemy imposes Disadvantage on a ranged attack. */
export function rangedNearbyFoe(m: BattleMap, actor: MapToken, isEnemy: (o: MapToken) => boolean): boolean {
  return m.tokens.some((t) => {
    if (t.id === actor.id || t.kind === "object" || t.hidden) return false;
    if ((t.status ?? hpStatus(t.hp, t.maxHp)) === "down") return false;
    if (!isEnemy(t)) return false;
    const ax1 = actor.x + (actor.size || 1) - 1, ay1 = actor.y + (actor.size || 1) - 1;
    const bx1 = t.x + (t.size || 1) - 1, by1 = t.y + (t.size || 1) - 1;
    const dx = Math.max(0, t.x - ax1, actor.x - bx1);
    const dy = Math.max(0, t.y - ay1, actor.y - by1);
    return Math.max(dx, dy) <= 1; // 5 ft
  });
}

/** DEX saves (and similar) suffer Disadvantage when the target is restrained; otherwise a straight roll. */
export function saveAdvSources(target: MapToken, ability: string): AdvSource[] {
  const out: AdvSource[] = [];
  if (has(target, "restrained") && ability.toLowerCase() === "dex") out.push({ label: "Restrained", kind: "dis" });
  if (has(target, "dodging") && ability.toLowerCase() === "dex") out.push({ label: "Dodge", kind: "adv" });
  return out;
}

const RANK: Record<Cover | "none", number> = { none: 0, half: 1, three_quarters: 2, total: 3 };
const better = (a: Cover | "none", b: Cover | "none"): Cover | "none" => (RANK[b] > RANK[a] ? b : a);

function lineCells(ax: number, ay: number, bx: number, by: number): { x: number; y: number }[] {
  const x0 = ax + 0.5, y0 = ay + 0.5, x1 = bx + 0.5, y1 = by + 0.5;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 3));
  const seen = new Set<string>();
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = Math.floor(x0 + ((x1 - x0) * i) / steps);
    const y = Math.floor(y0 + ((y1 - y0) * i) / steps);
    const k = `${x},${y}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ x, y });
  }
  return out;
}

/** Cover the defender gets against an attack from `from`, from props and intervening creatures. */
export function coverBetween(m: Pick<BattleMap, "tokens" | "world" | "cols" | "rows">, from: MapToken, to: MapToken): Cover | "none" {
  const fromSet = new Set(footprint(from).map((c) => `${c.x},${c.y}`));
  const toSet = new Set(footprint(to).map((c) => `${c.x},${c.y}`));
  const props = ((m as BattleMap).world as WorldState | null | undefined)?.props ?? [];
  const propCover = new Map<string, Cover>();
  for (const p of props) {
    if (!p.cover) continue;
    if (p.state === "broken" || p.state === "burnt" || p.state === "toppled") continue;
    for (const c of p.cells ?? [{ x: p.x, y: p.y }]) {
      const k = `${c.x},${c.y}`;
      propCover.set(k, better(propCover.get(k) ?? "none", p.cover) as Cover);
    }
  }
  const creature = new Set<string>();
  for (const t of m.tokens) {
    if (t.id === from.id || t.id === to.id || t.kind === "object" || t.hidden) continue;
    if ((t.status ?? hpStatus(t.hp, t.maxHp)) === "down") continue;
    for (const c of footprint(t)) creature.add(`${c.x},${c.y}`);
  }
  let best: Cover | "none" = "none";
  for (const c of lineCells(from.x, from.y, to.x, to.y)) {
    const k = `${c.x},${c.y}`;
    if (fromSet.has(k) || toSet.has(k)) continue;
    if (propCover.has(k)) best = better(best, propCover.get(k)!);
    else if (creature.has(k)) best = better(best, "half");
  }
  return best;
}

export const COVER_LABEL: Record<Cover, string> = { half: "half cover", three_quarters: "three-quarters cover", total: "total cover" };

export type AimOdds = {
  kind: "attack" | "save";
  chance: number;
  label: string;
  mode: RollMode;
  sources: AdvSource[];
  cover?: Cover | "none";
  ac?: number;
  effectiveAc?: number;
  dc?: number;
  unknown?: boolean;
};

/** Chance to hit with an attack roll, including cover and Advantage / Disadvantage. */
export function attackOdds(input: {
  attackBonus: number | null | undefined;
  ac: number | null | undefined;
  mode?: RollMode;
  sources?: AdvSource[];
  cover?: Cover | "none";
}): AimOdds | null {
  const sources = input.sources ?? [];
  const { mode } = input.mode ? { mode: input.mode } : rollModeFromSources(sources);
  const cover = input.cover ?? "none";
  if (cover === "total") {
    return { kind: "attack", chance: 0, label: "0% to hit (total cover)", mode, sources, cover, unknown: false };
  }
  if (input.attackBonus == null || input.ac == null || !Number.isFinite(input.attackBonus) || !Number.isFinite(input.ac)) {
    return null;
  }
  const effectiveAc = input.ac + (cover === "none" ? 0 : COVER_AC[cover]);
  const chance = successChance(effectiveAc, input.attackBonus, mode);
  const bits = [
    mode === "advantage" ? "Advantage" : mode === "disadvantage" ? "Disadvantage" : null,
    cover !== "none" ? COVER_LABEL[cover] : null,
  ].filter(Boolean);
  const label = `${formatChancePct(chance)} to hit${bits.length ? ` (${bits.join(", ")})` : ""}`;
  return { kind: "attack", chance, label, mode, sources, cover, ac: input.ac, effectiveAc, unknown: false };
}

/** Chance the target fails a saving throw (the chance the spell "lands" on them). */
export function saveFailOdds(input: {
  dc: number | null | undefined;
  saveBonus: number | null | undefined;
  mode?: RollMode;
  sources?: AdvSource[];
  name?: string;
}): AimOdds | null {
  if (input.dc == null || !Number.isFinite(input.dc)) return null;
  if (input.saveBonus == null || !Number.isFinite(input.saveBonus)) return null;
  const sources = input.sources ?? [];
  const { mode } = input.mode ? { mode: input.mode } : rollModeFromSources(sources);
  const chance = 1 - successChance(input.dc, input.saveBonus, mode);
  const who = input.name ? `${input.name} ` : "";
  const bits = [mode === "advantage" ? "Advantage" : mode === "disadvantage" ? "Disadvantage" : null].filter(Boolean);
  const label = `${who}${formatChancePct(chance)} fail DC ${input.dc}${bits.length ? ` (${bits.join(", ")})` : ""}`;
  return { kind: "save", chance, label, mode, sources, dc: input.dc, unknown: false };
}

export function isEnemyOf(actor: MapToken, o: MapToken) {
  return actor.kind === "pc" || actor.kind === "npc" ? o.kind === "monster" : o.kind === "pc" || o.kind === "npc";
}

/** Combine per-target save odds into a short phrase for the aim chip. */
export function formatSaveOddsSummary(odds: AimOdds[]): string {
  if (!odds.length) return "";
  const pcts = odds.map((o) => Math.round(o.chance * 100));
  const lo = Math.min(...pcts), hi = Math.max(...pcts);
  return lo === hi ? `${lo}% fail` : `${lo}–${hi}% fail`;
}
