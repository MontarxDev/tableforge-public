import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  DM_ONLY_NPC,
  PLAYER_MEDIA,
  isSceneMood,
  playerAssignError,
  resolveUpload,
  usesForKind,
  type MediaKind,
  type MediaUse,
  type MediaWho,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";

export class LibraryError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type LibraryAsset = {
  id: string;
  campaignId: string;
  ownerUserId: string;
  name: string;
  mime: string;
  kind: MediaKind;
  use: MediaUse;
  bytes: number;
  tags: string[];
  url: string;
  storedName: string;
  createdAt: string;
  updatedAt: string;
  assignments: LibraryAssignment[];
};

export type LibraryAssignment = {
  id: string;
  assetId: string;
  targetType: "character" | "npc" | "scene" | "mood";
  targetId: string;
  role: string;
  createdAt: string;
};

const EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/flac": ".flac",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/webm": ".weba",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/ogg": ".ogv",
  "application/pdf": ".pdf",
};

const ready = new WeakSet<object>();
function ensure(db: Db) {
  if (ready.has(db.$client)) return;
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      mime TEXT NOT NULL,
      kind TEXT NOT NULL,
      use TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS media_assets_campaign ON media_assets(campaign_id);
    CREATE TABLE IF NOT EXISTS media_assignments (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      campaign_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS media_assign_campaign ON media_assignments(campaign_id);
  `);
  ready.add(db.$client);
}

function safeId(id: string): boolean {
  return /^[A-Za-z0-9-]{1,80}$/.test(id);
}

export function displayNameOf(filename: string): string {
  const base = (filename.split(/[/\\]/).pop() || "file").replace(/[\u0000-\u001f]/g, "").trim();
  return (base || "file").slice(0, 120);
}

function tagsOf(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const out: string[] = [];
  for (const item of list) {
    const t = String(item).trim().toLowerCase().replace(/[^\w\s-]/g, "").slice(0, 32);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 12) break;
  }
  return out;
}

type Row = {
  id: string;
  campaign_id: string;
  owner_user_id: string;
  stored_name: string;
  display_name: string;
  mime: string;
  kind: string;
  use: string;
  bytes: number;
  tags: string;
  created_at: string;
  updated_at: string;
};

function dirFor(root: string, campaignId: string) {
  return path.join(root, "library", campaignId);
}

function fileUrl(campaignId: string, id: string) {
  return `/api/library-file/${campaignId}/${id}`;
}

export function createLibraryStore(db: Db, uploadRoot: string) {
  ensure(db);

  const assignmentsFor = (campaignId: string, assetIds: string[]): Map<string, LibraryAssignment[]> => {
    const map = new Map<string, LibraryAssignment[]>();
    if (!assetIds.length) return map;
    const rows = db.$client.prepare(`SELECT * FROM media_assignments WHERE campaign_id = ?`).all(campaignId) as Array<{
      id: string;
      asset_id: string;
      target_type: string;
      target_id: string;
      role: string;
      created_at: string;
    }>;
    for (const r of rows) {
      if (!assetIds.includes(r.asset_id)) continue;
      const list = map.get(r.asset_id) ?? [];
      list.push({ id: r.id, assetId: r.asset_id, targetType: r.target_type as LibraryAssignment["targetType"], targetId: r.target_id, role: r.role, createdAt: r.created_at });
      map.set(r.asset_id, list);
    }
    return map;
  };

  const toAsset = (row: Row, assignments: LibraryAssignment[]): LibraryAsset => ({
    id: row.id,
    campaignId: row.campaign_id,
    ownerUserId: row.owner_user_id,
    name: row.display_name,
    mime: row.mime,
    kind: row.kind as MediaKind,
    use: row.use as MediaUse,
    bytes: row.bytes,
    tags: JSON.parse(row.tags || "[]"),
    url: fileUrl(row.campaign_id, row.id),
    storedName: row.stored_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    assignments,
  });

  const getRow = (campaignId: string, id: string) =>
    db.$client.prepare(`SELECT * FROM media_assets WHERE id = ? AND campaign_id = ?`).get(id, campaignId) as Row | undefined;

  function get(campaignId: string, id: string): LibraryAsset | null {
    const row = getRow(campaignId, id);
    if (!row) return null;
    const grouped = assignmentsFor(campaignId, [id]);
    return toAsset(row, grouped.get(id) ?? []);
  }

  function writeFile(campaignId: string, id: string, ext: string, bytes: Buffer) {
    const dir = dirFor(uploadRoot, campaignId);
    fs.mkdirSync(dir, { recursive: true });
    const stored = `${id}${ext}`;
    fs.writeFileSync(path.join(dir, stored), bytes);
    return stored;
  }

  return {
    list(campaignId: string, q?: string | null): LibraryAsset[] {
      const query = (q ?? "").trim().toLowerCase();
      const rows = db.$client.prepare(`SELECT * FROM media_assets WHERE campaign_id = ? ORDER BY created_at DESC`).all(campaignId) as Row[];
      const filtered = query
        ? rows.filter((r) => r.display_name.toLowerCase().includes(query) || r.tags.toLowerCase().includes(query) || r.use.includes(query) || r.kind.includes(query))
        : rows;
      const grouped = assignmentsFor(campaignId, filtered.map((r) => r.id));
      return filtered.map((r) => toAsset(r, grouped.get(r.id) ?? []));
    },

    get,

    add(input: { campaignId: string; userId: string; who: MediaWho; filename: string; bytes: Buffer; requestedUse?: string | null }): LibraryAsset {
      if (!safeId(input.campaignId)) throw new LibraryError("Campaign not found", 404);
      const decided = resolveUpload({
        bytes: input.bytes,
        filename: displayNameOf(input.filename),
        who: input.who,
        requestedUse: input.requestedUse,
      });
      if ("error" in decided) throw new LibraryError(decided.error);
      const ext = EXT[decided.mime];
      if (!ext) throw new LibraryError("Tableforge can't store that file.");
      const id = randomUUID();
      const now = new Date().toISOString();
      const stored = writeFile(input.campaignId, id, ext, input.bytes);
      db.$client
        .prepare(
          `INSERT INTO media_assets (id, campaign_id, owner_user_id, stored_name, display_name, mime, kind, use, bytes, tags, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
        )
        .run(id, input.campaignId, input.userId, stored, displayNameOf(input.filename), decided.mime, decided.kind, decided.use, input.bytes.length, now, now);
      return get(input.campaignId, id)!;
    },

    update(campaignId: string, id: string, patch: { name?: string; tags?: unknown; use?: string }, who: MediaWho): LibraryAsset {
      const asset = get(campaignId, id);
      if (!asset) throw new LibraryError("That file is no longer in the library.", 404);
      let use = asset.use;
      if (patch.use != null) {
        const next = patch.use.trim();
        if (who === "player" && next !== "portrait") throw new LibraryError(next === "token" ? DM_ONLY_NPC : PLAYER_MEDIA, 403);
        if (!usesForKind(asset.kind).includes(next as MediaUse)) throw new LibraryError("Pick one of the uses under the file.");
        use = next as MediaUse;
      }
      const name = patch.name != null ? displayNameOf(patch.name) : asset.name;
      if (!name) throw new LibraryError("Give the file a name.");
      const tags = patch.tags != null ? tagsOf(patch.tags) : asset.tags;
      const now = new Date().toISOString();
      db.$client
        .prepare(`UPDATE media_assets SET display_name = ?, tags = ?, use = ?, updated_at = ? WHERE id = ?`)
        .run(name, JSON.stringify(tags), use, now, id);
      return get(campaignId, id)!;
    },

    replace(campaignId: string, id: string, filename: string, bytes: Buffer, who: MediaWho): LibraryAsset {
      const asset = get(campaignId, id);
      if (!asset) throw new LibraryError("That file is no longer in the library.", 404);
      const decided = resolveUpload({ bytes, filename: displayNameOf(filename), who, requestedUse: who === "player" ? "portrait" : asset.use });
      if ("error" in decided) throw new LibraryError(decided.error);
      if (decided.kind !== asset.kind) throw new LibraryError(`Replace it with another ${asset.kind === "image" ? "picture" : asset.kind === "audio" ? "sound" : "file of the same kind"}.`);
      const ext = EXT[decided.mime];
      if (!ext) throw new LibraryError("Tableforge can't store that file.");
      const stored = writeFile(campaignId, id, ext, bytes);
      const old = path.join(dirFor(uploadRoot, campaignId), asset.storedName);
      if (asset.storedName !== stored && fs.existsSync(old)) fs.unlinkSync(old);
      const now = new Date().toISOString();
      db.$client.prepare(`UPDATE media_assets SET stored_name = ?, mime = ?, bytes = ?, updated_at = ? WHERE id = ?`).run(stored, decided.mime, bytes.length, now, id);
      return get(campaignId, id)!;
    },

    remove(campaignId: string, id: string): void {
      const asset = get(campaignId, id);
      if (!asset) throw new LibraryError("That file is no longer in the library.", 404);
      db.$client.prepare(`DELETE FROM media_assignments WHERE asset_id = ?`).run(id);
      db.$client.prepare(`DELETE FROM media_assets WHERE id = ?`).run(id);
      const full = path.join(dirFor(uploadRoot, campaignId), asset.storedName);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    },

    assign(campaignId: string, id: string, input: { targetType: string; targetId: string; role?: string | null }, who: MediaWho): { asset: LibraryAsset; assignment: LibraryAssignment } {
      const asset = get(campaignId, id);
      if (!asset) throw new LibraryError("That file is no longer in the library.", 404);
      const targetType = input.targetType;
      if (targetType !== "character" && targetType !== "npc" && targetType !== "scene" && targetType !== "mood") {
        throw new LibraryError("Assign it to a character, an NPC, the scene, or a mood.");
      }
      const role = (input.role || asset.use).trim();
      if (who === "player") {
        const err = playerAssignError(targetType, role);
        if (err) throw new LibraryError(err, 403);
      }
      if (!usesForKind(asset.kind).includes(role as MediaUse) && !(asset.kind === "image" && (role === "portrait" || role === "token" || role === "map" || role === "scene" || role === "handout"))) {
        throw new LibraryError("That use doesn't fit this file.");
      }
      if (targetType === "mood" && !isSceneMood(input.targetId)) throw new LibraryError("Pick a mood such as tavern, forest, dungeon, or boss.");
      const targetId = String(input.targetId || "").slice(0, 80);
      if (!targetId) throw new LibraryError("Choose where this file goes.");
      const now = new Date().toISOString();
      db.$client.prepare(`DELETE FROM media_assignments WHERE campaign_id = ? AND target_type = ? AND target_id = ? AND role = ?`).run(campaignId, targetType, targetId, role);
      const assignmentId = randomUUID();
      db.$client
        .prepare(`INSERT INTO media_assignments (id, asset_id, campaign_id, target_type, target_id, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(assignmentId, id, campaignId, targetType, targetId, role, now);
      if (usesForKind(asset.kind).includes(role as MediaUse)) {
        db.$client.prepare(`UPDATE media_assets SET use = ?, updated_at = ? WHERE id = ?`).run(role, now, id);
      }
      const fresh = get(campaignId, id)!;
      const assignment = fresh.assignments.find((a) => a.id === assignmentId)!;
      return { asset: fresh, assignment };
    },

    unassign(assignmentId: string) {
      db.$client.prepare(`DELETE FROM media_assignments WHERE id = ?`).run(assignmentId);
    },

    moods(campaignId: string): Record<string, { music?: string; ambience?: string; sfx?: string }> {
      const rows = db.$client
        .prepare(
          `SELECT a.id AS asset_id, s.target_id, s.role FROM media_assignments s JOIN media_assets a ON a.id = s.asset_id WHERE s.campaign_id = ? AND s.target_type = 'mood'`,
        )
        .all(campaignId) as Array<{ asset_id: string; target_id: string; role: string }>;
      const out: Record<string, { music?: string; ambience?: string; sfx?: string }> = {};
      for (const r of rows) {
        if (!isSceneMood(r.target_id)) continue;
        const slot = out[r.target_id] ?? {};
        const url = fileUrl(campaignId, r.asset_id);
        if (r.role === "music") slot.music = url;
        else if (r.role === "ambiance") slot.ambience = url;
        else if (r.role === "sfx") slot.sfx = url;
        out[r.target_id] = slot;
      }
      return out;
    },

    readFile(campaignId: string, id: string): { path: string; mime: string; name: string } | null {
      if (!safeId(campaignId) || !safeId(id)) return null;
      const asset = get(campaignId, id);
      if (!asset) return null;
      const full = path.resolve(dirFor(uploadRoot, campaignId), asset.storedName);
      const root = path.resolve(dirFor(uploadRoot, campaignId)) + path.sep;
      if (!full.startsWith(root) || !fs.existsSync(full)) return null;
      return { path: full, mime: asset.mime, name: asset.name };
    },

    bytes(campaignId: string, id: string): Buffer | null {
      const f = this.readFile(campaignId, id);
      return f ? fs.readFileSync(f.path) : null;
    },
  };
}

export type LibraryStore = ReturnType<typeof createLibraryStore>;
