/**
 * Shared local art library (locations, NPCs, monsters, items, other) reused across campaigns.
 * Every entry is richly labeled so the local LLM can pick the right image by name/alias/hint.
 * Players never browse the library — they only see art already attached to revealed
 * scenes, NPC cards, or battlemap tokens.
 */
export const ART_LIBRARY_KINDS = ["location", "npc", "monster", "item", "map", "token", "handout", "other"] as const;
export type ArtLibraryKind = (typeof ART_LIBRARY_KINDS)[number];

export type ArtLibrarySource = "generated" | "upload" | "srd-default";

export type ArtLibraryLinks = {
  /** Stable NPC / journal entry id when known. */
  npcId?: string | null;
  /** SRD monster slug (e.g. "goblin"). */
  monsterSlug?: string | null;
  /** Look-ahead plan place id or location key. */
  locationId?: string | null;
  /** Campaign id when the art is campaign-specific (null = shared across campaigns). */
  campaignId?: string | null;
};

export type ArtLibraryEntry = {
  id: string;
  kind: ArtLibraryKind;
  /** Canonical display name (e.g. "Lord Varrow", "Varrow Manor"). */
  name: string;
  /** Alternate names the LLM / search may use ("the evil lord", "Varrow's manor"). */
  aliases: string[];
  tags: string[];
  /** Short visual brief used to generate / describe. */
  brief: string;
  briefHash: string;
  /** One-line hint: when the DM/LLM should pick this image. */
  whenToUse: string;
  source: ArtLibrarySource;
  /** Served at /api/art-library/:id.:ext */
  url: string;
  links: ArtLibraryLinks;
  /** @deprecated prefer links.monsterSlug / links.npcId */
  linkId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ArtLibraryMatch = { entry: ArtLibraryEntry; score: number };

/** Compact row injected into DM context (revealed / safe entries only). */
export type ArtCatalogRow = {
  id: string;
  kind: ArtLibraryKind;
  name: string;
  aliases: string[];
  tags: string[];
  whenToUse: string;
  url: string;
  links: ArtLibraryLinks;
};

function norm(s: string) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function nameHit(query: string, name: string, aliases: string[]): number {
  const qn = norm(query);
  if (!qn) return 0;
  const candidates = [name, ...aliases].map(norm).filter(Boolean);
  let best = 0;
  for (const en of candidates) {
    if (qn === en) best = Math.max(best, 70);
    else if (en.includes(qn) || qn.includes(en)) best = Math.max(best, 45);
    else {
      const qw = new Set(qn.split(" ").filter((w) => w.length > 2));
      const ew = en.split(" ").filter((w) => w.length > 2);
      const hit = ew.filter((w) => qw.has(w)).length;
      if (hit) best = Math.max(best, Math.min(30, hit * 10));
    }
  }
  return best;
}

/** Score a candidate against a query. Higher is better; 0 = no match. */
export function scoreArtMatch(
  entry: ArtLibraryEntry,
  q: {
    kind?: ArtLibraryKind;
    name?: string;
    tags?: string[];
    briefHash?: string;
    linkId?: string | null;
    npcId?: string | null;
    monsterSlug?: string | null;
    locationId?: string | null;
    campaignId?: string | null;
  },
): number {
  if (q.kind && entry.kind !== q.kind) return 0;
  // Campaign-specific entries only match their campaign (shared entries always match).
  if (q.campaignId && entry.links?.campaignId && entry.links.campaignId !== q.campaignId) return 0;
  if (q.briefHash && entry.briefHash && q.briefHash === entry.briefHash) return 100;
  if (q.npcId && entry.links?.npcId && norm(q.npcId) === norm(entry.links.npcId)) return 98;
  if (q.monsterSlug && entry.links?.monsterSlug && norm(q.monsterSlug) === norm(entry.links.monsterSlug)) return 97;
  if (q.locationId && entry.links?.locationId && norm(q.locationId) === norm(entry.links.locationId)) return 96;
  if (q.linkId) {
    const lids = [entry.linkId, entry.links?.npcId, entry.links?.monsterSlug, entry.links?.locationId]
      .filter(Boolean)
      .map((x) => norm(String(x)));
    if (lids.includes(norm(q.linkId))) return 95;
  }
  let score = nameHit(q.name ?? "", entry.name, entry.aliases ?? []);
  const tags = (q.tags ?? []).map(norm).filter(Boolean);
  if (tags.length) {
    const et = new Set((entry.tags ?? []).map(norm));
    const hit = tags.filter((t) => et.has(t)).length;
    score += hit * 8;
  }
  return score;
}

/** Best match at or above a threshold (default 40). */
export function bestArtMatch(
  entries: ArtLibraryEntry[],
  q: {
    kind?: ArtLibraryKind;
    name?: string;
    tags?: string[];
    briefHash?: string;
    linkId?: string | null;
    npcId?: string | null;
    monsterSlug?: string | null;
    locationId?: string | null;
    campaignId?: string | null;
  },
  minScore = 40,
): ArtLibraryMatch | null {
  let best: ArtLibraryMatch | null = null;
  for (const entry of entries) {
    const score = scoreArtMatch(entry, q);
    if (score >= minScore && (!best || score > best.score)) best = { entry, score };
  }
  return best;
}

/** Compact catalog rows for DM prompt injection. */
export function toArtCatalogRows(entries: ArtLibraryEntry[]): ArtCatalogRow[] {
  return entries.map((e) => ({
    id: e.id,
    kind: e.kind,
    name: e.name,
    aliases: e.aliases ?? [],
    tags: e.tags ?? [],
    whenToUse: e.whenToUse || e.brief.slice(0, 120),
    url: e.url,
    links: e.links ?? {},
  }));
}

/** Format a compact labeled catalog block for the DM system/context prompt. */
export function formatArtCatalogForDm(rows: ArtCatalogRow[], max = 40): string {
  if (!rows.length) return "";
  const slice = rows.slice(0, max);
  const lines = slice.map((r) => {
    const alias = r.aliases.length ? ` aka ${r.aliases.slice(0, 3).join("/")}` : "";
    const hint = r.whenToUse ? ` — ${r.whenToUse}` : "";
    return `- [${r.kind}] ${r.name}${alias} (id:${r.id})${hint}`;
  });
  return [
    "ART LIBRARY (use search_art / select_art / set_scene with these labels; never invent URLs):",
    ...lines,
  ].join("\n");
}
