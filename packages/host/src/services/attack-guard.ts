import { dcLabel, type Ruling, type RulingAttack } from "@tableforge/shared";

/**
 * Attacks are attack rolls (playtest 2026-11-15, C14): "Bram swings his sword at the shadows" came back as a
 * Strength check vs DC 15. In 5e an attack on a creature is d20 + ability + proficiency against its AC, and a fight
 * that starts outside initiative starts with initiative. These helpers spot a weapon attack on a creature in a
 * player's words and build the attack ruling the engine resolves.
 */
const UNARMED = /\b(punch(?:es|ing)?|kick(?:s|ing)?|haymaker|headbutt(?:s)?|elbow(?:s)?|uppercut|sucker[- ]punch)\b/i;
const ATTACK_VERB = /\b(punch(?:es|ing)?|kick(?:s|ing)?|haymaker|headbutt(?:s)?|uppercut|attack(?:s|ing)?|bash(?:es|ing)?|smash(?:es|ing)?|slam(?:s|ming)?|jab(?:s|bing)?|swing(?:s|ing)?|slash(?:es|ing)?|stab(?:s|bing)?|strike(?:s)?|striking|hit(?:s|ting)?|smack(?:s|ing)?|whack(?:s|ing)?|cleave|chop(?:s|ping)?|lunge(?:s)? at|thrust(?:s)?|shoot(?:s|ing)?|fire(?:s)? (?:an arrow|a bolt|my (?:bow|crossbow))|loose(?:s)? an arrow|throw(?:s)? (?:my|a) (?:dagger|javelin|handaxe|spear))\b/i;
const WEAPON = /\b(sword|longsword|shortsword|greatsword|rapier|scimitar|dagger|knife|axe|handaxe|battleaxe|greataxe|mace|hammer|warhammer|maul|club|quarterstaff|staff|spear|javelin|bow|shortbow|longbow|crossbow|arrow|bolt|flail|morningstar|halberd|glaive|pike|trident|whip|sickle|weapon|blade|shield|fists?)\b/i;
/** Targets that are clearly things, not creatures. */
const OBJECT_TARGET = /\b(?:at|into|on|the)\s+(?:the\s+)?(door|lock|sack|sacks|floor|floorboards?|board|wall|chest|barrel|crate|box|table|window|gear|lever|rope|chain|bars?|beam|rafters?|pillar|statue|bell|bucket|ground)\b/i;
const CREATURE_WORD = /\b(creature|monster|beast|thing|it|him|her|them|shadow|shadows|figure|enemy|foe|rat|rats|wolf|wolves|goblin|goblins|kobold|bandit|bandits|skeleton|zombie|spider|bear|boar|cultist|guard|orc)\b/i;

export type AttackIntent = { weaponWord: string | null; targetWord: string | null };

/** A weapon attack on a creature, or null (objects, spells, questions and talk are not attacks). */
/** Leaving the fight: flee, escape, retreat. Not an attack, and not a reason to start one. */
export function isEscape(action: string): boolean {
  return /\b(?:flee|flees|fleeing|escape|escapes|escaping|retreat|retreats|retreating|run away|running away|get away|gets away|slip away|break away|we run|we flee)\b/i.test(String(action ?? ""));
}

