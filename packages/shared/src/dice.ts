export type DiceParts = { count: number; sides: number; modifier: number };

const DICE_RE = /^(\d+)d(\d+)([+-]\d+)?$/i;

export function parseDiceExpr(expr: string): DiceParts {
  const m = expr.trim().match(DICE_RE);
  if (!m) throw new Error(`Invalid dice expression: ${expr}`);
  return {
    count: Number(m[1]),
    sides: Number(m[2]),
    modifier: m[3] ? Number(m[3]) : 0,
  };
}

export function rollDice(expr: string, rng: () => number = Math.random) {
  const { count, sides, modifier } = parseDiceExpr(expr);
  if (count < 1 || count > 100 || sides < 2 || sides > 1000) {
    throw new Error(`Dice out of bounds: ${expr}`);
  }
  const rolls = Array.from({ length: count }, () => 1 + Math.floor(rng() * sides));
  return { expr, rolls, total: rolls.reduce((a, b) => a + b, 0) + modifier };
}

/** Mean of NdS±M. Returns null when the string isn't a dice expression. */
export function diceAverage(expr: string): number | null {
  const m = String(expr ?? "").replace(/\s+/g, "").match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  if (!m) return null;
  const count = Number(m[1]), sides = Number(m[2]), modifier = m[3] ? Number(m[3]) : 0;
  if (count < 1 || count > 100 || sides < 2 || sides > 1000) return null;
  return (count * (sides + 1)) / 2 + modifier;
}

/** Pull the first NdS±M out of a longer phrase like "8d6 Fire" or "1d8+3 slashing". */
export function extractDiceExpr(text: string): { expr: string; rest: string } | null {
  const m = String(text ?? "").match(/(\d+\s*d\s*\d+(?:\s*[+-]\s*\d+)?)/i);
  if (!m) return null;
  return { expr: m[1].replace(/\s+/g, ""), rest: String(text).replace(m[0], " ").replace(/\s+/g, " ").trim() };
}

export function formatAverage(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}
