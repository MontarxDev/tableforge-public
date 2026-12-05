/**
 * Shared local art library — Locations / NPCs / Monsters / Items / Other.
 * Search before cloud generation; generated + uploaded art both land here.
 * Rich labels (name, aliases, whenToUse, links) so the local LLM can pick correctly.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  bestArtMatch,
  formatArtCatalogForDm,
  toArtCatalogRows,
  type ArtLibraryEntry,
  type ArtLibraryKind,
  type ArtLibraryLinks,
  type ArtLibraryMatch,
  type ArtLibrarySource,
  type ArtCatalogRow,
} from "@tableforge/shared";
import type { ImageGenClient } from "./image-gen.js";

export type ArtLibrary = ReturnType<typeof createArtLibrary>;

type IndexFile = { version: 2; entries: ArtLibraryEntry[] };

function briefHashOf(brief: string): string {
  return createHash("sha256").update(String(brief ?? "").trim().toLowerCase().replace(/\s+/g, " ")).digest("hex").slice(0, 16);
}

function ensureDir(d: string) {
  fs.mkdirSync(d, { recursive: true });
}

function clean(s: string | null | undefined, max: number) {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function normalizeLinks(links?: ArtLibraryLinks | null, linkId?: string | null): ArtLibraryLinks {
  const out: ArtLibraryLinks = {
    npcId: links?.npcId ?? null,
    monsterSlug: links?.monsterSlug ?? null,
    locationId: links?.locationId ?? null,
    campaignId: links?.campaignId ?? null,
  };
  // Migrate legacy linkId into the most likely slot.
  if (linkId && !out.npcId && !out.monsterSlug && !out.locationId) {
    out.npcId = linkId;
  }
  return out;
}

async function toWebp(buf: Buffer, size: { w: number; h: number }): Promise<{ data: Buffer; ext: string }> {
  try {
    const mod = "sharp";
    const sharp = (await import(mod)).default as any;
    const data: Buffer = await sharp(buf).rotate().resize(size.w, size.h, { fit: "cover", position: "centre" }).webp({ quality: 82 }).toBuffer();
    return { data, ext: "webp" };
  } catch {
    const ext = buf[0] === 0x89 && buf[1] === 0x50 ? "png" : buf.slice(8, 12).toString() === "WEBP" ? "webp" : "jpg";
    return { data: buf, ext };
  }
}

function migrateEntry(raw: any): ArtLibraryEntry {
  const links = normalizeLinks(raw.links, raw.linkId);
  return {
    id: String(raw.id),
    kind: (["location", "npc", "monster", "item", "map", "token", "handout", "other"].includes(raw.kind) ? raw.kind : "other") as ArtLibraryKind,
    name: clean(raw.name, 80) || "Untitled",
    aliases: Array.isArray(raw.aliases) ? raw.aliases.map((a: string) => clean(a, 60)).filter(Boolean).slice(0, 12) : [],
    tags: Array.isArray(raw.tags) ? raw.tags.map((t: string) => clean(t, 32)).filter(Boolean).slice(0, 16) : [],
    brief: clean(raw.brief, 400),
    briefHash: String(raw.briefHash || briefHashOf(raw.brief ?? "")),
    whenToUse: clean(raw.whenToUse || raw.brief, 160),
    source: (["generated", "upload", "srd-default"].includes(raw.source) ? raw.source : "upload") as ArtLibrarySource,
    url: String(raw.url ?? ""),
    links,
    linkId: raw.linkId ?? links.npcId ?? links.monsterSlug ?? links.locationId ?? null,
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    updatedAt: String(raw.updatedAt ?? new Date().toISOString()),
  };
}

export function createArtLibrary(opts: {
  rootDir: string;
  getImageGen: () => ImageGenClient | null;
  /** Optional: called after a successful cloud generation. */
  onGenerated?: () => void;
}) {
  const root = opts.rootDir;
  const indexPath = path.join(root, "index.json");
  ensureDir(root);

  let cache: IndexFile | null = null;

  function load(): IndexFile {
    if (cache) return cache;
    try {
      if (fs.existsSync(indexPath)) {
        const raw = JSON.parse(fs.readFileSync(indexPath, "utf8"));
        const entries = Array.isArray(raw.entries) ? raw.entries.map(migrateEntry) : [];
        cache = { version: 2, entries };
        return cache;
      }
    } catch { /* empty */ }
    cache = { version: 2, entries: [] };
    return cache;
  }

  function save(idx: IndexFile) {
    ensureDir(root);
    const tmp = indexPath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ version: 2, entries: idx.entries }, null, 2));
    fs.renameSync(tmp, indexPath);
    cache = idx;
  }

  function list(kind?: ArtLibraryKind, campaignId?: string | null): ArtLibraryEntry[] {
    let all = load().entries;
    if (kind) all = all.filter((e) => e.kind === kind);
    if (campaignId) {
      // Shared (no campaign) + this campaign.
      all = all.filter((e) => !e.links?.campaignId || e.links.campaignId === campaignId);
    }
    return all.slice();
  }

  function get(id: string): ArtLibraryEntry | null {
    return load().entries.find((e) => e.id === id) ?? null;
  }

  function search(q: {
    kind?: ArtLibraryKind;
    name?: string;
    tags?: string[];
    briefHash?: string;
    linkId?: string | null;
    npcId?: string | null;
    monsterSlug?: string | null;
    locationId?: string | null;
    campaignId?: string | null;
    minScore?: number;
  }): ArtLibraryMatch | null {
    return bestArtMatch(load().entries, q, q.minScore ?? 40);
  }

  function searchAll(q: {
    kind?: ArtLibraryKind;
    name?: string;
    tags?: string[];
    campaignId?: string | null;
    limit?: number;
  }): ArtLibraryMatch[] {
    const min = 20;
    const hits: ArtLibraryMatch[] = [];
    for (const entry of load().entries) {
      const score = bestArtMatch([entry], q, min)?.score ?? 0;
      if (score >= min) hits.push({ entry, score });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, q.limit ?? 10);
  }

  function filePathFor(id: string, ext: string): string {
    return path.join(root, `${id}.${ext}`);
  }

  function upsertEntry(partial: {
    id: string;
    kind: ArtLibraryKind;
    name: string;
    aliases?: string[];
    tags?: string[];
    brief?: string;
    briefHash?: string;
    whenToUse?: string;
    source: ArtLibrarySource;
    links?: ArtLibraryLinks | null;
    linkId?: string | null;
    ext: string;
  }) {
    const idx = load();
    const now = new Date().toISOString();
    const existing = idx.entries.find((e) => e.id === partial.id);
    const url = `/api/art-library/${partial.id}.${partial.ext}`;
    const links = normalizeLinks(partial.links, partial.linkId);
    const entry: ArtLibraryEntry = {
      id: partial.id,
      kind: partial.kind,
      name: clean(partial.name, 80) || "Untitled",
      aliases: (partial.aliases ?? existing?.aliases ?? []).map((a) => clean(a, 60)).filter(Boolean).slice(0, 12),
      tags: (partial.tags ?? existing?.tags ?? []).map((t) => clean(t, 32)).filter(Boolean).slice(0, 16),
      brief: clean(partial.brief ?? existing?.brief, 400),
      briefHash: partial.briefHash || briefHashOf(partial.brief ?? existing?.brief ?? ""),
      whenToUse: clean(partial.whenToUse ?? existing?.whenToUse ?? partial.brief ?? existing?.brief, 160),
      source: partial.source,
      url,
      links,
      linkId: partial.linkId ?? links.npcId ?? links.monsterSlug ?? links.locationId ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (existing) {
      Object.assign(existing, entry);
    } else {
      idx.entries.push(entry);
    }
    save(idx);
    return entry;
  }

  async function addGenerated(input: {
    kind: ArtLibraryKind;
    name: string;
    aliases?: string[];
    tags?: string[];
    brief: string;
    whenToUse?: string;
    links?: ArtLibraryLinks | null;
    linkId?: string | null;
    aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3" | "3:4" | "3:2" | "2:3";
  }): Promise<ArtLibraryEntry | null> {
    const hit = search({
      kind: input.kind,
      name: input.name,
      tags: input.tags,
      briefHash: briefHashOf(input.brief),
      linkId: input.linkId,
      npcId: input.links?.npcId,
      monsterSlug: input.links?.monsterSlug,
      locationId: input.links?.locationId,
      campaignId: input.links?.campaignId,
      minScore: 70,
    });
    if (hit) return hit.entry;

    const client = opts.getImageGen();
    if (!client) return null;

    const ratio =
      input.aspectRatio ??
      (input.kind === "npc" ? "3:4" : input.kind === "monster" ? "1:1" : input.kind === "item" ? "1:1" : "16:9");
    const size = ratio === "3:4" ? { w: 768, h: 1024 } : ratio === "1:1" ? { w: 1024, h: 1024 } : { w: 1920, h: 1080 };
    const raw = await client.generate(input.brief, { aspectRatio: ratio, resolution: "1k" });
    const { data, ext } = await toWebp(raw, size);
    const id = randomUUID();
    fs.writeFileSync(filePathFor(id, ext), data);
    opts.onGenerated?.();
    return upsertEntry({
      id,
      kind: input.kind,
      name: input.name,
      aliases: input.aliases,
      tags: input.tags,
      brief: input.brief,
      briefHash: briefHashOf(input.brief),
      whenToUse: input.whenToUse,
      source: "generated",
      links: input.links,
      linkId: input.linkId,
      ext,
    });
  }

  async function addUpload(input: {
    kind: ArtLibraryKind;
    name: string;
    aliases?: string[];
    tags?: string[];
    brief?: string;
    whenToUse?: string;
    links?: ArtLibraryLinks | null;
    linkId?: string | null;
    buffer: Buffer;
    replaceId?: string;
    source?: ArtLibrarySource;
  }): Promise<ArtLibraryEntry> {
    const size =
      input.kind === "npc" ? { w: 768, h: 1024 } : input.kind === "monster" || input.kind === "item" ? { w: 1024, h: 1024 } : { w: 1920, h: 1080 };
    const { data, ext } = await toWebp(input.buffer, size);
    const id = input.replaceId && get(input.replaceId) ? input.replaceId : randomUUID();
    if (input.replaceId) {
      const old = get(input.replaceId);
      if (old) {
        const m = old.url.match(/\.([a-z0-9]+)$/i);
        if (m) {
          try { fs.unlinkSync(filePathFor(id, m[1]!)); } catch { /* ignore */ }
        }
      }
    }
    fs.writeFileSync(filePathFor(id, ext), data);
    return upsertEntry({
      id,
      kind: input.kind,
      name: input.name,
      aliases: input.aliases,
      tags: input.tags,
      brief: input.brief,
      whenToUse: input.whenToUse,
      source: input.source ?? "upload",
      links: input.links,
      linkId: input.linkId,
      ext,
    });
  }

  function updateMeta(id: string, patch: {
    name?: string;
    aliases?: string[];
    tags?: string[];
    brief?: string;
    whenToUse?: string;
    links?: ArtLibraryLinks | null;
    kind?: ArtLibraryKind;
  }): ArtLibraryEntry | null {
    const idx = load();
    const e = idx.entries.find((x) => x.id === id);
    if (!e) return null;
    if (typeof patch.name === "string") e.name = clean(patch.name, 80) || e.name;
    if (patch.aliases) e.aliases = patch.aliases.map((a) => clean(a, 60)).filter(Boolean).slice(0, 12);
    if (patch.tags) e.tags = patch.tags.map((t) => clean(t, 32)).filter(Boolean).slice(0, 16);
    if (typeof patch.brief === "string") {
      e.brief = clean(patch.brief, 400);
      e.briefHash = briefHashOf(e.brief);
    }
    if (typeof patch.whenToUse === "string") e.whenToUse = clean(patch.whenToUse, 160);
    if (patch.links) e.links = normalizeLinks(patch.links, e.linkId);
    if (patch.kind) e.kind = patch.kind;
    e.updatedAt = new Date().toISOString();
    save(idx);
    return e;
  }

  function remove(id: string): boolean {
    const idx = load();
    const i = idx.entries.findIndex((e) => e.id === id);
    if (i < 0) return false;
    const e = idx.entries[i]!;
    const m = e.url.match(/\.([a-z0-9]+)$/i);
    if (m) {
      try { fs.unlinkSync(filePathFor(id, m[1]!)); } catch { /* ignore */ }
    }
    idx.entries.splice(i, 1);
    save(idx);
    return true;
  }

  function resolveFile(idWithExt: string): { path: string; mime: string } | null {
    const m = idWithExt.match(/^([0-9a-f-]{36})\.(webp|png|jpe?g|gif)$/i);
    if (!m) return null;
    const fp = filePathFor(m[1]!, m[2]!.toLowerCase());
    if (!fs.existsSync(fp)) return null;
    const ext = m[2]!.toLowerCase();
    const mime =
      ext === "webp" ? "image/webp" :
      ext === "png" ? "image/png" :
      ext === "gif" ? "image/gif" : "image/jpeg";
    return { path: fp, mime };
  }

  /**
   * Compact labeled catalog for DM context.
   * Only pass entries that are safe (revealedIds) — never unrevealed future plan art.
   */
  function catalogForDm(opts2: {
    campaignId?: string | null;
    revealedIds?: Set<string> | string[];
    /** When true and no revealedIds given, include shared + campaign entries (DM browsing). */
    allVisible?: boolean;
    max?: number;
  }): { rows: ArtCatalogRow[]; text: string } {
    let entries = list(undefined, opts2.campaignId);
    if (!opts2.allVisible) {
      const allowed = opts2.revealedIds instanceof Set ? opts2.revealedIds : new Set(opts2.revealedIds ?? []);
      entries = entries.filter((e) => allowed.has(e.id));
    }
    const rows = toArtCatalogRows(entries).slice(0, opts2.max ?? 40);
    return { rows, text: formatArtCatalogForDm(rows, opts2.max ?? 40) };
  }

  return {
    list,
    get,
    search,
    searchAll,
    addGenerated,
    addUpload,
    updateMeta,
    remove,
    resolveFile,
    catalogForDm,
    briefHashOf,
  };
}
