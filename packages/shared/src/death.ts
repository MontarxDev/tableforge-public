/**
 * SRD 5.2.1 death saving throws.
 * A d20 at the start of the turn: 10+ is a success, 1–9 a failure.
 * A natural 1 is two failures. A natural 20 restores 1 hit point.
 * Three successes stabilize. Three failures kill.
 * Damage at 0 HP is one failure, or two if the damage is a critical hit.
 * Leftover damage at least equal to the hit point maximum is instant death.
 */

export type DeathSaves = { success: number; fail: number; stable?: boolean; dead?: boolean };

export function freshDeathSaves(): DeathSaves {
  return { success: 0, fail: 0 };
}

export function deathSaveRoll(current: DeathSaves | null | undefined, face: number, mod = 0): { saves: DeathSaves; regain: number } {
  const ds: DeathSaves = { success: current?.success ?? 0, fail: current?.fail ?? 0, stable: current?.stable, dead: current?.dead };
  if (ds.dead || ds.stable) return { saves: ds, regain: 0 };
  const roll = Math.floor(face);
  if (roll === 20) return { saves: freshDeathSaves(), regain: 1 };
  if (roll === 1) ds.fail += 2;
  else if (roll + mod >= 10) ds.success += 1;
  else ds.fail += 1;
  ds.fail = Math.min(3, ds.fail);
  ds.success = Math.min(3, ds.success);
  if (ds.success >= 3) ds.stable = true;
  if (ds.fail >= 3) ds.dead = true;
  return { saves: ds, regain: 0 };
}

/** Damage dealt to a creature already at 0 HP. `overflow` is damage left after dropping from a positive total to 0. */
export function deathSaveDamage(current: DeathSaves | null | undefined, damage: number, maxHp: number, crit = false): DeathSaves {
  const n = Math.max(0, Math.floor(damage));
  if (n <= 0) return { success: current?.success ?? 0, fail: current?.fail ?? 0, stable: current?.stable, dead: current?.dead };
  if (n >= Math.max(1, maxHp)) return { success: 0, fail: 3, dead: true };
  const ds: DeathSaves = { success: current?.success ?? 0, fail: current?.fail ?? 0, stable: false, dead: current?.dead };
  ds.fail = Math.min(3, ds.fail + (crit ? 2 : 1));
  if (ds.fail >= 3) ds.dead = true;
  return ds;
}
