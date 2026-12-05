/**
 * Player-facing anti-cheat for character creation and self-grant.
 * The DM may still award any catalog item, gold, or mid-level sheet; the builder path already
 * rebuilds level-1 numbers from SRD data and does not need this guard.
 */
import { parseCostCp, spellAllowance } from "@tableforge/shared";
import type { CatalogRegistry } from "../catalog/loader.js";

export class StartingGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StartingGuardError";
  }
}

const MAGIC_RARITIES = new Set(["common", "uncommon", "rare", "very rare", "legendary", "artifact", "varies"]);

type Ent = { slug?: string; name?: string; data?: any } | null | undefined;

function itemName(ent: Ent, fallback: string) {
  return String(ent?.name || fallback);
}

/** Magic items, and mundane gear a 1st- or 2nd-level character could not buy with starting gold. */
export function restrictedStartingItem(ent: Ent, fallbackName = "That item"): { restricted: boolean; reason?: string } {
  if (!ent) return { restricted: false };
  const d = ent.data ?? {};
  const rarity = String(d.rarity ?? "").toLowerCase().trim();
  const name = itemName(ent, fallbackName);
  if (d.magic === true || MAGIC_RARITIES.has(rarity)) {
    const label = rarity && rarity !== "varies" ? rarity : "magic";
    return { restricted: true, reason: `${name} is a ${label} item and is not starting equipment (SRD 5.1)` };
  }
  const cp = parseCostCp(d.cost ?? d.costGp);
  if (cp != null && cp > 200 * 100) {
    const gp = Math.round(cp / 100);
    return { restricted: true, reason: `${name} costs ${gp} gp, more than a 1st-level character's starting gold allows (SRD 5.1)` };
  }
  return { restricted: false };
}

function lookup(registry: CatalogRegistry, catalogId: string, type: string, slug: string): Ent {
  try {
    const { index } = registry.get(catalogId);
    const e = index.get(`${type}:${slug}`) as any;
    if (!e || e.catalogId !== catalogId) return null;
    return e;
  } catch {
    return null;
  }
}

function abilitySum(abilities: Record<string, number> | undefined) {
  const keys = ["str", "dex", "con", "int", "wis", "cha"];
  return keys.reduce((n, k) => n + Number(abilities?.[k] ?? 0), 0);
}

/**
 * Reject a non-builder create from a player who is sneaking illegal starting gear, gold, spells, or stats.
 * DMs skip this and may still create mid-level or awarded characters.
 */
export function assertPlayerRawCreate(registry: CatalogRegistry, catalogId: string, body: any) {
  const level = Math.max(1, Number(body.level ?? 1));
  const abilities = (body.abilities ?? {}) as Record<string, number>;
  for (const [k, v] of Object.entries(abilities)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 3 || n > 20) {
      throw new StartingGuardError(`Ability scores must be between 3 and 20 (got ${k} ${v})`);
    }
  }
  if (level <= 3 && abilitySum(abilities) > 96) {
    throw new StartingGuardError("Those ability scores are higher than standard array, point buy, or honest 4d6 rolls allow at this level (SRD 5.1)");
  }
  const gold = Number(body.gold ?? 0);
  if (level <= 2 && gold > 250) {
    throw new StartingGuardError(`Starting gold of ${gold} gp is above the maximum class starting gold (5d4 × 10 gp) plus background coins (SRD 5.1)`);
  }
  const maxHp = Number(body.maxHp ?? 0);
  if (level <= 2 && maxHp > 20 + 15 * (level - 1)) {
    throw new StartingGuardError(`Hit points of ${maxHp} are above what a level ${level} character can have from hit dice and Constitution (SRD 5.1)`);
  }
  const ac = Number(body.ac ?? 0);
  if (level <= 2 && ac > 21) {
    throw new StartingGuardError(`Armor Class ${ac} is above what starting armor and a shield can provide at this level (SRD 5.1)`);
  }
  for (const it of Array.isArray(body.inventory) ? body.inventory : []) {
    const slug = String(it?.slug ?? "");
    if (!slug) continue;
    const ent = lookup(registry, catalogId, "item", slug);
    const check = restrictedStartingItem(ent ?? { name: it?.name || slug, slug, data: {} }, it?.name || slug);
    // Unknown slugs with a magic-looking name still get rejected when no catalog row exists and the name says +2 / bag of holding / etc.
    if (!ent && /\+\s*[123]\b|bag of holding|portable hole/i.test(String(it?.name ?? slug))) {
      throw new StartingGuardError(`${it?.name || slug} is not legal starting equipment (SRD 5.1)`);
    }
    if (check.restricted) throw new StartingGuardError(check.reason!);
  }
  const cls = lookup(registry, catalogId, "class", String(body.classSlug ?? ""));
  const allowedLevel = cls ? spellAllowance(cls as any, level).maxSpellLevel : 0;
  for (const sl of Array.isArray(body.spells) ? body.spells : []) {
    const ent = lookup(registry, catalogId, "spell", String(sl));
    if (!ent) continue;
    const spellLevel = Number(ent.data?.level ?? 0);
    if (spellLevel > 0 && spellLevel > allowedLevel) {
      throw new StartingGuardError(`${ent.name} is a ${spellLevel}${ord(spellLevel)}-level spell; a level ${level} ${cls?.name ?? "character"} has no slots of that level (SRD 5.1)`);
    }
  }
}

function ord(n: number) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return "th";
  return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
}
