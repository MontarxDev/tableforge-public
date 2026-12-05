/**
 * Spell / effect combos: when two+ effects overlap in space/time in the same resolve beat
 * (or sequential within a round), derive secondary effects grounded in SRD text + alchemy.
 */
import type { HazardKind } from "./referee.js";

export type ComboTag =
  | "water"
  | "fire"
  | "lightning"
  | "cold"
  | "web"
  | "grease"
  | "darkness"
  | "daylight"
  | "acid"
  | "poison"
  | "force"
  | "plant";

export type ComboEffect = {
  /** Hazard to place on the intersection (or primary AoE). */
  hazard?: HazardKind;
  /** Ignite grease / burn web / etc. */
  clearHazards?: HazardKind[];
  /** Heavily obscured steam, etc. */
  obscurement?: "lightly" | "heavily";
  /** Extra damage type / note for narration. */
  damageNote?: string;
  /** Stimulus text for the table. */
  stimulus?: string;
  /** Confined-space scalding note. */
  confinedBonus?: string;
};

export type SpellComboRule = {
  id: string;
  /** Display name. */
  name: string;
  /** Tags that must all be present (from overlapping effects). */
  tags: ComboTag[];
  /** At least two distinct source labels matching these patterns (spell slugs or hazard kinds). */
  sources?: string[];
  effect: ComboEffect;
  /** Short SRD / alchemy citation for rulings. */
  cite: string;
  /** Narration seed for the AI DM. */
  narrate: string;
};

/** Map spell slug / hazard kind → combo tags. */
export const EFFECT_TAGS: Record<string, ComboTag[]> = {
  // Water
  "create-or-destroy-water": ["water"],
  "create-water": ["water"],
  "tidal-wave": ["water"],
  "water-walk": ["water"],
  "control-water": ["water"],
  water: ["water"],
  // Fire
  fireball: ["fire"],
  "fire-bolt": ["fire"],
  "burning-hands": ["fire"],
  "wall-of-fire": ["fire"],
  "flame-strike": ["fire"],
  "flaming-sphere": ["fire"],
  "fire-storm": ["fire"],
  "heat-metal": ["fire"],
  fire: ["fire"],
  // Lightning
  "lightning-bolt": ["lightning"],
  "call-lightning": ["lightning"],
  "witch-bolt": ["lightning"],
  "shocking-grasp": ["lightning"],
  "chain-lightning": ["lightning"],
  lightning: ["lightning"],
  // Grease
  grease: ["grease"],
  // Web
  web: ["web"],
  // Darkness / light
  darkness: ["darkness"],
  daylight: ["daylight"],
  "light": ["daylight"],
  // Cold
  "cone-of-cold": ["cold"],
  "ice-storm": ["cold", "water"],
  "ray-of-frost": ["cold"],
  // Acid
  "acid-splash": ["acid"],
  "melfs-acid-arrow": ["acid"],
  // Plants
  "entangle": ["plant"],
  "spike-growth": ["plant"],
};

export const SPELL_COMBOS: SpellComboRule[] = [
  {
    id: "water-fire-steam",
    name: "Steam cloud",
    tags: ["water", "fire"],
    effect: {
      hazard: "steam",
      obscurement: "heavily",
      damageNote: "scalding steam in a confined space",
      stimulus: "A billowing cloud of scalding steam erupts where fire meets water.",
      confinedBonus: "In a confined space, creatures in the steam take 1d4 fire damage (scalding) when they start their turn there.",
    },
    cite: "Alchemy: water + intense heat → steam. Heavily obscured (see Vision and Light). Scalding as environmental fire damage.",
    narrate: "Water flashes to steam — a white cloud that blankets the area.",
  },
  {
    id: "grease-fire-ignite",
    name: "Ignited grease",
    tags: ["grease", "fire"],
    effect: {
      hazard: "fire",
      clearHazards: [],
      stimulus: "The grease catches fire, spreading flaming slick across the floor.",
      damageNote: "burning grease",
    },
    cite: "Grease is flammable; open flame ignites it (common ruling / alchemy).",
    narrate: "The grease film ignites with a whoosh of flame.",
  },
  {
    id: "lightning-water-shock",
    name: "Shocked water",
    tags: ["lightning", "water"],
    effect: {
      hazard: "shock",
      stimulus: "Lightning races through the standing water — a crackling shock hazard.",
      damageNote: "lightning conducted through water",
    },
    cite: "Water conducts electricity; creatures in contiguous water cells are at risk (environmental hazard ruling).",
    narrate: "Blue-white arcs spider through the puddles.",
  },
  {
    id: "web-fire-burn",
    name: "Burning webs",
    tags: ["web", "fire"],
    effect: {
      clearHazards: ["web"],
      hazard: "fire",
      stimulus: "The webs catch and burn away in a flash of flame and ash.",
    },
    cite: "Web is flammable (SRD Web spell: webs are flammable).",
    narrate: "Fire races through the webs, burning them to ash.",
  },
  {
    id: "darkness-daylight-contested",
    name: "Contested light",
    tags: ["darkness", "daylight"],
    effect: {
      stimulus: "Darkness and daylight war against each other — the brighter magic may dispel the gloom where they overlap.",
    },
    cite: "SRD Daylight: if any of this spell's area overlaps with Darkness, the Darkness is dispelled (and vice versa depends on level — contested).",
    narrate: "Light and shadow wrestle where the spells meet.",
  },
  {
    id: "cold-water-ice",
    name: "Flash freeze",
    tags: ["cold", "water"],
    effect: {
      hazard: "difficult",
      stimulus: "The water flash-freezes into slick ice.",
      damageNote: "icy difficult terrain",
    },
    cite: "Intense cold freezes standing water into ice (difficult terrain / prone risk).",
    narrate: "The water crusts into treacherous ice.",
  },
  {
    id: "acid-web-dissolve",
    name: "Dissolved webs",
    tags: ["acid", "web"],
    effect: {
      clearHazards: ["web"],
      stimulus: "Acid eats through the sticky strands.",
    },
    cite: "Acid dissolves organic webbing (alchemy / common ruling).",
    narrate: "The webs hiss and dissolve under the acid.",
  },
  {
    id: "fire-plant-burn",
    name: "Burning undergrowth",
    tags: ["fire", "plant"],
    effect: {
      hazard: "fire",
      clearHazards: [],
      stimulus: "Flames race through the tangled plants.",
    },
    cite: "Dry vegetation is flammable; fire spreads through plant-based difficult terrain.",
    narrate: "The greenery ignites.",
  },
];

