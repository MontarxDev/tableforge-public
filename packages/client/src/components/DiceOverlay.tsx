export type RollView = { expr: string; rolls: number[]; total: number };

export function formatRoll(r: RollView): string {
  return `${r.expr} → [${r.rolls.join(", ")}] = ${r.total}`;
}

export function DiceOverlay({ rolls }: { rolls: RollView[] }) {
  if (!rolls.length) {
    return (
      <div className="dice-overlay empty" aria-live="polite">
        No rolls yet — try d20 or ask the DM.
      </div>
    );
  }
  return (
    <div className="dice-overlay" aria-live="polite">
      {rolls.map((r, i) => (
        <div key={i}>{formatRoll(r)}</div>
      ))}
    </div>
  );
}
