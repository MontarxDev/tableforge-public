import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import { eventForViewer, publicCombat, publicCue, simultaneousForViewer, type CinematicMoment, type LookaheadPlan, type PlayCue, type SceneArt, type SessionRecap, type SimultaneousState, type CombatFx } from "@tableforge/shared";

/**
 * In-process realtime bus (one host process serves a table). Every session event
 * appended to the log and every character sheet change is fanned out to the
 * campaign's subscribers (phones, table screen, DM) over SSE.
 */
export type RealtimeMessage =
  | { type: "event"; event: { id: string; sessionId: string; seq: number; kind: string; payload: any; createdAt: string } }
  | { type: "character"; characterId: string | null; reason: string }
  | { type: "combat"; state: any }
  | { type: "scene"; scene: SceneArt | null; pending?: boolean }
  | { type: "moment"; moment: CinematicMoment }
  | { type: "battlemap"; mapId: string | null; version: number; active: boolean; reason: string }
  /** Journal/codex changed: ids only — clients refetch with their own visibility (no secrets on the bus). */
  | { type: "codex"; entryId: string; kind: string; action: "upsert" | "delete" }
  | { type: "recap"; sessionId: string; recap: SessionRecap | null; pending?: boolean; draft?: boolean; play?: boolean; edited?: boolean }
  /** The DM started a new session: every screen switches to it. */
  | { type: "session"; sessionId: string }
  | { type: "hello"; campaignId: string; at: string }
  /** Session zero / safety: limits changed or the X card was tapped (never who tapped it). */
  | { type: "safety"; action: "xcard" | "limits"; at: string }
  /** Reputation, deeds, rumors or bounties changed: clients refetch with their own visibility. */
  | { type: "consequences"; at: string }
  /** An AI ruling was logged, undone or overruled. */
  | { type: "override"; entryId: string; action: "logged" | "reverted" | "overruled" }
  /**
   * Live AI narration: the visible text so far (filtered server-side: no reasoning, tool markup or tags), replaced
   * by the final assistant_message with the same streamId. audience decides who may see it: the whole table, the DM
   * only, or the DM plus named users (a whisper) — never broader than the event it previews.
   */
  | { type: "stream"; sessionId: string; streamId: string; phase: "delta" | "reset" | "status" | "done"; text: string; lead?: string | null; audience: StreamAudience }
  /** Look-ahead plan changed (DM-only payload; clients that aren't DM ignore it). */
  | { type: "lookahead"; plan: LookaheadPlan; image?: unknown }
  | { type: "simultaneous"; state: SimultaneousState }
  /** Combat punch (Phase 3.4): hit / miss / crit pop-ups, damage / heal numbers, knock-outs, barks. */
  | { type: "fx"; fx: CombatFx[] }
  /** Reaction prompt for one player (prompt null = closed). */
  | { type: "reaction"; prompt: { id: string; characterId: string; userId: string | null; reaction: string; text: string; expiresAt: number } | null; closedId?: string }
  /** Map preview (tactical-RPG-style aim) a player is lining up: shape + point only; each screen recomputes the rest. */
  | { type: "aim"; aim: { tokenId: string; profile: any; point: { x: number; y: number } | null; path: { x: number; y: number }[] | null; by: string } | null; tokenId: string | null }
  /** DM Companion: something changed for the DM (nudges, transcript, pending initiative). DM-only: players never receive it. */
  | { type: "companion"; sessionId: string; reason: string; audience: "dm" }
  /** DM Companion recording light + consent count (safe for everyone: no transcript, no nudges). */
  /** Debug / playtest capture banner (public: on/off + consent count only). */
  | { type: "playtest-status"; sessionId: string; status: { on: boolean; startedAt: string | null; consentNeeded: number; consentGiven: number; canAddNotes: boolean } }
  | { type: "companion-status"; sessionId: string; status: { recording: boolean; recordingSince: string | null; consentNeeded: number; consentGiven: number; recapShared: boolean; recap: string | null } }
  /** The shared table screen should refetch its whitelist snapshot (no payload). */
  | { type: "reveal" }
  /** Live ping, pointer, focus, preset effect, or jukebox cue. Always run through publicCue. */
  | { type: "cue"; cue: PlayCue };

export type StreamAudience = "table" | "dm" | { userIds: string[] };

