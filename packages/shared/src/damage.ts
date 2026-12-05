/**
 * SRD 5.2.1 damage modifiers and the concentration save.
 * Immunity zeroes the damage. Resistance halves it (round down). Vulnerability doubles it.
 * Resistance and vulnerability to the same type cancel. Multiple sources of the same modifier don't stack.
 */

export type DamageProfile = {
  resistances?: readonly string[] | null;
  vulnerabilities?: readonly string[] | null;
  immunities?: readonly string[] | null;
};

/**
 * A weapon or spell attack. The "nonmagical bludgeoning, piercing, and slashing" line
 * applies only when `attack` is set. Magical damage does not meet it. A silvered weapon
 * does not meet "that aren't silvered".
 */
export type DamageStrike = { attack?: boolean; magical?: boolean; silvered?: boolean; ignoreResistance?: boolean; spell?: boolean };

const BPS = new Set(["bludgeoning", "piercing", "slashing"]);

function entryMatches(entry: string, type: string, strike: DamageStrike): boolean {
  const e = entry.trim().toLowerCase();
  if (!e) return false;
  if (e === type) return true;
  if (!strike.attack || !BPS.has(type)) return false;
  if (!/bludgeoning/.test(e) || !/piercing/.test(e) || !/slashing/.test(e)) return false;
  if (/nonmagical/.test(e) && strike.magical) return false;
  if (/aren't silvered|not silvered/.test(e) && strike.silvered) return false;
  return /nonmagical/.test(e);
}

function listed(xs: readonly string[] | null | undefined, type: string, strike: DamageStrike): boolean {
  return (xs ?? []).some((x) => entryMatches(String(x), type, strike));
}

export function adjustedDamage(amount: number, type: string | null | undefined, profile?: DamageProfile | null, strike?: DamageStrike | null): number {
  const n = Math.max(0, Math.floor(Number(amount) || 0));
  const t = String(type ?? "").trim().toLowerCase();
  const how = strike ?? {};
  if (!t || !profile || n === 0) return n;
  if (listed(profile.immunities, t, how)) return 0;
  const vul = listed(profile.vulnerabilities, t, how);
  // Inescapable Destruction ignores resistance. Immunity and vulnerability still apply.
  if (how.ignoreResistance) return vul ? n * 2 : n;
  const res = listed(profile.resistances, t, how);
  if (res === vul) return n;
  return res ? Math.floor(n / 2) : n * 2;
}

/** Constitution save to keep concentration after taking damage: DC 10 or half the damage, whichever is higher. */
export function concentrationSaveDc(damageTaken: number): number {
  return Math.max(10, Math.floor(Math.max(0, Math.floor(damageTaken)) / 2));
}
