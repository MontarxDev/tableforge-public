/** Consequences that stick: reputation (SRD attitudes), notoriety, rumors, bounties and price modifiers. */
export type RepAttitude = "hostile" | "indifferent" | "friendly";
export type SubjectKind = "faction" | "settlement" | "npc";

/** Reputation score runs -10..+10. SRD attitudes: Hostile (≤ -4), Indifferent, Friendly (≥ +4). */
export const REP_MIN = -10;
export const REP_MAX = 10;
export const FRIENDLY_AT = 4;
export const HOSTILE_AT = -4;

export function clampRep(n: number): number {
  return Math.max(REP_MIN, Math.min(REP_MAX, Math.round(Number.isFinite(n) ? n : 0)));
}
export function attitudeFor(score: number): RepAttitude {
  const s = clampRep(score);
  return s >= FRIENDLY_AT ? "friendly" : s <= HOSTILE_AT ? "hostile" : "indifferent";
}
/** One deed moves a reputation by at most 3 steps (a single act rarely flips a town). */
export function applyRepDelta(score: number, delta: number): number {
  const d = Math.max(-3, Math.min(3, Math.round(Number(delta) || 0)));
  return clampRep(score + d);
}

/** Wanted level 0-3 (0 none, 1 watched, 2 wanted, 3 hunted). */
export function clampWanted(n: number): number {
  return Math.max(0, Math.min(3, Math.round(Number(n) || 0)));
}
export const WANTED_LABEL = ["none", "watched", "wanted", "hunted"] as const;

/**
 * Shop price multiplier from the keeper's / settlement's attitude and the party's wanted level there.
 * Friendly −10%, indifferent ±0, hostile +25% (and at hunted, they refuse to trade). Wanted adds 10% per level.
 */
export function repPriceMultiplier(att: RepAttitude | null, wanted = 0): { mult: number; refuse: boolean; reason: string | null } {
  const w = clampWanted(wanted);
  if (att === "hostile" && w >= 3) return { mult: 1, refuse: true, reason: "They won't trade with wanted folk who wronged them." };
  let mult = att === "friendly" ? 0.9 : att === "hostile" ? 1.25 : 1;
  mult *= 1 + 0.1 * w;
  const bits = [att === "friendly" ? "friendly −10%" : att === "hostile" ? "hostile +25%" : null, w ? `${WANTED_LABEL[w]} +${10 * w}%` : null].filter(Boolean);
  return { mult: Math.round(mult * 1000) / 1000, refuse: false, reason: bits.length ? bits.join(", ") : null };
}

/** Notoriety 0-3 per deed; party fame is the sum of public deeds' notoriety (capped for display at 20). */
export function clampNotoriety(n: number): number {
  return Math.max(0, Math.min(3, Math.round(Number(n) || 0)));
}
export function fameLevel(total: number): { level: number; label: string } {
  const t = Math.max(0, total);
  const level = t >= 12 ? 3 : t >= 6 ? 2 : t >= 2 ? 1 : 0;
  return { level, label: ["unknown", "talked about", "notorious", "legendary"][level] };
}

/** Rumors fade: a deed is fresh for 3 sessions (+1 per notoriety point). */
export function rumorActive(deedSessionIndex: number, currentSessionIndex: number, notoriety: number): boolean {
  return currentSessionIndex - deedSessionIndex <= 3 + clampNotoriety(notoriety);
}

export function subjectKey(name: string): string {
  return String(name ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}
