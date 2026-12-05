/**
 * SRD 5.2.1 Counterspell. The caster makes a Constitution save against the
 * counterspeller's spell save DC. On a failure the spell dissipates and its
 * slot is not spent. The counterspell itself still spends its slot and reaction.
 */
import { rollD20 } from "@tableforge/shared";

type Arm = { combatId: string; casterId: string; dc: number };
const arms: Arm[] = [];

export function armCounterspell(arm: Arm) {
  arms.push(arm);
}

export function takeCounterspell(
  combatId: string,
  casterId: string,
  rng: () => number,
  saveBonus: (ability: string) => number,
): { cancelled: boolean; line: string } | null {
  const i = arms.findIndex((a) => a.combatId === combatId && a.casterId === casterId);
  if (i < 0) return null;
  const arm = arms.splice(i, 1)[0]!;
  const sv = rollD20(saveBonus("con"), "normal", rng);
  const cancelled = sv.total < arm.dc;
  const line = cancelled
    ? `Counterspell — Constitution save ${sv.total} vs DC ${arm.dc}, the spell fails and the slot is not spent`
    : `Counterspell — Constitution save ${sv.total} vs DC ${arm.dc}, the spell gets through`;
  return { cancelled, line };
}
