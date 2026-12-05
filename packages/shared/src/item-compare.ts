/**
 * Side-by-side comparison for swapping gear: Armor Class, damage, and properties.
 * Pure helpers over the existing AC and weapon-attack math.
 */
import type { InventoryItem, SheetJson } from "./types.js";
import { armorClassFromGear, setEquipped, type ArmorData, type AcBreakdown } from "./utility.js";
import { weaponAttack } from "./weapons.js";

export type GearData = ArmorData & {
  category?: string;
  damage?: string;
  damageType?: string;
  properties?: string[];
  weaponRange?: string;
  range?: { normal?: number; long?: number };
  stealthDisadvantage?: boolean;
  weightLb?: number;
  weight?: number;
};

export type GearSlot = "body" | "shield" | "weapon" | "other";

export function gearSlot(d: GearData | null | undefined): GearSlot {
  if (!d) return "other";
  if (d.armorType === "shield") return "shield";
  if (d.armorType || d.category === "armor") return "body";
  if (d.category === "weapon" || d.damage) return "weapon";
  return "other";
}

export function equippedInSlot(sheet: Pick<SheetJson, "inventory">, slot: GearSlot, lookup: (slug: string) => GearData | null): InventoryItem | null {
  if (slot === "other") return null;
  const inv = sheet.inventory ?? [];
  return inv.find((i) => i.equipped && gearSlot(lookup(i.slug)) === slot) ?? null;
}

function fmtDelta(n: number | null | undefined): string {
  if (n == null || n === 0) return "0";
  return n > 0 ? `+${n}` : String(n);
}

function propsOf(d: GearData | null | undefined): string[] {
  const list = Array.isArray(d?.properties) ? d!.properties.map(String) : [];
  if (d?.stealthDisadvantage && !list.some((p) => /stealth/i.test(p))) list.push("Stealth disadvantage");
  return list;
}

function damageLine(sheet: Pick<SheetJson, "abilities" | "level" | "proficiencyBonus">, item: { slug: string; name: string }, d: GearData | null, classProfs: string[]): string {
  if (!d) return "—";
  const atk = weaponAttack(sheet, { slug: item.slug, name: item.name, data: d }, classProfs);
  if (atk) {
    const typ = atk.damageType ? ` ${atk.damageType}` : "";
    const bonus = atk.attackBonus >= 0 ? `+${atk.attackBonus}` : String(atk.attackBonus);
    return `${bonus} to hit, ${atk.damage}${typ}`;
  }
  if (d.damage) return `${d.damage}${d.damageType ? ` ${d.damageType}` : ""}`;
  return "—";
}

export type CompareRow = { label: string; current: string; next: string; delta?: number | null };

export type ItemCompareView = {
  slot: GearSlot;
  currentName: string;
  nextName: string;
  currentAc: AcBreakdown;
  nextAc: AcBreakdown;
  rows: CompareRow[];
};

/** Compare the item the character would put on against what's currently in that slot (or unarmored / empty). */
export function compareEquip(
  sheet: SheetJson,
  candidateSlug: string,
  lookup: (slug: string) => GearData | null,
  opts: { classProfs?: string[] } = {},
): ItemCompareView | null {
  const inv = sheet.inventory ?? [];
  const nextItem = inv.find((i) => i.slug === candidateSlug);
  if (!nextItem) return null;
  const nextData = lookup(candidateSlug);
  const slot = gearSlot(nextData);
  const currentItem = equippedInSlot(sheet, slot, lookup);
  if (currentItem?.slug === candidateSlug) return null;
  const classProfs = opts.classProfs ?? sheet.proficiencies ?? [];
  const currentAc = armorClassFromGear(sheet, lookup);
  const preview = setEquipped(sheet, candidateSlug, true, lookup);
  const nextAc = armorClassFromGear(preview, lookup);
  const curName = currentItem?.name ?? (slot === "body" || slot === "shield" ? "Unarmored" : "None");
  const curData = currentItem ? lookup(currentItem.slug) : null;
  const rows: CompareRow[] = [
    { label: "AC", current: String(currentAc.ac), next: String(nextAc.ac), delta: nextAc.ac - currentAc.ac },
    { label: "Damage", current: currentItem ? damageLine(sheet, currentItem, curData, classProfs) : "—", next: damageLine(sheet, nextItem, nextData, classProfs) },
    { label: "Properties", current: propsOf(curData).join(", ") || "—", next: propsOf(nextData).join(", ") || "—" },
  ];
  if (slot === "body" || slot === "shield") {
    rows.push({
      label: "Armor",
      current: currentItem ? String(curData?.armorType ?? "armor") : "unarmored",
      next: String(nextData?.armorType ?? "armor"),
    });
  }
  const curRange = curData?.range ? `${curData.range.normal ?? "?"}${curData.range.long ? `/${curData.range.long}` : ""} ft` : null;
  const nextRange = nextData?.range ? `${nextData.range.normal ?? "?"}${nextData.range.long ? `/${nextData.range.long}` : ""} ft` : null;
  if (curRange || nextRange) rows.push({ label: "Range", current: curRange ?? "—", next: nextRange ?? "—" });
  return {
    slot,
    currentName: curName,
    nextName: nextItem.name,
    currentAc,
    nextAc,
    rows,
  };
}

export function formatDelta(n: number | null | undefined): string {
  return fmtDelta(n);
}
