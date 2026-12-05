import { useEffect, useState } from "react";
import type { SpellEntity } from "@tableforge/shared";
import { api } from "../../api";

const cache = new Map<string, Promise<SpellEntity[]>>();

/** All SRD spells (full text) for a catalog, fetched once per page load. */
export function loadSpells(catalogId: string): Promise<SpellEntity[]> {
  if (!cache.has(catalogId)) {
    const p = api<{ entities: SpellEntity[] }>(`/api/catalogs/${catalogId}/entities?entityType=spell`).then((r) => r.entities);
    p.catch(() => cache.delete(catalogId));
    cache.set(catalogId, p);
  }
  return cache.get(catalogId)!;
}

export function useSpells(catalogId: string | null | undefined) {
  const [spells, setSpells] = useState<SpellEntity[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!catalogId) return;
    let alive = true;
    loadSpells(catalogId)
      .then((s) => alive && setSpells(s))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [catalogId]);
  return { spells, error };
}

export const LEVEL_LABEL = (l: number) => (l === 0 ? "Cantrips" : `${ordinal(l)} Level`);
export const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
export const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export const SCHOOLS = ["abjuration", "conjuration", "divination", "enchantment", "evocation", "illusion", "necromancy", "transmutation"];
export const DAMAGE_TYPES = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
