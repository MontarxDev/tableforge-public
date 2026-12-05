/**
 * A won fight ends on the engine (playtest round 3: both giant rats slain, the AI DM never called
 * end_encounter or award_xp, so the table sat in "round 6" with no XP). On AI-run tables
 * (ai_alone / ai_outline) the engine closes the tracker and awards the encounter's SRD XP, split
 * across the party. Human-DM tables keep full control: nothing happens on its own there.
 * The AI's own award_xp for that same fight is refused right after (no double XP); the DM can
 * always award more from the DM screen.
 */
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";

export type FoeLike = { isPc?: boolean; side?: string | null; hp: number; name: string; monsterSlug?: string | null; xp?: number | null };
export type FightLike = { id?: string; status?: string; combatants: FoeLike[] };

const isFoe = (c: FoeLike) => !c.isPc && c.side !== "ally" && c.side !== "neutral";

/** True the moment the last foe drops (a transition, so a reloaded finished fight never re-fires). */
export function victoryDue(prev: FightLike | null | undefined, state: FightLike): boolean {
  if (!state || state.status !== "active") return false;
  const foes = state.combatants.filter(isFoe);
  if (!foes.length || foes.some((c) => c.hp > 0)) return false;
  return Boolean(prev && prev.combatants.filter(isFoe).some((c) => c.hp > 0));
}

/** SRD XP of every foe in the fight (per-combatant xp, else the catalog's). */
export function encounterXp(state: FightLike, xpOf: (slug: string) => number): number {
  return state.combatants.filter(isFoe).reduce((n, c) => n + (Number(c.xp) || (c.monsterSlug ? xpOf(c.monsterSlug) : 0) || 0), 0);
}

let registryRef: CatalogRegistry | null = null;
export function setVictoryRegistry(r: CatalogRegistry | null) {
  registryRef = r;
}

/** When the engine last paid out a fight, per campaign (the AI's duplicate award is refused). */
const lastAward = new Map<string, { at: number; xp: number; foes: string[] }>();
export const AUTO_AWARD_WINDOW_MS = 15 * 60_000;

export function recentAutoAward(campaignId: string, now = Date.now()) {
  const a = lastAward.get(campaignId);
  return a && now - a.at < AUTO_AWARD_WINDOW_MS ? a : null;
}
export function resetAutoVictory() {
  lastAward.clear();
}

/** A fight-reward award_xp from the AI right after the engine paid out: refuse it. */
export function duplicateFightAward(campaignId: string, reason: string | undefined, fightRunning: boolean): string | null {
  if (fightRunning) return null;
  const a = recentAutoAward(campaignId);
  if (!a) return null;
  const r = String(reason ?? "");
  if (r && !/\b(?:fight|combat|battle|encounter|victory|defeat|defeated|slain|slay|kill|killed|won|win|beat|rats?|foes?|monsters?|enemies|enemy)\b/i.test(r) && !a.foes.some((f) => r.toLowerCase().includes(f.toLowerCase().replace(/\s+\d+$/, "")))) return null;
  return `The engine already awarded ${a.xp} XP (split across the party) when the fight ended. Don't award XP for it again — narrate the victory. Award XP only for something new (a quest, a clever solution).`;
}

export type VictoryDeps = {
  getCampaign: (id: string) => { id: string; dmMode: string; catalogId: string; createdBy: string } | null;
  getCombat: (id: string) => any;
  endCombat: (id: string) => any;
  record: (state: any) => void;
  sessionId: () => string | null;
  award: (input: { amount: number; split: boolean; reason: string; userId: string; sessionId: string | null }) => { text: string } | null;
  note: (sessionId: string, payload: any) => void;
  mood?: (sessionId: string | null) => void;
};

/** Close a won fight on an AI-run table and pay its XP. Returns what it did (or null). */
export function runAutoVictory(campaignId: string, combatId: string, deps: VictoryDeps): { xp: number; text: string } | null {
  const campaign = deps.getCampaign(campaignId);
  if (!campaign || (campaign.dmMode !== "ai_alone" && campaign.dmMode !== "ai_outline")) return null;
  const st = deps.getCombat(combatId);
  if (!st || st.status !== "active") return null;
  const foes = (st.combatants as FoeLike[]).filter(isFoe);
  if (!foes.length || foes.some((c) => c.hp > 0)) return null;
  const xpOf = (slug: string) => {
    try {
      return Number((registryRef?.get(campaign.catalogId).index.get(`monster:${slug}`) as any)?.data?.xp) || 0;
    } catch {
      return 0;
    }
  };
  const xp = encounterXp(st, xpOf);
  const done = deps.endCombat(combatId);
  deps.record(done);
  const sid = deps.sessionId();
  let text = `Every foe is down — the fight is over (${foes.map((f) => f.name).join(", ")}).`;
  if (xp > 0) {
    const out = deps.award({ amount: xp, split: true, reason: `Encounter: ${foes.map((f) => f.name).join(", ")}`, userId: campaign.createdBy, sessionId: sid });
    if (out) text += ` ${out.text}`;
    lastAward.set(campaignId, { at: Date.now(), xp, foes: foes.map((f) => f.name) });
  }
  deps.mood?.(sid);
  if (sid) deps.note(sid, { label: "Engine ended the fight", applied: [text] });
  return { xp, text };
}
