import type { SheetJson } from "./types";

const STD_ARRAY = [15, 14, 13, 12, 10, 8];

export function quickSheet(input: {
  catalogId: string;
  raceSlug?: string;
  classSlug: string;
  level?: number;
  hitDie?: number;
  abilities?: Record<string, number>;
}): SheetJson {
  const level = input.level ?? 1;
  const hitDie = input.hitDie ?? 8;
  const abilities =
    input.abilities ??
    ({ str: STD_ARRAY[0], dex: STD_ARRAY[1], con: STD_ARRAY[2], int: STD_ARRAY[3], wis: STD_ARRAY[4], cha: STD_ARRAY[5] } as Record<string, number>);
  const conMod = Math.floor(((abilities.con ?? 10) - 10) / 2);
  const maxHp = hitDie + conMod + (level - 1) * (Math.floor(hitDie / 2) + 1 + conMod);
  return {
    catalogId: input.catalogId,
    raceSlug: input.raceSlug ?? "human",
    classSlug: input.classSlug,
    level,
    maxHp: Math.max(1, maxHp),
    currentHp: Math.max(1, maxHp),
    ac: 10 + Math.floor(((abilities.dex ?? 10) - 10) / 2),
    abilities,
  };
}
