/**
 * Phase 3.1 — player-rolled checks. The AI DM never rolls a player character's check, save or
 * attack: `request_check` puts a roll card on that player's phone (sheet-backed math, conditions
 * applied by the engine); `roll_dice` calls that are really a PC's check are converted into one.
 * The player taps Roll (the DM can roll for them); the engine rules and the DM narrates after.
 */
import { flavourNoRoll } from "../services/flavour-guard.js";
import { attackIntent, shieldBash, unarmedStrike } from "../services/attack-guard.js";
import { mageHandCreatureRefusal, plainSpellUse } from "../services/spell-guards.js";
import { parseCheckSpec, pcCheckFromRoll, weaponAttack, modOf, type RollMode } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { listCharactersForCampaign, getCharacter } from "../services/characters.js";
import { createCheckRequest, pendingRulings, type StoredRuling } from "../services/referee.js";
import { activeCombat } from "../routes/table.js";
import * as combatSvc from "../services/combat.js";
import { entityBySlug } from "../routes/battlemap.js";
import { getAdventureState } from "../services/adventures.js";
import { getSimPlan } from "../services/simultaneous.js";
import { spellAttackPick } from "../services/spell-attack.js";

export const REQUEST_CHECK = {
  type: "function",
  function: {
    name: "request_check",
    description:
      "CALL WHEN a player character must roll — an ability check, a skill check, a saving throw, or an attack the player declared. The player rolls it themselves on their phone (the app applies their sheet's modifiers and conditions); you do NOT roll for them and do NOT narrate the outcome until the result comes back. Example: {\"character\":\"Rhea\",\"check\":\"Perception\",\"dc\":13,\"reason\":\"spot the tracks in the mud\"} or {\"character\":\"Tomas\",\"check\":\"attack\",\"target\":\"Goblin Warrior 1\",\"weapon\":\"Longsword\"}.",
    parameters: {
      type: "object",
      properties: {
        character: { type: "string", description: "Player character's name" },
        check: { type: "string", description: "Skill (Perception, Athletics…), ability (Strength…), '<Ability> save', or 'attack'" },
        dc: { type: "number", description: "Difficulty Class: 10 easy, 15 medium, 20 hard (not for attacks)" },
        reason: { type: "string", description: "What they're attempting, in a few words" },
        mode: { type: "string", enum: ["normal", "advantage", "disadvantage"] },
        target: { type: "string", description: "Attack only: the creature attacked" },
        weapon: { type: "string", description: "Attack only: weapon name (defaults to their first weapon)" },
        on_success: { type: "string", description: "What happens on a success (optional)" },
        on_failure: { type: "string", description: "What happens on a failure (optional)" },
      },
      required: ["character", "check"],
    },
  },
} as const;

type Ctx = { db?: Db; registry?: CatalogRegistry; campaignId: string; sessionId: string; userId: string; characterId: string | null; catalogId?: string };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

function findPc(ctx: Ctx, name: string | undefined) {
  const pcs = listCharactersForCampaign(ctx.db!, ctx.campaignId);
  const n = norm(String(name ?? ""));
  if (!n || n === "you" || n === "player") return pcs.find((p) => p.id === ctx.characterId) ?? null;
  return pcs.find((p) => norm(p.name) === n) ?? pcs.find((p) => norm(p.name).split(" ")[0] === n.split(" ")[0]) ?? pcs.find((p) => norm(p.name).includes(n)) ?? null;
}

/** The PC's weapon attack (named, or the first weapon in the pack; unarmed strike otherwise). */
export function pcWeaponAttack(registry: CatalogRegistry | undefined, ch: any, weapon?: string | null) {
  const s = ch.sheet ?? {};
  if (registry) {
    try {
      const { index } = registry.get(ch.catalogId);
      const cls = index.get(`class:${s.classSlug}`) as any;
      const profs = cls?.data?.proficiencies ?? [];
      const all = (s.inventory ?? [])
        .map((inv: any) => index.get(`item:${inv.slug}`) as any)
        .filter(Boolean)
        .map((item: any) => weaponAttack(s, { slug: item.slug, name: item.name, data: item.data }, profs))
        .filter(Boolean) as NonNullable<ReturnType<typeof weaponAttack>>[];
      const w = norm(String(weapon ?? ""));
      const pick = (w && (all.find((a) => norm(a.name) === w) ?? all.find((a) => norm(a.name).includes(w) || w.includes(norm(a.name))))) || all[0];
      if (pick) return { weapon: pick.name, weaponSlug: pick.slug, ability: pick.ability, proficient: pick.proficient, attackBonus: pick.attackBonus, damage: pick.damage, damageType: pick.damageType };
    } catch {
      /* no catalog */
    }
  }
  const str = modOf(s.abilities?.str);
  const pb = s.proficiencyBonus ?? 2 + Math.floor(((s.level ?? 1) - 1) / 4);
  return { weapon: "Unarmed Strike", weaponSlug: null, ability: "str" as const, proficient: true, attackBonus: str + pb, damage: `1d1${str >= 0 ? "+" : ""}${str}`, damageType: "bludgeoning" };
}

