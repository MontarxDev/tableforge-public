import { randomUUID } from "node:crypto";
import type { Db } from "../../db/client.js";
import { registerLoggedTable, onAiRevert } from "../../services/ai-log.js";

/**
 * Long-session memory M3: world-state store. One SQLite table for everything the DM can recall:
 *   kind turn    — a remembered player/DM line (remember filter kept it)
 *   kind fact    — entity · attribute = value, with validity (valid_from / invalidated_at / superseded_by)
 *   kind summary — scene summaries and the rolling session synopsis
 * plus quest clocks. Visibility: "table" | "dm" | "player:<userId>" (whispers, private discoveries).
 * The canon ledger stays the source of truth; facts here never override it.
 */
export type Visibility = "table" | "dm" | `player:${string}`;
export type MemoryItemKind = "turn" | "fact" | "summary" | "synopsis";
export type MemoryItem = {
  id: string;
  campaignId: string;
  sessionId: string | null;
  kind: MemoryItemKind;
  entity: string | null;
  attribute: string | null;
  text: string;
  tag: string | null;
  importance: number;
  visibility: Visibility;
  speaker: string | null;
  turn: number;
  validFrom: number;
  invalidatedAt: number | null;
  supersededBy: string | null;
  embedding: number[] | null;
  createdAt: string;
};

