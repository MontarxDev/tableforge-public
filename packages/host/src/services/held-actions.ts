/**
 * Held actions (Phase 2.2, persisted in Phase 3): a player's action that arrived while someone
 * else's roll was pending waits here, in order, and plays once every pending ruling is resolved.
 * Stored in SQLite so a host restart doesn't drop the queue (the pending rulings are persisted too).
 */
import { randomUUID } from "node:crypto";
import type { Db } from "../db/client.js";

export type HeldAction = { id: string; campaignId: string; sessionId: string; userId: string; message: string; createdAt: string };

const ready = new WeakSet<object>();
function ensure(db: Db) {
  if (ready.has(db)) return;
  db.$client.exec(`CREATE TABLE IF NOT EXISTS held_actions (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS held_actions_campaign ON held_actions(campaign_id, created_at);`);
  ready.add(db);
}

const row = (r: any): HeldAction => ({ id: r.id, campaignId: r.campaign_id, sessionId: r.session_id, userId: r.user_id, message: r.message, createdAt: r.created_at });

/** Queue an action; returns its position (1-based). */
export function pushHeld(db: Db, a: { campaignId: string; sessionId: string; userId: string; message: string }): number {
  ensure(db);
  // Monotonic timestamps keep FIFO order even within the same millisecond.
  const last = db.$client.prepare(`SELECT MAX(created_at) AS m FROM held_actions WHERE campaign_id = ?`).get(a.campaignId) as { m: string | null };
  let at = new Date().toISOString();
  if (last?.m && at <= last.m) at = new Date(Date.parse(last.m) + 1).toISOString();
  db.$client.prepare(`INSERT INTO held_actions (id, campaign_id, session_id, user_id, message, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(randomUUID(), a.campaignId, a.sessionId, a.userId, a.message.slice(0, 4000), at);
  return countHeld(db, a.campaignId);
}

export function listHeld(db: Db, campaignId: string): HeldAction[] {
  ensure(db);
  return (db.$client.prepare(`SELECT * FROM held_actions WHERE campaign_id = ? ORDER BY created_at, rowid`).all(campaignId) as any[]).map(row);
}

export function countHeld(db: Db, campaignId: string): number {
  ensure(db);
  return (db.$client.prepare(`SELECT COUNT(*) AS n FROM held_actions WHERE campaign_id = ?`).get(campaignId) as { n: number }).n;
}

/**
 * A newer player line replaced the queue. Drop every held action except the latest so the DM
 * answers that one and does not reply to the stale ones again. Returns the dropped lines.
 */
export function dropHeldExceptLatest(db: Db, campaignId: string): HeldAction[] {
  ensure(db);
  const all = listHeld(db, campaignId);
  if (all.length <= 1) return [];
  const stale = all.slice(0, -1);
  db.$client.prepare(`DELETE FROM held_actions WHERE id IN (${stale.map(() => "?").join(",")})`).run(...stale.map((a) => a.id));
  return stale;
}

/** Take the oldest held action off the queue. */
export function shiftHeld(db: Db, campaignId: string): HeldAction | null {
  ensure(db);
  const r = db.$client.prepare(`SELECT * FROM held_actions WHERE campaign_id = ? ORDER BY created_at, rowid LIMIT 1`).get(campaignId) as any;
  if (!r) return null;
  db.$client.prepare(`DELETE FROM held_actions WHERE id = ?`).run(r.id);
  return row(r);
}

/** Campaigns with something waiting (drained on boot). */
export function campaignsWithHeld(db: Db): string[] {
  ensure(db);
  return (db.$client.prepare(`SELECT DISTINCT campaign_id FROM held_actions`).all() as any[]).map((r) => r.campaign_id);
}
