/**
 * Pure helpers for the persistent combat log: pick roll events, classify them,
 * and format a breakdown the UI can expand. No I/O.
 */

export type CombatLogFilter = "all" | "attack" | "check" | "save" | "other";

export type CombatLogEvent = {
  id: string;
  kind: string;
  seq?: number;
  createdAt?: string;
  payload?: any;
};

export const COMBAT_LOG_FILTERS: { id: CombatLogFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "attack", label: "Attacks" },
  { id: "check", label: "Checks" },
  { id: "save", label: "Saves" },
  { id: "other", label: "Other" },
];

export function rollKindOf(ev: CombatLogEvent): CombatLogFilter | null {
  if (ev.kind === "aim_confirmed" && Array.isArray(ev.payload?.rolls) && ev.payload.rolls.length) return ev.payload.kind === "shove" ? "check" : ev.payload.kind === "help" ? "check" : "other";
  if (ev.kind !== "roll") return null;
  const k = String(ev.payload?.kind ?? "");
  if (k === "weapon_attack" || k === "spell_attack" || k === "attack") return "attack";
  if (k === "save") return "save";
  if (k === "skill" || k === "check" || k === "haggle") return "check";
  return "other";
}

export function isCombatLogEvent(ev: CombatLogEvent): boolean {
  return rollKindOf(ev) != null;
}

export function filterCombatLog(events: CombatLogEvent[], filter: CombatLogFilter = "all"): CombatLogEvent[] {
  return events.filter((e) => {
    const kind = rollKindOf(e);
    if (!kind) return false;
    return filter === "all" || kind === filter;
  });
}

export type CombatLogEntryView = {
  id: string;
  category: CombatLogFilter;
  who: string;
  title: string;
  text: string;
  total: number | null;
  dice: number[];
  kept: number | null;
  mode: "normal" | "advantage" | "disadvantage" | null;
  parts: { label: string; value: number }[];
  modeReasons: string[];
  dc: number | null;
  outcome: string | null;
  hit: boolean | null;
  crit: boolean;
  /** DM-only notes (applied effects, hidden AC). Omitted for players. */
  dmNote: string | null;
};

export function combatLogEntry(ev: CombatLogEvent, opts: { isDm?: boolean; showDc?: boolean } = {}): CombatLogEntryView | null {
  const category = rollKindOf(ev);
  if (!category) return null;
  const p = ev.payload ?? {};
  const who = String(p.characterName ?? p.who ?? "Someone");
  const title = String(p.label ?? p.kind ?? "Roll");
  const text = String(p.text ?? title);
  const dice = Array.isArray(p.dice) ? p.dice.map(Number).filter((n: number) => Number.isFinite(n)) : Array.isArray(p.rolls) ? p.rolls.map((r: any) => Number(r.kept ?? r.total ?? r)).filter((n: number) => Number.isFinite(n)) : [];
  const kept = p.kept != null && Number.isFinite(Number(p.kept)) ? Number(p.kept) : dice.length ? (p.mode === "advantage" ? Math.max(...dice) : p.mode === "disadvantage" ? Math.min(...dice) : dice[0]) : null;
  const total = p.total != null && Number.isFinite(Number(p.total)) ? Number(p.total) : null;
  const mode = p.mode === "advantage" || p.mode === "disadvantage" ? p.mode : p.mode === "normal" ? "normal" : dice.length > 1 ? "advantage" : null;
  const parts = Array.isArray(p.math?.parts) ? p.math.parts : Array.isArray(p.parts) ? p.parts : [];
  const modeReasons = Array.isArray(p.math?.modeReasons) ? p.math.modeReasons : [];
  const showDc = opts.isDm || opts.showDc !== false;
  const hiddenDc = opts.isDm && p.dm && typeof p.dm.dc === "number" ? Number(p.dm.dc) : null;
  const dc = showDc && p.dc != null && Number.isFinite(Number(p.dc)) ? Number(p.dc) : hiddenDc;
  const hit = typeof p.attack?.hit === "boolean" ? p.attack.hit : p.outcome === "success" ? true : p.outcome === "failure" ? false : null;
  const dmBits: string[] = [];
  if (opts.isDm && p.dm && typeof p.dm === "object") {
    if (Array.isArray(p.dm.applied) && p.dm.applied.length) dmBits.push(p.dm.applied.join("; "));
    if (typeof p.dm.dc === "number" && (p.dc == null || !showDc)) dmBits.push(`DC ${p.dm.dc}`);
  }
  return {
    id: ev.id,
    category,
    who,
    title,
    text,
    total,
    dice,
    kept,
    mode,
    parts,
    modeReasons,
    dc,
    outcome: p.outcome ?? (hit === true ? "success" : hit === false ? "failure" : null),
    hit,
    crit: Boolean(p.attack?.crit || p.nat20),
    dmNote: dmBits.length ? dmBits.join(" · ") : null,
  };
}