function targetFor(ctx: Ctx, name: string | undefined) {
  const live = activeCombat(ctx.campaignId);
  const st = live ? combatSvc.getCombat(live.id) : null;
  if (!st) return { error: "No fight is running — start_encounter first, or use a check instead." };
  const n = norm(String(name ?? ""));
  const foes = st.combatants.filter((c: any) => !c.isPc && c.side !== "ally" && c.hp > 0);
  const t = (n && (foes.find((c: any) => norm(c.name) === n) ?? foes.find((c: any) => norm(c.name).startsWith(n)) ?? foes.find((c: any) => norm(c.name).includes(n)))) || (foes.length === 1 ? foes[0] : null);
  if (!t) return { error: `Name the target. Standing foes: ${foes.map((c: any) => c.name).join(", ") || "none"}` };
  let ac = Number((t as any).ac);
  if (!(ac > 0) && t.monsterSlug && ctx.registry && ctx.catalogId) ac = Number(entityBySlug(ctx.registry, ctx.catalogId, "monster", t.monsterSlug)?.data?.ac);
  if (!(ac > 0)) ac = 12;
  return { target: t, ac };
}

const sceneMeta = (ctx: Ctx) => {
  try {
    const adv = getAdventureState(ctx.db!, ctx.campaignId);
    const sc = adv && !adv.adventure.scripted ? adv.adventure.scenes.find((x) => x.id === adv.sceneId) : null;
    return sc ? { sceneId: sc.id, sceneTitle: sc.title } : {};
  } catch {
    return {};
  }
};

