/**
 * Pure helpers for the table feed (playtest 2026-11-15):
 * - the DM view's dice bar said "No rolls yet" after a reload although rolls were in the log;
 * - moment lines read "Killing blow: Killing Blow — …" (label and title said the same thing).
 */
export type RollEventLike = { kind: string; payload?: any };
export type RollViewLike = { expr: string; rolls: number[]; total: number };

/** The dice bar's roll from history: the latest `roll` event (same shape as a live one). */
export function lastRollView(evs: RollEventLike[]): RollViewLike | null {
  for (let i = evs.length - 1; i >= 0; i--) {
    const ev = evs[i];
    if (ev.kind !== "roll" || !ev.payload) continue;
    const p = ev.payload;
    const total = Number(p.total);
    if (!Number.isFinite(total)) continue;
    return { expr: String(p.label ?? p.expr ?? "Roll"), rolls: Array.isArray(p.dice) ? p.dice : Array.isArray(p.rolls) ? p.rolls : [], total };
  }
  return null;
}

const MOMENT_LABEL: Record<string, string> = {
  "npc-intro": "A new face",
  "level-up": "Level up",
  "pc-down": "Down",
  "killing-blow": "Killing blow",
  crit: "Critical hit",
  fumble: "Fumble",
};

/** "Killing blow — Bram fells the rat." (the title is dropped when it only repeats the label). */
export function momentText(m: { kind?: string; title?: string; line?: string }): string {
  const label = MOMENT_LABEL[m.kind ?? ""] ?? "Moment";
  const title = String(m.title ?? "").trim();
  const same = !title || title.toLowerCase().replace(/[^a-z]/g, "") === label.toLowerCase().replace(/[^a-z]/g, "");
  const head = same ? label : `${label}: ${title}`;
  return m.line ? `${head} — ${m.line}` : head;
}
