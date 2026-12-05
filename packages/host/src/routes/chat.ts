import { listSecurityAudit } from "../services/event-log.js";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { OllamaClient } from "../ai/ollama.js";
import { requireAuth } from "./auth.js";
import { getSession, touchSession } from "../services/sessions.js";
import { getCampaign } from "../services/campaigns.js";
import { appendEvent } from "../services/event-log.js";
import { publish, type StreamAudience } from "../services/realtime.js";
import { runDmTurn } from "../ai/loop.js";
import { currentTurn, linkAiTurn } from "../ai/memory/store.js";
import { describeCharacter, recentTableLog } from "../ai/character-summary.js";
import { getCharacter, isCampaignDm, listCharactersForCampaign, saveSheet } from "../services/characters.js";
import type { SceneService } from "../services/scene-art.js";
import { codexFor } from "../services/codex.js";
import { activeCombat, isCampaignMember, recordCombat } from "./table.js";
import { sessionZeroGuidance, noteAiTurn } from "../services/session-zero.js";
import { consequencesSummary, deedFromRuling, recordDeed } from "../services/consequences.js";
import { constrainRulingForSpells, spellRangeProblem, spellRulingPrompt, spellsInAction } from "../services/spell-ruling.js";
import { castFromSpellbook } from "../services/spellbook.js";
import { flavourNoRoll } from "../services/flavour-guard.js";
import { fullHpWaste, healOptions, isHealQuestion } from "../services/heal-help.js";
import { canonicalSpellNames, mageHandCreatureRefusal, plainSpellUse, rollPlainUse, type PlainSpellUse } from "../services/spell-guards.js";
import { attackIntent, attackRuling, isEscape, shieldBash, startsFightRuling, unarmedStrike } from "../services/attack-guard.js";
import { alignRoundNarration, claimsCleanEscape } from "@tableforge/shared";
import { obscuredSightProblem } from "../services/sight-guard.js";
import { encounterMonstersFor, pacingAfterReply, pacingFor, pacingStep, savePacing } from "../services/pacing.js";
import { executeMapTool } from "../ai/map-tools.js";
import { updateCharacterHp } from "../services/characters.js";
import { constrainThrowRuling } from "../services/throw-ruling.js";
import { diffSnapshots, logAiTurn, overrideContext, snapshotCampaign, withAiLog } from "../services/ai-log.js";
import { getTableSettings } from "../services/table-settings.js";
import { presetModels, withPreset } from "../ai/presets.js";
import * as combatService from "../services/combat.js";
import { draftProposal, listProposals, getProposal, decideProposal, COPILOT_PENDING_LINE, COPILOT_OFFLINE_LINE, type TargetLookup } from "../services/copilot-proposals.js";
import { tutorialFor } from "../services/tutorial.js";
import { canSpend, isTravelIntent, refereeWorthy, slotForCost, rollMathLine, attackFx, slotsRemaining, type EconomySlot, type Ruling } from "@tableforge/shared";
import { afterDmTurnTravel, describePending, travelHint } from "../services/scene-travel.js";
import { getAdventureState } from "../services/adventures.js";
import { spotlightFor } from "../services/spotlight.js";
import { campaignsWithHeld, countHeld, dropHeldExceptLatest, pushHeld, shiftHeld } from "../services/held-actions.js";
import { configureSimDriver, emitFx } from "../services/sim-driver.js";
import { getSimPlan, acOf, resolveSpellTargets, crossTurn } from "../services/simultaneous.js";
import { getActiveMap, saveMap } from "../services/battlemap.js";
import { entityBySlug } from "./battlemap.js";
import { spellbookContext, spellbookView } from "../services/spellbook.js";
import { pcWeaponAttack, requestCheckTool } from "../ai/check-tools.js";
import { chatSpellIntent } from "../services/spell-attack.js";
import type { UnresolvedAttack } from "../ai/reply-guards.js";
import { aimPreview, featureAimProfile, helpAimProfile, houseFeatureProfiles, hpStatus, modOf, profBonusFor, shoveAimProfile, shoveSaveDc, spellAimProfile, spellTargeting, weaponAimProfile, turnResources, type AimProfile } from "@tableforge/shared";
import { resolveHouseFeature } from "../services/house-combat.js";
import { editionOf } from "../catalog/edition-check.js";
import { recordStabilized, resolveHelp, resolveShove } from "../services/shove-help.js";
import { pcHasShield } from "./simultaneous.js";
import {
  adjudicate,
  checkModifier,
  rulingMath,
  helpContextForRuling,
  rulingMathWithHelp,
  dmRuling,
  getRuling,
  newStoredRuling,
  pendingRulings,
  pendingRulingsForCampaign,
  publicRuling,
  recentRulings,
  resolveStoredRuling,
  rulingCue,
  rulingEventPayload,
  saveRuling,
  type EffectApplier,
  type StoredRuling,
} from "../services/referee.js";
import { applyWorldEffects, tickWorld, worldContextLine } from "../services/world.js";
import { autoMonsterTurn } from "../services/tactics.js";