export type ComboSource = {
  /** Spell slug, hazard kind, or label. */
  id: string;
  tags: ComboTag[];
  /** Grid cells this effect covers (empty = no spatial overlap check — still tag-match only if both have cells). */
  cells: { x: number; y: number }[];
  label?: string;
};

export type ComboMatch = {
  rule: SpellComboRule;
  sources: ComboSource[];
  /** Intersection cells (may be empty if one source has no cells — then no spatial combo). */
  cells: { x: number; y: number }[];
};

function cellKey(c: { x: number; y: number }) {
  return `${c.x},${c.y}`;
}

function intersect(a: { x: number; y: number }[], b: { x: number; y: number }[]) {
  if (!a.length || !b.length) return [];
  const set = new Set(a.map(cellKey));
  return b.filter((c) => set.has(cellKey(c)));
}

export function tagsForEffect(id: string): ComboTag[] {
  const k = String(id ?? "").toLowerCase().replace(/\s+/g, "-");
  return EFFECT_TAGS[k] ?? EFFECT_TAGS[k.replace(/_/g, "-")] ?? [];
}

/**
 * Find combos among sources that overlap in space.
 * Sources with empty cells never form a spatial combo with others (prevents "fireball elsewhere" hitting a puddle).
 */
export function findCombos(sources: ComboSource[]): ComboMatch[] {
  const enriched = sources.map((s) => ({
    ...s,
    tags: s.tags.length ? s.tags : tagsForEffect(s.id),
  }));
  const matches: ComboMatch[] = [];
  const seen = new Set<string>();

  for (const rule of SPELL_COMBOS) {
    // Need at least two sources that together cover all required tags, with pairwise spatial overlap.
    for (let i = 0; i < enriched.length; i++) {
      for (let j = i + 1; j < enriched.length; j++) {
        const a = enriched[i]!;
        const b = enriched[j]!;
        const cells = intersect(a.cells, b.cells);
        if (!cells.length) continue; // no spatial overlap → no combo
        const have = new Set<ComboTag>([...a.tags, ...b.tags]);
        if (!rule.tags.every((t) => have.has(t))) continue;
        // Each required tag should come from the pair (avoid one source providing all tags alone falsely — still ok if one is multi-tag)
        const key = `${rule.id}:${[a.id, b.id].sort().join("+")}:${cells.map(cellKey).sort().join(";")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        matches.push({ rule, sources: [a, b], cells });
      }
    }
  }
  return matches;
}

/** Apply combo effects onto a mutable hazard list (pure helper for tests / host). */
export function applyComboToHazards(
  matches: ComboMatch[],
  hazards: { id: string; kind: string; cells: { x: number; y: number }[]; text?: string }[],
): { hazards: typeof hazards; log: string[] } {
  let next = hazards.map((h) => ({ ...h, cells: [...h.cells] }));
  const log: string[] = [];
  for (const m of matches) {
    const e = m.rule.effect;
    if (e.clearHazards?.length) {
      for (const kind of e.clearHazards) {
        next = next
          .map((h) => {
            if (h.kind !== kind) return h;
            const rem = new Set(m.cells.map(cellKey));
            return { ...h, cells: h.cells.filter((c) => !rem.has(cellKey(c))) };
          })
          .filter((h) => h.cells.length > 0);
      }
    }
    if (e.hazard) {
      next.push({
        id: `combo-${m.rule.id}-${Date.now()}`,
        kind: e.hazard,
        cells: m.cells,
        text: e.stimulus ?? m.rule.name,
      });
    }
    log.push(`${m.rule.name}: ${m.rule.narrate} [${m.rule.cite}]`);
  }
  return { hazards: next, log };
}
