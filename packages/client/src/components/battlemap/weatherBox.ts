/** Where the weather overlay goes: exactly over the map's grid (not the empty stage around it). */
export function weatherBox(view: { s: number; ox: number; oy: number }, cols: number, rows: number): { left: number; top: number; width: number; height: number } {
  return { left: Math.round(view.ox), top: Math.round(view.oy), width: Math.max(0, Math.round(cols * view.s)), height: Math.max(0, Math.round(rows * view.s)) };
}
