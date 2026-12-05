import type { CatalogRegistry } from "../catalog/loader.js";
import type { Db } from "../db/client.js";
import { listEvents } from "../services/event-log.js";
import { spellbookView } from "../services/spellbook.js";

/** Mechanical table events (spell casts, rests) since the DM last spoke, so the AI DM can react to them. */
export function recentTableLog(db: Db, sessionId: string, max = 8): string {
  const evs = listEvents(db, sessionId);
  let i = evs.length - 1;
  while (i >= 0 && evs[i].kind !== "assistant_message") i--;
  return evs
    .slice(i + 1)
    .filter((e) => ["spell_cast", "rest", "concentration_end", "roll", "hp_change", "ai_undone", "ai_overruled", "safety"].includes(e.kind))
    .slice(-max)
    .map((e) => `- ${(e.payload as any)?.text ?? e.kind}`)
    .join("\n");
}

function spellLine(ch: any, registry?: CatalogRegistry): string {
  if (!registry) return "";
  try {
    const v = spellbookView(registry, ch);
    if (!v.profile.hasSpells) return "";
    const nm = (slug: string) => (registry.get(ch.catalogId).index.get(`spell:${slug}`) as any)?.name ?? slug;
    const slots = Object.entries(v.remaining.slots).map(([l, n]) => `L${l} ${n}/${v.profile.slots[l]}`);
    if (v.profile.pact) slots.push(`Pact L${v.profile.pact.level} ${v.remaining.pact}/${v.profile.pact.count}`);
    const castable = v.castable.filter((x) => !x.ritualOnly).map((x) => nm(x.slug));
    return [
      v.profile.saveDC != null ? ` Spell save DC ${v.profile.saveDC}, spell attack +${v.profile.attackBonus}.` : "",
      castable.length ? ` Can cast: ${castable.join(", ")}.` : "",
      slots.length ? ` Slots left: ${slots.join(", ")}.` : "",
      v.state.concentration ? ` Concentrating on ${v.state.concentration.name}.` : "",
    ].join("");
  } catch {
    return "";
  }
}

/** One-paragraph sheet summary so the DM rules with the PC's real numbers and options. */
export function describeCharacter(ch: { id: string; name: string; sheet: any } | null, registry?: CatalogRegistry): string {
  if (!ch) return "";
  const s = ch.sheet ?? {};
  const name = (type: string, slug?: string | null) => {
    if (!slug) return null;
    try {
      return registry?.get(s.catalogId).index.get(`${type}:${slug}`)?.name ?? slug;
    } catch {
      return slug;
    }
  };
  const ab = s.abilities ?? {};
  const abil = ["str", "dex", "con", "int", "wis", "cha"]
    .filter((k) => ab[k] != null)
    .map((k) => `${k.toUpperCase()} ${ab[k]}`)
    .join(", ");
  const parts = [
    `${ch.name} (characterId ${ch.id}): level ${s.level ?? 1} ${name("class", s.classSlug) ?? s.classSlug}`,
    s.subclassSlug ? `(${name("subclass", s.subclassSlug)})` : "",
    s.speciesSlug ? `, ${name("species", s.speciesSlug)}` : "",
    s.backgroundSlug ? `, ${name("background", s.backgroundSlug)} background` : "",
    `. AC ${s.ac}, HP ${s.currentHp}/${s.maxHp}`,
    s.proficiencyBonus ? `, Proficiency Bonus +${s.proficiencyBonus}` : "",
    s.speed ? `, Speed ${s.speed} ft.` : "",
    abil ? `. ${abil}` : "",
    s.savingThrows?.length ? `. Saving throw proficiencies: ${s.savingThrows.join(", ").toUpperCase()}` : "",
    s.skills?.length ? `. Skills: ${s.skills.join(", ")}` : "",
    !s.spellbook && s.spells?.length ? `. Spells: ${s.spells.map((x: string) => name("spell", x)).join(", ")}` : "",
    s.conditions?.length ? `. Conditions: ${s.conditions.join(", ")}` : "",
    typeof s.gold === "number" ? `. Gold: ${s.gold} gp` : "",
    Array.isArray(s.inventory) && s.inventory.length
      ? `. Inventory (the only items they have; never narrate others as already in hand): ${s.inventory
          .map((i: any) => `${i.name ?? i.slug}${Number(i.qty) > 1 ? ` ×${i.qty}` : ""}${i.equipped ? " (worn)" : ""}`)
          .join(", ")}`
      : ". Inventory: (empty)",
    ".",
  ];
  return (parts.join("") + spellLine({ ...ch, catalogId: (ch as any).catalogId ?? s.catalogId }, registry) + " These sheet numbers, items, spells and slots are the only truth — if the player claims something that isn't listed, refuse in character and cite the rule.").replace(/\.\./g, ".");
}
