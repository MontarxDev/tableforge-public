import { randomUUID } from "node:crypto";
import { asc, eq, max } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { eventLog } from "../db/schema.js";
import { publishEvent } from "./realtime.js";

/** Server-side observers of every appended event (per database), e.g. the canon ledger. */
type EventObserver = (event: { id: string; sessionId: string; seq: number; kind: string; payload: any; createdAt: string }) => void;
const observers = new WeakMap<object, Set<EventObserver>>();
export function observeEvents(db: Db, fn: EventObserver): () => void {
  let set = observers.get(db);
  if (!set) observers.set(db, (set = new Set()));
  set.add(fn);
  return () => set!.delete(fn);
}

export function nextSeq(db: Db, sessionId: string): number {
  const row = db
    .select({ m: max(eventLog.seq) })
    .from(eventLog)
    .where(eq(eventLog.sessionId, sessionId))
    .get();
  return (row?.m ?? 0) + 1;
}

export function appendEvent(
  db: Db,
  sessionId: string,
  kind: string,
  payload: unknown,
) {
  const id = randomUUID();
  const seq = nextSeq(db, sessionId);
  const createdAt = new Date().toISOString();
  db.insert(eventLog)
    .values({
      id,
      sessionId,
      seq,
      kind,
      payloadJson: JSON.stringify(payload),
      createdAt,
    })
    .run();
  const event = { id, sessionId, seq, kind, payload, createdAt };
  publishEvent(db, event);
  for (const fn of observers.get(db) ?? []) {
    try {
      fn(event);
    } catch {
      /* observers never break the log */
    }
  }
  return event;
}

export function listEvents(db: Db, sessionId: string) {
  return db
    .select()
    .from(eventLog)
    .where(eq(eventLog.sessionId, sessionId))
    .orderBy(asc(eventLog.seq))
    .all()
    .map((e) => ({
      id: e.id,
      sessionId: e.sessionId,
      seq: e.seq,
      kind: e.kind,
      payload: JSON.parse(e.payloadJson),
      createdAt: e.createdAt,
    }));
}

/** Security audit trail for the human DM: every screened attack, denied tool call and scrubbed reply in a campaign. */
export function listSecurityAudit(db: Db, campaignId: string, limit = 200) {
  const rows = db.$client
    .prepare(`SELECT e.session_id AS sessionId, e.seq, e.payload_json AS payload, e.created_at AS createdAt FROM event_log e JOIN sessions s ON s.id = e.session_id WHERE s.campaign_id = ? AND e.kind = 'security_audit' ORDER BY e.created_at DESC, e.seq DESC LIMIT ?`)
    .all(campaignId, limit) as any[];
  return rows.map((r) => ({ sessionId: r.sessionId, seq: r.seq, createdAt: r.createdAt, ...JSON.parse(r.payload) }));
}
