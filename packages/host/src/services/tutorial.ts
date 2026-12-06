import {
  TUTORIAL_FOE,
  TUTORIAL_NOTE,
  TUTORIAL_NPC,
  TUTORIAL_PREGENS,
  TUTORIAL_SCENE,
  critDamage,
  heskReply,
  modOf,
  newTutorialState,
  rollD20,
  rollDice,
  nearestFreeCell,
  stepInfo,
  tutorialReduce,
  type TutorialEffect,
  type TutorialSignal,
  type TutorialState,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { addGlobalListener, type RealtimeMessage } from "./realtime.js";
import { appendEvent } from "./event-log.js";
import { getCampaign } from "./campaigns.js";
import { getCharacter, listCharactersForCampaign, updateCharacterHp } from "./characters.js";
import { latestSessionId, spellbookContext } from "./spellbook.js";
import { awardLoot, claimItem, distributeLoot, getLoot, resolveItems } from "./loot.js";
import { createHandout } from "./handouts.js";
import { voiceSegments } from "../ai/loop.js";
import { executeMapTool } from "../ai/map-tools.js";
import { activeCombat } from "../routes/table.js";
import { attachAdventure, enterScene } from "./adventures.js";
import { getActiveMap, saveMap } from "./battlemap.js";
import type { SceneService } from "./scene-art.js";
import { TUTORIAL_ADVENTURE } from "../adventures/tutorial.js";
import * as combat from "./combat.js";

/**
 * Tutorial director: feeds table events (rolls, chat, casts, rests, turns, loot) into the shared
 * tutorial state machine and carries out its effects with the same tools the AI DM uses
 * (start_encounter, apply_damage, next_turn, loot piles, handouts). Runs with no LLM at all.
 */
export type TutorialDirector = ReturnType<typeof createTutorialDirector>;

const directors = new Map<Db, TutorialDirector>();
export function tutorialFor(db: Db | null | undefined): TutorialDirector | null {
  return db ? directors.get(db) ?? null : null;
}

function ensureTable(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS tutorial_state (campaign_id TEXT PRIMARY KEY, state_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
}

export function createTutorialDirector(opts: { db: Db; registry: CatalogRegistry; uploadRoot: string; scenes?: SceneService | null; beatMs?: number; rng?: () => number }) {
  const { db, registry, uploadRoot } = opts;
  const beatMs = opts.beatMs ?? Number(process.env.TF_TUTORIAL_BEAT_MS ?? 1100);
  const rng = opts.rng ?? Math.random;
  ensureTable(db);
  const active = new Map<string, TutorialState>();
  for (const r of db.$client.prepare(`SELECT campaign_id, state_json FROM tutorial_state`).all() as Array<{ campaign_id: string; state_json: string }>) {
    try {
      active.set(r.campaign_id, JSON.parse(r.state_json));
    } catch {
      /* skip corrupt row */
    }
  }
  const lastTurn = new Map<string, string>();
  const queues = new Map<string, Promise<void>>();
  const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

  function save(campaignId: string, s: TutorialState) {
    active.set(campaignId, s);
    db.$client
      .prepare(`INSERT INTO tutorial_state (campaign_id, state_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`)
      .run(campaignId, JSON.stringify(s), s.updatedAt);
  }

  const sessionFor = (campaignId: string) => {
    const live = activeCombat(campaignId);
    if (live?.sessionId) return live.sessionId as string;
    return latestSessionId(db, campaignId);
  };

  function narrate(campaignId: string, text: string, speaker?: string) {
    const sid = sessionFor(campaignId);
    if (!sid) return;
    const raw = speaker ? `<npc name="${speaker}" traits="old gruff ferry-keeper">${text}</npc>` : text;
    let payload: any = { text, tutorial: true };
    try {
      const v = voiceSegments(raw, campaignId, db);
      payload = { text: v.text, segments: v.segments, tutorial: true };
    } catch {
      /* plain text */
    }
    appendEvent(db, sid, "assistant_message", payload);
  }

  function logRoll(campaignId: string, who: string, label: string, expr: string, result: { total: number; dice: number[]; nat20?: boolean; nat1?: boolean }, extra: Record<string, unknown> = {}) {
    const sid = sessionFor(campaignId);
    if (!sid) return;
    const flair = result.nat20 ? " — natural 20!" : result.nat1 ? " — natural 1" : "";
    appendEvent(db, sid, "roll", { tutorial: true, characterId: null, characterName: who, kind: "dice", label, expr, total: result.total, dice: result.dice, nat20: Boolean(result.nat20), nat1: Boolean(result.nat1), text: `${who} rolls ${label}: ${result.total} [${result.dice.join(", ")}]${flair}`, ...extra });
  }

  /** Tutorial goblins start ~5 squares from the heroes (inside lantern light), not across the map. */
  function closeIn(campaignId: string) {
    try {
      let m = getActiveMap(db, campaignId);
      const pc = m?.tokens.find((t) => t.kind === "pc");
      if (!m || !pc) return;
      const foes = m.tokens.filter((t) => t.kind === "monster");
      foes.forEach((f, i) => {
        const others = { ...m!, tokens: m!.tokens.filter((t) => t.id !== f.id) };
        const spot = nearestFreeCell(others, Math.min(m!.cols - 2, pc.x + 5), Math.max(0, Math.min(m!.rows - 1, pc.y - 1 + 2 * i)), f.size);
        if (spot) m = { ...m!, tokens: m!.tokens.map((t) => (t.id === f.id ? { ...t, x: spot.x, y: spot.y } : t)) };
      });
      saveMap(db, m, "token");
    } catch {
      /* placement is cosmetic */
    }
  }

  /** Enter one of the tutorial's adventure-format scenes (map, tokens, backdrop, mood). Best effort. */
  function enter(campaignId: string, sceneId: string) {
    const campaign = getCampaign(db, campaignId);
    if (!campaign) return null;
    try {
      return enterScene({ db, registry, scenes: opts.scenes ?? null, userId: campaign.createdBy, sessionId: sessionFor(campaignId) }, campaignId, sceneId);
    } catch {
      return null;
    }
  }

  function toolCtx(campaignId: string) {
    const campaign = getCampaign(db, campaignId)!;
    return { rng, characterId: null, userId: campaign.createdBy, campaignId, sessionId: sessionFor(campaignId)!, catalogId: campaign.catalogId, db, registry } as any;
  }

  const monster = (campaignId: string, slug: string | null | undefined) => {
    const campaign = getCampaign(db, campaignId);
    if (!campaign || !slug) return null;
    return registry.get(campaign.catalogId).index.get(`monster:${slug}`) as any;
  };
  const liveState = (campaignId: string) => {
    const live = activeCombat(campaignId);
    const st = live ? combat.getCombat(live.id) : null;
    return st ? { ...live, ...st, combatants: st.combatants.map((x: any) => ({ ...(live!.combatants.find((o: any) => o.id === x.id) ?? {}), ...x })) } : null;
  };
  const standingFoes = (campaignId: string) => (liveState(campaignId)?.combatants ?? []).filter((x: any) => !x.isPc && x.side !== "ally" && x.hp > 0);
  const pickTarget = (campaignId: string, preferred?: string | null) => {
    const foes = standingFoes(campaignId);
    return foes.find((f: any) => f.name === preferred) ?? [...foes].sort((a: any, b: any) => a.hp - b.hp)[0] ?? null;
  };

  async function applyToFoe(campaignId: string, target: any, amount: number, who: string, source?: string): Promise<TutorialSignal | null> {
    if (!target) return null;
    const r = await executeMapTool("apply_damage", { target: target.name, damage: Math.max(1, amount) }, toolCtx(campaignId));
    const data: any = r.ok ? (r as any).data : null;
    if (!data) return null;
    return { type: "damage_applied", target: target.name, amount: Math.max(1, amount), down: Boolean(data.down), foesLeft: Number(data.foesStillStanding ?? 0), who, source };
  }

  async function runEffect(campaignId: string, e: TutorialEffect): Promise<TutorialSignal[]> {
    const s = active.get(campaignId)!;
    switch (e.type) {
      case "narrate":
        narrate(campaignId, e.text, e.speaker);
        return [];
      case "start_fight": {
        lastTurn.delete(campaignId);
        // Starter-adventure scene: seeded dusk map under exploration fog, Hesk + goblin portrait tokens, backdrop, combat music.
        enter(campaignId, "reeds");
        closeIn(campaignId);
        const r = await executeMapTool(
          "start_encounter",
          { monsters: [{ monster: TUTORIAL_FOE.monster, count: TUTORIAL_FOE.count, name: TUTORIAL_FOE.name }], scene: TUTORIAL_SCENE, biome: "forest" },
          toolCtx(campaignId),
        );
        if (!r.ok) {
          narrate(campaignId, `(The fight couldn't start: ${(r as any).error}. Use Skip step to carry on.)`);
          return [];
        }
        // Dusk + exploration fog: hand the heroes a light so the goblins are in sight.
        const pcs = listCharactersForCampaign(db, campaignId);
        for (const pc of pcs) await executeMapTool("set_light", { name: pc.name, source: "lantern-hooded" }, toolCtx(campaignId)).catch(() => null);
        if (pcs.length) narrate(campaignId, `Hesk shoves a hooded lantern into ${pcs.map((p) => p.name).join(" and ")}'s hand${pcs.length > 1 ? "s" : ""}. “Here, light your way!” Its glow pushes back the dusk (and the fog on the map).`);
        return [];
      }
      case "resolve_attack": {
        const target = pickTarget(campaignId, s.fight?.target);
        if (!target) return [];
        const ac = Number(monster(campaignId, target.monsterSlug)?.data?.ac) || 12;
        const hit = e.nat20 || (!e.nat1 && e.total >= ac);
        return [{ type: "attack_result", hit, crit: e.nat20, target: target.name, ac, total: e.total, who: e.who }];
      }
      case "apply_damage": {
        const target = pickTarget(campaignId, s.fight?.target);
        const sig = await applyToFoe(campaignId, target, e.amount, e.who);
        return sig ? [sig] : [];
      }
      case "auto_damage": {
        const target = pickTarget(campaignId, null);
        if (!target) return [];
        const r = rollDice(e.expr, rng);
        logRoll(campaignId, e.who, `${e.spellName} damage (force, never misses)`, e.expr, { total: r.total, dice: r.rolls });
        const sig = await applyToFoe(campaignId, target, r.total, e.who, e.spellName);
        return sig ? [sig] : [];
      }
      case "save_spell": {
        const target = pickTarget(campaignId, null);
        const ch = getCharacter(db, e.characterId);
        if (!target || !ch) return [];
        const dc = spellbookContext(registry, ch as any).profile.saveDC ?? 12;
        const dexMod = modOf(Number(monster(campaignId, target.monsterSlug)?.data?.abilities?.dex) || 10);
        const save = rollD20(dexMod, "normal", rng);
        logRoll(campaignId, target.name, `DEX saving throw vs ${e.spellName} (DC ${dc})`, `1d20+${dexMod}`, { total: save.total, dice: save.dice, nat20: save.nat20, nat1: save.nat1 });
        const saved = save.total >= dc;
        const out: TutorialSignal[] = [{ type: "save_result", target: target.name, saved, spellName: e.spellName, dc, roll: save.total }];
        if (!saved) {
          const r = rollDice(e.expr, rng);
          logRoll(campaignId, e.who, `${e.spellName} damage (radiant)`, e.expr, { total: r.total, dice: r.rolls });
          const sig = await applyToFoe(campaignId, target, r.total, e.who, e.spellName);
          if (sig) out.push(sig);
        }
        return out;
      }
      case "monster_turn":
        await monsterTurn(campaignId, e.name);
        return [];
      case "end_fight":
        await executeMapTool("end_encounter", {}, toolCtx(campaignId));
        enter(campaignId, "fire");
        return [];
      case "open_loot": {
        const campaign = getCampaign(db, campaignId)!;
        const treasure = TUTORIAL_ADVENTURE.scenes.find((x) => x.treasure)!.treasure!;
        const { items } = resolveItems(registry, campaign.catalogId, treasure.items);
        const pile = awardLoot(db, registry, campaignId, {
          source: "Goblin pouches",
          coins: treasure.coins,
          items,
          recipients: listCharactersForCampaign(db, campaignId).map((c) => c.id),
          userId: campaign.createdBy,
          sessionId: sessionFor(campaignId),
        });
        save(campaignId, { ...active.get(campaignId)!, lootId: (pile as any)?.id ?? null });
        return [];
      }
      case "spend_hit_dice": {
        for (const ch of listCharactersForCampaign(db, campaignId)) {
          const sheet: any = getCharacter(db, ch.id)?.sheet ?? {};
          const max = Number(sheet.maxHp) || 0;
          const cur = Number(sheet.currentHp ?? max);
          if (!max || cur >= max) continue;
          const die = Number(sheet.classes?.[0]?.hitDie ?? sheet.srd?.hitDie ?? sheet.hitDie) || 8;
          const con = Math.floor(((Number(sheet.abilities?.con ?? sheet.abilities?.CON) || 10) - 10) / 2);
          const expr = `1d${die}${con ? (con > 0 ? `+${con}` : `${con}`) : ""}`;
          const r = rollDice(expr, rng);
          const gain = Math.max(1, Math.min(r.total, max - cur));
          updateCharacterHp(db, ch.id, gain);
          logRoll(campaignId, ch.name, "Hit Die (Short Rest)", expr, { total: r.total, dice: r.rolls });
          narrate(campaignId, `${ch.name} spends a Hit Die: ${expr} = ${r.total}, back to ${Math.min(max, cur + gain)}/${max} HP. Level 1 heroes have one Hit Die; a Long Rest restores them.`);
        }
        return [];
      }
      case "give_handout": {
        const campaign = getCampaign(db, campaignId)!;
        try {
          const h = createHandout(db, registry, uploadRoot, campaignId, {
            kind: "letter",
            title: TUTORIAL_NOTE.title,
            body: TUTORIAL_NOTE.body,
            signature: TUTORIAL_NOTE.signature,
            everyone: true,
            showOnTable: true,
            userId: campaign.createdBy,
            sessionId: sessionFor(campaignId),
          } as any);
          save(campaignId, { ...active.get(campaignId)!, handoutId: (h as any)?.id ?? null });
        } catch (err: any) {
          narrate(campaignId, `(The note couldn't be shown: ${err?.message ?? err}. Use Skip step to carry on.)`);
        }
        return [];
      }
    }
    return [];
  }

  /** A goblin's turn: dagger attack (+4, 1d4+2) on a standing hero. Tutorial goblins never drop a hero below 1 HP. */
  async function monsterTurn(campaignId: string, name: string) {
    const st = liveState(campaignId);
    const me = st?.combatants.find((x: any) => x.name === name);
    if (!st || !me) return;
    if (me.hp > 0) {
      await sleep(beatMs);
      const pcs = st.combatants.filter((x: any) => x.isPc && x.hp > 0);
      const pc = pcs[Math.floor(rng() * pcs.length)] ?? null;
      if (pc) {
        const sheet: any = getCharacter(db, pc.id)?.sheet ?? {};
        const ac = Number(sheet.ac) || 10;
        const mon = monster(campaignId, me.monsterSlug)?.data;
        const action = mon?.actions?.[0];
        const bonus = Number(action?.attackBonus ?? 4);
        const dice = String(action?.damage?.[0]?.dice ?? "1d4+2").replace(/\s+/g, "");
        const atk = rollD20(bonus, "normal", rng);
        logRoll(campaignId, me.name, `${action?.name ?? "Dagger"} attack vs ${pc.name} (AC ${ac})`, `1d20+${bonus}`, { total: atk.total, dice: atk.dice, nat20: atk.nat20, nat1: atk.nat1 });
        const hit = atk.nat20 || (!atk.nat1 && atk.total >= ac);
        if (hit) {
          const expr = atk.nat20 ? critDamage(dice) : dice;
          const dmg = rollDice(expr, rng);
          logRoll(campaignId, me.name, `${action?.name ?? "Dagger"} damage`, expr, { total: dmg.total, dice: dmg.rolls });
          const hp = Number(sheet.currentHp ?? pc.hp);
          const applied = Math.max(0, Math.min(dmg.total, hp - 1));
          if (applied > 0) await executeMapTool("apply_damage", { target: pc.name, damage: applied }, toolCtx(campaignId));
          narrate(
            campaignId,
            `${me.name} rolls ${atk.total}, which meets ${pc.name}'s AC ${ac}. The dagger bites for ${applied} damage${applied < dmg.total ? " (tutorial goblins never knock a hero out)" : ""}. Monsters roll against your Armor Class just like you roll against theirs.`,
          );
        } else {
          narrate(campaignId, `${me.name} lunges at ${pc.name}: ${atk.total} against AC ${ac}. A miss! Armor Class is how hard you are to hit.`);
        }
      }
      await sleep(beatMs);
    }
    if (activeCombat(campaignId)) await executeMapTool("next_turn", {}, toolCtx(campaignId));
  }

  async function dispatch(campaignId: string, sig: TutorialSignal, depth = 0) {
    const cur = active.get(campaignId);
    if (!cur || depth > 8) return;
    const { state, effects } = tutorialReduce(cur, sig);
    save(campaignId, { ...state, lootId: active.get(campaignId)?.lootId ?? state.lootId ?? null, handoutId: active.get(campaignId)?.handoutId ?? state.handoutId ?? null });
    for (const e of effects) {
      let follow: TutorialSignal[] = [];
      try {
        follow = await runEffect(campaignId, e);
      } catch (err: any) {
        if (process.env.TF_DEBUG_TUTORIAL) console.warn("tutorial effect failed", e.type, err);
      }
      for (const f of follow) await dispatch(campaignId, f, depth + 1);
    }
  }

  /** Serialize work per campaign (bus callbacks arrive mid-request). */
  function runQueued(campaignId: string, fn: () => Promise<void>) {
    const prev = queues.get(campaignId) ?? Promise.resolve();
    const next = prev.then(fn).catch(() => {});
    queues.set(campaignId, next);
    return next;
  }
  const enqueue = (campaignId: string, sig: TutorialSignal) => runQueued(campaignId, () => dispatch(campaignId, sig));

  function signalFromBus(campaignId: string, msg: RealtimeMessage): TutorialSignal | null {
    const s = active.get(campaignId);
    if (!s || s.step === "done") return null;
    if (msg.type === "combat") {
      const st = msg.state;
      if (s.step !== "fight" || !st || st.status === "ended" || !Array.isArray(st.combatants)) return null;
      const up = st.combatants[st.turnIndex];
      if (!up) return null;
      const key = `${st.id}:${st.round}:${st.turnIndex}`;
      if (lastTurn.get(campaignId) === key) return null;
      lastTurn.set(campaignId, key);
      // A friendly NPC who joined the fight doesn't take a goblin's turn.
      if (up.side === "ally") {
        void runQueued(campaignId, async () => {
          try {
            if (activeCombat(campaignId)) await executeMapTool("next_turn", {}, toolCtx(campaignId));
          } catch {
            /* already moved on */
          }
        });
        return null;
      }
      return { type: "turn", upName: up.name, upIsPc: Boolean(up.isPc), round: Number(st.round) || 1 };
    }
    if (msg.type !== "event") return null;
    const { kind, payload: p } = msg.event;
    if (!p || p.tutorial) return null;
    switch (kind) {
      case "roll":
        return { type: "roll", kind: String(p.kind ?? "dice"), label: String(p.label ?? ""), total: Number(p.total) || 0, who: String(p.characterName ?? "Someone"), characterId: p.characterId ?? null, nat20: Boolean(p.nat20), nat1: Boolean(p.nat1), expr: p.expr };
      case "player_message":
        return { type: "player_message", text: String(p.text ?? ""), who: String(p.userId ?? "") };
      case "assistant_message":
        return { type: "assistant_message" };
      case "spell_cast":
        return { type: "spell_cast", slug: String(p.slug ?? ""), spellName: String(p.spellName ?? p.slug ?? "a spell"), who: String(p.characterName ?? "Someone"), characterId: String(p.characterId ?? ""), level: Number(p.castLevel ?? p.spellLevel ?? 0) };
      case "rest":
        return { type: "rest", restType: String(p.type ?? "short"), who: String(p.characterName ?? "The party") };
      case "loot_update":
      case "loot_split":
        if (s.step === "loot" && s.lootId && p.lootId === s.lootId) {
          if (kind === "loot_update") {
            // A claim: hand the items out right away (queued, not inside the publisher) so they land in bags.
            const lootId = s.lootId;
            const campaign = getCampaign(db, campaignId);
            if (campaign)
              void runQueued(campaignId, async () => {
                try {
                  // Tutorial: whatever nobody asked for goes to the hero who searched, so the pile closes.
                  const pile = getLoot(db, lootId);
                  const claimant = pile?.items.flatMap((i) => i.claims)[0];
                  if (pile && claimant)
                    for (const it of pile.items)
                      if (!it.awardedTo && !it.claims.length) {
                        try {
                          claimItem(db, lootId, { itemId: it.id, characterId: claimant, userId: campaign.createdBy, isDm: true });
                        } catch {
                          /* taken meanwhile */
                        }
                      }
                  distributeLoot(db, registry, lootId, { userId: campaign.createdBy, isDm: true, sessionId: sessionFor(campaignId), rng });
                } catch {
                  /* already divided */
                }
              });
          }
          return { type: "loot" };
        }
        return null;
    }
    return null;
  }

  const off = addGlobalListener((campaignId, msg) => {
    if (!active.has(campaignId)) return;
    const sig = signalFromBus(campaignId, msg);
    if (sig) void enqueue(campaignId, sig);
  });

  const director = {
    stop: off,
    isActive: (campaignId: string) => {
      const s = active.get(campaignId);
      return Boolean(s && s.step !== "done");
    },
    has: (campaignId: string) => active.has(campaignId),
    state: (campaignId: string) => active.get(campaignId) ?? null,
    init(campaignId: string, narrator: "scripted" | "ai") {
      const s = { ...newTutorialState(), narrator };
      save(campaignId, s);
      try {
        attachAdventure(db, campaignId, TUTORIAL_ADVENTURE.id);
      } catch {
        /* scenes are dressing: the tutorial still runs without them */
      }
      enter(campaignId, "landing");
      return s;
    },
    setNarrator(campaignId: string, narrator: "scripted" | "ai") {
      const s = active.get(campaignId);
      if (s) save(campaignId, { ...s, narrator });
      return active.get(campaignId) ?? null;
    },
    /** UI acks / skip / begin (from the tutorial routes). Resolves once effects ran. */
    signal: (campaignId: string, sig: TutorialSignal) => (active.has(campaignId) ? enqueue(campaignId, sig) : Promise.resolve()),
    /** Wait until the campaign's queue is drained (tests, routes that want the result). */
    async idle(campaignId: string) {
      for (let i = 0; i < 200; i++) {
        const p = queues.get(campaignId) ?? Promise.resolve();
        await p;
        await new Promise((r) => setImmediate(r));
        if ((queues.get(campaignId) ?? Promise.resolve()) === p) return;
      }
    },
    /**
     * Chat hook (POST /sessions/:id/chat). Returns a reply when the tutorial handles the message:
     * always when scripted, and during the fight (the director runs combat) when the AI narrates.
     */
    intercept(campaignId: string, sessionId: string, userId: string, message: string, quiet: boolean) {
      const s = active.get(campaignId);
      if (!s || s.step === "done") return null;
      if (s.narrator === "ai" && s.step !== "fight" && s.step !== "pick") return null;
      if (quiet) return { assistantText: "", toolTraces: [], segments: [] };
      appendEvent(db, sessionId, "player_message", { text: message, userId });
      if (s.step !== "talk") {
        const info = stepInfo(s.step);
        const line = s.step === "fight" ? "Hesk ducks behind the cart. “Less talk, more stabbing!”" : heskReply(message, s.talked + 1);
        narrate(campaignId, line, s.step === "fight" ? undefined : TUTORIAL_NPC);
        narrate(campaignId, `Tutorial: ${info.goal}`);
      }
      return { assistantText: "", toolTraces: [], segments: [] };
    },
    pregens: () => TUTORIAL_PREGENS,
  };
  directors.set(db, director);
  return director;
}
