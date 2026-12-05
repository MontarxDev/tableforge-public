import { publish } from "./realtime.js";
/**
 * Smarter enemies in combat (host side): morale checks from what just happened, then the seeded
 * tactical planner (packages/shared/src/minds.ts) decides where a monster moves and whom it
 * attacks. The move is applied to the map; the AI DM gets the plan as a cue and narrates (rolling
 * the attack). With no LLM, autoMonsterTurn plays the whole turn itself: attack roll vs AC,
 * damage from the stat block, next turn.
 */
import {
  combatProfile,
  gridDistanceFt,
  mindFor,
  moraleCheck,
  moraleTriggers,
  planTurn,
  tokenFightSide,
  rollDice,
  worldFromMap,
  coverBetween,
  coverAcBonus,
  type BattleMap,
  type MapToken,
  type MoraleResult,
  type Plan, attackFx, barkFor, type CombatFx } from "@tableforge/shared";
import { getActiveMap, saveMap } from "./battlemap.js";
import { appendEvent } from "./event-log.js";
import * as combat from "./combat.js";
import { crossTurn } from "./simultaneous.js";
import { activeCombat, recordCombat } from "../routes/table.js";
import { damageToken, monsterData, tickWorld, type WorldCtx } from "./world.js";
import { getCharacter } from "./characters.js";

export type TacticsResult = { plan: Plan; morale: MoraleResult | null; token: MapToken };

function tokenFor(m: BattleMap, c: any): MapToken | null {
  return m.tokens.find((t) => t.combatantId === c.id) ?? m.tokens.find((t) => t.kind !== "pc" && t.name === c.name) ?? null;
}

/** Morale, then plan, for the combatant whose turn it is (or `combatantId`). Applies the move. */
export function planMonsterTurn(ctx: WorldCtx, combatantId?: string): TacticsResult | null {
  const live = activeCombat(ctx.campaignId);
  const st: any = live ? combat.getCombat(live.id) : null;
  if (!st) return null;
  const c = combatantId ? st.combatants.find((x: any) => x.id === combatantId) : st.combatants[st.turnIndex];
  if (!c || c.isPc || c.hp <= 0) return null;
  const m0 = getActiveMap(ctx.db, ctx.campaignId);
  if (!m0) return null;
  const m: BattleMap = { ...m0, tokens: m0.tokens.map((t) => ({ ...t })) };
  const w = structuredClone(worldFromMap(m, m.world));
  m.world = w;
  const tok = tokenFor(m, c);
  if (!tok) return null;
  const data = monsterData(ctx, tok);
  const mind = (w.minds[tok.id] ??= mindFor(tok, data));
  // Allies that dropped since this creature last checked.
  const downed = m.tokens.filter((t) => t.id !== tok.id && t.kind === tok.kind && (t.hp ?? 1) <= 0 && !mind.triggers.includes(`down:${t.id}`)).map((t) => t.id);
  for (const id of downed) mind.triggers.push(`down:${id}`);
  const fire = Object.keys(w.fire).some((k) => {
    const [x, y] = k.split(",").map(Number);
    return gridDistanceFt(tok, { x, y }) <= 10;
  });
  const magic = m.templates.some((t) => !t.casterId || m.tokens.find((x) => x.id === t.casterId)?.kind === "pc");
  const triggers = moraleTriggers(m, tok, { downed, fire, magic: magic && !mind.triggers.includes("frightening_magic") });
  const rng = ctx.rng ?? Math.random;
  const morale = moraleCheck(m, w, tok, triggers, rng);
  const concentrating = m.templates.filter((t) => t.casterId).map((t) => m.tokens.find((x) => x.characterId === t.casterId || x.id === t.casterId)?.id ?? "").filter(Boolean);
  const mine = tok.side === "ally" || tok.side === "enemy" ? tok.side : (c as any).side === "ally" || (c as any).side === "enemy" ? (c as any).side : tokenFightSide(tok);
  const foeTokenIds = st.combatants
    .filter((x: any) => x.hp > 0)
    .map((x: any) => {
      const t = tokenFor(m, x);
      if (!t || t.id === tok.id) return null;
      const their = x.isPc ? "ally" : t.side === "ally" || t.side === "enemy" ? t.side : (x as any).side === "ally" || (x as any).side === "enemy" ? (x as any).side : tokenFightSide(t);
      return their !== mine ? t.id : null;
    })
    .filter(Boolean) as string[];
  const plan = planTurn(m, w, tok.id, {
    morale: morale.outcome === "steady" || morale.outcome === "fearless" ? undefined : morale.outcome,
    profile: (t) => combatProfile(t, t.id === tok.id ? data : monsterData(ctx, t)),
    concentrating,
    foeTokenIds,
    seed: (m.seed ?? 1) + st.round * 101,
  });
  if (plan.moved) {
    tok.x = plan.moveTo.x;
    tok.y = plan.moveTo.y;
    tok.movedFt = (tok.movedFt ?? 0) + plan.costFt;
  }
  if (plan.intent === "surrender") tok.conditions = [...new Set([...(tok.conditions ?? []), "surrendered"])];
  w.log.push({ round: w.round, text: plan.text });
  saveMap(ctx.db, { ...m, worldView: undefined }, "tactics");
  appendEvent(ctx.db, ctx.sessionId, "dm_world", { label: `${tok.name}'s turn`, applied: [...(morale.outcome !== "steady" && morale.outcome !== "fearless" ? [morale.text] : []), plan.text], reactions: [], plan });
  return { plan, morale, token: tok };
}

