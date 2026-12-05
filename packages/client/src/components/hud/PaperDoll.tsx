import type { ReactNode } from "react";
export const DOLL_SLOTS = [
  { id: "head", label: "Head" },
  { id: "amulet", label: "Amulet" },
  { id: "cloak", label: "Cloak" },
  { id: "armor", label: "Armor" },
  { id: "gloves", label: "Gloves" },
  { id: "boots", label: "Boots" },
  { id: "ring-l", label: "Ring" },
  { id: "ring-r", label: "Ring" },
  { id: "main", label: "Main hand" },
  { id: "off", label: "Off hand" },
  { id: "ranged", label: "Ranged" },
] as const;

export type DollSlotId = (typeof DOLL_SLOTS)[number]["id"];

export type DollItem = {
  id?: string;
  name: string;
  equipped?: boolean;
  ref?: { slug?: string | null; kind?: string | null } | null;
};

/** Best-effort slot for an equipped item, by name or catalog kind. */
export function slotForItem(item: DollItem, taken: Set<string> = new Set()): DollSlotId | null {
  const n = `${item.name} ${item.ref?.slug ?? ""}`.toLowerCase();
  const kind = item.ref?.kind ?? "";
  const pick = (id: DollSlotId, alt?: DollSlotId): DollSlotId | null => {
    if (!taken.has(id)) return id;
    if (alt && !taken.has(alt)) return alt;
    return null;
  };
  if (/helmet|helm|circlet|crown|hat|hood|headband/.test(n)) return pick("head");
  if (/amulet|necklace|periapt|brooch|pendant|holy symbol/.test(n)) return pick("amulet");
  if (/cloak|cape|mantle|robe/.test(n) && !/armor/.test(n)) return pick("cloak");
  if (/glove|gauntlet|bracer/.test(n)) return pick("gloves");
  if (/boot|greave|shoe/.test(n)) return pick("boots");
  if (/ring/.test(n)) return pick("ring-l", "ring-r");
  if (/bow|crossbow|sling|dart|javelin|firearm/.test(n)) return pick("ranged");
  if (/shield/.test(n)) return pick("off");
  if (kind === "armor" || /armor|mail|plate|breastplate|hide|scale|splint/.test(n)) return pick("armor");
  if (kind === "weapon" || /sword|axe|mace|hammer|staff|spear|dagger|rapier|club|quarterstaff|trident|whip|pike/.test(n)) return pick("main", "off");
  return null;
}

export function assignDollSlots(items: DollItem[]): Record<string, DollItem> {
  const out: Record<string, DollItem> = {};
  const taken = new Set<string>();
  for (const item of items.filter((i) => i.equipped)) {
    const slot = slotForItem(item, taken);
    if (!slot) continue;
    out[slot] = item;
    taken.add(slot);
  }
  return out;
}

export function PaperDoll(props: {
  portrait?: ReactNode;
  items?: DollItem[] | null;
}) {
  const equipped = assignDollSlots(props.items ?? []);
  return (
    <div className="paper-doll" data-testid="paper-doll">
      <div className="paper-doll-col left">
        {(["head", "amulet", "cloak", "armor"] as DollSlotId[]).map((id) => (
          <DollWell key={id} id={id} item={equipped[id]} />
        ))}
      </div>
      <div className="paper-doll-portrait frame frame-gilt">{props.portrait}</div>
      <div className="paper-doll-col right">
        {(["gloves", "boots", "ring-l", "ring-r"] as DollSlotId[]).map((id) => (
          <DollWell key={id} id={id} item={equipped[id]} />
        ))}
      </div>
      <div className="paper-doll-hands">
        {(["main", "off", "ranged"] as DollSlotId[]).map((id) => (
          <DollWell key={id} id={id} item={equipped[id]} />
        ))}
      </div>
    </div>
  );
}

function DollWell(props: { id: DollSlotId; item?: DollItem }) {
  const label = DOLL_SLOTS.find((s) => s.id === props.id)?.label ?? props.id;
  return (
    <div className={`paper-doll-well${props.item ? " filled" : ""}`} data-slot={props.id} title={props.item ? `${label}: ${props.item.name}` : label}>
      <span className="paper-doll-slot-label">{label}</span>
      {props.item && <span className="paper-doll-item">{props.item.name}</span>}
    </div>
  );
}
