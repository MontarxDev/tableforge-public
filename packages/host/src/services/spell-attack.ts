import { castableSpells, spellMechanics } from "@tableforge/shared";
import type { CatalogRegistry } from "../catalog/loader.js";
import { spellbookContext } from "./spellbook.js";
import type { WeaponPick } from "./attack-guard.js";

/**
 * Round 9: a damaging spell typed in chat during a fight ("I cast Fire Bolt at the rat") goes through the engine
 * like a weapon attack. A spell attack becomes an attack card on the caster's phone (spell attack bonus vs the
 * target's AC, the spell's damage on a hit); a save spell has the engine roll the target's save against the
 * caster's DC. Healing, buffs and control spells are left to the DM and the spell tools.
 */
export type ChatSpell = {
  slug: string;
  name: string;
  level: number;
  kind: "attack" | "save";
  /** The foe named in the line, or the word after "at/on" ("the rat"), or null. */
  targetWord: string | null;
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function context(registry: CatalogRegistry, ch: any) {
  try {
    return spellbookContext(registry, ch);
  } catch {
    return null;
  }
}

function mechanicsFor(sb: NonNullable<ReturnType<typeof context>>, ch: any, spell: any) {
  return spellMechanics(spell, Number(spell.data?.level ?? 0), { level: Number(ch?.sheet?.level) || 1, abilityMod: sb.profile.abilityMod });
}

/** A plain dice expression for the card ("1d10", "2d8+3"), or null when the spell's damage isn't one. */
export function cleanDamage(expr: string | null | undefined, abilityMod: number): string | null {
  const d = String(expr ?? "").replace(/\s+/g, "").replace(/\+mod$/i, abilityMod ? `${abilityMod >= 0 ? "+" : ""}${abilityMod}` : "");
  return /^\d+d\d+([+-]\d+)?$/i.test(d) ? d : null;
}

/** The castable damaging spell named in a chat line, if any. Questions ("What does Sacred Flame do?") don't count. */
export function chatSpellIntent(registry: CatalogRegistry | undefined, ch: any, text: string, foeNames: string[]): ChatSpell | null {
  if (!registry || !ch) return null;
  const line = String(text ?? "").replace(/["“][^"”]*["”]/g, " ");
  if (/\?\s*$/.test(line.trim()) || /^\s*(what|how|does|do|can|could|is|are|which|why|when)\b/i.test(line)) return null;
  const sb = context(registry, ch);
  if (!sb?.profile?.isCaster) return null;
  let best: { spell: any; len: number } | null = null;
  for (const slug of castableSpells(sb.profile, sb.state).keys()) {
    const spell: any = sb.spells.get(slug);
    const name = String(spell?.name ?? "");
    if (name.length < 3 || !new RegExp(`\\b${esc(name)}\\b`, "i").test(line)) continue;
    if (!best || name.length > best.len) best = { spell, len: name.length };
  }
  if (!best) return null;
  const mech = mechanicsFor(sb, ch, best.spell);
  if (mech.heal) return null;
  const kind = mech.attack ? "attack" : mech.save && mech.damage ? "save" : null;
  if (!kind) return null;
  const low = line.toLowerCase();
  const named = foeNames.find((n) => low.includes(n.toLowerCase()));
  const after = line.match(/\b(?:at|on|toward|towards|against|into|hitting|hit)\s+(?:the\s+|that\s+|this\s+|a\s+|an\s+)?(?:nearest\s+|closest\s+|first\s+|other\s+|big\s+|biggest\s+)?([a-z][\w'-]*(?:\s+\d+)?)/i);
  return { slug: best.spell.slug, name: best.spell.name, level: Number(best.spell.data?.level ?? 0), kind, targetWord: named ?? (after ? after[1] : null) };
}

/** The attack-card numbers for a spell attack: spell attack bonus, the casting ability, the spell's damage. */
export function spellAttackPick(registry: CatalogRegistry | undefined, ch: any, slug: string): WeaponPick | null {
  if (!registry || !ch) return null;
  const sb = context(registry, ch);
  const spell: any = sb?.spells.get(slug);
  if (!sb || !spell || sb.profile.attackBonus == null) return null;
  const mech = mechanicsFor(sb, ch, spell);
  if (!mech.attack) return null;
  const damage = cleanDamage(mech.damage, sb.profile.abilityMod);
  if (!damage) return null;
  return {
    weapon: spell.name,
    weaponSlug: null,
    // The card shows the casting ability; rulingMath reads any ability key from the sheet.
    ability: (sb.profile.ability ?? "int") as WeaponPick["ability"],
    proficient: true,
    attackBonus: sb.profile.attackBonus,
    damage,
    damageType: mech.damageType ?? null,
  };
}
