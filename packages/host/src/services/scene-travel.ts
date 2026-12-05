import { detectTravel, isTravelIntent, type TravelSignal } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { SceneService } from "./scene-art.js";
import { enterScene, getAdventureState, setTravelSuggestion, type EnterResult } from "./adventures.js";
import { pendingRulingsForCampaign, type StoredRuling } from "./referee.js";
import { appendEvent } from "./event-log.js";

/**
 * Scene travel + pending-ruling hold (Phase 2.2, audit B9/B10).
 *
 * - While a referee ruling is waiting for its roll, the scene can't change (AI tool, DM button,
 *   auto-travel) and other players' new actions are held, so the result never plays out in the
 *   wrong place.
 * - After every DM turn the engine checks whether the party travelled (player words, narration,
 *   set_scene); high confidence moves the adventure scene, low confidence gives the DM a one-tap
 *   "Move to …?" chip.
 */

export type SceneHold = { message: string; pending: Array<{ id: string; characterName: string; summary: string; userId: string }> };

export function describePending(rs: StoredRuling[]): SceneHold["pending"] {
  return rs.map((r) => ({ id: r.id, characterName: r.characterName, summary: r.ruling.summary, userId: r.userId }));
}

/** Null when the scene may move; otherwise why not (who still has to roll). */
export function sceneChangeHold(db: Db, campaignId: string): SceneHold | null {
  let rs: StoredRuling[] = [];
  try {
    rs = pendingRulingsForCampaign(db, campaignId);
  } catch {
    return null;
  }
  if (!rs.length) return null;
  const pending = describePending(rs);
  const who = pending.map((p) => `${p.characterName} (${p.summary})`).join("; ");
  return { pending, message: `A roll is still pending — ${who}. Resolve or cancel it before the party moves on.` };
}

/** Table hint when a player tries to move the party on and the adventure has exits from here. */
export function travelHint(db: Db, campaignId: string, playerText: string): string {
  try {
    const st = getAdventureState(db, campaignId);
    if (!st || st.adventure.scripted || !st.sceneId || !isTravelIntent(playerText)) return "";
    const cur = st.adventure.scenes.find((s) => s.id === st.sceneId);
    if (!cur?.next?.length) return "";
    if (sceneChangeHold(db, campaignId)) return "(Table app: a roll is still pending, so the party can't leave yet — narrate them waiting on it; do NOT call adventure_scene.)";
    return `(Table app: the players are trying to leave ${cur.title}. If they are heading to one of these, call adventure_scene with its scene_id in this reply before narrating: ${cur.next.map((n) => `${n.scene} = ${st.adventure.scenes.find((s) => s.id === n.scene)?.title ?? n.scene} (${n.when})`).join("; ")}.)`;
  } catch {
    return "";
  }
}

export type TravelOutcome = { moved?: EnterResult; suggested?: TravelSignal; deferred?: boolean } | null;

/**
 * After a DM turn: did the story leave the current adventure scene without adventure_scene?
 * High confidence + no hold → enter the scene (map, tokens, backdrop, music; no re-narration).
 * Otherwise → a DM-only suggestion chip (deferred while a roll is pending).
 */
export function afterDmTurnTravel(
  deps: { db: Db; registry: CatalogRegistry; scenes?: SceneService | null; userId: string; sessionId: string },
  input: { campaignId: string; playerText: string; narration: string; toolTraces: Array<{ name: string; args: any; result: any }>; inCombat?: boolean },
): TravelOutcome {
  const { db } = deps;
  const st = getAdventureState(db, input.campaignId);
  if (!st || st.adventure.scripted || !st.sceneId || input.inCombat) return null;
  if (input.toolTraces.some((t) => t.name === "adventure_scene" && t.result?.ok !== false)) return null;
  const a = st.adventure;
  const cur = a.scenes.find((s) => s.id === st.sceneId);
  if (!cur) return null;
  const next = (cur.next ?? []).map((n) => ({ id: n.scene, title: a.scenes.find((s) => s.id === n.scene)?.title ?? n.scene, when: n.when }));
  const others = a.scenes.filter((s) => s.id !== cur.id && !next.some((n) => n.id === s.id)).map((s) => ({ id: s.id, title: s.title }));
  const toolPlaces = input.toolTraces
    .filter((t) => t.name === "set_scene" && t.result?.ok !== false)
    .map((t) => String(t.args?.title ?? t.args?.location ?? ""))
    .filter(Boolean);
  const sig = detectTravel({ playerText: input.playerText, narration: input.narration, current: { id: cur.id, title: cur.title }, next, others, toolPlaces });
  if (!sig) return null;
  const hold = sceneChangeHold(db, input.campaignId);
  if (sig.confidence === "high" && !hold) {
    try {
      const moved = enterScene({ db, registry: deps.registry, scenes: deps.scenes ?? null, userId: deps.userId, sessionId: deps.sessionId }, input.campaignId, sig.sceneId);
      appendEvent(db, deps.sessionId, "scene_travel", { sceneId: sig.sceneId, title: moved.scene.title, from: cur.title, auto: true, reason: sig.reason, text: `The party moves on: ${moved.scene.title}.` });
      return { moved };
    } catch {
      /* fall through to a suggestion */
    }
  }
  const prev = st.travelSuggestion;
  setTravelSuggestion(db, input.campaignId, { sceneId: sig.sceneId, title: sig.title, reason: sig.reason, at: new Date().toISOString(), ...(hold ? { deferred: true } : {}) });
  if (!prev || prev.sceneId !== sig.sceneId || Boolean(prev.deferred) !== Boolean(hold)) {
    appendEvent(db, deps.sessionId, "dm_scene_suggest", {
      sceneId: sig.sceneId,
      title: sig.title,
      confidence: sig.confidence,
      deferred: Boolean(hold),
      reason: sig.reason,
      text: hold ? `Travel to “${sig.title}” noticed — waiting on the pending roll before moving the scene.` : `The party seems to be heading to “${sig.title}”. Move the scene? (Adventure panel)`,
    });
  }
  return { suggested: sig, deferred: Boolean(hold) };
}