export function createChatRoutes(
  db: Db,
  registry: CatalogRegistry,
  sessionSecret: string,
  ollama: OllamaClient,
  scenes?: SceneService,
  extras?: {
    artLibrary?: import("../services/art-library.js").ArtLibrary;
    lookahead?: import("../services/lookahead.js").LookaheadService;
  },
) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const autoTurns = new Set<string>();
  /** One AI turn at a time per campaign, so each turn's world changes are captured as one undoable ruling. */
  const turnLocks = new Map<string, Promise<unknown>>();

  /**
   * Phase 2.2: new actions that arrive while a roll is still pending wait here (per campaign) and
   * play, in order, once every pending ruling is resolved or cancelled.
   */
  // Persisted (services/held-actions.ts): a host restart keeps the queue.
  const draining = new Set<string>();
  /** Latest non-quiet player line for a campaign. Older queued turns do not get a second reply. */
  const latestPlayer = new Map<string, number>();
  const staleTurn = (campaignId: string, gen: number) => gen !== 0 && latestPlayer.get(campaignId) !== gen;
  async function drainHeld(campaignId: string) {
    if (draining.has(campaignId)) return;
    draining.add(campaignId);
    try {
      for (const old of dropHeldExceptLatest(db, campaignId)) {
        const session = getSession(db, old.sessionId);
        if (session) appendEvent(db, session.id, "player_message", { userId: old.userId, text: old.message, stale: true });
      }
      for (;;) {
        if (!countHeld(db, campaignId)) break;
        if (pendingRulingsForCampaign(db, campaignId).filter((r) => economyFor(r)?.ok !== false).length) break;
        const next = shiftHeld(db, campaignId);
        if (!next) break;
        const session = getSession(db, next.sessionId);
        const campaign = getCampaign(db, campaignId);
        if (!session || session.status !== "active" || !campaign) continue;
        appendEvent(db, session.id, "action_released", { userId: next.userId, text: "The held action plays now." });
        await dmTurn(session, campaign, next.userId, next.message).catch(() => null);
      }
    } finally {
      draining.delete(campaignId);
    }
  }

  function withCampaignLock<T>(campaignId: string, fn: () => Promise<T>): Promise<T> {
    const prev = turnLocks.get(campaignId) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    turnLocks.set(campaignId, run);
    void run.catch(() => {}).finally(() => {
      if (turnLocks.get(campaignId) === run) turnLocks.delete(campaignId);
    });
    return run;
  }

  /**
   * Throttled stream publisher (~20 updates/s): every delta carries the full visible text so a late joiner or a
   * dropped frame catches up; the first narrator sentence (lead, for early TTS) and resets go out immediately.
   */
  function narrationPublisher(campaignId: string, sessionId: string, streamId: string, audience: StreamAudience) {
    let pending: { text: string; lead: string | null } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastLead: string | null = null;
    let sent = false;
    const send = (phase: "delta" | "reset" | "status" | "done", text: string, lead: string | null) => {
      publish(campaignId, { type: "stream", sessionId, streamId, phase, text, lead, audience });
    };
    const flush = () => {
      timer = null;
      if (!pending) return;
      send("delta", pending.text, pending.lead);
      sent = true;
      pending = null;
    };
    return {
      push: (ev: { phase: "delta" | "reset" | "status"; text: string; lead: string | null }) => {
        if (ev.phase === "status") {
          // Status lines ("The DM is rolling…") go out right away; the client shows them until narration arrives.
          if (timer) flush();
          send("status", ev.text, null);
          sent = true;
          return;
        }
        if (ev.phase === "reset") {
          pending = null;
          if (timer) clearTimeout(timer), (timer = null);
          lastLead = null;
          send("reset", "", null);
          return;
        }
        pending = { text: ev.text, lead: ev.lead };
        if (ev.lead && ev.lead !== lastLead) {
          lastLead = ev.lead;
          if (timer) clearTimeout(timer);
          flush();
        } else if (!timer) timer = setTimeout(flush, 50);
      },
      done: () => {
        if (timer) clearTimeout(timer);
        timer = null;
        pending = null;
        if (sent) send("done", "", null);
      },
    };
  }

  type TurnOpts = { cue?: string; audience?: StreamAudience; lockedTools?: Record<string, string> };
  function dmTurn(session: any, campaign: any, userId: string, message: string, quiet = false, opts: TurnOpts = {}): Promise<any> {
    const gen = quiet ? 0 : (latestPlayer.set(campaign.id, (latestPlayer.get(campaign.id) ?? 0) + 1), latestPlayer.get(campaign.id)!);
    return withCampaignLock(campaign.id, () => dmTurnLocked(session, campaign, userId, message, quiet, opts, gen)).then((out) => {
      // A DM turn that leaves a monster up (the goblins won initiative) hands the turn to the engine.
      if (!out?.stale) setTimeout(() => void runMonsterTurns(campaign, session, userId, null).catch(() => null), 50);
      return out;
    });
  }
  /**
   * At AI-DM tables the server owns the classic combat loop: every consecutive monster turn is
   * resolved mechanically (tactics planner: move, attack roll vs AC, damage), then one AI narration
   * beat. Used by "End my turn" and after any DM turn that leaves a monster up (e.g. a fight that
   * opens with the goblins winning initiative) — Phase 3 smoke fix.
   */
  async function runMonsterTurns(campaign: any, session: any, userId: string, wasName: string | null): Promise<{ acting: boolean; nowUp: string | null }> {
    const id = campaign.id;
    if (!(campaign.dmMode === "ai_alone" || campaign.dmMode === "ai_outline") || autoTurns.has(id) || tutorialFor(db)?.isActive(id)) return { acting: false, nowUp: null };
    const live = activeCombat(id);
    const st0 = live ? combatService.getCombat(live.id) : null;
    if (!st0 || st0.status !== "active") return { acting: false, nowUp: null };
    const plan = getSimPlan(st0.id);
    if (plan && plan.phase !== "done") return { acting: false, nowUp: null };
    const first: any = st0.combatants[st0.turnIndex];
    if (!first || first.isPc) return { acting: false, nowUp: null };
    autoTurns.add(id);
    const wctx = { db, registry, catalogId: campaign.catalogId, campaignId: id, sessionId: session.id, userId, characterId: null };
    const lines: string[] = [];
    try {
      for (let i = 0; i < 12; i++) {
        const fight = activeCombat(id);
        const cur = fight ? combatService.getCombat(fight.id) : null;
        const who: any = cur?.combatants[cur.turnIndex];
        if (!who || who.isPc) break;
        const r = await autoMonsterTurn(wctx, { silent: true }).catch(() => null);
        if (!r) break;
        lines.push(...r.lines);
      }
      const fight = activeCombat(id);
      const cur = fight ? combatService.getCombat(fight.id) : null;
      const now: any = cur?.combatants[cur.turnIndex];
      const beat =
        lines.length > 0
          ? `[Table cue, not a player] Monster round already resolved by the engine (do NOT roll_dice, apply_damage, or next_turn again). Beats:\n${lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}\nNarrate these as ONE vivid beat. ${now?.isPc ? `Then ask ${now.name} what they do.` : now ? `${now.name} is up.` : "Continue."}`
          : `[Table cue, not a player] ${wasName ?? "Someone"} ended their turn. ${now?.name ?? first.name} is up.${now && !now.isPc ? " Run its turn (roll, damage, next_turn) until a player is up." : now?.isPc ? ` Ask ${now.name} what they do.` : ""}`;
      const settled = "The monsters' turns were already resolved by the engine — just narrate them.";
      void dmTurn(session, campaign, userId, beat, true, lines.length ? { lockedTools: { roll_dice: settled, apply_damage: settled, next_turn: settled, request_check: settled } } : {})
        .catch(() => {
          if (lines.length) appendEvent(db, session.id, "assistant_message", { text: lines.join(" "), auto: true, montage: true });
        })
        .finally(() => autoTurns.delete(id));
      return { acting: true, nowUp: now?.name ?? null };
    } catch {
      autoTurns.delete(id);
      return { acting: false, nowUp: null };
    }
  }


  async function dmTurnLocked(session: any, campaign: any, userId: string, message: string, quiet = false, opts: TurnOpts = {}, gen = 0) {
    const sessionId = session.id;
    // Tutorial campaigns: the scripted director answers (always when scripted; during the fight otherwise).
    const scripted = tutorialFor(db)?.intercept(campaign.id, sessionId, userId, message, quiet);
    if (scripted) return scripted as any;
    // Log the player's line now, not after the referee ruling and memory lookup: a reload or a dropped
    // phone during "Consulting the rules…" otherwise showed the story without the line they just sent.
    const playerLogged = !quiet;
    if (playerLogged) appendEvent(db, sessionId, "player_message", { text: message, userId });
    // A newer player line is already waiting. Keep this one in the log and do not answer it again.
    if (staleTurn(campaign.id, gen)) return { assistantText: "", toolTraces: [], stale: true };
    const chars = listCharactersForCampaign(db, campaign.id);
    const ownedChars = chars.filter((ch) => ch.ownerUserId === userId);
    const pool = ownedChars.length ? ownedChars : chars;
    const named = pool.find((ch) => new RegExp(`\\b${ch.name.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\b`, "i").test(message));
    const owned = named ?? [...pool].sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))[0] ?? chars[0] ?? null;

    // Everything from here (referee effects + the AI's tool calls) is one undoable AI-log entry.
    const before = snapshotCampaign(db, campaign.id);
    // Anything-goes referee: a stunt / trick / risky action becomes a structured ruling first.
    let ruling: StoredRuling | null = null;
    let cue = opts.cue;
    const mine = (owned && owned.ownerUserId === userId ? owned : null) ?? chars.find((ch) => ch.ownerUserId === userId) ?? null;
    // Live narration to the table (AI narration is public; opts.audience narrows it, e.g. a DM-only cue).
    const streamId = `st-${crypto.randomUUID()}`;
    const live = narrationPublisher(campaign.id, sessionId, streamId, opts.audience ?? "table");
    if (!quiet && mine && refereeWorthy(message)) {
      live.push({ phase: "status", text: "Consulting the rules…", lead: null });
      try {
        ruling = await postRuling(session, campaign, userId, mine, message);
        cue = rulingCue(ruling, "posted");
      } catch {
        ruling = null;
      }
    }

    // Round 7 (fights sooner): a plain attack in chat isn't a referee stunt, so the fight it starts was left to the
    // model, which often just narrated a hit with no dice. Start it on the engine, as the referee path does.
    let justStarted = false;
    let unresolvedAttack: UnresolvedAttack | undefined;
    let engineReply: string | null = null;
    if (!quiet && mine && isEscape(message) && activeCombat(campaign.id)) {
      const running = activeCombat(campaign.id)!;
      try {
        recordCombat(db, campaign.id, combatService.endCombat(running.id));
      } catch {
        /* already over */
      }
      engineReply = `${mine.name.split(/\s+/)[0]} and the party break away. The fight is over.`;
    }
    if (!quiet && mine && !ruling && !engineReply && !activeCombat(campaign.id) && !isEscape(message)) {
      const mapFoes: any[] = (getActiveMap(db, campaign.id)?.tokens ?? []).filter((t: any) => t.kind === "monster" && !t.hidden && (t.hp == null || t.hp > 0));
      const intent = attackIntent(message, mapFoes.map((t) => t.name), { inFight: false });
      const started = intent ? await startFightFromAttack(session, campaign, userId, mine, message, mapFoes, intent.targetWord ?? null) : null;
      if (started) {
        justStarted = true;
        unresolvedAttack = { fallback: "The fight is on — the dice will decide how that first blow lands." };
        cue = [
          cue,
          `[Engine cue, not a player] ${mine.name} attacked, so the engine started the fight and rolled initiative (${String(started.initiative ?? "").slice(0, 300)}). Don't narrate the attack's result: in one or two sentences show the foes reacting, then whoever is up acts — a player rolls their attack on their own turn. ${started.next ?? ""}`,
        ].filter(Boolean).join("\n\n");
      }
    }

    // Round 7: in a running fight, a plain weapon attack in chat is an attack roll — the engine puts the card up (turn
    // order enforced) instead of leaving it to the model, which sometimes narrated a kill with no dice. The DM then
    // only narrates, with no functions offered (a much smaller prompt).
    let narrateOnly = false;
    // Round 10: an attack or spell out of turn gets a fixed engine line and no model call (the model kept narrating
    // the blow or the spell anyway).
    const holdLine = (who: string, up: string) => `${who.split(/\s+/)[0]}, hold that thought — it's ${up}${/s$/i.test(up) ? "'" : "'s"} turn.`;
    if (!quiet && mine && !ruling && !justStarted && !engineReply) {
      try {
        const live = activeCombat(campaign.id);
        const st: any = live ? combatService.getCombat(live.id) : null;
        const foes: any[] = st && st.status === "active" ? st.combatants.filter((c: any) => !c.isPc && c.side !== "ally" && c.hp > 0) : [];
        const spell = foes.length ? chatSpellIntent(registry, mine, message, foes.map((f) => f.name)) : null;
        const intent = foes.length && !spell ? attackIntent(message, foes.map((f) => f.name), { inFight: true }) : null;
        if (spell) {
          // Round 9: a damaging spell at a foe is rolled by the engine too — an attack card for a spell attack, the
          // target's save for a save spell. The turn order and the slot are the engine's, never the model's.
          const n = String(spell.targetWord ?? "").toLowerCase();
          const t = foes.find((f) => f.name.toLowerCase() === n) ?? (n ? foes.find((f) => f.name.toLowerCase().includes(n.replace(/s$/, ""))) : undefined) ?? foes[0];
          const up = st.combatants[st.turnIndex];
          const plan = getSimPlan(st.id);
          const engineCtx = { db, registry, catalogId: campaign.catalogId, campaignId: campaign.id, sessionId, userId, characterId: mine.id, rng: Math.random } as any;
          let line: string;
          if (plan && (plan.phase === "planning" || plan.phase === "reactions" || plan.phase === "resolving")) {
            line = `A simultaneous round is being planned — ${mine.name} picks ${spell.name} on their phone (intent picker). Say so in one sentence; no result.`;
            unresolvedAttack = { fallback: `Pick ${spell.name} on your phone — the dice decide how it lands.` };
          } else if (up && up.id !== mine.id && up.name !== mine.name) {
            line = `It isn't ${mine.name}'s turn — ${up.name} is up (initiative order).`;
            engineReply = holdLine(mine.name, up.name);
            unresolvedAttack = { fallback: "Hold that spell until your turn comes around." };
          } else if (spell.kind === "attack") {
            let castErr: string | null = null;
            try {
              castFromSpellbook(db, registry, mine.id, { slug: spell.slug, sessionId });
            } catch (e: any) {
              castErr = (e?.errors ?? [e?.message ?? "can't cast that now"]).join("; ");
            }
            const out = castErr ? ({ ok: false, error: `${mine.name} can't cast ${spell.name}: ${castErr}.` } as const) : requestCheckTool({ character: mine.name, check: "attack", target: t.name, spell: spell.slug }, engineCtx, "ai");
            appendEvent(db, sessionId, "tool_result", { name: "request_check", args: { character: mine.name, check: "attack", target: t.name, spell: spell.slug }, result: out, by: "engine" });
            line = out.ok ? `${out.data.card}. ${out.data.instruction}` : `${out.error} Say so in one or two sentences, in character; no dice, no result.`;
            unresolvedAttack = { fallback: out.ok ? `Roll the ${spell.name} attack on your card — the dice decide how it lands.` : "The spell fizzles before it forms." };
          } else {
            let res: { spell: string; lines: string[] } | null = null;
            let castErr: string | null = null;
            const hpBefore = Number(t.hp);
            try {
              res = resolveSpellTargets(st.id, mine.id, spell.slug, [t.id], { ...engineCtx, fx: (list: any) => emitFx(campaign.id, list) });
            } catch (e: any) {
              castErr = (e?.errors ?? [e?.message ?? "can't cast that now"]).join("; ");
            }
            if (res) {
              if (canSpend(st, mine.id, "action").ok) combatService.combatSpend(st.id, mine.id, "action", spell.name);
              const after = combatService.getCombat(st.id);
              if (after) recordCombat(db, campaign.id, after);
              appendEvent(db, sessionId, "tool_result", { name: "cast_spell", args: { character: mine.name, spell: spell.slug, target: t.name }, result: { ok: true, data: { lines: res.lines } }, by: "engine" });
              const hpAfter = Number(after?.combatants.find((c: any) => c.id === t.id)?.hp ?? hpBefore);
              const result = hpAfter >= hpBefore ? `${t.name} is unharmed — no damage at all.` : hpAfter <= 0 ? `${t.name} drops (${hpBefore - hpAfter} damage).` : `${t.name} takes ${hpBefore - hpAfter} damage and is still up.`;
              line = `${mine.name} cast ${res.spell} at ${t.name}; the engine already rolled ${t.name}'s saving throw and applied the damage (do NOT roll or apply damage again):\n${res.lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}\nResult: ${result}\nNarrate exactly this result in two or three sentences, then hand the turn back to ${mine.name}.`;
              // The narration may not contradict the engine: no harm on a clean save, no kill on a survivor.
              if (hpAfter >= hpBefore) unresolvedAttack = { fallback: `${t.name} shrugs off the ${res.spell}.` };
              else if (hpAfter > 0) unresolvedAttack = { fallback: `${t.name} reels but stays up.`, keepHarm: true };
            } else {
              line = `${mine.name} can't cast ${spell.name}: ${castErr}. Say so in one or two sentences, in character; no dice, no result.`;
              unresolvedAttack = { fallback: "The spell fizzles before it forms." };
            }
          }
          cue = [cue, `[Engine cue, not a player] ${line}`].filter(Boolean).join("\n\n");
          narrateOnly = true;
        } else if (intent) {
          const n = String(intent.targetWord ?? "").toLowerCase();
          const t = foes.find((f) => f.name.toLowerCase() === n) ?? foes.find((f) => f.name.toLowerCase().includes(n.replace(/s$/, ""))) ?? foes[0];
          const out = requestCheckTool({ character: mine.name, check: "attack", target: t.name, ...(intent.weaponWord ? { weapon: intent.weaponWord } : {}) }, { db, registry, catalogId: campaign.catalogId, campaignId: campaign.id, sessionId, userId, characterId: mine.id, rng: Math.random } as any, "ai");
          appendEvent(db, sessionId, "tool_result", { name: "request_check", args: { character: mine.name, check: "attack", target: t.name }, result: out, by: "engine" });
          const upNow = st.combatants[st.turnIndex];
          if (!out.ok && upNow && upNow.id !== mine.id && upNow.name !== mine.name && /isn't .*'s turn/.test(out.error)) engineReply = holdLine(mine.name, upNow.name);
          cue = [cue, out.ok ? `[Engine cue, not a player] ${out.data.card}. ${out.data.instruction}` : `[Engine cue, not a player] ${out.error} Say so in one or two sentences, in character; no dice, no result.`].filter(Boolean).join("\n\n");
          narrateOnly = true;
          unresolvedAttack = { fallback: out.ok ? "Roll the attack on your card — the dice decide how it lands." : "Hold that blow until your turn comes around." };
        }
      } catch {
        /* best-effort: the model still runs the turn with its functions */
      }
    }

    // Phase 2.2: the party trying to leave gets a nudge to move the adventure scene (or to wait on a roll).
    if (!quiet) {
      const hint = travelHint(db, campaign.id, message);
      if (hint) cue = [cue, hint].filter(Boolean).join("\n\n");
    }

    // Outline pacing: nudge a beat that overstays, and start a stalled encounter beat's fight on the engine.
    const paced = !quiet && String(campaign.dmMode ?? "").startsWith("ai") && Boolean(campaign.dmDocs?.outlineMarkdown);
    if (paced) {
      try {
        const p = pacingFor(registry, campaign);
        const step = pacingStep(p.beats, p.state, { playerText: message, inCombat: Boolean(activeCombat(campaign.id)) });
        savePacing(campaign.id, step.state);
        if (step.startFight && !activeCombat(campaign.id)) {
          const res = await executeMapTool("start_encounter", { monsters: step.startFight.map((m) => ({ monster: m.monster, count: m.count })), scene: session.sceneSummary ?? undefined }, { rng: Math.random, characterId: mine?.id ?? null, userId, campaignId: campaign.id, sessionId, catalogId: campaign.catalogId, db, registry });
          if (res.ok) {
            savePacing(campaign.id, { ...step.state, fought: true });
            appendEvent(db, sessionId, "dm_world", { label: "Pacing: the engine started the outline's encounter", applied: [String(res.data?.initiative ?? "").slice(0, 300)], reactions: [] });
            cue = [cue, `[Pacing cue, not a player] The outline's encounter starts NOW — the engine already placed ${step.startFight.map((m) => `${m.count} ${m.name}`).join(", ")} and rolled initiative (${res.data?.initiative ?? ""}). Answer the player's line in one sentence, then narrate the foes bursting in. ${res.data?.next ?? ""}`].filter(Boolean).join("\n\n");
          }
        } else if (step.cue) {
          cue = [cue, step.cue].filter(Boolean).join("\n\n");
        }
      } catch {
        /* pacing is best-effort */
      }
    }

    if (engineReply) {
      if (staleTurn(campaign.id, gen)) return { assistantText: "", toolTraces: [], stale: true };
      const ev = appendEvent(db, sessionId, "assistant_message", { text: engineReply, engine: true, streamId });
      live.done();
      return { assistantText: engineReply, toolTraces: [], engine: true, eventId: ev.id, streamId };
    }

    {
      const settings = getTableSettings(db, campaign.id);
      let assistantEventId: string | null = null;
      if (!ruling) live.push({ phase: "status", text: "The DM is thinking…", lead: null });
      const out: any = await runDmTurn(
        { sessionId, userId, playerText: message, quiet, cue, lockedTools: opts.lockedTools, playerLogged, narrateOnly, unresolvedAttack },
        {
          ollama: withPreset(ollama, "smart"), // Smart-only table DM (Phase 1.5)
          loadContext: async () => ({
            campaignId: campaign.id,
            catalogId: campaign.catalogId,
            dmMode: campaign.dmMode as any,
            outlineMarkdown: campaign.dmDocs.outlineMarkdown,
            bibleMarkdown: campaign.dmDocs.bibleMarkdown,
            sceneSummary: session.sceneSummary,
            characterId: owned?.id ?? null,
            characterSummary: describeCharacter(owned as any, registry),
            tableLog: recentTableLog(db, sessionId),
            codexSummary: [codexFor(db)?.dmSummary(campaign.id), consequencesSummary(db, campaign.id)].filter(Boolean).join("\n\n") || undefined,
            tableGuidance: sessionZeroGuidance(db, campaign.id),
            overrides: overrideContext(db, campaign.id) || undefined,
            spotlight: (() => {
              try {
                return spotlightFor(db, campaign.id, sessionId).nudge;
              } catch {
                return null;
              }
            })(),
          }),
          appendEvents: async (events) => {
            if (staleTurn(campaign.id, gen)) return;
            for (const e of events) {
              const said = e.payload && typeof (e.payload as { text?: unknown }).text === "string" ? String((e.payload as { text: string }).text) : "";
              if (e.kind === "assistant_message" && said) {
                let text = said;
                if (/already resolved by the engine/.test(message)) {
                  const beats = message.split("\n").filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, ""));
                  text = alignRoundNarration(beats, text).text;
                }
                e.payload = { ...(e.payload as object), text };
                if (claimsCleanEscape(text)) {
                  const running = activeCombat(campaign.id);
                  if (running && combatService.getCombat(running.id)?.status === "active") {
                    try {
                      recordCombat(db, campaign.id, combatService.endCombat(running.id));
                    } catch {
                      /* already over */
                    }
                  }
                }
              }
              const ev = appendEvent(db, sessionId, e.kind, e.payload);
              if (e.kind === "assistant_message") assistantEventId = ev.id;
            }
          },
          db,
          registry,
          scenes,
          artLibrary: extras?.artLibrary,
          lookahead: extras?.lookahead,
          onStream: (ev) => {
            if (!staleTurn(campaign.id, gen)) live.push(ev);
          },
          streamId,
        },
      ).finally(live.done);
      if (staleTurn(campaign.id, gen)) return { assistantText: "", toolTraces: [], stale: true, streamId };
      // Tagged dialogue speakers the DM named without introduce_npc get a lightweight record.
      try {
        const fight = activeCombat(campaign.id);
        codexFor(db)?.noteSpeakers(campaign.id, sessionId, out.segments as any, [
          ...chars.map((ch) => ch.name),
          ...((fight?.combatants ?? []) as any[]).map((x) => x.name),
        ]);
      } catch {
        /* best-effort */
      }
      // Phase 2.2: the story left the scene without adventure_scene → move it (sure) or ask the DM (unsure).
      try {
        const travel = afterDmTurnTravel(
          { db, registry, scenes, userId, sessionId },
          { campaignId: campaign.id, playerText: quiet ? "" : message, narration: out.assistantText ?? "", toolTraces: out.toolTraces ?? [], inCombat: Boolean(activeCombat(campaign.id)) },
        );
        if (travel) out.travel = travel.moved ? { moved: travel.moved.scene.id, title: travel.moved.scene.title } : { suggested: travel.suggested?.sceneId, title: travel.suggested?.title, deferred: travel.deferred };
      } catch {
        /* travel detection is best-effort */
      }
      if (paced) {
        try {
          const p = pacingFor(registry, campaign);
          savePacing(campaign.id, pacingAfterReply(p.beats, p.state, out.assistantText ?? "", Boolean(activeCombat(campaign.id))));
        } catch {
          /* best-effort */
        }
      }
      const summary = (out.assistantText || session.sceneSummary).slice(0, 500);
      touchSession(db, sessionId, summary);
      noteAiTurn(db, campaign.id);
      // DM override: everything this AI turn changed in the world is one ruling the DM can undo or overrule.
      let overrideId: string | null = null;
      try {
        const effects = diffSnapshots(before, snapshotCampaign(db, campaign.id));
        const ruling = logAiTurn(db, {
          campaignId: campaign.id,
          sessionId,
          source: quiet ? "dm_cue" : "dm_turn",
          title: quiet ? "AI turn (table cue)" : message,
          effects,
          eventId: assistantEventId,
        });
        overrideId = ruling?.id ?? null;
        if (ruling) linkAiTurn(db, campaign.id, ruling.id, currentTurn(db, campaign.id));
      } catch {
        /* logging never breaks a turn */
      }
      if (ruling) out.ruling = viewOf(getRuling(db, ruling.id) ?? ruling, false);
      return { ...out, overrideId, eventId: assistantEventId, streamId };
    }
  }

  /** World effects from a ruling → the reactive world. Enemy reactions come back marked secret. */
  const applier =
    (catalogId: string): EffectApplier =>
    async (effects, c) => {
      const rep = await applyWorldEffects({ db, registry, catalogId, campaignId: c.campaignId, sessionId: c.sessionId, userId: c.userId, characterId: c.characterId }, effects, { label: c.ruling.ruling.summary });
      return [...rep.applied, ...rep.reactions.map((r) => `(secret — players can't see this) ${r.text}`)];
    };

  /** Referee consequences → reputation: a resolved spectacle becomes a public deed with a rumor. */
  function noteDeed(r: StoredRuling) {
    try {
      const deed = deedFromRuling(r as any);
      if (deed) recordDeed(db, r.campaignId, r.sessionId, deed, "referee");
    } catch {
      /* best-effort */
    }
  }

  /**
   * Action economy for a ruling in a running fight: the slot its time cost uses (action, bonus
   * action, reaction) and whether the actor still has it. Null outside a fight / for free actions.
   */
  function economyFor(r: Pick<StoredRuling, "campaignId" | "characterId" | "ruling">): { slot: EconomySlot; ok: boolean; reason?: string; waitTurn?: boolean; nowUp?: string; turnsAway?: number } | null {
    const slot = slotForCost(r.ruling.time?.cost);
    if (!slot || !r.characterId || r.ruling.verdict === "impossible") return null;
    const live = activeCombat(r.campaignId);
    const st = live ? combatService.getCombat(live.id) : null;
    if (!st || st.status !== "active" || !st.combatants.some((c) => c.id === r.characterId)) return null;
    const chk = canSpend(st, r.characterId, slot);
    if (chk.ok) return { slot, ok: true };
    // Not their turn (vs. a slot already spent): the card simply waits and unlocks on their turn.
    const mine = st.combatants.findIndex((c) => c.id === r.characterId);
    if (slot !== "reaction" && mine >= 0 && st.turnIndex !== mine) {
      const n = st.combatants.length;
      let away = 0;
      for (let k = 1; k <= n; k++) {
        const c = st.combatants[(st.turnIndex + k) % n];
        if (!c) continue;
        if (c.id === r.characterId) break;
        if (c.isPc || c.hp > 0) away++;
      }
      const up = st.combatants[st.turnIndex];
      return { slot, ok: false, reason: chk.reason, waitTurn: true, nowUp: up?.name ?? "someone else", turnsAway: away };
    }
    return { slot, ok: false, reason: chk.reason };
  }
  /** Spend the ruling's slot on the tracker (and broadcast it). */
  function spendFor(r: Pick<StoredRuling, "campaignId" | "characterId" | "ruling">, note: string) {
    const slot = slotForCost(r.ruling.time?.cost);
    const live = activeCombat(r.campaignId);
    const st = live ? combatService.getCombat(live.id) : null;
    if (!slot || !r.characterId || !live || !st || st.status !== "active" || !st.combatants.some((c) => c.id === r.characterId)) return;
    try {
      const next = combatService.combatSpend(st.id, r.characterId, slot, note.slice(0, 80));
      recordCombat(db, r.campaignId, { ...live, ...next, combatants: next.combatants.map((x) => ({ ...(live.combatants.find((o: any) => o.id === x.id) ?? {}), ...x })) });
    } catch {
      /* the tracker is best-effort here */
    }
  }

  /** Roll a plain spell use's dice (Sleep's pool, healing) on every screen; apply healing. Returns the effect line. */
  function rollSpellDice(session: any, campaign: any, userId: string, ch: any, plain: PlainSpellUse): string {
    const r = rollPlainUse(plain);
    if (!r) return plain.text;
    appendEvent(db, session.id, "roll", { userId, characterId: ch.id, characterName: ch.name, kind: "spell_effect", label: plain.roll!.label, expr: plain.roll!.expr, rolls: r.dice, dice: r.dice, total: r.total, nat20: false, nat1: false, text: `${ch.name} rolls ${plain.roll!.label}: ${r.total} (${plain.roll!.expr})` });
    if (plain.healTarget) {
      const t = listCharactersForCampaign(db, campaign.id).find((p) => p.name === plain.healTarget);
      if (t) {
        try {
          const sheet = updateCharacterHp(db, t.id, Math.max(0, r.total));
          const live = activeCombat(campaign.id);
          const st = live ? combatService.getCombat(live.id) : null;
          if (live && st && st.combatants.some((c) => c.id === t.id)) {
            const next = combatService.combatSetHp(st.id, t.id, sheet.currentHp);
            recordCombat(db, campaign.id, { ...live, ...next, combatants: next.combatants.map((x) => ({ ...(live.combatants.find((o: any) => o.id === x.id) ?? {}), ...x })) });
          }
          return `${r.use.text} ${t.name} is at ${sheet.currentHp}/${sheet.maxHp} HP.`;
        } catch {
          /* HP change best-effort: the line still states the roll */
        }
      }
    }
    return r.use.text;
  }

  /**
   * Player attacks a creature (C14): in a fight it becomes an attack roll vs the target's AC (on the actor's turn);
   * outside one, with foes on the map or in the outline's current encounter, the engine starts the fight (initiative).
   */
  async function attackGuard(session: any, campaign: any, userId: string, ch: any, action: string, ruling: Ruling): Promise<{ ruling: Ruling; note: string } | null> {
    const live = activeCombat(campaign.id);
    const st: any = live ? combatService.getCombat(live.id) : null;
    const foes: any[] = st && st.status === "active" ? st.combatants.filter((c: any) => !c.isPc && c.side !== "ally" && c.hp > 0) : [];
    const mapFoes: any[] = (getActiveMap(db, campaign.id)?.tokens ?? []).filter((t: any) => t.kind === "monster" && !t.hidden && (t.hp == null || t.hp > 0));
    const intent = attackIntent(action, [...foes.map((f) => f.name), ...mapFoes.map((t) => t.name)], { inFight: foes.length > 0 });
    if (!intent) return null;
    if (foes.length) {
      const n = String(intent.targetWord ?? "").toLowerCase();
      const t = foes.find((f) => f.name.toLowerCase() === n) ?? foes.find((f) => f.name.toLowerCase().startsWith(n.split(" ")[0])) ?? foes.find((f) => f.name.toLowerCase().includes(n.replace(/s$/, ""))) ?? foes[0];
      let ac = Number(t.ac);
      if (!(ac > 0) && t.monsterSlug) ac = Number(entityBySlug(registry, campaign.catalogId, "monster", t.monsterSlug)?.data?.ac);
      if (!(ac > 0)) ac = 12;
      const w = intent.weaponWord === "unarmed" ? unarmedStrike(ch.sheet) : intent.weaponWord === "shield" ? shieldBash(ch.sheet) : pcWeaponAttack(registry, ch, intent.weaponWord);
      return { ruling: attackRuling(ruling, w, { id: t.id, name: t.name, ac }, ch.name), note: `Attack on a creature: attack roll vs ${t.name}'s AC (was ${ruling.check ? `${ruling.check.skill ?? ruling.check.ability} DC ${ruling.check.dc}` : ruling.verdict})` };
    }
    if (live) return null;
    const started = await startFightFromAttack(session, campaign, userId, ch, action, mapFoes);
    if (!started) return null;
    return { ruling: startsFightRuling(ch.name, intent.targetWord ?? "foe"), note: "Attack outside combat: the engine rolled initiative (SRD Combat Step by Step)" };
  }

  /**
   * Outside a fight, an attack on a creature starts the fight on the engine: foes already on the map, else the
   * outline's encounter for this point in the story. Returns start_encounter's data, or null (nothing to fight).
   */
  async function startFightFromAttack(session: any, campaign: any, userId: string, ch: any, action: string, mapFoes: any[], target?: string | null): Promise<any | null> {
    const bySlug = new Map<string, number>();
    for (const t of mapFoes) if (t.monsterSlug) bySlug.set(t.monsterSlug, (bySlug.get(t.monsterSlug) ?? 0) + 1);
    let monsters = [...bySlug.entries()].map(([monster, count]) => ({ monster, count }));
    if (!monsters.length) monsters = encounterMonstersFor(db, registry, campaign);
    if (!monsters.length) return null;
    // Chat path: only when the player named one of these foes ("the rat" → giant-rat), never "him" or an NPC.
    if (isEscape(action)) return null;
    if (target !== undefined) {
      const w = String(target ?? "").toLowerCase().replace(/(?:es|s)$/, "");
      const names = [...monsters.map((m: any) => String(m.monster).replace(/-/g, " ")), ...mapFoes.map((t: any) => String(t.name).toLowerCase())];
      if (w.length < 3 || !names.some((n) => n.toLowerCase().split(/\s+/).some((p) => p.replace(/(?:es|s)$/, "") === w || p === w))) return null;
    }
    try {
      const res = await executeMapTool("start_encounter", { monsters, scene: session.sceneSummary ?? undefined }, { rng: Math.random, characterId: ch.id, userId, campaignId: campaign.id, sessionId: session.id, catalogId: campaign.catalogId, db, registry });
      if (!res.ok) return null;
      appendEvent(db, session.id, "dm_world", { label: "Engine started the fight", applied: [`${ch.name} attacked (${action.slice(0, 80)}). ${res.data?.initiative ?? ""}`.slice(0, 400)], reactions: [] });
      return res.data ?? {};
    } catch {
      return null;
    }
  }

  /** Co-pilot draft failed: the player hears the DM will answer directly; the DM sees why. */
  function copilotOffline(sessionId: string, userId: string, reason: string | null) {
    try {
      appendEvent(db, sessionId, "copilot_offline", { userId, text: COPILOT_OFFLINE_LINE });
      appendEvent(db, sessionId, "dm_copilot_offline", { userId, reason: (reason ?? "").slice(0, 200), text: "The AI co-pilot couldn't draft a reply (model offline) — answer this player yourself." });
    } catch {
      /* best-effort */
    }
  }

  /** Adjudicate, store, announce; feasible / impossible rulings resolve on the spot. */
  async function postRuling(session: any, campaign: any, userId: string, ch: any, action: string): Promise<StoredRuling> {
    // One live ruling per player: a new attempt replaces an unrolled one.
    for (const old of pendingRulings(db, session.id).filter((x) => x.userId === userId)) {
      saveRuling(db, { ...old, status: "cancelled" });
      appendEvent(db, session.id, "ruling_cancelled", { rulingId: old.id, userId, reason: "replaced" });
    }
    const fight = activeCombat(campaign.id);
    // "How do I heal someone with a spell?": answer with this character's healing options — no Medicine check (round 4).
    if (isHealQuestion(action)) {
      let spellMod: number | null = null;
      let slotsLeft: number | null = null;
      let extraSpells: string[] = [];
      try {
        const sb = spellbookContext(registry, ch);
        spellMod = sb.profile.abilityMod ?? null;
        slotsLeft = Object.values(slotsRemaining(sb.profile, sb.state).slots).reduce((a, b) => a + b, 0) + (slotsRemaining(sb.profile, sb.state).pact ?? 0);
        extraSpells = (sb.profile.grants ?? []).filter((g: any) => g.kind !== "expanded").map((g: any) => g.slug);
      } catch {
        /* no spellbook */
      }
      const text = healOptions({ name: ch.name, sheet: ch.sheet, spellMod, slotsLeft, extraSpells });
      const answer = { verdict: "feasible", summary: `${ch.name} asks how to heal`.slice(0, 160), reason: text, mode: "normal", time: { cost: "free" }, onSuccess: text, onFailure: "", onFailBy5: "", effects: { always: [], success: [], failure: [], failBy5: [] }, source: "model" } as Ruling;
      let r = saveRuling(db, newStoredRuling({ campaignId: campaign.id, sessionId: session.id, userId, character: { id: ch.id, name: ch.name }, action, ruling: answer, meta: { attempts: 0, errors: [], fixes: ["Healing question: answered with the character's healing options, no check"], sources: ["SRD 5.1 — Healing"] } }));
      appendEvent(db, session.id, "ruling", rulingEventPayload(r));
      r = (await resolveStoredRuling(db, registry, r, { userId, apply: applier(campaign.catalogId) })).ruling;
      return r;
    }
    const world = worldContextLine(db, campaign.id, ch.id, { registry, catalogId: campaign.catalogId });
    const settings = getTableSettings(db, campaign.id);
    // Creative spells: the referee gets the exact SRD text of any spell the action names.
    // "my magic hand" is Mage Hand: paraphrased spell names still reach the spell gate (playtest C04).
    const spells = spellsInAction(registry, campaign.catalogId, ch, canonicalSpellNames(action));
    const adjudicated = await adjudicate(
      { ollama: withPreset(ollama, "smart") /* Smart-only table DM */, registry },
      {
        action,
        catalogId: campaign.catalogId,
        character: { id: ch.id, name: ch.name, sheet: ch.sheet, catalogId: ch.catalogId },
        actorSummary: describeCharacter(ch, registry),
        scene: session.sceneSummary,
        map: world.text,
        inCombat: Boolean(fight),
        watcherPassive: world.watcherPassive,
        table: sessionZeroGuidance(db, campaign.id),
        spells: spells.length ? spells.map((f) => spellRulingPrompt(f, settings.ruleOfCool)).join("\n\n") : undefined,
        bible: campaign.dmDocs?.bibleMarkdown || undefined,
      },
    );
    const meta = adjudicated.meta;
    let ruling = adjudicated.ruling;
    // Throwing a creature: the one in your grip, at the target you named, within range.
    {
      const t = constrainThrowRuling({ db, registry, catalogId: campaign.catalogId }, campaign.id, ch.id, userId, action, ruling);
      ruling = t.ruling;
      meta.fixes.push(...t.notes);
    }
    // An attack on a creature is an attack roll against its AC; outside a fight it starts one (playtest C14).
    if (!spells.length && !ruling.attack && ruling.verdict !== "impossible") {
      const g = await attackGuard(session, campaign, userId, ch, action, ruling);
      if (g) {
        ruling = g.ruling;
        meta.fixes.push(g.note);
      }
    }
    // Sight into darkness or thick fog: a heavily obscured area blinds the looker (playtest C08).
    if (!spells.length && ruling.verdict === "check") {
      const blind = obscuredSightProblem(action, ruling);
      if (blind) {
        ruling = { ...ruling, verdict: "impossible", reason: blind, check: undefined, effects: { always: [], success: [], failure: [], failBy5: [] } };
        meta.fixes.push("Sight check into a heavily obscured area: effectively blinded (SRD Vision and Light)");
      }
    }
    // Pure flavour (tuck the locket away, bang a shield to make noise): no roll, it just happens.
    if (!spells.length) {
      const foeNames = [...(fight?.combatants ?? []).filter((c: any) => !c.isPc).map((c: any) => String(c.name)), ...((getActiveMap(db, campaign.id)?.tokens ?? []) as any[]).filter((t) => t.kind === "monster").map((t) => String(t.name))];
      const why = flavourNoRoll(action, ruling, { foeNames });
      if (why) {
        ruling = { ...ruling, verdict: "feasible", check: undefined, onSuccess: `${ch.name} just does it — no roll needed.`, onFailure: "", onFailBy5: "", reason: why, effects: { always: [...(ruling.effects?.always ?? []), ...(ruling.effects?.success ?? [])], success: [], failure: [], failBy5: [] } };
        meta.fixes.push("Flavour action: no check (nothing rides on failure)");
      }
    }
    let plain: PlainSpellUse | null = null;
    if (spells.length) {
      // Server-side: keep it within the text, follow the Rule of cool, check range on the map, spend the slot.
      const c = constrainRulingForSpells(ruling, spells, settings.ruleOfCool);
      ruling = c.ruling;
      meta.fixes.push(...c.notes);
      meta.sources.push(...spells.map((f) => f.cite));
      // Mage Hand on a creature: the DM explains the spell's limit instead of asking for a roll (round 4).
      if (spells.some((f) => f.slug === "mage-hand")) {
        const foeNames = [...(fight?.combatants ?? []).filter((c: any) => !c.isPc).map((c: any) => String(c.name)), ...((getActiveMap(db, campaign.id)?.tokens ?? []) as any[]).filter((t) => t.kind === "monster").map((t) => String(t.name))];
        const no = mageHandCreatureRefusal(action, { casterName: ch.name, foeNames });
        if (no) {
          ruling = { ...ruling, verdict: "impossible", check: undefined, reason: no, onSuccess: "", onFailure: "", onFailBy5: "", time: { cost: "free" }, effects: { always: [], success: [], failure: [], failBy5: [] } };
          meta.fixes.push("Mage Hand can't attack or move a creature: explained, no roll (SRD Mage Hand)");
        }
      }
      // Plain uses the spell's text already covers: no check, the SRD effect stated, its dice rolled by the engine.
      if (ruling.verdict !== "impossible") {
        let spellMod: number | null = null;
        try {
          spellMod = spellbookContext(registry, ch).profile.abilityMod ?? null;
        } catch {
          /* no spellbook */
        }
        plain = plainSpellUse(spells[0].slug, action, { casterName: ch.name, spellMod, pcNames: listCharactersForCampaign(db, campaign.id).map((p) => p.name) });
        if (plain) {
          ruling = { ...ruling, verdict: "feasible", check: undefined, onSuccess: plain.text, onFailure: "", onFailBy5: "", reason: `${plain.text} [${spells[0].cite}]`, effects: { always: [], success: [], failure: [], failBy5: [] } };
          meta.fixes.push(`Plain use of ${spells[0].name}: no check, SRD effect (${spells[0].cite})`);
          // A heal on someone already at full HP wastes the slot (round 5): warn, suggest better, cast only if they insist.
          const full = plain.healTarget ? fullHpWaste(listCharactersForCampaign(db, campaign.id), plain.healTarget, spells[0].name, action, Boolean(fight)) : null;
          if (full) {
            ruling = { ...ruling, verdict: "impossible", check: undefined, onSuccess: "", reason: `${full} [${spells[0].cite}]`, time: { cost: "free" } };
            meta.fixes.push(`Heal on a full-HP target: not cast (slot kept) — ${plain.healTarget}`);
            plain = null;
          }
        }
      }
      const range = spellRangeProblem(db, campaign.id, ch.id, spells[0], ruling);
      let refusal = range;
      // No action left this turn: nothing is cast (the slot isn't spent); the card says why.
      const spent = economyFor({ campaignId: campaign.id, characterId: ch.id, ruling });
      if (!refusal && ruling.verdict !== "impossible" && spent?.ok === false) {
        meta.castOnAllow = spells[0].slug;
        if (plain?.roll) meta.heldPlainUse = plain;
      }
      if (!refusal && ruling.verdict !== "impossible" && spent?.ok !== false) {
        try {
          castFromSpellbook(db, registry, ch.id, { slug: spells[0].slug, sessionId: session.id });
        } catch (e: any) {
          refusal = (e?.errors ?? [e?.message]).join("; ") || `${ch.name} can't cast ${spells[0].name} right now`;
        }
      }
      if (refusal) {
        ruling = { ...ruling, verdict: "impossible", reason: `${refusal} [${spells[0].cite}]`, check: undefined, effects: { always: [], success: [], failure: [], failBy5: [] } };
        meta.fixes.push(`Spell refused: ${refusal}`);
      } else if (plain?.roll && meta.castOnAllow == null) {
        ruling = { ...ruling, onSuccess: rollSpellDice(session, campaign, userId, ch, plain) };
        ruling.reason = `${ruling.onSuccess} [${spells[0].cite}]`;
      }
    }
    // Where it was asked (Phase 2.2): the result is narrated in that place.
    try {
      const adv = getAdventureState(db, campaign.id);
      const sc = adv && !adv.adventure.scripted ? adv.adventure.scenes.find((x) => x.id === adv.sceneId) : null;
      if (sc) Object.assign(meta, { sceneId: sc.id, sceneTitle: sc.title });
    } catch {
      /* no adventure */
    }
    let r = saveRuling(db, newStoredRuling({ campaignId: campaign.id, sessionId: session.id, userId, character: { id: ch.id, name: ch.name }, action, ruling, meta }));
    appendEvent(db, session.id, "ruling", rulingEventPayload(r));
    // In a fight, an action that needs a slot the actor has already used waits for the DM.
    const eco = economyFor(r);
    if (ruling.verdict !== "check" && eco?.ok !== false) {
      r = (await resolveStoredRuling(db, registry, r, { userId, apply: applier(campaign.catalogId) })).ruling;
      if (eco && r.ruling.verdict !== "impossible") spendFor(r, r.ruling.summary);
      noteDeed(r);
    }
    return r;
  }

  const loadRuling = (id: string, userId: string) => {
    const r = getRuling(db, id);
    if (!r) return { error: "Ruling not found", status: 404 as const };
    if (!isCampaignMember(db, r.campaignId, userId)) return { error: "Not allowed", status: 403 as const };
    return { r, isDm: isCampaignDm(db, r.campaignId, userId) };
  };
  /** The card's "+N to roll": computed from the sheet on the server, only while the check waits for its roll. */
  const bonusOf = (r: StoredRuling): number | null => {
    if (r.status !== "pending" || !r.ruling.check || !r.characterId) return null;
    const ch = getCharacter(db, r.characterId);
    try {
      return ch ? checkModifier(registry, ch as any, r.ruling) : null;
    } catch {
      return null;
    }
  };
  /** The card's math line: "WIS +1 · Proficiency +2 = +3" and why Advantage/Disadvantage applies (Phase 3.1). */
  const mathOf = (r: StoredRuling) => {
    if (r.status !== "pending" || !r.ruling.check || !r.characterId) return null;
    const ch = getCharacter(db, r.characterId);
    try {
      if (!ch) return null;
      const m = rulingMathWithHelp(registry, ch as any, r.ruling, helpContextForRuling(db, r, ch as any));
      return { parts: m.parts, line: rollMathLine(m), mode: m.mode, modeReasons: m.modeReasons, autoFail: m.autoFail ?? null };
    } catch {
      return null;
    }
  };
  const viewOf = (r: StoredRuling, isDm: boolean) => {
    const v: any = { ...(isDm ? dmRuling(r) : publicRuling(r)), bonus: bonusOf(r), math: mathOf(r), economy: r.status === "pending" ? economyFor(r) : null };
    // DM toggle: players see the DC only when the table shows it (the DM always does).
    let showDc = true;
    try { showDc = getTableSettings(db, r.campaignId).showDc; } catch { /* default */ }
    v.showDc = isDm || showDc;
    if (!v.showDc) {
      if (v.ruling?.check) v.ruling = { ...v.ruling, check: { ...v.ruling.check, dc: null, difficulty: "" } };
      if (v.result) v.result = { ...v.result, dc: null };
      if (v.math) v.math = { ...v.math, chance: undefined };
    }
    return v;
  };

  /** Rulings for a session: live (pending) ones and the recent history. Players never get world effects. */
  app.get("/sessions/:id/rulings", auth, (c) => {
    const userId = c.get("userId");
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    if (!isCampaignMember(db, session.campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, session.campaignId, userId);
    return c.json({ pending: pendingRulings(db, session.id).map((r) => viewOf(r, isDm)), recent: recentRulings(db, session.id).map((r) => viewOf(r, isDm)) });
  });

  app.get("/rulings/:id", auth, (c) => {
    const got = loadRuling(c.req.param("id"), c.get("userId"));
    if ("error" in got) return c.json({ error: got.error }, got.status);
    return c.json({ ruling: viewOf(got.r, got.isDm) });
  });

  /**
   * Ask the referee directly (no DM narration): returns the stored ruling. Body { action }.
   * Creative-spell rulings and other tools can build on this.
   */
  app.post("/sessions/:id/rulings", auth, async (c) => {
    const userId = c.get("userId");
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    const campaign = getCampaign(db, session.campaignId);
    if (!campaign || !isCampaignMember(db, session.campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    const body = await c.req.json<{ action?: string; characterId?: string }>().catch(() => ({}) as { action?: string; characterId?: string });
    const action = String(body.action ?? "").trim().slice(0, 500);
    if (!action) return c.json({ error: "action required" }, 400);
    const isDm = isCampaignDm(db, campaign.id, userId);
    const chars = listCharactersForCampaign(db, campaign.id);
    const ch = (body.characterId ? chars.find((x) => x.id === body.characterId && (isDm || x.ownerUserId === userId)) : chars.find((x) => x.ownerUserId === userId)) ?? null;
    if (!ch) return c.json({ error: "No character to act" }, 400);
    const r = await postRuling(session, campaign, ch.ownerUserId ?? userId, ch, action);
    return c.json({ ruling: viewOf(r, isDm) }, 201);
  });

  /**
   * Roll a pending ruling's check server-side (the acting player or the DM). The `roll` event
   * plays the 3D dice on every screen; the branch's world effects are applied; then the AI DM
   * narrates (awaited with ?wait=1, otherwise in the background).
   */
  app.post("/rulings/:id/roll", auth, async (c) => {
    const userId = c.get("userId");
    const got = loadRuling(c.req.param("id"), userId);
    if ("error" in got) return c.json({ error: got.error }, got.status);
    const { r, isDm } = got;
    if (r.userId !== userId && !isDm) return c.json({ error: "Only the acting player or the DM can roll this" }, 403);
    if (r.status !== "pending") return c.json({ error: `Already ${r.status}`, ruling: viewOf(r, isDm) }, 409);
    const body = await c.req.json<{ mode?: Ruling["mode"]; override?: boolean }>().catch(() => ({}) as { mode?: Ruling["mode"]; override?: boolean });
    const campaign = getCampaign(db, r.campaignId);
    const session = getSession(db, r.sessionId);
    if (!campaign || !session) return c.json({ error: "Session not found" }, 404);
    const mode = isDm && body.mode && ["normal", "advantage", "disadvantage"].includes(body.mode) ? body.mode : undefined;
    // Action economy: no action / bonus action / reaction left → only the DM can let it happen.
    const eco = economyFor(r);
    if (eco && !eco.ok && !(isDm && body.override)) {
      const error = eco.waitTurn ? `Not ${r.characterName ?? "your"}'s turn yet — ${eco.nowUp} is up. This card unlocks on ${r.characterName ?? "your"}'s turn${eco.turnsAway ? ` (${eco.turnsAway} turn${eco.turnsAway === 1 ? "" : "s"} away)` : ""}.` : eco.reason;
      return c.json({ error, waiting: eco.waitTurn ? { nowUp: eco.nowUp, turnsAway: eco.turnsAway ?? 0 } : undefined, economy: eco, ruling: viewOf(r, isDm) }, 409);
    }
    // A spell held back for want of an action: the DM allowed it, so it is cast (and its slot spent) now.
    if (r.meta.castOnAllow && r.characterId) {
      try {
        castFromSpellbook(db, registry, r.characterId, { slug: r.meta.castOnAllow, sessionId: r.sessionId });
        // Its dice (Sleep's 5d8, healing) are rolled now that it is actually cast.
        const held = r.meta.heldPlainUse;
        if (held?.roll) {
          const ch = listCharactersForCampaign(db, campaign.id).find((p) => p.id === r.characterId);
          if (ch) {
            const line = rollSpellDice(session, campaign, r.userId, ch, held);
            r.ruling = { ...r.ruling, onSuccess: line, reason: r.ruling.reason?.replace(held.text, line) ?? line };
          }
        }
        r.meta = { ...r.meta, castOnAllow: undefined, heldPlainUse: undefined };
        saveRuling(db, r);
      } catch (e: any) {
        return c.json({ error: (e?.errors ?? [e?.message]).join("; ") || "The spell can't be cast right now", ruling: viewOf(r, isDm) }, 409);
      }
    }
    let res;
    try {
      // The roll's world changes are one AI-log entry the DM can undo or overrule.
      const logged = await withCampaignLock(r.campaignId, () => withAiLog(db, { campaignId: r.campaignId, sessionId: r.sessionId, source: "referee", title: `Referee: ${r.ruling.summary}` }, async () => {
        const out = await resolveStoredRuling(db, registry, r, { userId, apply: applier(campaign.catalogId), mode });
        noteDeed(out.ruling);
        return out;
      }));
      res = logged.result;
    } catch (e: any) {
      return c.json({ error: e.message ?? "Roll failed" }, 409);
    }
    if (eco) spendFor(r, eco.ok ? r.ruling.summary : `${r.ruling.summary} (DM allowed)`);
    // Attack cards: the hit / miss / crit pop-up over the target (damage numbers come from the HP diff).
    if (res.ruling.ruling.attack && res.roll) {
      const a = res.ruling.ruling.attack;
      emitFx(r.campaignId, [attackFx({ attackerId: r.characterId, attackerName: r.characterName, targetId: a.targetId ?? null, targetName: a.targetName, hit: res.ruling.result?.outcome === "success", crit: Boolean(res.roll.nat20) })]);
    }
    let cueText = rulingCue(res.ruling, "resolved");
    try {
      const adv = getAdventureState(db, r.campaignId);
      const here = adv?.adventure.scenes.find((x) => x.id === adv.sceneId);
      if (r.meta.sceneId && here && here.id !== r.meta.sceneId) cueText += ` (This attempt was made back at ${r.meta.sceneTitle ?? r.meta.sceneId}, before the DM moved the party on to ${here.title}: narrate its result as what happened there, then return to ${here.title}.)`;
      else if (r.meta.sceneTitle) cueText += ` (It happens at ${r.meta.sceneTitle}.)`;
    } catch {
      /* no adventure */
    }
    // Co-pilot tables: the human DM narrates; the AI never speaks for a roll (and never silently retries a dead model).
    if (campaign.dmMode === "human_copilot") {
      void drainHeld(r.campaignId).catch(() => {});
      return c.json({ ruling: viewOf(res.ruling, isDm), roll: res.roll ?? null, narration: null });
    }
    const settled = `Already settled by the engine for ${r.characterName}'s roll (dice, damage and conditions are applied) — just narrate it.`;
    const narrate = dmTurn(session, campaign, r.userId, cueText, true, { lockedTools: { apply_damage: settled, apply_condition: settled, heal: settled, roll_dice: settled, request_check: settled } })
      .catch(() => null)
      .finally(() => void drainHeld(r.campaignId).catch(() => {}));
    let narration: any = null;
    if (c.req.query("wait") === "1") narration = await narrate;
    return c.json({ ruling: viewOf(res.ruling, isDm), roll: res.roll ?? null, narration: narration ? { assistantText: narration.assistantText } : null });
  });

  /** DM: change the DC / advantage before the roll (an override of the AI's call). */
  app.patch("/rulings/:id", auth, async (c) => {
    const userId = c.get("userId");
    const got = loadRuling(c.req.param("id"), userId);
    if ("error" in got) return c.json({ error: got.error }, got.status);
    if (!got.isDm) return c.json({ error: "DM only" }, 403);
    const r = got.r;
    if (r.status !== "pending" || !r.ruling.check) return c.json({ error: "Only a pending check can be changed" }, 409);
    const body = await c.req.json<{ dc?: number; mode?: Ruling["mode"]; modeReason?: string }>().catch(() => ({}) as any);
    const next: StoredRuling = { ...r, ruling: { ...r.ruling, check: { ...r.ruling.check } } };
    if (body.dc != null) {
      const dc = Math.max(5, Math.min(30, Math.round(Number(body.dc) || r.ruling.check.dc)));
      next.ruling.check!.dc = dc;
      next.ruling.check!.difficulty = dc <= 5 ? "Very Easy" : dc <= 10 ? "Easy" : dc <= 15 ? "Medium" : dc <= 20 ? "Hard" : dc <= 25 ? "Very Hard" : "Nearly Impossible";
    }
    if (body.mode && ["normal", "advantage", "disadvantage"].includes(body.mode)) {
      next.ruling.mode = body.mode;
      next.ruling.modeReason = body.mode === "normal" ? undefined : String(body.modeReason ?? "the DM's call").slice(0, 120);
    }
    saveRuling(db, next);
    appendEvent(db, r.sessionId, "ruling", rulingEventPayload(next));
    return c.json({ ruling: viewOf(next, true) });
  });

  /** Cancel a pending ruling (the player changes their mind, or the DM vetoes it). */
  app.post("/rulings/:id/cancel", auth, async (c) => {
    const userId = c.get("userId");
    const got = loadRuling(c.req.param("id"), userId);
    if ("error" in got) return c.json({ error: got.error }, got.status);
    const { r, isDm } = got;
    if (r.userId !== userId && !isDm) return c.json({ error: "Not allowed" }, 403);
    if (r.status !== "pending") return c.json({ error: `Already ${r.status}` }, 409);
    const next = saveRuling(db, { ...r, status: "cancelled" });
    appendEvent(db, r.sessionId, "ruling_cancelled", { rulingId: r.id, userId: r.userId, reason: isDm && r.userId !== userId ? "dm" : "player" });
    void drainHeld(r.campaignId).catch(() => {});
    return c.json({ ruling: viewOf(next, isDm) });
  });

  /** DM: the spotlight meter — who has had the table's attention this session (Phase 3.2). */
  app.get("/sessions/:id/spotlight", auth, (c) => {
    const userId = c.get("userId");
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    if (!isCampaignDm(db, session.campaignId, userId)) return c.json({ error: "DM only" }, 403);
    return c.json(spotlightFor(db, session.campaignId, session.id));
  });

  /**
   * DM: ask a player for a roll (Phase 3.1) — a check, save or attack card on their phone with the
   * sheet-backed math. Body { characterId, check, dc?, mode?, reason?, target?, weapon? }.
   */
  app.post("/sessions/:id/check-requests", auth, async (c) => {
    const userId = c.get("userId");
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    const campaign = getCampaign(db, session.campaignId);
    if (!campaign) return c.json({ error: "Campaign not found" }, 404);
    if (!isCampaignDm(db, campaign.id, userId)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    const ch = listCharactersForCampaign(db, campaign.id).find((x) => x.id === body.characterId || x.name === body.character);
    if (!ch) return c.json({ error: "Pick a player character" }, 400);
    const out = requestCheckTool({ ...body, character: ch.name }, { db, registry, campaignId: campaign.id, sessionId: session.id, userId, characterId: ch.id, catalogId: campaign.catalogId }, "dm");
    if (!out.ok) return c.json({ error: out.error }, 400);
    const r = pendingRulings(db, session.id).find((x) => x.characterId === ch.id);
    return c.json({ ruling: r ? viewOf(r, true) : null, card: out.data.card }, 201);
  });

  app.get("/llm/presets", auth, (c) => {
    const m = presetModels();
    return c.json({ presets: { smart: m.smart }, fallback: m.fallback });
  });

  // Security audit for the human DM (screened injections, denied tool calls, scrubbed replies).
  app.get("/campaigns/:id/security-audit", auth, (c) => {
    const userId = c.get("userId");
    const campaignId = c.req.param("id");
    if (!isCampaignDm(db, campaignId, userId)) return c.json({ error: "DM only" }, 403);
    return c.json({ entries: listSecurityAudit(db, campaignId, Number(c.req.query("limit") ?? 200)) });
  });

  app.post("/sessions/:id/chat", auth, async (c) => {
    const userId = c.get("userId");
    const sessionId = c.req.param("id");
    const body = await c.req.json<{ message?: string; force?: boolean }>();
    const message = (body.message ?? "").trim();
    if (!message) return c.json({ error: "message required" }, 400);

    const session = getSession(db, sessionId);
    if (!session) return c.json({ error: "Session not found" }, 404);
    const campaign = getCampaign(db, session.campaignId);
    if (!campaign) return c.json({ error: "Campaign not found" }, 404);

    // Phase 5.3: human-DM co-pilot tables — the AI only drafts; the human DM commits.
    if (campaign.dmMode === "human_copilot" && !tutorialFor(db)?.isActive(campaign.id)) {
      const dmSpeaks = isCampaignDm(db, campaign.id, userId);
      appendEvent(db, session.id, dmSpeaks ? "assistant_message" : "player_message", dmSpeaks ? { text: message, by: "dm", userId } : { text: message, userId });
      if (dmSpeaks) return c.json({ assistantText: message, toolTraces: [], human: true });
      appendEvent(db, session.id, "copilot_pending", { userId, text: COPILOT_PENDING_LINE });
      // The AI helper can be down (no model): say so instead of leaving "The DM is deciding…" up forever.
      const drafting = draftProposal(db, withPreset(ollama, "smart"), { sessionId: session.id, campaignId: campaign.id, userId, playerText: message, campaignName: campaign.name, guidance: sessionZeroGuidance(db, campaign.id) || undefined, lookupTarget: copilotLookup(campaign) })
        .then((p) => {
          if (p?.status === "failed") copilotOffline(session.id, userId, p.reason ?? null);
          return p;
        })
        .catch((e) => {
          copilotOffline(session.id, userId, String(e?.message ?? e));
          return null;
        });
      if (c.req.query("wait") === "1") await drafting;
      return c.json({ assistantText: "", toolTraces: [], proposed: true }, 202);
    }

    // Phase 2.2 (B10): while someone's roll is pending, new actions wait for it (the DM can force one through).
    // Your own pending roll only holds you when you try to leave (a new attempt still replaces it).
    if (!tutorialFor(db)?.isActive(campaign.id) && !(body.force && isCampaignDm(db, campaign.id, userId))) {
      // A card that can't be rolled now (out of turn / slot used) never holds the rest of the table: in a fight the
      // player whose turn it is must be able to act (playtest round 2: the AI table froze behind an off-turn card).
      const pend = pendingRulings(db, session.id).filter((r) => economyFor(r)?.ok !== false);
      const others = pend.filter((r) => r.userId !== userId);
      const blocking = others.length ? others : pend.length && isTravelIntent(message) ? pend : [];
      if (blocking.length) {
        const position = pushHeld(db, { campaignId: campaign.id, sessionId: session.id, userId, message });
        const who = listCharactersForCampaign(db, campaign.id).find((ch) => ch.ownerUserId === userId)?.name ?? "A player";
        const waitingOn = describePending(blocking);
        const names = [...new Set(waitingOn.map((p) => p.characterName))].join(" and ");
        appendEvent(db, session.id, "action_held", {
          userId,
          rulingIds: waitingOn.map((p) => p.id),
          text: `${who}'s action waits for ${names}'s roll: “${message.slice(0, 140)}${message.length > 140 ? "…" : ""}”`,
        });
        return c.json({ held: true, assistantText: "", toolTraces: [], waitingOn, position }, 202);
      }
    }

    try {
      const out = await dmTurn(session, campaign, userId, message);
      return c.json(out);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Chat failed" }, 500);
    }
  });

  /** Co-pilot targets: PCs by sheet (AC + save mods), live combatants by engine AC (sheet / monster / token). */
  const copilotLookup = (campaign: { id: string; catalogId: string }): TargetLookup => (name) => {
    const n = name.toLowerCase();
    const pc = listCharactersForCampaign(db, campaign.id).find((c) => c.name.toLowerCase() === n);
    const live = activeCombat(campaign.id);
    const who: any = live?.combatants.find((x: any) => x.name.toLowerCase() === n);
    const mods: Record<string, number> = {};
    const abil: any = (pc?.sheet as any)?.abilities ?? {};
    for (const a of ["str", "dex", "con", "int", "wis", "cha"]) mods[a] = Math.floor(((Number(abil[a]) || 10) - 10) / 2);
    if (who && live) return { name: who.name, ac: acOf(live.id, who.id, { db, registry, catalogId: campaign.catalogId }), saveMods: pc ? mods : {} };
    if (pc) { const ac = Number((pc.sheet as any)?.ac); return { name: pc.name, ac: Number.isFinite(ac) && ac > 0 ? ac : null, saveMods: mods }; }
    return null;
  };

  /* Phase 5.3 co-pilot queue (DM only). */
  app.get("/sessions/:id/copilot/proposals", auth, (c) => {
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, session.campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return c.json({ proposals: listProposals(db, session.id, c.req.query("all") === "1") });
  });
  app.post("/sessions/:id/copilot/propose", auth, async (c) => {
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Not found" }, 404);
    const campaign = getCampaign(db, session.campaignId)!;
    if (!isCampaignDm(db, campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<{ message?: string }>().catch(() => ({}) as any);
    if (!String(body.message ?? "").trim()) return c.json({ error: "message required" }, 400);
    const p = await draftProposal(db, withPreset(ollama, "smart"), { sessionId: session.id, campaignId: campaign.id, userId: c.get("userId"), playerText: String(body.message), campaignName: campaign.name, lookupTarget: copilotLookup(campaign) });
    return c.json({ proposal: p }, 201);
  });
  for (const action of ["approve", "veto"] as const) {
    app.post(`/sessions/:id/copilot/proposals/:pid/${action}`, auth, async (c) => {
      const session = getSession(db, c.req.param("id"));
      if (!session) return c.json({ error: "Not found" }, 404);
      if (!isCampaignDm(db, session.campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
      const p = getProposal(db, c.req.param("pid"));
      if (!p || p.sessionId !== session.id) return c.json({ error: "Not found" }, 404);
      const body = await c.req.json<any>().catch(() => ({}));
      try {
        const out = decideProposal(db, p.id, { action, narration: body.narration, damage: body.damage, reason: body.reason, userId: c.get("userId") }, {
          damageCombatant: (campaignId, name, amount) => {
            const live = activeCombat(campaignId);
            const who: any = live?.combatants.find((x: any) => x.name.toLowerCase() === name.toLowerCase());
            if (!live || !who) return false;
            const next = combatService.combatSetHp(live.id, who.id, Math.max(0, who.hp - amount));
            recordCombat(db, campaignId, next);
            return true;
          },
          requestCheck: ({ character, check, dc, reason }) => {
            const r = requestCheckTool({ character, check, dc, reason }, { db, campaignId: session.campaignId, sessionId: session.id, userId: c.get("userId"), characterId: null }, "dm");
            if (!r.ok) return r;
            return { ok: true as const, rulingId: r.data.rulingId, card: r.data.card };
          },
        });
        return c.json(out);
      } catch (e: any) {
        return c.json({ error: e.message }, 409);
      }
    });
  }

  // ───────── tactical-RPG-style map previews (aim → confirm). The engine adjudicates every roll. ─────────
  /** The acting character + their token, if the caller may act for them (owner or DM). */
  const aimActor = (campaignId: string, userId: string, characterId?: string | null) => {
    const dm = isCampaignDm(db, campaignId, userId);
    const pcs = listCharactersForCampaign(db, campaignId);
    const ch = characterId ? pcs.find((p) => p.id === characterId) : pcs.find((p) => p.ownerUserId === userId);
    if (!ch) return { error: "No character to act for", status: 404 as const };
    if (!dm && ch.ownerUserId !== userId) return { error: "That isn't your character", status: 403 as const };
    const map = getActiveMap(db, campaignId);
    const token = map?.tokens.find((t) => t.characterId === ch.id) ?? null;
    return { dm, ch, map, token };
  };
  /** Weapons + castable spells as aim profiles (shapes, ranges, saves) from the locked catalog. */
  const actionProfiles = (catalogId: string, ch: any) => {
    const sheet: any = ch.sheet ?? {};
    const weapons: (AimProfile & { attackBonus?: number })[] = [];
    const seen = new Set<string>();
    for (const inv of sheet.inventory ?? []) {
      const item = entityBySlug(registry, catalogId, "item", inv.slug ?? inv.name ?? "");
      if (!item || item.data?.category !== "weapon" || seen.has(item.slug)) continue;
      seen.add(item.slug);
      const w = pcWeaponAttack(registry, ch, item.name);
      weapons.push({ ...weaponAimProfile(item, { damage: w.damage, damageType: w.damageType }), attackBonus: w.attackBonus });
      if (item.data?.throwRange && item.data?.weaponRange !== "ranged") weapons.push({ ...weaponAimProfile(item, { thrown: true, damage: w.damage, damageType: w.damageType }), label: `${item.name} (thrown)`, attackBonus: w.attackBonus });
    }
    if (!weapons.length) { const w = pcWeaponAttack(registry, ch, null); weapons.push({ kind: "melee", label: w.weapon, weapon: w.weapon, rangeFt: 5, attack: true, cost: "action", attackBonus: w.attackBonus, damage: w.damage, damageType: w.damageType ?? null }); }
    let spells: (AimProfile & { castable: boolean })[] = [];
    let slots: { max: Record<string, number>; left: Record<string, number> } | null = null;
    try {
      const view: any = spellbookView(registry, ch);
      const sb = spellbookContext(registry, ch);
      slots = { max: view.profile?.slots ?? {}, left: view.remaining?.slots ?? {} };
      const casterLevel = Number(sheet.level ?? ch.sheet?.level ?? 1);
      spells = (view.castable ?? []).map((c: any) => sb.spells.get(c.slug)).filter(Boolean).map((sp: any) => ({ ...spellAimProfile(sp, { saveDc: sb.profile.saveDC, attackBonus: sb.profile.attackBonus, casterLevel, abilityMod: sb.profile.abilityMod }), castable: Number(sp.data?.level ?? 0) === 0 || Object.entries(view.remaining?.slots ?? {}).some(([k, n]) => Number(k) >= Number(sp.data?.level ?? 0) && Number(n) > 0) || (view.remaining?.pact ?? 0) > 0 }));
    } catch { /* not a caster */ }
    const features: AimProfile[] = [];
    const level = Number(sheet.level ?? 1);
    const seenFeat = new Set<string>();
    const take = (list: any[] | undefined) => {
      for (const f of list ?? []) {
        if (Number(f.level ?? 0) > level) continue;
        const key = String(f.slug ?? f.name ?? "");
        if (!key || seenFeat.has(key)) continue;
        const p = featureAimProfile(f, { classLevel: level, abilityMod: undefined });
        if (!p) continue;
        seenFeat.add(key);
        features.push(p);
      }
    };
    take(entityBySlug(registry, catalogId, "class", sheet.classSlug)?.data?.features);
    take(entityBySlug(registry, catalogId, "subclass", sheet.subclassSlug ?? sheet.subclass)?.data?.features);
    const house = houseFeatureProfiles(sheet).map((p): AimProfile => ({ ...p, special: "feature" }));
    const houseLabels = new Set(house.map((p) => p.label));
    return { weapons, spells, features: [...features.filter((f) => !houseLabels.has(f.label)), ...house], slots };
  };

  app.get("/campaigns/:id/combat/actions", auth, (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    const a = aimActor(campaign.id, c.get("userId"), c.req.query("characterId"));
    if ("error" in a) return c.json({ error: a.error }, a.status);
    const live = activeCombat(campaign.id);
    const st = live ? combatService.getCombat(live.id) : null;
    const prof = actionProfiles(campaign.catalogId, a.ch);
    const resources = turnResources({ combat: st as any, combatantId: a.ch.id, token: a.token, sheet: a.ch.sheet, spellSlots: prof.slots });
    const edition = editionOf(campaign.catalogId)?.edition === "2024" ? "2024" as const : "2014" as const;
    const houseRules = getTableSettings(db, campaign.id).houseRules;
    const strMod = modOf(a.ch.sheet?.abilities?.str);
    const pb = Number(a.ch.sheet?.proficiencyBonus) || profBonusFor(a.ch.sheet?.level);
    const utilities = [shoveAimProfile({ edition, saveDc: shoveSaveDc(strMod, pb), vsPassive: houseRules.shoveVsPassive }), helpAimProfile()];
    return c.json({ characterId: a.ch.id, name: a.ch.name, tokenId: a.token?.id ?? null, ...prof, utilities, edition, houseRules, resources, mode: st && getSimPlan(st.id)?.phase === "planning" ? "plan" : "classic" });
  });

  /** Live aim broadcast: the TV and DM see a player's preview (each screen recomputes it on its own view). */
  app.put("/campaigns/:id/combat/aim", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignMember(db, id, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    const aim = b && b.tokenId && b.profile ? { tokenId: String(b.tokenId), profile: b.profile, point: b.point ?? null, path: Array.isArray(b.path) ? b.path.slice(0, 60) : null, by: c.get("userId") } : null;
    publish(id, { type: "aim", aim, tokenId: b?.tokenId ?? null } as any);
    return c.json({ ok: true });
  });

  /** Dash on the map: spends the action, adds the creature's speed to this turn's movement. */
  app.post("/campaigns/:id/combat/dash", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    const b = await c.req.json<any>().catch(() => ({}));
    const a = aimActor(campaign.id, c.get("userId"), b.characterId);
    if ("error" in a) return c.json({ error: a.error }, a.status);
    const live = activeCombat(campaign.id);
    const st = live ? combatService.getCombat(live.id) : null;
    if (!st || !a.map || !a.token) return c.json({ error: "Dash needs a running fight on the battle map" }, 409);
    const ok = canSpend(st, a.ch.id, "action");
    if (!ok.ok) return c.json({ error: ok.reason }, 409);
    combatService.combatSpend(st.id, a.ch.id, "action", "Dash");
    const speed = a.token.speedFt ?? 30;
    const m = saveMap(db, { ...a.map, tokens: a.map.tokens.map((t) => (t.id === a.token!.id ? { ...t, dashFt: (t.dashFt ?? 0) + speed } : t)) }, "dash");
    const after = combatService.getCombat(st.id);
    if (after) recordCombat(db, campaign.id, after);
    return c.json({ ok: true, dashFt: (a.token.dashFt ?? 0) + speed, leftFt: Math.max(0, speed + (a.token.dashFt ?? 0) + speed - (a.token.movedFt ?? 0)), mapVersion: m.version });
  });

  /**
   * Confirm an aimed action. Weapons put an attack roll card on the player's phone (they roll; the
   * engine applies damage on a hit). Spells spend the slot, place the area on the map and resolve every
   * covered creature's save / attack in the engine, then the AI narrates the result in one beat.
   */
  app.post("/campaigns/:id/combat/aim/confirm", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    const userId = c.get("userId");
    const b = await c.req.json<any>().catch(() => ({}));
    const a = aimActor(campaign.id, userId, b.characterId);
    if ("error" in a) return c.json({ error: a.error }, a.status);
    if (!a.map || !a.token) return c.json({ error: "No battle map token for this character" }, 409);
    const live = activeCombat(campaign.id);
    const st = live ? combatService.getCombat(live.id) : null;
    if (!st || st.status !== "active") return c.json({ error: "No fight is running" }, 409);
    if (getSimPlan(st.id)?.phase === "planning") return c.json({ error: "A simultaneous round is being planned — lock it in as your plan instead" }, 409);
    const up = st.combatants[st.turnIndex];
    if (!a.dm && up?.id !== a.ch.id) return c.json({ error: `It isn't ${a.ch.name}'s turn — ${up?.name ?? "someone else"} is up` }, 409);
    const prof = actionProfiles(campaign.catalogId, a.ch);
    const edition = editionOf(campaign.catalogId)?.edition === "2024" ? "2024" as const : "2014" as const;
    const houseRules = getTableSettings(db, campaign.id).houseRules;
    const strMod = modOf(a.ch.sheet?.abilities?.str);
    const pb = Number(a.ch.sheet?.proficiencyBonus) || profBonusFor(a.ch.sheet?.level);
    const utilities = [shoveAimProfile({ edition, saveDc: shoveSaveDc(strMod, pb), vsPassive: houseRules.shoveVsPassive }), helpAimProfile()];
    const special = b.kind === "shove" || b.kind === "help" || b.slug === "shove" || b.slug === "help";
    const feature = b.kind === "feature" ? prof.features.find((p) => p.slug === b.slug && p.special === "feature") : undefined;
    const profile = feature
      ? feature
      : special
      ? utilities.find((p) => p.special === b.kind || p.slug === b.slug)
      : b.kind === "spell"
        ? prof.spells.find((p) => p.slug === b.slug)
        : prof.weapons.find((p) => p.label === b.weapon || p.weapon === b.weapon);
    if (!profile) return c.json({ error: special ? "That's not a known action" : b.kind === "spell" ? "That spell isn't ready" : "That weapon isn't in the pack" }, 400);
    const point = { x: Number(b.point?.x), y: Number(b.point?.y) };
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return c.json({ error: "point required" }, 400);
    // The host recomputes the preview: the client can't stretch the range or pick extra targets.
    const pv = aimPreview(a.map, a.token, profile, point);
    if (!pv.ok) return c.json({ error: pv.reason ?? "Can't do that there" }, 400);
    const slot = (profile.cost ?? "action") as EconomySlot;
    const can = canSpend(st, a.ch.id, slot);
    const freeMelee = String((a.ch.sheet as any)?.houseMarks?.freeMelee ?? "");
    const aimedId = pv.target?.combatantId ?? "";
    const freeAttack = profile.special !== "feature" && !special && b.kind !== "spell" && Boolean(freeMelee) && freeMelee === aimedId;
    if (!can.ok && !a.dm && !freeAttack) return c.json({ error: can.reason }, 409);
    const session = getSession(db, st.sessionId);
    if (!session) return c.json({ error: "Session not found" }, 404);
    if (profile.special === "shove" || profile.special === "help") {
      const targetTok = a.map.tokens.find((t) => t.id === pv.target?.id);
      if (!targetTok) return c.json({ error: "Pick a creature" }, 400);
      const targetSheet = targetTok.characterId ? (getCharacter(db, targetTok.characterId)?.sheet ?? null) : entityBySlug(registry, campaign.catalogId, "monster", targetTok.monsterSlug ?? targetTok.name)?.data ?? null;
      const kit = [...((a.ch.sheet as any)?.inventory ?? []), ...((a.ch.sheet as any)?.equipment ?? [])].some((i: any) => /healer/i.test(String(i?.slug ?? i?.name ?? i ?? "")));
      const resolved = profile.special === "shove"
        ? resolveShove({ edition, rules: houseRules, map: a.map, actor: a.token, target: targetTok, actorSheet: a.ch.sheet, targetSheet, choice: b.choice === "prone" ? "prone" : "push", strMod, proficiencyBonus: pb })
        : resolveHelp({ rules: houseRules, actor: a.token, target: targetTok, actorSheet: a.ch.sheet, healersKit: Boolean(b.healersKit) || kit });
      if (!resolved.ok) return c.json({ error: resolved.error }, 409);
      if (profile.special === "help" && "resetDeathSaves" in resolved && resolved.resetDeathSaves && targetTok.characterId && "hp" in resolved && resolved.hp != null) {
        const downed = getCharacter(db, targetTok.characterId);
        if (downed) saveSheet(db, targetTok.characterId, recordStabilized(downed.sheet as any, resolved.hp) as any);
      }
      if (can.ok) combatService.combatSpend(st.id, a.ch.id, slot, profile.label);
      let map = a.map;
      if ("dest" in resolved && resolved.dest) {
        map = { ...map, tokens: map.tokens.map((t) => (t.id === targetTok.id ? { ...t, x: resolved.dest!.x, y: resolved.dest!.y } : t)) };
      }
      if ("condition" in resolved && resolved.condition) {
        const cid = targetTok.combatantId ?? targetTok.characterId;
        if (cid) combatService.combatAddCondition(st.id, cid, resolved.condition);
        map = { ...map, tokens: map.tokens.map((t) => (t.id === targetTok.id ? { ...t, conditions: [...new Set([...(t.conditions ?? []), resolved.condition!])] } : t)) };
      }
      if (profile.special === "shove" && resolved.ok && "success" in resolved && resolved.success && (b.choice === "prone" || resolved.effect === "prone")) {
        const cid = targetTok.combatantId ?? targetTok.characterId;
        if (cid) combatService.combatAddCondition(st.id, cid, "prone");
        map = { ...map, tokens: map.tokens.map((t) => (t.id === targetTok.id ? { ...t, conditions: [...new Set([...(t.conditions ?? []), "prone"])] } : t)) };
      }
      if ("hp" in resolved && resolved.hp != null) {
        const cid = targetTok.combatantId ?? targetTok.characterId;
        if (cid) combatService.combatSetHp(st.id, cid, resolved.hp);
        map = { ...map, tokens: map.tokens.map((t) => (t.id === targetTok.id ? { ...t, hp: resolved.hp!, status: hpStatus(resolved.hp!, t.maxHp ?? resolved.hp!) } : t)) };
      }
      const saved = saveMap(db, map, profile.special);
      const after = combatService.getCombat(st.id);
      if (after) recordCombat(db, campaign.id, after);
      appendEvent(db, session.id, "aim_confirmed", { characterId: a.ch.id, kind: profile.special, label: profile.label, target: targetTok.name, text: resolved.text, rolls: "rolls" in resolved ? resolved.rolls : [], summary: resolved.text });
      publish(campaign.id, { type: "aim", aim: null, tokenId: a.token.id } as any);
      return c.json({ ok: true, kind: profile.special, text: resolved.text, effect: "effect" in resolved ? resolved.effect : undefined, summary: resolved.text, mapVersion: saved.version });
    }
    if (profile.special === "feature") {
      const targetTok = pv.target ? a.map.tokens.find((t) => t.id === pv.target!.id) : a.map.tokens.find((t) => t.id === b.targets?.[0] || t.combatantId === b.targets?.[0]);
      const targetId = targetTok?.combatantId ?? targetTok?.characterId ?? null;
      const out = resolveHouseFeature({
        ctx: { db, registry, catalogId: campaign.catalogId, campaignId: campaign.id, sessionId: session.id, userId, rng: Math.random },
        combatId: st.id,
        characterId: a.ch.id,
        slug: String(profile.slug),
        targetId,
        choice: b.choice ?? null,
      });
      if (!out.ok) return c.json({ error: out.error }, 409);
      const after = combatService.getCombat(st.id);
      if (after) recordCombat(db, campaign.id, after);
      appendEvent(db, session.id, "roll", { kind: "other", text: out.text, characterName: a.ch.name });
      publish(campaign.id, { type: "aim", aim: null, tokenId: a.token.id } as any);
      return c.json({ ok: true, kind: "feature", text: out.text, lines: out.lines });
    }
    if (b.kind !== "spell") {
      const out = requestCheckTool({ character: a.ch.name, check: "attack", target: pv.target!.name, weapon: profile.weapon, ...(pv.band === "long" ? { mode: "disadvantage", mode_reason: "long range" } : {}) }, { db, registry, campaignId: campaign.id, sessionId: session.id, userId, characterId: a.ch.id, catalogId: campaign.catalogId }, "dm");
      if (!out.ok) return c.json({ error: out.error }, 409);
      if (freeAttack) saveSheet(db, a.ch.id, { ...a.ch.sheet, houseMarks: { ...((a.ch.sheet as any).houseMarks ?? {}), freeMelee: null } });
      appendEvent(db, session.id, "aim_confirmed", { characterId: a.ch.id, kind: "attack", label: profile.label, target: pv.target!.name, band: pv.band, summary: pv.summary });
      return c.json({ ok: true, kind: "attack", card: out.data.card, preview: { summary: pv.summary, band: pv.band } });
    }
    const spellEnt = entityBySlug(registry, campaign.catalogId, "spell", profile.slug!);
    const rule = spellEnt ? spellTargeting(spellEnt as any, Number(b.slotLevel) || Number((spellEnt as any).data?.level ?? 0), Number(a.ch.sheet?.level) || 1) : null;
    const named = Array.isArray(b.targets) ? (b.targets as string[]) : [];
    let targets: string[];
    if (rule?.selfOnly) targets = [a.ch.id];
    else if (named.length && rule && !rule.area) {
      targets = named.map((id) => {
        const tok = a.map!.tokens.find((t) => t.id === id || t.combatantId === id);
        return tok?.combatantId ?? tok?.characterId ?? id;
      });
    } else if (rule && rule.limit != null && !rule.area) {
      return c.json({ error: "Pick who it affects" }, 409);
    } else {
      targets = (pv.template ? pv.affected : pv.target ? [pv.target] : []).map((x) => x.combatantId).filter((x): x is string => Boolean(x));
    }
    let res;
    try {
      res = resolveSpellTargets(st.id, a.ch.id, profile.slug!, targets, { db, registry, catalogId: campaign.catalogId, campaignId: campaign.id, sessionId: session.id, slotLevel: Number(b.slotLevel) || undefined, strictTargets: Boolean(rule && !rule.area), areaSpillover: Boolean(rule?.area), fx: (list: any) => emitFx(campaign.id, list) } as any);
    } catch (e: any) {
      return c.json({ error: (e?.errors ?? [e?.message ?? "Can't cast that"]).join("; ") }, 409);
    }
    if (can.ok) combatService.combatSpend(st.id, a.ch.id, slot, profile.label);
    // Lasting areas (Web, Fog Cloud, Spirit Guardians…) stay on the map; instant ones flash via fx and clear.
    const lasting = /concentration|until|for 1 minute|for 10 minutes|for 1 hour/i.test(JSON.stringify(entityBySlug(registry, campaign.catalogId, "spell", profile.slug!)?.data?.duration ?? ""));
    const fresh = getActiveMap(db, campaign.id);
    if (pv.template && fresh && lasting) saveMap(db, { ...fresh, templates: [...fresh.templates.slice(-11), { ...pv.template, id: `aim-${Date.now()}`, casterId: a.ch.id, byUserId: userId, createdAt: new Date().toISOString() }] }, "template");
    const after = combatService.getCombat(st.id);
    if (after) recordCombat(db, campaign.id, after);
    appendEvent(db, session.id, "aim_confirmed", { characterId: a.ch.id, kind: "spell", label: profile.label, lines: res.lines, summary: pv.summary });
    publish(campaign.id, { type: "aim", aim: null, tokenId: a.token.id } as any);
    const cue = `[Table cue, not a player] ${a.ch.name} cast ${res.spell} from the battle map; the engine already resolved it (slot spent, saves/attacks rolled, HP applied — do NOT roll_dice, apply_damage, request_check or cast_spell again):\n${res.lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}\nNarrate it as ONE vivid beat in 2–4 sentences with these exact results, never deciding what ${a.ch.name} does next, then hand the turn back to ${a.ch.name}.`;
    if (campaign.dmMode !== "human_copilot") {
      const settled = "Already resolved by the engine from the battle map — just narrate.";
      void dmTurn(session, campaign, userId, cue, true, { lockedTools: { apply_damage: settled, roll_dice: settled, request_check: settled, cast_spell: settled, next_turn: settled } }).catch(() => null);
    } else appendEvent(db, session.id, "dm_note", { text: res.lines.join("\n"), dmOnly: true });
    return c.json({ ok: true, kind: "spell", lines: res.lines, affected: pv.affected.map((x) => x.name), summary: pv.summary });
  });

  /**
   * "End my turn" from a player's phone: allowed for the DM, or for the player whose character is
   * up. At AI-DM tables, when a monster comes up the AI runs the monsters' turns right away.
   */
  app.post("/campaigns/:id/combat/end-turn", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const campaign = getCampaign(db, id);
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    const live = activeCombat(id);
    const st = live ? combatService.getCombat(live.id) : null;
    if (!live || !st) return c.json({ error: "No fight is running" }, 409);
    const was = st.combatants[st.turnIndex];
    const owner = was?.isPc ? getCharacter(db, was.id)?.ownerUserId : null;
    if (!isCampaignDm(db, id, userId) && owner !== userId) return c.json({ error: "It isn't your turn" }, 403);
    const prevRound = st.round;
    const next = crossTurn(st.id, { db, registry, catalogId: campaign.catalogId, campaignId: id, rng: Math.random });
    const merged = { ...live, ...next, combatants: next.combatants.map((x) => ({ ...(live.combatants.find((o: any) => o.id === x.id) ?? {}), ...x })) };
    recordCombat(db, id, merged);
    const up: any = merged.combatants[merged.turnIndex];
    const session = getSession(db, st.sessionId);
    const wctx = { db, registry, catalogId: campaign.catalogId, campaignId: id, sessionId: st.sessionId, userId, characterId: null };
    if (next.round > prevRound) await tickWorld(wctx).catch(() => null);
    let nowUpName: string | null = up?.name ?? null;
    let monstersActing = false;
    if (up && !up.isPc && session) {
      const out = await runMonsterTurns(campaign, session, userId, was?.name ?? null);
      monstersActing = out.acting;
      if (out.nowUp) nowUpName = out.nowUp;
    }
    const finalFight = activeCombat(id);
    const finalSt = finalFight ? combatService.getCombat(finalFight.id) : null;
    return c.json({
      ok: true,
      round: finalSt?.round ?? merged.round,
      nowUp: nowUpName ?? finalSt?.combatants[finalSt.turnIndex]?.name ?? null,
      monstersActing,
    });
  });

  /**
   * DM: let the tactical planner play the current monster's turn without the AI (morale, move,
   * attack roll vs AC, damage, next turn). ?all=1 keeps going until a player character is up.
   */
  app.post("/campaigns/:id/combat/auto-turn", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const campaign = getCampaign(db, id);
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, userId)) return c.json({ error: "DM only" }, 403);
    const live = activeCombat(id);
    const st = live ? combatService.getCombat(live.id) : null;
    if (!live || !st) return c.json({ error: "No fight is running" }, 409);
    const wctx = { db, registry, catalogId: campaign.catalogId, campaignId: id, sessionId: st.sessionId, userId, characterId: null };
    const lines: string[] = [];
    let nowUp: string | null = null;
    for (let i = 0; i < (c.req.query("all") === "1" ? 12 : 1); i++) {
      const cur = combatService.getCombat(live.id);
      const who: any = cur?.combatants[cur.turnIndex];
      if (!who || who.isPc) break;
      const r = await autoMonsterTurn(wctx);
      if (!r) break;
      lines.push(...r.lines);
      nowUp = r.nowUp;
    }
    return c.json({ ok: true, lines, nowUp });
  });

  // Simultaneous combat driver (Phase 3.3): auto-resolve, HP broadcast per beat, one montage narration.
  configureSimDriver({
    db,
    registry,
    record: (campaignId, combatId) => {
      const st = combatService.getCombat(combatId);
      if (st) recordCombat(db, campaignId, st);
    },
    narrate: async (campaignId, sessionId, cue) => {
      const session = getSession(db, sessionId);
      const campaign = getCampaign(db, campaignId);
      if (!session || !campaign) return;
      if (campaign.dmMode === "ai_alone" || campaign.dmMode === "ai_outline") {
        const settled = "This simultaneous round was already resolved by the engine (HP, damage and movement applied) — just narrate the montage.";
        await dmTurn(session, campaign, campaign.createdBy, cue, true, { lockedTools: { apply_damage: settled, apply_condition: settled, heal: settled, roll_dice: settled, request_check: settled, next_turn: settled } }).catch(() => null);
        return;
      }
      // A human DM narrates themselves: the table still gets the engine's beat list.
      const beats = cue.split("\n").filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, ""));
      if (beats.length) appendEvent(db, sessionId, "assistant_message", { text: beats.join(" "), auto: true, montage: true });
    },
    hasShield: (campaignId, combatantId) => {
      const campaign = getCampaign(db, campaignId);
      return campaign ? pcHasShield(db, registry, campaign.catalogId, combatantId) : false;
    },
  });

  // Held actions survive a restart: play whatever is no longer waiting on a roll.
  setTimeout(() => {
    try {
      for (const id of campaignsWithHeld(db)) void drainHeld(id).catch(() => {});
    } catch {
      /* db closed (tests) */
    }
  }, Number(process.env.TF_HELD_DRAIN_MS ?? 3000)).unref?.();

  return app;
}
