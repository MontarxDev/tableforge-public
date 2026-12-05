import type { Ruling } from "@tableforge/shared";

/**
 * Heavily obscured means effectively blinded (SRD "Vision and Light", playtest C08): the referee kept offering a
 * Perception check to see into pitch-black corners or thick fog. Sight can't pierce it — hearing and smell still work,
 * and a light source or darkvision changes the picture (so those actions are left alone).
 */
const SIGHT = /\b(see|look|looks|looking|peer|peers|peering|spot|spotting|glimpse|watch|scan|make out|eyes?)\b/i;
const DARK = /\b(pitch[- ]?black|pitch dark|total darkness|complete darkness|magical darkness|utter darkness|heavily obscured|thick fog|dense fog|thick smoke|opaque|blackness|can'?t see (?:a thing|anything))\b/i;
const LIGHT_OR_SENSE = /\b(torch|lantern|candle|light|lamp|darkvision|listen|hear|smell|sniff|feel|touch|grope)\b/i;

export function obscuredSightProblem(action: string, ruling: Pick<Ruling, "check">): string | null {
  const a = String(action ?? "");
  const c = ruling.check;
  if (!c || !/perception|investigation/i.test(String(c.skill ?? ""))) return null;
  if (!SIGHT.test(a) || !DARK.test(a) || LIGHT_OR_SENSE.test(a)) return null;
  return "A heavily obscured area (darkness or thick fog) blocks vision entirely — anyone trying to see into it is effectively blinded, so no Perception check can see through it. Bring a light, or listen instead (Perception by hearing still works).";
}

/** Narration that offers a sight check into a heavily obscured area gets the rule stated instead. */
export function scrubObscuredSight(text: string): string {
  return String(text ?? "").replace(/[^.!?\n]*\b(heavily obscured|pitch[- ]black|magical darkness|thick fog)\b[^.!?\n]*\b(Perception|Investigation)\s+check[^.!?\n]*[.!?]?/gi, (s) =>
    /\b(listen|hear|smell|light|torch|lantern)\b/i.test(s) ? s : "A heavily obscured area blocks sight entirely — trying to see into it is like being blinded, though you can still listen.",
  );
}