const ready = new WeakSet<object>();
export function ensureMemory(db: Db) {
  if (ready.has(db)) return;
  db.$client.exec(`CREATE TABLE IF NOT EXISTS memory_items (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, session_id TEXT, kind TEXT NOT NULL,
    entity TEXT, attribute TEXT, text TEXT NOT NULL, tag TEXT, importance REAL NOT NULL DEFAULT 0.3,
    visibility TEXT NOT NULL DEFAULT 'table', speaker TEXT, turn INTEGER NOT NULL DEFAULT 0,
    valid_from INTEGER NOT NULL DEFAULT 0, invalidated_at INTEGER, superseded_by TEXT,
    embedding_json TEXT, created_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS memory_items_campaign ON memory_items(campaign_id, kind);
  CREATE INDEX IF NOT EXISTS memory_items_entity ON memory_items(campaign_id, entity, attribute);
  CREATE TABLE IF NOT EXISTS memory_clocks (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, name TEXT NOT NULL, segments INTEGER NOT NULL,
    filled INTEGER NOT NULL DEFAULT 0, visibility TEXT NOT NULL DEFAULT 'table', quest TEXT,
    status TEXT NOT NULL DEFAULT 'active', updated_turn INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS memory_clocks_name ON memory_clocks(campaign_id, name);
  CREATE TABLE IF NOT EXISTS memory_ai_turns (entry_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, turn INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS memory_meta (campaign_id TEXT PRIMARY KEY, turn INTEGER NOT NULL DEFAULT 0, since_summary INTEGER NOT NULL DEFAULT 0);`);
  try {
    db.$client.exec(`ALTER TABLE memory_items ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* already there */
  }
  ready.add(db);
}
// memory_items is not snapshotted per AI turn (embeddings make it heavy); undo reverts the ledger, which wins anyway.
registerLoggedTable("memory_clocks");

const toItem = (r: any): MemoryItem => ({
  id: r.id, campaignId: r.campaign_id, sessionId: r.session_id, kind: r.kind, entity: r.entity, attribute: r.attribute, text: r.text,
  tag: r.tag, importance: r.importance, visibility: r.visibility, speaker: r.speaker, turn: r.turn, validFrom: r.valid_from,
  invalidatedAt: r.invalidated_at, supersededBy: r.superseded_by, embedding: r.embedding_json ? JSON.parse(r.embedding_json) : null, createdAt: r.created_at,
});

export function currentTurn(db: Db, campaignId: string): number {
  ensureMemory(db);
  const r = db.$client.prepare(`SELECT turn FROM memory_meta WHERE campaign_id = ?`).get(campaignId) as { turn: number } | undefined;
  return r?.turn ?? 0;
}
export function bumpTurn(db: Db, campaignId: string): { turn: number; sinceSummary: number } {
  ensureMemory(db);
  db.$client.prepare(`INSERT INTO memory_meta (campaign_id, turn, since_summary) VALUES (?, 1, 1) ON CONFLICT(campaign_id) DO UPDATE SET turn = turn + 1, since_summary = since_summary + 1`).run(campaignId);
  const r = db.$client.prepare(`SELECT turn, since_summary FROM memory_meta WHERE campaign_id = ?`).get(campaignId) as any;
  return { turn: r.turn, sinceSummary: r.since_summary };
}
export function resetSinceSummary(db: Db, campaignId: string) {
  ensureMemory(db);
  db.$client.prepare(`UPDATE memory_meta SET since_summary = 0 WHERE campaign_id = ?`).run(campaignId);
}

export function addItem(db: Db, it: Partial<MemoryItem> & Pick<MemoryItem, "campaignId" | "kind" | "text">): MemoryItem {
  ensureMemory(db);
  const turn = it.turn ?? currentTurn(db, it.campaignId);
  const row: MemoryItem = {
    id: it.id ?? randomUUID(), campaignId: it.campaignId, sessionId: it.sessionId ?? null, kind: it.kind, entity: it.entity ?? null, attribute: it.attribute ?? null,
    text: it.text, tag: it.tag ?? null, importance: it.importance ?? 0.3, visibility: it.visibility ?? "table", speaker: it.speaker ?? null, turn,
    validFrom: it.validFrom ?? turn, invalidatedAt: it.invalidatedAt ?? null, supersededBy: it.supersededBy ?? null, embedding: it.embedding ?? null, createdAt: it.createdAt ?? new Date().toISOString(),
  };
  db.$client.prepare(`INSERT INTO memory_items (id, campaign_id, session_id, kind, entity, attribute, text, tag, importance, visibility, speaker, turn, valid_from, invalidated_at, superseded_by, embedding_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(row.id, row.campaignId, row.sessionId, row.kind, row.entity, row.attribute, row.text, row.tag, row.importance, row.visibility, row.speaker, row.turn, row.validFrom, row.invalidatedAt, row.supersededBy, row.embedding ? JSON.stringify(row.embedding) : null, row.createdAt);
  return row;
}

export function listItems(db: Db, campaignId: string, opts: { kinds?: MemoryItemKind[]; includeInvalid?: boolean } = {}): MemoryItem[] {
  ensureMemory(db);
  const rows = db.$client.prepare(`SELECT * FROM memory_items WHERE campaign_id = ? AND deleted = 0 ORDER BY turn, rowid`).all(campaignId) as any[];
  return rows.map(toItem).filter((r) => (!opts.kinds || opts.kinds.includes(r.kind)) && (opts.includeInvalid || r.invalidatedAt == null));
}

export function invalidateItem(db: Db, id: string, atTurn: number, supersededBy: string | null) {
  ensureMemory(db);
  db.$client.prepare(`UPDATE memory_items SET invalidated_at = ?, superseded_by = ? WHERE id = ?`).run(atTurn, supersededBy, id);
}
export function setEmbedding(db: Db, id: string, v: number[]) {
  ensureMemory(db);
  db.$client.prepare(`UPDATE memory_items SET embedding_json = ? WHERE id = ?`).run(JSON.stringify(v), id);
}

/** Privacy: what may enter the DM prompt on a turn spoken by `viewerUserId` (null = table/cue turn). */
export function visibleOnTurn(v: Visibility, viewerUserId: string | null): boolean {
  if (v === "table" || v === "dm") return true;
  return viewerUserId != null && v === `player:${viewerUserId}`;
}

// ---- quest clocks (Blades-style progress) ----
export type Clock = { id: string; campaignId: string; name: string; segments: number; filled: number; visibility: Visibility; quest: string | null; status: string; updatedTurn: number };
const toClock = (r: any): Clock => ({ id: r.id, campaignId: r.campaign_id, name: r.name, segments: r.segments, filled: r.filled, visibility: r.visibility, quest: r.quest, status: r.status, updatedTurn: r.updated_turn });

export function upsertClock(db: Db, campaignId: string, c: { name: string; segments?: number; tick?: number; set?: number; visibility?: Visibility; quest?: string | null; status?: string }): Clock {
  ensureMemory(db);
  const turn = currentTurn(db, campaignId);
  const old = db.$client.prepare(`SELECT * FROM memory_clocks WHERE campaign_id = ? AND name = ?`).get(campaignId, c.name) as any;
  if (!old) {
    const segs = Math.max(2, Math.min(12, c.segments ?? 6));
    const filled = Math.max(0, Math.min(segs, c.set ?? c.tick ?? 0));
    db.$client.prepare(`INSERT INTO memory_clocks (id, campaign_id, name, segments, filled, visibility, quest, status, updated_turn, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(randomUUID(), campaignId, c.name, segs, filled, c.visibility ?? "table", c.quest ?? null, filled >= segs ? "full" : c.status ?? "active", turn, new Date().toISOString());
  } else {
    const segs = c.segments ?? old.segments;
    const filled = Math.max(0, Math.min(segs, c.set ?? old.filled + (c.tick ?? 0)));
    const status = c.status ?? (filled >= segs ? "full" : old.status === "full" ? "active" : old.status);
    db.$client.prepare(`UPDATE memory_clocks SET segments = ?, filled = ?, status = ?, visibility = ?, quest = ?, updated_turn = ? WHERE id = ?`)
      .run(segs, filled, status, c.visibility ?? old.visibility, c.quest ?? old.quest, turn, old.id);
  }
  return toClock(db.$client.prepare(`SELECT * FROM memory_clocks WHERE campaign_id = ? AND name = ?`).get(campaignId, c.name));
}
export function listClocks(db: Db, campaignId: string, viewerUserId: string | null = null, includeDone = false): Clock[] {
  ensureMemory(db);
  return (db.$client.prepare(`SELECT * FROM memory_clocks WHERE campaign_id = ? ORDER BY created_at`).all(campaignId) as any[])
    .map(toClock)
    .filter((c) => (includeDone || c.status === "active" || c.status === "full") && visibleOnTurn(c.visibility, viewerUserId));
}
export function clockLine(c: Clock): string {
  return `- ${c.name}: [${"■".repeat(c.filled)}${"□".repeat(c.segments - c.filled)}] ${c.filled}/${c.segments}${c.status === "full" ? " — FULL: the consequence lands now" : ""}${c.quest ? ` (quest: ${c.quest})` : ""}`;
}

// ---- AI-turn undo (no snapshots): soft-delete what a turn wrote, restore what it replaced ----
export function linkAiTurn(db: Db, campaignId: string, entryId: string, turn: number) {
  ensureMemory(db);
  db.$client.prepare(`INSERT OR REPLACE INTO memory_ai_turns (entry_id, campaign_id, turn) VALUES (?, ?, ?)`).run(entryId, campaignId, turn);
}
export function revertMemoryTurn(db: Db, campaignId: string, turn: number): { deleted: number; restored: number } {
  ensureMemory(db);
  const ids = (db.$client.prepare(`SELECT id FROM memory_items WHERE campaign_id = ? AND turn = ? AND deleted = 0 AND kind IN ('turn','fact')`).all(campaignId, turn) as { id: string }[]).map((r) => r.id);
  if (!ids.length) return { deleted: 0, restored: 0 };
  const ph = ids.map(() => "?").join(",");
  const tx = db.$client.transaction(() => {
    db.$client.prepare(`UPDATE memory_items SET deleted = 1 WHERE id IN (${ph})`).run(...ids);
    return db.$client.prepare(`UPDATE memory_items SET invalidated_at = NULL, superseded_by = NULL WHERE campaign_id = ? AND superseded_by IN (${ph})`).run(campaignId, ...ids).changes;
  });
  return { deleted: ids.length, restored: tx() as number };
}
export function revertMemoryForEntry(db: Db, campaignId: string, entryId: string) {
  ensureMemory(db);
  const r = db.$client.prepare(`SELECT turn FROM memory_ai_turns WHERE entry_id = ? AND campaign_id = ?`).get(entryId, campaignId) as { turn: number } | undefined;
  return r ? revertMemoryTurn(db, campaignId, r.turn) : { deleted: 0, restored: 0 };
}
onAiRevert((db, campaignId, entryId) => void revertMemoryForEntry(db, campaignId, entryId));
