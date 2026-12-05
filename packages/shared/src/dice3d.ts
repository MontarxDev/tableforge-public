/** Dice to animate for a server roll: one entry per physical die, landing on the server's value. */
export type DieSpec = { sides: number; value: number; kept?: boolean };

export const ANIMATED_SIDES = [4, 6, 8, 10, 12, 20, 100] as const;

export function diceForRoll(roll: { expr?: string | null; dice?: number[] | null; rolls?: number[] | null; kept?: number | null; mode?: string | null }, max = 12): DieSpec[] {
  const values = (roll.dice ?? roll.rolls ?? []).filter((v) => Number.isFinite(v));
  const m = String(roll.expr ?? "").match(/d(\d+)/i);
  const sides = m ? Number(m[1]) : 20;
  if (!(ANIMATED_SIDES as readonly number[]).includes(sides)) return [];
  let keptUsed = false;
  return values.slice(0, max).map((v) => {
    let kept: boolean | undefined;
    if (values.length === 2 && roll.mode && roll.mode !== "normal" && roll.kept != null) {
      kept = !keptUsed && v === roll.kept;
      if (kept) keptUsed = true;
    }
    return { sides, value: Math.max(1, Math.min(sides, Math.round(v))), ...(kept !== undefined ? { kept } : {}) };
  });
}
