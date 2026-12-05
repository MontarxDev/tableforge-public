import { randomUUID } from "node:crypto";
import type { Db } from "../db/client.js";
import { canSpend, resolveReaction, reactionsFor, type ReactionPref, type ReactionTrigger } from "@tableforge/shared";
import { getCharacter, saveSheet, updateCharacterHp } from "./characters.js";
import * as combat from "./combat.js";
import { publish } from "./realtime.js";
import { appendEvent } from "./event-log.js";
import { latestSessionId } from "./spellbook.js";

/**
 * Reaction prompts (tactical-RPG-style, 5e 2014 rules). When a trigger fires for a PC, each reaction it has is
 * resolved against that player's saved preference (ask / always / never): "always" spends it now,
 * "ask" sends a prompt to that player's phone, "never" stays quiet. Answers come back through
 * answerReaction(). Effects the engine can apply itself (Uncanny Dodge halves the hit, Shield turns a
 * hit that no longer beats AC+5 into a miss) are applied; the rest are logged for the DM to narrate.
 */
export type ReactionPrompt = {
  id: string; campaignId: string; combatId: string; characterId: string; userId: string | null; reaction: string;
  trigger: ReactionTrigger; text: string; damage?: number; attackTotal?: number | null; ac?: number | null; sourceName?: string; expiresAt: number;
};
const pending = new Map<string, ReactionPrompt>();
const TTL_MS = 60_000;

export function reactionPrefsOf(db: Db, characterId: string): Record<string, ReactionPref> {
  try {
    return ((getCharacter(db, characterId)?.sheet as any)?.reactionPrefs ?? {}) as Record<string, ReactionPref>;
  } catch {
    return {};
  }
}
export function setReactionPrefs(db: Db, characterId: string, prefs: Record<string, unknown>) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  const clean = Object.fromEntries(Object.entries(prefs ?? {}).filter(([k, v]) => /^[a-z-]{2,40}$/.test(k) && ["ask", "always", "never"].includes(v as string)).slice(0, 20));
  return saveSheet(db, characterId, { ...(ch.sheet as any), reactionPrefs: clean });
}

function log(db: Db, campaignId: string, text: string, payload: Record<string, unknown>) {
  const sid = latestSessionId(db, campaignId);
  if (sid) appendEvent(db, sid, "reaction", { text, ...payload });
}

/** Fire a trigger for one PC. Returns lines for the AI DM's tool result. */
export function offerReactions(db: Db, campaignId: string, input: { combatId: string; characterId: string; trigger: ReactionTrigger; text: string; damage?: number; attackTotal?: number | null; sourceName?: string }): string[] {
  const st = combat.getCombat(input.combatId);
  const ch = getCharacter(db, input.characterId);
  if (!st || !ch) return [];
  const prefs = reactionPrefsOf(db, ch.id);
  const lines: string[] = [];
  for (const reaction of reactionsFor(ch.sheet as any, input.trigger)) {
    const avail = canSpend(st as any, ch.id, "reaction").ok;
    const slotNeeded = reaction === "shield" || reaction === "hellish-rebuke" || reaction === "absorb-elements" || reaction === "counterspell";
    const slots = (ch.sheet as any).spellbook?.slots;
    const slotAvailable = !slotNeeded || !slots || Object.values(slots as Record<string, any>).some((s: any) => (s?.max ?? 0) - (s?.used ?? 0) > 0);
    const mode = resolveReaction(prefs, reaction, { reactionAvailable: avail, slotAvailable });
    if (mode === "skip") continue;
    const p: ReactionPrompt = { id: randomUUID(), campaignId, combatId: st.id, characterId: ch.id, userId: (ch as any).ownerUserId ?? null, reaction, trigger: input.trigger, text: input.text, damage: input.damage, attackTotal: input.attackTotal ?? null, ac: (ch.sheet as any).ac ?? null, sourceName: input.sourceName, expiresAt: Date.now() + TTL_MS };
    if (mode === "auto") {
      lines.push(applyReaction(db, p));
      break; // one reaction per trigger
    }
    pending.set(p.id, p);
    publish(campaignId, { type: "reaction", prompt: { id: p.id, characterId: p.characterId, userId: p.userId, reaction, text: p.text, expiresAt: p.expiresAt } } as any);
    lines.push(`${ch.name} may react with ${reaction.replace(/-/g, " ")} — waiting for the player (their phone shows the prompt). Don't decide it for them.`);
  }
  return lines;
}

function applyReaction(db: Db, p: ReactionPrompt): string {
  const ch = getCharacter(db, p.characterId)!;
  try {
    combat.combatSpend(p.combatId, p.characterId, "reaction", p.reaction);
  } catch {
    /* fight ended */
  }
  let effect = "";
  if (p.reaction === "uncanny-dodge" && p.damage) {
    const back = Math.floor(p.damage / 2);
    updateCharacterHp(db, p.characterId, back);
    try { combat.combatSetHp(p.combatId, p.characterId, (getCharacter(db, p.characterId)?.sheet as any)?.currentHp ?? 0); } catch { /* */ }
    effect = ` — the hit is halved (${back} HP back)`;
  } else if (p.reaction === "shield" && p.damage && p.attackTotal != null && p.ac != null) {
    if (p.attackTotal < p.ac + 5) {
      updateCharacterHp(db, p.characterId, p.damage);
      try { combat.combatSetHp(p.combatId, p.characterId, (getCharacter(db, p.characterId)?.sheet as any)?.currentHp ?? 0); } catch { /* */ }
      effect = ` — AC ${p.ac + 5} turns the ${p.attackTotal} into a miss (${p.damage} HP back)`;
    } else effect = ` — AC ${p.ac + 5} still isn't enough against ${p.attackTotal}`;
  } else if (p.reaction === "opportunity-attack") {
    effect = ` against ${p.sourceName ?? "the fleeing foe"} — roll to hit`;
  } else if (p.reaction === "hellish-rebuke") {
    effect = ` at ${p.sourceName ?? "the attacker"} (DEX save, 2d10 fire)`;
  }
  const slotLevel = p.reaction === "shield" ? 1 : p.reaction === "counterspell" ? 3 : 0;
  if (slotLevel) {
    const sb = { ...((ch.sheet as any).spellbook ?? {}) };
    const used = { ...(sb.slotsUsed ?? {}) };
    used[String(slotLevel)] = (used[String(slotLevel)] ?? 0) + 1;
    sb.slotsUsed = used;
    saveSheet(db, ch.id, { ...(ch.sheet as any), spellbook: sb });
  }
  const text = `${ch.name} uses ${p.reaction.replace(/-/g, " ")}${effect}.`;
  log(db, p.campaignId, text, { characterId: p.characterId, reaction: p.reaction });
  return text;
}

export function answerReaction(db: Db, id: string, userId: string, isDm: boolean, use: boolean, always?: boolean) {
  const p = pending.get(id);
  if (!p) throw Object.assign(new Error("That reaction prompt expired"), { status: 404 });
  if (!isDm && p.userId && p.userId !== userId) throw Object.assign(new Error("Not your reaction"), { status: 403 });
  pending.delete(id);
  publish(p.campaignId, { type: "reaction", prompt: null, closedId: id } as any);
  if (always) setReactionPrefs(db, p.characterId, { ...reactionPrefsOf(db, p.characterId), [p.reaction]: "always" });
  if (Date.now() > p.expiresAt) throw Object.assign(new Error("Too late — the moment passed"), { status: 410 });
  return use ? { used: true, text: applyReaction(db, p) } : { used: false, text: null };
}

export const _pendingReactions = pending;
