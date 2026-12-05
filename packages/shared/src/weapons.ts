import { modOf } from "./glossary";

/** SRD weapon attack math for a PC: ability (STR / DEX / finesse best), proficiency, damage dice. */
export type WeaponInfo = { slug: string; name: string; data?: any };
export type WeaponAttack = {
  slug: string;
  name: string;
  ability: "str" | "dex";
  proficient: boolean;
  attackBonus: number;
  damage: string;
  damageType: string | null;
  ranged: boolean;
  range: string;
};

const pb = (level: number) => 2 + Math.floor((Math.max(1, Math.min(20, level || 1)) - 1) / 4);

export function isWeaponProficient(classProfs: string[], item: WeaponInfo): boolean {
  const cat = String(item.data?.weaponCategory ?? "").toLowerCase();
  const name = item.name.toLowerCase();
  return classProfs.some((p) => {
    const q = p.toLowerCase();
    if (q === `${cat} weapons`) return true;
    if (q === "all weapons") return true;
    return q === name || q === `${name}s` || q.replace(/s$/, "") === name;
  });
}

export function weaponAttack(
  sheet: { abilities?: Record<string, number>; level?: number; proficiencyBonus?: number },
  item: WeaponInfo,
  classProfs: string[],
): WeaponAttack | null {
  const d = item.data ?? {};
  if (d.category !== "weapon" || !d.damage) return null;
  const props: string[] = (d.properties ?? []).map((p: string) => String(p).toLowerCase());
  const ranged = d.weaponRange === "ranged";
  const str = modOf(sheet.abilities?.str);
  const dex = modOf(sheet.abilities?.dex);
  const ability: "str" | "dex" = ranged ? "dex" : props.includes("finesse") && dex > str ? "dex" : "str";
  const mod = ability === "dex" ? dex : str;
  const proficient = isWeaponProficient(classProfs, item);
  const prof = proficient ? sheet.proficiencyBonus ?? pb(sheet.level ?? 1) : 0;
  const dmgDice = String(d.damage).replace(/\s+/g, "");
  const damage = mod ? `${dmgDice}${mod > 0 ? "+" : ""}${mod}` : dmgDice;
  const r = d.range ?? {};
  const range = ranged ? `${r.normal ?? "?"}/${r.long ?? "?"} ft` : `${r.normal ?? 5} ft`;
  return { slug: item.slug, name: item.name, ability, proficient, attackBonus: mod + prof, damage, damageType: d.damageType ?? null, ranged, range };
}

/** Double the dice of a damage expression for a critical hit ("1d8+3" -> "2d8+3"). */
export function critDamage(expr: string): string {
  return expr.replace(/(\d*)d(\d+)/gi, (_m, n, s) => `${(Number(n) || 1) * 2}d${s}`);
}
