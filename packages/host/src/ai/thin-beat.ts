/**
 * A table beat that is too thin to play (one clipped sentence, a five-word aside)
 * gets one retry, no matter what triggered the turn — a walk, a rules question,
 * or a roll card already on the phone.
 */

const CITE = /\s*\[[^\]]{0,160}\]\s*$/;

/** Count sentences that actually carry fiction or an answer, ignoring trailing SRD cites. */
export function substantiveSentences(text: string): string[] {
  const stripped = text.replace(/\s*\[[^\]]{0,160}\]\s*/g, " ").replace(/\s+/g, " ").trim();
  if (!stripped) return [];
  return stripped
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.replace(/[^A-Za-z]/g, "").length >= 8);
}

export function wordCount(text: string): number {
  return text.replace(CITE, "").trim().split(/\s+/).filter(Boolean).length;
}

export function isThinBeat(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  // A complete beat is at least two substantive sentences. Word count alone is a
  // poor gate: a tight three-sentence line can be short and still playable, while
  // the Nov 13 failure was a single 22-word sentence that resolved nothing.
  return substantiveSentences(t).length < 2;
}

/** Nudge used for the one retry. Mentions the open roll card only when one is already up. */
export function thinBeatRetry(opts?: { hasOpenRoll?: boolean }): string {
  const roll = opts?.hasOpenRoll
    ? " A roll card is already up — narrate only the attempt and do not state the outcome."
    : "";
  return `[Table app — not a player] That reply is too short. Give the table a complete beat in 2-4 vivid sentences: what they perceive, how the world reacts, and a clear hook for what they can do next. If they asked a rules question, answer it plainly and still ground it in the scene.${roll}`;
}