/** The cue line the AI DM gets for a planned monster turn. */
export function planCue(r: TacticsResult): string {
  const p = r.plan;
  const where = p.moved ? ` It has already moved to (${p.moveTo.x},${p.moveTo.y}) on the map.` : "";
  if (p.intent === "attack" || p.intent === "ranged")
    return `Tactics for ${p.name}: ${p.text}${where} Roll its ${p.attack ?? "attack"} against ${p.target?.name} (roll_dice), apply_damage on a hit, then next_turn.`;
  if (p.intent === "flee") return `Tactics for ${p.name}: ${p.text}${where} It takes the Disengage action (no attack). Narrate the rout, then next_turn.`;
  if (p.intent === "surrender") return `Tactics for ${p.name}: ${p.text} It surrenders — no attack. Narrate it begging for mercy, then next_turn.`;
  if (p.intent === "parley") return `Tactics for ${p.name}: ${p.text} It offers terms instead of attacking (play the parley in character), then next_turn.`;
  return `Tactics for ${p.name}: ${p.text}${where} Then next_turn.`;
}

/**
 * Play a monster's turn with no LLM: plan, attack roll vs the target's AC with the stat block's
 * attack bonus, damage dice on a hit, then advance initiative (world ticks on a new round).
 */
export async function autoMonsterTurn(ctx: WorldCtx, opts: { silent?: boolean } = {}): Promise<{ lines: string[]; nowUp: string | null } | null> {
  const live = activeCombat(ctx.campaignId);
  const st: any = live ? combat.getCombat(live.id) : null;
  if (!st) return null;
  const up = st.combatants[st.turnIndex];
  if (!up || up.isPc) return { lines: [], nowUp: up?.name ?? null };
  const lines: string[] = [];
  const r = up.hp > 0 ? planMonsterTurn(ctx) : null;
  const rng = ctx.rng ?? Math.random;
  if (r) {
    const visible = !r.token.hidden;
    if (visible) lines.push(r.plan.text);
    if ((r.plan.intent === "attack" || r.plan.intent === "ranged") && r.plan.target) {
      const data = monsterData(ctx, r.token);
      const action = (data.actions ?? []).find((a: any) => a.name === r.plan.attack) ?? (data.actions ?? [])[0];
      const bonus = Number(action?.attackBonus ?? 3);
      const m = getActiveMap(ctx.db, ctx.campaignId)!;
      const target = m.tokens.find((t) => t.id === r.plan.target!.id);
      const cover = target ? coverBetween(m, r.token, target) : "none";
      const coverAc = coverAcBonus(cover);
      const ac = (target?.characterId ? Number((getCharacter(ctx.db, target.characterId)?.sheet as any)?.ac ?? 12) : 12) + coverAc;
      const d20 = 1 + Math.floor(rng() * 20);
      const total = d20 + bonus;
      const hit = cover === "total" ? false : d20 === 20 || (d20 !== 1 && total >= ac);
      let text = `${r.token.name} attacks ${target?.name ?? r.plan.target.name} with ${action?.name ?? "its weapon"}: ${total} vs AC ${ac} — ${hit ? (d20 === 20 ? "critical hit" : "hit") : "miss"}`;
      // Combat punch (Phase 3.4): the pop-up over the target and, sometimes, a bark from the attacker.
      try {
        const tgtId = target?.combatantId ?? target?.characterId ?? null;
        const fx: CombatFx[] = [attackFx({ attackerId: up.id, attackerName: up.name, targetId: tgtId, targetName: target?.name ?? r.plan.target.name, hit, crit: d20 === 20, isPc: Boolean(target?.characterId) })];
        if (visible && rng() < 0.6) fx.push({ id: `bark-${up.id}-${st.round}`, kind: "bark", attackerId: up.id, attackerName: up.name, targetId: up.id, targetName: up.name, text: barkFor({ name: up.name, slug: up.monsterSlug, moment: "attack", seed: st.round + d20 }), at: new Date().toISOString() });
        publish(ctx.campaignId, { type: "fx", fx });
      } catch {
        /* cosmetic */
      }
      if (hit && target) {
        const dice = String(action?.damage?.[0]?.dice ?? "1d6");
        const crit = d20 === 20 ? dice.replace(/^(\d+)d/, (_m, n) => `${Number(n) * 2}d`) : dice;
        const dmg = rollDice(crit, rng).total;
        text += `, ${damageToken(ctx, { ...m, tokens: m.tokens.map((t) => ({ ...t })) }, { ...target }, dmg, String(action?.damage?.[0]?.type ?? "").toLowerCase() || null)} ${action?.damage?.[0]?.type ?? ""}`.trimEnd();
      }
      appendEvent(ctx.db, ctx.sessionId, "roll", { userId: ctx.userId, characterName: r.token.name, kind: "attack", label: `${r.token.name}: ${action?.name ?? "attack"}`, text, expr: `1d20+${bonus}`, rolls: [d20], dice: [d20], total, modifier: bonus, mode: "normal", nat20: d20 === 20, nat1: d20 === 1, monster: true });
      lines.push(text);
    }
  }
  // silent: rolls still fire (live dice); narration is deferred to a single montage beat.
  if (lines.length && !opts.silent) appendEvent(ctx.db, ctx.sessionId, "assistant_message", { text: lines.join(" "), auto: true });
  // Its action this turn (attack, Disengage to flee, Dash): shown on the tracker until its next turn.
  if (r && ["attack", "ranged", "flee", "dash"].includes(r.plan.intent as string)) {
    try {
      combat.combatSpend(st.id, up.id, "action", r.plan.intent === "flee" ? "Disengage" : r.plan.intent === "dash" ? "Dash" : r.plan.attack ?? "Attack");
    } catch {
      /* best-effort */
    }
  }
  const before = st.round;
  const next: any = crossTurn(st.id, { ...ctx, registry: ctx.registry ?? undefined });
  if (Array.isArray(next.announcements)) lines.push(...next.announcements);
  recordCombat(ctx.db, ctx.campaignId, { ...live, ...next, combatants: next.combatants.map((x: any) => ({ ...(live!.combatants.find((o: any) => o.id === x.id) ?? {}), ...x })) });
  if (next.round > before) await tickWorld(ctx);
  return { lines, nowUp: next.combatants[next.turnIndex]?.name ?? null };
}
