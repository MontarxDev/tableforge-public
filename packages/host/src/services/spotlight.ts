/**
 * Spotlight rotation (Phase 3.2): who has had the table's attention this session. Feeds a one-line
 * nudge into the AI DM's prompt each turn (toward the quietest player) and the DM's spotlight meter.
 */
import { computeSpotlight, type SpotlightReport } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { listEvents } from "./event-log.js";
import { listCharactersForCampaign } from "./characters.js";

export function spotlightFor(db: Db, campaignId: string, sessionId: string): SpotlightReport {
  const party = listCharactersForCampaign(db, campaignId).map((c) => ({ characterId: c.id, name: c.name, ownerUserId: c.ownerUserId ?? null }));
  // The recent stretch of play matters most: the last 400 events of the session.
  const events = listEvents(db, sessionId).slice(-400).map((e) => ({ kind: e.kind, payload: e.payload, createdAt: e.createdAt }));
  return computeSpotlight(events, party);
}