/** Post the roll card. Returns the tool result the model sees. */
export function requestCheckTool(args: any, ctx: Ctx, by: "ai" | "dm" = "ai"): { ok: true; data: any } | { ok: false; error: string } {
  if (!ctx.db || !ctx.sessionId) return { ok: false, error: "No table session" };
  const a = args ?? {};
  const ch = findPc(ctx, a.character);
  if (!ch) return { ok: false, error: `No player character named "${a.character}". Party: ${listCharactersForCampaign(ctx.db, ctx.campaignId).map((p) => p.name).join(", ")}` };
  const mode: RollMode = a.mode === "advantage" || a.mode === "disadvantage" ? a.mode : "normal";
  const isAttack = /\battack\b|\bto hit\b/i.test(String(a.check ?? "")) || (a.target && !a.dc && !parseCheckSpec({ check: a.check }));
  const already = pendingRulings(ctx.db, ctx.sessionId).find((r) => r.characterId === ch.id && r.ruling.requestedBy);
  // The referee already put a card up for this very action (smoke fix: two cards, one left blocking
  // the table): point the AI at it instead of stacking a second roll.
  const refereeCard = !isAttack ? pendingRulings(ctx.db, ctx.sessionId).find((x) => x.characterId === ch.id && !x.ruling.requestedBy && x.ruling.check) : null;
  if (refereeCard) {
    const c = refereeCard.ruling.check!;
    const cardName = String(c.skill ?? c.ability);
    const asked = String(a.check ?? a.skill ?? "").trim();
    const differs = asked && !new RegExp(cardName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(asked);
    return {
      ok: true,
      data: {
        card: `${c.skill ?? c.ability} ${c.type === "save" ? "save" : "check"} DC ${c.dc} — already on ${ch.name}'s phone`,
        rulingId: refereeCard.id,
        existing: true,
        instruction: `${ch.name} already has a roll card for this (${refereeCard.ruling.summary}): a ${cardName} ${c.type === "save" ? "save" : "check"}${differs ? ` — not ${asked}; name it ${cardName}, the check on the card` : ""}. Don't request another. In one short sentence set up the stakes, then STOP — no result until they roll.`,
      },
    };
  }
  // Round 6: the referee's player-action guards also bind the AI DM's own request_check.
  if (!isAttack && by === "ai") {
    const said = `${a.reason ?? ""} ${a.check ?? ""}`.trim();
    const live = activeCombat(ctx.campaignId);
    const foes: string[] = (live?.combatants ?? []).filter((x: any) => !x.isPc && (x.hp ?? 1) > 0).map((x: any) => String(x.name));
    // Mage Hand: on a creature it can't (no roll to learn that); plain object handling needs no roll.
    if (/\bmage hand\b/i.test(said)) {
      const no = mageHandCreatureRefusal(said, { casterName: ch.name, foeNames: foes });
      if (no) return { ok: true, data: { noRoll: true, instruction: `${no} Tell ${ch.name} that plainly in one or two sentences — no check, no DC.` } };
      const plain = plainSpellUse("mage-hand", said, { casterName: ch.name });
      if (plain) return { ok: true, data: { noRoll: true, instruction: `${plain.text} Narrate it in one or two sentences — no check, no DC.` } };
    }
    // A weapon attack on a foe dressed up as a skill check ("Athletics DC 15: Bram swings his sword at the rat")
    // is an attack roll against its AC.
    if (live && !/\b(save|saving throw)\b/i.test(String(a.check ?? "")) && !a.type?.toString().match(/save/i)) {
      const intent = attackIntent(String(a.reason ?? ""), foes, { inFight: true });
      if (intent) {
        const sing = (x: string) => norm(x).replace(/s$/, "");
        const tw = sing(String(intent.targetWord ?? ""));
        const target =
          foes.find((n) => norm(n) === norm(String(intent.targetWord ?? ""))) ??
          (tw && !/^(it|him|her|them|thing|creature|monster|enemy|foe|shadow|figure)$/.test(tw) ? foes.find((n) => sing(n.replace(/\s+(?:[A-Z]|\d+)$/, "")).endsWith(tw)) : undefined) ??
          (foes.length === 1 ? foes[0] : undefined);
        if (target) {
          const out = requestCheckTool({ ...a, check: "attack", dc: undefined, target, weapon: a.weapon ?? intent.weaponWord ?? undefined }, ctx, by);
          if (out.ok) out.data.note = `That's a weapon attack on ${target}, so it's an attack roll against its AC, not a ${String(a.check ?? "skill")} check — converted (use check:"attack" with a target next time).`;
          return out;
        }
      }
    }
  }
  // Flavour (tuck it away, make some noise): the AI doesn't put up a roll nothing rides on. The DM still can.
  if (!isAttack && by === "ai") {
    const spec0 = parseCheckSpec({ check: a.check, skill: a.skill, ability: a.ability, type: a.type });
    const live = activeCombat(ctx.campaignId);
    const foeNames = (live?.combatants ?? []).filter((x: any) => !x.isPc).map((x: any) => String(x.name));
    const why = spec0 ? flavourNoRoll(String(a.reason ?? ""), { verdict: "check", check: { type: spec0.type, dc: Math.round(Number(a.dc)) || 12 } }, { foeNames }) : null;
    if (why) {
      return { ok: true, data: { noRoll: true, instruction: `${why} Narrate ${ch.name} doing it in one or two sentences — no check, no DC.` } };
    }
  }
  let r: StoredRuling;
  if (isAttack) {
    // The engine owns turn order: in a classic fight the AI can't put up an attack card out of turn
    // (an action card that only a human DM could "allow anyway" would stall an AI-run table).
    if (by === "ai") {
      const live = activeCombat(ctx.campaignId);
      const st: any = live ? combatSvc.getCombat(live.id) : null;
      if (st && st.status === "active") {
        const plan = getSimPlan(st.id);
        if (plan && (plan.phase === "planning" || plan.phase === "reactions" || plan.phase === "resolving")) {
          return { ok: false, error: `A simultaneous round is being planned — ${ch.name} picks the attack on their phone (intent picker). Don't request it; describe the scene and wait.` };
        }
        const up = st.combatants[st.turnIndex];
        if (up && up.id !== ch.id && up.name !== ch.name) {
          return { ok: false, error: `It isn't ${ch.name}'s turn — ${up.name} is up (initiative order). ${up.isPc ? `Ask ${up.name} what they do.` : `Run ${up.name}'s turn (attack with roll_dice, then next_turn).`} ${ch.name} attacks on their own turn.` };
        }
      }
    }
    const t = targetFor(ctx, a.target);
    if ("error" in t) return { ok: false, error: t.error ?? "No target" };
    // Round 9: a spell attack (Fire Bolt, Guiding Bolt…) uses the caster's spell attack bonus and the spell's damage.
    const sw = a.spell ? spellAttackPick(ctx.registry, ch, String(a.spell)) : null;
    if (a.spell && !sw) return { ok: false, error: `${ch.name} has no spell attack called "${a.spell}" ready.` };
    const w = sw ?? (a.weapon === "unarmed" ? unarmedStrike(ch.sheet) : a.weapon === "shield" ? shieldBash(ch.sheet) : pcWeaponAttack(ctx.registry, ch, a.weapon));
    r = createCheckRequest(ctx.db, {
      campaignId: ctx.campaignId,
      sessionId: ctx.sessionId,
      character: { id: ch.id, name: ch.name, ownerUserId: ch.ownerUserId },
      userId: ch.ownerUserId ?? ctx.userId,
      attack: { ...w, targetId: t.target.id, targetName: t.target.name, ac: t.ac },
      mode,
      modeReason: a.mode_reason ?? null,
      by,
      inCombat: true,
      meta: sceneMeta(ctx),
    });
  } else {
    const spec = parseCheckSpec({ check: a.check, skill: a.skill, ability: a.ability, type: a.type });
    if (!spec) return { ok: false, error: `Name the check: a skill (Perception, Athletics, Stealth…), an ability (Strength…), or "<Ability> save" — got "${a.check}"` };
    const dc = Math.round(Number(a.dc)) || 12;
    r = createCheckRequest(ctx.db, {
      campaignId: ctx.campaignId,
      sessionId: ctx.sessionId,
      character: { id: ch.id, name: ch.name, ownerUserId: ch.ownerUserId },
      userId: ch.ownerUserId ?? ctx.userId,
      check: spec,
      dc,
      mode,
      modeReason: a.mode_reason ?? null,
      reason: a.reason ?? null,
      onSuccess: a.on_success ?? null,
      onFailure: a.on_failure ?? null,
      by,
      meta: sceneMeta(ctx),
    });
  }
  return {
    ok: true,
    data: {
      card: `${r.ruling.attack ? `${r.ruling.attack.weapon} attack vs ${r.ruling.attack.targetName}` : `${r.ruling.check?.skill ?? r.ruling.check?.ability} ${r.ruling.check?.type === "save" ? "save" : "check"} DC ${r.ruling.check?.dc}`} — on ${ch.name}'s phone`,
      rulingId: r.id,
      replaced: already ? true : undefined,
      instruction: `A roll card is now on ${ch.name}'s phone. In one short sentence set up the stakes, then STOP. Do not roll for ${ch.name}, do not narrate the result, do not call roll_dice or apply_damage for it — the engine rolls when they tap Roll and you will narrate the result then.`,
    },
  };
}

/**
 * roll_dice guard (B19): a d20 roll the model made for a PC's skill check / save becomes a roll card
 * instead. Returns null when the roll is fine to make (monsters, damage, NPCs, no PC check).
 */
export function guardPcRoll(args: any, ctx: Ctx): ReturnType<typeof requestCheckTool> | null {
  if (!ctx.db || !ctx.sessionId || !ctx.campaignId) return null;
  let pcs: { id: string; name: string }[] = [];
  try {
    pcs = listCharactersForCampaign(ctx.db, ctx.campaignId).map((p) => ({ id: p.id, name: p.name }));
  } catch {
    return null;
  }
  const hit = pcCheckFromRoll({ expr: String(args?.expr ?? ""), reason: String(args?.reason ?? "") }, pcs, ctx.characterId);
  if (!hit) return null;
  const ch = getCharacter(ctx.db, hit.characterId);
  if (!ch) return null;
  const check = hit.check.skill ?? `${hit.check.ability} ${hit.check.type === "save" ? "save" : "check"}`;
  const out = requestCheckTool({ character: ch.name, check, dc: hit.dc ?? 12, reason: String(args?.reason ?? "").replace(/\bDC\s*\d+\b/i, "").trim() }, ctx, "ai");
  if (out.ok) out.data.note = `You tried to roll ${ch.name}'s check yourself — players roll their own checks. Converted into a roll card instead (use request_check next time).`;
  return out;
}