export function attackIntent(action: string, foeNames: string[] = [], opts: { inFight?: boolean } = {}): AttackIntent | null {
  if (isEscape(action)) return null;
  // "hit points" / "hit dice" are not a hit.
  const a = String(action ?? "").replace(/\bhit (?:points?|dice|die)\b/gi, "hp");
  // "poke it with my dagger" is an attack only in a live fight ("poke the slime with my staff" outside one is not).
  if (!ATTACK_VERB.test(a) && !(opts.inFight && /\bpok(?:e|es|ing)\b/i.test(a))) return null;
  const weapon = a.match(WEAPON)?.[1] ?? null;
  const reEsc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The exact foe named ("Giant Rat 2") wins over the first one sharing its first word.
  const foe = foeNames.find((n) => n && new RegExp(`\\b${reEsc(n)}\\b`, "i").test(a)) ?? foeNames.find((n) => n && new RegExp(`\\b${reEsc(n.split(/\s+/)[0])}\\b`, "i").test(a)) ?? null;
  const creature = foe ?? a.match(CREATURE_WORD)?.[1] ?? null;
  if (!creature) return null;
  // "smash the sacks with my shield" / "kick the door": an object is the target, not a creature.
  // "swing my shield at the second rat's head to knock it into the wall": the creature is still the target.
  const AIMED = /\b(?:at|swing(?:s|ing)?|bash(?:es|ing)?|smash(?:es|ing)?|hit(?:s|ting)?|stab(?:s|bing)?|pok(?:e|es|ing)|slash(?:es|ing)?|whack(?:s|ing)?|strike(?:s)?|attack(?:s|ing)?)\s+(?:(?:the|that|this|those|these|a|an|my|its|their|nearest|closest|second|first|other|last|big|little|giant|\w+'s)\s+){0,3}(?:creature|monster|thing|shadow|shadows|figure|rat|rats|wolf|wolves|goblin|goblins|kobold|bandit|enemy|foe|spider|skeleton|zombie)\b/i;
  if (!foe && OBJECT_TARGET.test(a) && !AIMED.test(a)) return null;
  if (!weapon && UNARMED.test(a)) return { weaponWord: "unarmed", targetWord: creature };
  // In a live fight "stab it" / "sneak up and stab that rat" is an attack with the weapon in hand (round 4).
  if (!weapon && !/\battack/i.test(a)) {
    if (!opts.inFight) return null;
    // No weapon named: only with a real foe word, never a bare pronoun ("I duck as it swings" is not an attack).
    if (!foe && /^(?:it|him|her|them|thing)$/i.test(creature)) return null;
  }
  return { weaponWord: weapon ? (/^shield$/i.test(weapon) ? "shield" : weapon) : null, targetWord: creature };
}

/** True when the ruling already treats the action as an attack roll. */
export const isAttackRuling = (r: Ruling) => Boolean(r.attack);

/** Unarmed strike (SRD): STR + proficiency to hit, 1 + STR bludgeoning. */
export function unarmedStrike(sheet: any): WeaponPick {
  const str = Math.floor(((Number(sheet?.abilities?.str) || 10) - 10) / 2);
  const pb = Number(sheet?.proficiencyBonus) || 2 + Math.floor(((Number(sheet?.level) || 1) - 1) / 4);
  return { weapon: "Unarmed Strike", weaponSlug: null, ability: "str", proficient: true, attackBonus: str + pb, damage: `1d1${str >= 0 ? "+" : ""}${str}`, damageType: "bludgeoning" };
}

/** Shield bash (round 4): an improvised weapon (SRD Improvised Weapons) — 1d4 + STR bludgeoning, no proficiency bonus. */
export function shieldBash(sheet: any): WeaponPick {
  const str = Math.floor(((Number(sheet?.abilities?.str) || 10) - 10) / 2);
  return { weapon: "Shield bash (improvised)", weaponSlug: null, ability: "str", proficient: false, attackBonus: str, damage: `1d4${str ? (str > 0 ? "+" : "") + str : ""}`, damageType: "bludgeoning" };
}

export type WeaponPick = { weapon: string; weaponSlug: string | null; ability: "str" | "dex"; proficient: boolean; attackBonus: number; damage: string; damageType: string | null };

/** The attack ruling for a weapon against a target with a known AC (same shape the DM's request_check builds). */
export function attackRuling(base: Pick<Ruling, "summary" | "reason">, w: WeaponPick, target: { id?: string | null; name: string; ac: number }, characterName: string): Ruling {
  const ac = Math.max(1, Math.round(target.ac));
  const atk: RulingAttack = { weapon: w.weapon, weaponSlug: w.weaponSlug ?? null, targetId: target.id ?? null, targetName: target.name, damage: w.damage, damageType: w.damageType ?? null, ability: w.ability as any, proficient: w.proficient, attackBonus: w.attackBonus };
  return {
    verdict: "check",
    summary: `attack ${target.name} with ${w.weapon}`.slice(0, 160),
    reason: `An attack on a creature is an attack roll (d20 + ${w.ability.toUpperCase()} + proficiency) against its Armor Class, not an ability check. ${base.reason ?? ""}`.trim().slice(0, 400),
    check: { type: "ability", ability: w.ability as any, dc: ac, difficulty: "vs AC" },
    mode: "normal",
    time: { cost: "action" },
    onSuccess: `The attack hits ${target.name}.`,
    onFailure: `The attack misses ${target.name}.`,
    onFailBy5: `The attack misses ${target.name}.`,
    effects: { always: [], success: [{ type: "damage", target: { token: target.name }, dice: w.damage, damageType: w.damageType || "bludgeoning" }], failure: [], failBy5: [] },
    source: "model",
    attack: atk,
  } as Ruling;
}

/** Outside a fight: attacking starts one — initiative first (SRD Combat Step by Step). */
export function startsFightRuling(characterName: string, targetWord: string): Ruling {
  return {
    verdict: "feasible",
    summary: `${characterName} attacks the ${targetWord} — a fight starts`.slice(0, 160),
    reason: "Attacking a creature starts combat: everyone rolls initiative and acts in turn order (attack rolls against AC, not ability checks).",
    mode: "normal",
    time: { cost: "free" },
    onSuccess: `Steel comes out — roll initiative! ${characterName} attacks on their turn in the order.`,
    onFailure: "",
    onFailBy5: "",
    effects: { always: [], success: [], failure: [], failBy5: [] },
    source: "model",
  } as Ruling;
}

export { dcLabel };
