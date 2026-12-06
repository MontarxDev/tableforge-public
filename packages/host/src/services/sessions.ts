import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import { getCampaign } from "./campaigns.js";
import { listEvents } from "./event-log.js";
import { listCharactersForCampaign } from "./characters.js";

export function createSession(db: Db, campaignId: string, sceneSummary = "") {
  const campaign = getCampaign(db, campaignId);
  if (!campaign) throw new Error("Campaign not found");
  const id = randomUUID();
  const now = new Date().toISOString();
  db.insert(sessions)
    .values({
      id,
      campaignId,
      status: "active",
      sceneSummary,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return getSession(db, id)!;
}

export function getSession(db: Db, id: string) {
  const row = db.select().from(sessions).where(eq(sessions.id, id)).get();
  if (!row) return null;
  return {
    id: row.id,
    campaignId: row.campaignId,
    status: row.status,
    sceneSummary: row.sceneSummary,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function touchSession(db: Db, id: string, sceneSummary?: string) {
  const updatedAt = new Date().toISOString();
  const patch: { updatedAt: string; sceneSummary?: string } = { updatedAt };
  if (sceneSummary !== undefined) patch.sceneSummary = sceneSummary;
  db.update(sessions).set(patch).where(eq(sessions.id, id)).run();
}

export function closeSession(db: Db, id: string, summary?: string) {
  const updatedAt = new Date().toISOString();
  db.update(sessions)
    .set({
      status: "closed",
      updatedAt,
      sceneSummary: summary ?? getSession(db, id)?.sceneSummary ?? "",
    })
    .where(eq(sessions.id, id))
    .run();
  return getSession(db, id);
}

/** Newest session for a campaign, or null when the table has not started one. */
export function latestSessionId(db: Db, campaignId: string): string | null {
  const row = db.select().from(sessions).where(eq(sessions.campaignId, campaignId)).orderBy(desc(sessions.createdAt)).get();
  return row?.id ?? null;
}

/**
 * The caller's session when it belongs to this campaign; otherwise the campaign's newest session.
 * A session id from another campaign must not receive this campaign's events.
 */
export function resolveSessionId(db: Db, campaignId: string, sessionId?: string | null): string | null {
  if (sessionId && getSession(db, sessionId)?.campaignId === campaignId) return sessionId;
  return latestSessionId(db, campaignId);
}

export function getSessionBundle(db: Db, id: string) {
  const session = getSession(db, id);
  if (!session) return null;
  const events = listEvents(db, id);
  const characters = listCharactersForCampaign(db, session.campaignId);
  return { session, events, characters };
}