/** May this viewer see a stream with this audience? The DM sees every stream. */
export function streamVisible(audience: StreamAudience, viewer: { userId: string; isDm: boolean }): boolean {
  if (viewer.isDm) return true;
  if (audience === "table") return true;
  if (audience === "dm") return false;
  return Array.isArray(audience?.userIds) && audience.userIds.includes(viewer.userId);
}

type Listener = (msg: RealtimeMessage) => void;

const channels = new Map<string, Set<Listener>>();
const sessionCampaign = new Map<string, string>();

export function subscribe(campaignId: string, fn: Listener): () => void {
  let set = channels.get(campaignId);
  if (!set) channels.set(campaignId, (set = new Set()));
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (!set!.size) channels.delete(campaignId);
  };
}

export function subscriberCount(campaignId: string) {
  return channels.get(campaignId)?.size ?? 0;
}

/** Server-side observers of every campaign's bus (e.g. the tutorial director). */
type GlobalListener = (campaignId: string, msg: RealtimeMessage) => void;
const globalListeners = new Set<GlobalListener>();
export function addGlobalListener(fn: GlobalListener): () => void {
  globalListeners.add(fn);
  return () => globalListeners.delete(fn);
}

export function publish(campaignId: string, msg: RealtimeMessage) {
  for (const fn of [...globalListeners]) {
    try {
      fn(campaignId, msg);
    } catch {
      /* observers never break the publisher */
    }
  }
  const set = channels.get(campaignId);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(msg);
    } catch {
      /* a broken subscriber must not break the publisher */
    }
  }
}

export function campaignForSession(db: Db, sessionId: string): string | null {
  const hit = sessionCampaign.get(sessionId);
  if (hit) return hit;
  const row = db.select({ c: sessions.campaignId }).from(sessions).where(eq(sessions.id, sessionId)).get();
  if (!row) return null;
  sessionCampaign.set(sessionId, row.c);
  return row.c;
}

/** Called from appendEvent: push the new event to everyone at the table. */
export function publishEvent(db: Db, event: Extract<RealtimeMessage, { type: "event" }>["event"]) {
  if (!channels.size && !globalListeners.size) return;
  const campaignId = campaignForSession(db, event.sessionId);
  if (campaignId) publish(campaignId, { type: "event", event });
}

/**
 * Per-subscriber visibility: DM-only events (dm_*) go to the DM; whispers also go
 * to their recipient. Mirrors GET /sessions/:id/events filtering.
 */
export function visibleTo(msg: RealtimeMessage, viewer: { userId: string; isDm: boolean }): boolean {
  if (msg.type === "stream") return streamVisible(msg.audience, viewer);
  if (msg.type !== "event") return true;
  const ev = msg.event;
  if (!String(ev.kind).startsWith("dm_")) return true;
  if (viewer.isDm) return true;
  if (ev.kind === "dm_secret_roll") return ev.payload?.audience === "self" && ev.payload?.userId === viewer.userId;
  return ev.kind === "dm_whisper" && ev.payload?.toUserId === viewer.userId;
}

/**
 * What one subscriber receives: null = nothing. Players get foe HP as healthy / bloodied / down
 * and AI tool results that could reveal DM secrets (stat blocks, hidden tokens) reduced to a name.
 */
export function messageForViewer(msg: RealtimeMessage, viewer: { userId: string; isDm: boolean }): RealtimeMessage | null {
  // A reveal is only a refetch poke. Never forward a body, even to the DM's other screens.
  if (msg.type === "reveal") return { type: "reveal" };
  if (msg.type === "cue") {
    const cue = publicCue(msg.cue);
    return cue ? { type: "cue", cue } : null;
  }
  if (viewer.isDm) return msg;
  if (msg.type === "stream") return streamVisible(msg.audience, viewer) ? { ...msg, audience: "table" } : null;
  if (msg.type === "combat") return { ...msg, state: publicCombat(msg.state) };
  if (msg.type === "simultaneous") {
    return {
      ...msg,
      state: simultaneousForViewer(msg.state, { userId: viewer.userId, isDm: false, combatantIds: [] }, { vagueStealth: true }),
    };
  }
  if (msg.type === "lookahead") return null; // DM-only
  if (msg.type === "companion") return null; // DM Companion nudges/transcript: DM-only, always
  if (msg.type === "event") {
    const event = eventForViewer(msg.event, viewer);
    return event ? { ...msg, event } : null;
  }
  return msg;
}
