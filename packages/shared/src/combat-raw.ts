/**
 * D&D 5e 2014 combat rules that the resolver calls. tactical-mode behaviour stays behind house-rule flags.
 */

/** Opportunity attacks: only your own movement out of reach. Forced movement, teleport, and Disengage do not provoke. */
export function movementProvokes(input: { voluntary?: boolean; disengage?: boolean; forced?: boolean; teleport?: boolean; leavesReach?: boolean }): boolean {
  if (!input.leavesReach) return false;
  if (input.disengage || input.forced || input.teleport) return false;
  return input.voluntary !== false;
}

/** Standing from prone costs half your speed and does not leave your space. */
export function standCostFt(speedFt: number): number {
  return Math.floor(Math.max(0, speedFt) / 2);
}

/** Off-hand damage from two-weapon fighting. The ability modifier is added only when it is negative, or when the fighting style says so. */
export function offHandDamage(die: number, abilityMod: number, fightingStyle: boolean): number {
  const face = Math.max(0, Math.floor(die));
  if (fightingStyle) return Math.max(0, face + abilityMod);
  return Math.max(0, face + Math.min(0, abilityMod));
}

/** RAW: the off-hand bonus attack needs the Attack action first. The tactical house rule drops that requirement. */
export function offHandLegal(input: { tookAttackAction: boolean; bothLight: boolean; houseFree?: boolean }): { ok: boolean; reason?: string } {
  if (!input.bothLight) return { ok: false, reason: "Both weapons must be light" };
  if (!input.tookAttackAction && !input.houseFree) return { ok: false, reason: "Two-weapon fighting needs the Attack action first" };
  return { ok: true };
}

/** A ranged attack has disadvantage within 5 feet of a hostile creature who can see you and is not incapacitated. */
export function rangedThreatened(input: { distFt: number; hostileCanSee: boolean; incapacitated: boolean }): boolean {
  return input.distFt <= 5 && input.hostileCanSee && !input.incapacitated;
}

/** A melee hit within 5 feet against an unconscious or paralyzed creature is a critical hit. */
export function meleeAutoCrit(input: { hit: boolean; ranged: boolean; distFt: number; unconscious?: boolean; paralyzed?: boolean }): boolean {
  return input.hit && !input.ranged && input.distFt <= 5 && Boolean(input.unconscious || input.paralyzed);
}

/** A shove replaces one attack. It is not a bonus action unless the table turns that house rule on. Extra Attack leaves the other attack. */
export function contestAttack(input: { asBonus: boolean; houseBonus: boolean; level: number }): { ok: boolean; reason?: string; attacksLeft: number } {
  if (input.asBonus && !input.houseBonus) return { ok: false, reason: "Shove replaces an attack, not a bonus action", attacksLeft: input.level >= 5 ? 2 : 1 };
  return { ok: true, attacksLeft: input.level >= 5 ? 1 : 0 };
}

const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];

/** Grapple (PHB p.195): Athletics vs Athletics or Acrobatics. The target must be no more than one size larger. */
export function grappleContest(input: { attackerSize: string; targetSize: string; attackerTotal: number; targetTotal: number }) {
  const gap = SIZES.indexOf(input.targetSize.toLowerCase()) - SIZES.indexOf(input.attackerSize.toLowerCase());
  if (gap > 1 || SIZES.indexOf(input.targetSize.toLowerCase()) < 0) return { ok: false as const, reason: "Target is more than one size larger" };
  return { ok: true as const, success: input.attackerTotal > input.targetTotal };
}

/** Escape is an action. The grappled creature wins the contest only by beating the grappler's Athletics. A tie keeps the grapple. */
export function grappleEscape(input: { grapplerTotal: number; targetTotal: number }) {
  return { escaped: input.targetTotal > input.grapplerTotal };
}

/** The grapple ends when the grappler is incapacitated or the target is no longer in reach. */
export function grappleStillHolds(input: { grapplerIncapacitated: boolean; distFt: number; reachFt?: number }) {
  if (input.grapplerIncapacitated) return false;
  return input.distFt <= (input.reachFt ?? 5);
}

/** A grappled creature's speed is 0. The grappler can drag them at half speed. */
export function grappleMoveFt(input: { speedFt: number; grappled: boolean; dragging: boolean }) {
  if (input.grappled) return 0;
  if (input.dragging) return Math.floor(Math.max(0, input.speedFt) / 2);
  return input.speedFt;
}

export type TurnSpell = { level: number; casting: "action" | "bonus" };

/**
 * SRD 5.1 p.101-102: once a bonus-action spell is cast this turn, the only other spell
 * allowed is a cantrip with a casting time of 1 action. Either order.
 */
export function spellCastAllowed(already: TurnSpell[], next: TurnSpell): { ok: true } | { ok: false; reason: string } {
  const all = [...already, next];
  const bonus = all.filter((s) => s.casting === "bonus");
  if (!bonus.length) return { ok: true };
  if (bonus.length > 1) return { ok: false, reason: "You already cast a bonus-action spell this turn" };
  const other = all.filter((s) => s.casting !== "bonus");
  if (other.some((s) => !(s.level === 0 && s.casting === "action"))) {
    return { ok: false, reason: "A bonus-action spell lets you cast only a cantrip with a casting time of 1 action on the same turn" };
  }
  return { ok: true };
}

/** Leftover damage at least equal to the hit point maximum kills instantly. */
export function massiveDamageKills(hpBefore: number, damage: number, maxHp: number): boolean {
  if (hpBefore <= 0) return damage >= Math.max(1, maxHp);
  const overflow = damage - Math.max(0, hpBefore);
  return overflow >= Math.max(1, maxHp);
}
