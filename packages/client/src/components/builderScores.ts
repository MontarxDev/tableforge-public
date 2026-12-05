import { ABILITIES, type Ability } from "@tableforge/shared";

const STANDARD = [15, 14, 13, 12, 10, 8] as const;
const AFTER_PRIMARY: Ability[] = ["con", "dex", "wis", "cha", "str", "int"];

/** Put 15 on the class's first primary ability, then fill the standard array in a sensible order. */
export function assignStandardByClass(primary: string[] | undefined): Record<Ability, number> {
  const prim = (primary ?? []).map((a) => a.toLowerCase()).filter((a): a is Ability => (ABILITIES as readonly string[]).includes(a));
  const ranked = [...ABILITIES].sort((a, b) => {
    const ia = prim.indexOf(a);
    const ib = prim.indexOf(b);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return AFTER_PRIMARY.indexOf(a) - AFTER_PRIMARY.indexOf(b);
  });
  return Object.fromEntries(ranked.map((a, i) => [a, STANDARD[i] ?? 8])) as Record<Ability, number>;
}

export const CLASS_BLURBS: Record<string, string> = {
  barbarian: "A fierce melee warrior who rages. Relies on Strength.",
  bard: "A performer and support caster. Relies on Charisma.",
  cleric: "A priest who heals, smites and wears armor. Relies on Wisdom.",
  druid: "A nature caster who can change shape. Relies on Wisdom.",
  fighter: "Armor, weapons and staying power. A straightforward first hero. Relies on Strength or Dexterity.",
  monk: "An unarmored martial artist. Relies on Dexterity and Wisdom.",
  paladin: "A sworn knight with smites and healing. Relies on Strength and Charisma.",
  ranger: "A hunter and tracker, at home in the wild. Relies on Dexterity and Wisdom.",
  rogue: "Sneak, skills and a sharp strike. Relies on Dexterity.",
  sorcerer: "Innate spellcasting from a bloodline. Relies on Charisma.",
  warlock: "Pact magic granted by a patron. Relies on Charisma.",
  wizard: "A scholar who casts from a spellbook. Relies on Intelligence.",
};
