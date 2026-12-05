/**
 * Spotlight rotation (Phase 3.2). Every player should get turns in the light. The engine counts,
 * per player character this session: actions taken (their chat lines, rolls, rulings), how often
 * the DM's narration named them, roughly how long the scene stayed on them, and how many table
 * turns have passed since they last acted. The DM prompt gets a nudge toward the quietest player;
 * the DM view shows a meter.
 */

export type SpotlightEvent = { kind: string; payload: any; createdAt: string };
export type SpotlightPc = { characterId: string; name: string; ownerUserId: string | null };

export type SpotlightEntry = {
  characterId: string;
  name: string;
  userId: string | null;
  actions: number;
  mentions: number;
  /** Seconds the table spent on this player's actions (their line → the next player's line, capped). */
  seconds: number;
  /** Player turns (anyone's lines) since this player last acted; Infinity-safe: total turns if never. */
  turnsSince: number;
  /** 0–1 share of the spotlight score this session. */
  share: number;
  lastActedAt: string | null;
};

export type SpotlightReport = { entries: SpotlightEntry[]; turns: number; quietest: SpotlightEntry | null; nudge: string | null };

const ACTION_KINDS = new Set(["player_message", "roll", "ruling", "cast", "action_held"]);
const CAP_SEC = 180;

export function computeSpotlight(events: SpotlightEvent[], party: SpotlightPc[], opts: { minTurns?: number; quietAfter?: number } = {}): SpotlightReport {
  const pcs = party.filter((p) => p.ownerUserId);
  const byUser = new Map<string, SpotlightEntry>();
  for (const p of pcs) {
    if (byUser.has(p.ownerUserId!)) continue;
    byUser.set(p.ownerUserId!, { characterId: p.characterId, name: p.name, userId: p.ownerUserId, actions: 0, mentions: 0, seconds: 0, turnsSince: 0, share: 0, lastActedAt: null });
  }
  const sorted = [...events].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  let turns = 0;
  let open: { userId: string; at: number } | null = null;
  const firstNames = pcs.map((p) => ({ userId: p.ownerUserId!, re: new RegExp(`\\b${p.name.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i") }));
  for (const ev of sorted) {
    const uid = ev.payload?.userId as string | undefined;
    const at = Date.parse(ev.createdAt) || 0;
    if (ev.kind === "player_message" && uid && byUser.has(uid)) {
      turns++;
      if (open) {
        const e = byUser.get(open.userId);
        if (e) e.seconds += Math.min(CAP_SEC, Math.max(0, (at - open.at) / 1000));
      }
      open = { userId: uid, at };
      for (const e of byUser.values()) e.turnsSince++;
    }
    if (ACTION_KINDS.has(ev.kind) && uid && byUser.has(uid) && !ev.payload?.monster) {
      const e = byUser.get(uid)!;
      e.actions++;
      e.lastActedAt = ev.createdAt;
      if (ev.kind === "player_message") e.turnsSince = 0;
    }
    if (ev.kind === "assistant_message" && typeof ev.payload?.text === "string") {
      for (const f of firstNames) if (f.re.test(ev.payload.text)) byUser.get(f.userId)!.mentions++;
    }
  }
  if (open) {
    const e = byUser.get(open.userId);
    const last = sorted.length ? Date.parse(sorted[sorted.length - 1].createdAt) || 0 : 0;
    if (e) e.seconds += Math.min(CAP_SEC, Math.max(0, (last - open.at) / 1000));
  }
  const entries = [...byUser.values()];
  for (const e of entries) e.seconds = Math.round(e.seconds);
  const score = (e: SpotlightEntry) => e.actions + e.mentions * 0.5 + e.seconds / 60;
  const total = entries.reduce((n, e) => n + score(e), 0);
  for (const e of entries) e.share = total > 0 ? Math.round((score(e) / total) * 100) / 100 : entries.length ? Math.round((1 / entries.length) * 100) / 100 : 0;
  const quietest = entries.length > 1 ? [...entries].sort((a, b) => b.turnsSince - a.turnsSince || a.share - b.share)[0] : null;
  const minTurns = opts.minTurns ?? 3;
  const quietAfter = opts.quietAfter ?? 3;
  let nudge: string | null = null;
  if (quietest && turns >= minTurns) {
    const fair = 1 / entries.length;
    if (quietest.turnsSince >= quietAfter || quietest.share < fair * 0.5) {
      const since = quietest.actions === 0 ? "hasn't acted yet this session" : `hasn't acted for ${quietest.turnsSince} turns`;
      nudge = `SPOTLIGHT: ${quietest.name} ${since}. In this reply, give ${quietest.name} an opening — a detail only they notice, an NPC who turns to them by name, or a moment that suits their skills — and invite them to act. Do not act, speak or decide for ${quietest.name}; just hand them the light.`;
    }
  }
  return { entries, turns, quietest, nudge };
}
