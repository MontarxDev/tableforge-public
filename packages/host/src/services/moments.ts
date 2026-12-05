import { randomUUID } from "node:crypto";
import type { CinematicMoment } from "@tableforge/shared";
import { publish } from "./realtime.js";

/**
 * Cinematic moments (crit, nat 1, killing blow, hero down, level up, rare loot, boss reveal).
 * Pushed to the campaign over the live SSE stream; the table screen shows every card and a
 * phone shows cards for its own character. Duplicate triggers within a few seconds collapse.
 */
const recentKeys = new Map<string, number>();
const history = new Map<string, CinematicMoment[]>();
const DEDUPE_MS = 4000;

export function emitMoment(campaignId: string, m: Omit<CinematicMoment, "id" | "at">): CinematicMoment | null {
  const now = Date.now();
  const key = `${campaignId}|${m.kind}|${m.line}`;
  const last = recentKeys.get(key);
  if (last && now - last < DEDUPE_MS) return null;
  recentKeys.set(key, now);
  if (recentKeys.size > 500) {
    for (const [k, t] of recentKeys) if (now - t > DEDUPE_MS) recentKeys.delete(k);
  }
  const moment: CinematicMoment = { ...m, id: randomUUID(), at: new Date(now).toISOString() };
  const list = history.get(campaignId) ?? [];
  list.push(moment);
  if (list.length > 20) list.shift();
  history.set(campaignId, list);
  publish(campaignId, { type: "moment", moment });
  for (const sink of sinks) {
    try {
      sink(campaignId, moment);
    } catch {
      /* history is best-effort */
    }
  }
  return moment;
}

/** Persist cards to the session event log (history for reloads and late joiners; never replayed). */
type MomentSink = (campaignId: string, moment: CinematicMoment) => void;
const sinks = new Set<MomentSink>();
export function addMomentSink(fn: MomentSink): () => void {
  sinks.add(fn);
  return () => sinks.delete(fn);
}

export function recentMoments(campaignId: string): CinematicMoment[] {
  return [...(history.get(campaignId) ?? [])];
}
