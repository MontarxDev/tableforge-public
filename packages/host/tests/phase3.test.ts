/**
 * Phase 3 — Fun: player-rolled checks, agency guard, spotlight, encounter scaling, simultaneous
 * combat polish + driver, combat fx, canon in export/import, persisted held actions.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { subscribe, type RealtimeMessage } from "../src/services/realtime";
import { executeTool } from "../src/ai/tools";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import { getRuling, pendingRulings, resolveStoredRuling, saveRuling } from "../src/services/referee";
import { activeCombat } from "../src/routes/table";
import * as combatSvc from "../src/services/combat";
import { beginPlanning, upsertIntent, buildResolve, advanceBeat, forcePhase, getSimPlan, setIntentLocked } from "../src/services/simultaneous";
import { scaledFoeCounts } from "../src/services/adventures";
import { adventureById } from "../src/adventures/index";
import { addCanon, listCanon } from "../src/services/canon";
import { pushHeld, listHeld, shiftHeld, campaignsWithHeld } from "../src/services/held-actions";
import { getCharacter } from "../src/services/characters";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";
const catalogRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
let registry: CatalogRegistry;
beforeAll(() => {
  registry = new CatalogRegistry();
  const l = loadCatalogFromDisk(catalogRoot, S521);
  registry.register(S521, { manifest: l.manifest, index: l.index, rules: l.rules });
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

const AVA = {
  name: "Ava Thorn",
  abilityMethod: "standard",
  baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  classSlug: "fighter",
  speciesSlug: "human",
  backgroundSlug: "soldier",
  backgroundBonus: { plus2: "str", plus1: "con" },
  skills: ["Perception", "Survival"],
  speciesSkills: ["Insight"],
  originFeat: "skilled",
  featChoices: { skilled: { skills: ["Arcana", "History", "Persuasion"] } },
};

async function setup(opts: { ollama?: any } = {}) {
  const t = createTestApp(opts.ollama ? { ollama: opts.ollama } : undefined);
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const character = await (await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(player.token), body: JSON.stringify(AVA) })).json();
  if (!character?.id) throw new Error(`character create failed: ${JSON.stringify(character)}`);
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const messages: RealtimeMessage[] = [];
  cleanups.push(subscribe(campaign.id, (m) => messages.push(m)));
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: r.status, body: json };
  };
  const ctx = { rng: Math.random, characterId: character.id, userId: player.user.id, campaignId: campaign.id, sessionId: session.id, catalogId: S521, db: t.db, registry };
  return { ...t, dm, player, campaign, character, session, messages, req, ctx };
}

describe("3.1 player-rolled checks", () => {
  it("request_check puts a sheet-backed roll card on the player's phone; conditions change the mode", async () => {
    const s = await setup();
    const r = await executeTool("request_check", { character: "Ava", check: "Perception", dc: 13, reason: "spot the tracks" }, s.ctx as any);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((r as any).data.instruction).toMatch(/STOP/);
    const pend = pendingRulings(s.db, s.session.id);
    expect(pend).toHaveLength(1);
    expect(pend[0].userId).toBe(s.player.user.id);
    expect(pend[0].ruling.requestedBy).toBe("ai");
    let view = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending[0];
    expect(view.math.line).toBe("WIS +1 · Proficiency +2 = +3");
    expect(view.bonus).toBe(3);
    // Poisoned: Disadvantage on ability checks, applied by the engine with the reason shown.
    expect((await s.req("POST", `/characters/${s.character.id}/conditions`, s.dm.token, { action: "add", slug: "poisoned" })).status).toBeLessThan(300);
    view = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending[0];
    expect(view.math.mode).toBe("disadvantage");
    expect(view.math.modeReasons.join(" ")).toMatch(/Poisoned/);
    const rolled = await s.req("POST", `/rulings/${view.id}/roll`, s.player.token, {});
    expect(rolled.status, JSON.stringify(rolled.body)).toBe(200);
    expect(rolled.body.roll.mode).toBe("disadvantage");
    expect(rolled.body.roll.dice).toHaveLength(2);
    expect(getRuling(s.db, view.id)?.status).toBe("resolved");
  });

  it("roll_dice for a PC's check becomes a roll card; monster rolls still roll", async () => {
    const s = await setup();
    const g = await executeTool("roll_dice", { expr: "1d20+3", reason: "Ava Athletics check DC 12 to climb" }, s.ctx as any);
    expect(g.ok).toBe(true);
    expect((g as any).data.note).toMatch(/players roll their own/i);
    expect(pendingRulings(s.db, s.session.id)[0].ruling.check).toMatchObject({ type: "skill", skill: "Athletics", dc: 12 });
    const m = await executeTool("roll_dice", { expr: "1d20+4", reason: "Goblin Warrior Stealth check" }, s.ctx as any);
    expect(typeof (m as any).data.total).toBe("number");
  });

  it("the DM can ask for a roll; players can't", async () => {
    const s = await setup();
    expect((await s.req("POST", `/sessions/${s.session.id}/check-requests`, s.player.token, { characterId: s.character.id, check: "Dex save", dc: 14 })).status).toBe(403);
    const ok = await s.req("POST", `/sessions/${s.session.id}/check-requests`, s.dm.token, { characterId: s.character.id, check: "Dex save", dc: 14, mode: "advantage" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.ruling.ruling.check).toMatchObject({ type: "save", ability: "dex", dc: 14 });
    expect(ok.body.ruling.ruling.requestedBy).toBe("dm");
    expect(ok.body.ruling.math.mode).toBe("advantage");
  });

  it("an attack card hides the foe's AC from players; a hit applies weapon damage and fires fx", async () => {
    const s = await setup();
    const st = await executeTool("start_encounter", { monsters: [{ monster: "ogre" }], deadly: true }, s.ctx as any);
    expect(st.ok).toBe(true);
    // The engine owns turn order: out of turn, the AI can't put up an attack card.
    const cid = activeCombat(s.campaign.id)!.id;
    let cs = combatSvc.getCombat(cid)!;
    if (cs.combatants[cs.turnIndex]!.name === "Ava Thorn") cs = combatSvc.combatNextTurn(cid);
    const early = await executeTool("request_check", { character: "Ava", check: "attack", target: "Ogre" }, s.ctx as any);
    expect(early.ok).toBe(false);
    expect((early as any).error).toMatch(/isn't Ava Thorn's turn/);
    while (combatSvc.getCombat(cid)!.combatants[combatSvc.getCombat(cid)!.turnIndex]!.name !== "Ava Thorn") combatSvc.combatNextTurn(cid);
    const r = await executeTool("request_check", { character: "Ava", check: "attack", target: "Ogre" }, s.ctx as any);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const pv = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending[0];
    expect(pv.ruling.attack.targetName).toBe("Ogre");
    expect(pv.ruling.check.dc).toBe(0);
    const dv = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending[0];
    expect(dv.ruling.check.dc).toBe(11);
    const ogreBefore = combatSvc.getCombat(activeCombat(s.campaign.id)!.id)!.combatants.find((c) => c.name === "Ogre")!.hp;
    const stored = getRuling(s.db, pv.id)!;
    const { applyWorldEffects } = await import("../src/services/world");
    const res = await resolveStoredRuling(s.db, registry, stored, {
      userId: s.player.user.id,
      rng: () => 0.999,
      apply: async (effects, c) => (await applyWorldEffects({ db: s.db, registry, catalogId: S521, campaignId: c.campaignId, sessionId: c.sessionId, userId: c.userId, characterId: c.characterId }, effects, { label: "attack" })).applied,
    });
    expect(res.ruling.result?.outcome).toBe("success");
    expect(res.roll.nat20).toBe(true);
    const ogreAfter = combatSvc.getCombat(activeCombat(s.campaign.id)!.id)!.combatants.find((c) => c.name === "Ogre")!.hp;
    expect(ogreAfter).toBeLessThan(ogreBefore);
    expect(s.messages.some((m) => m.type === "fx" && (m as any).fx.some((f: any) => f.kind === "damage" && f.targetName === "Ogre"))).toBe(true);
  });
});

describe("3.2 agency, spotlight, encounter scaling", () => {
  it("the AI never speaks for a PC: puppeting is stripped and logged DM-only", async () => {
    const ollama = {
      chatCompletion: async () => ({ choices: [{ message: { role: "assistant", content: 'The door creaks open. Ava grins and says, "I will take the lead." A cold draft spills out. You feel a surge of courage.' } }] }),
    };
    const s = await setup({ ollama });
    const out = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: "I push the door." });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.assistantText).toBe("The door creaks open. A cold draft spills out.");
    const dmEvents = (await s.req("GET", `/sessions/${s.session.id}/events`, s.dm.token)).body;
    const plEvents = (await s.req("GET", `/sessions/${s.session.id}/events`, s.player.token)).body;
    const kinds = (x: any) => (Array.isArray(x) ? x : x.events ?? []).map((e: any) => e.kind);
    expect(kinds(dmEvents)).toContain("dm_agency_guard");
    expect(kinds(plEvents)).not.toContain("dm_agency_guard");
  });

  it("spotlight meter is DM-only", async () => {
    const s = await setup();
    expect((await s.req("GET", `/sessions/${s.session.id}/spotlight`, s.player.token)).status).toBe(403);
    const r = await s.req("GET", `/sessions/${s.session.id}/spotlight`, s.dm.token);
    expect(r.status).toBe(200);
    expect(r.body.entries[0].name).toBe("Ava Thorn");
  });

  it("authored adventure fights scale from a party of 4 to the party at the table", () => {
    const a = adventureById("candlethieves-of-brindle-ford")!;
    expect(scaledFoeCounts(registry, S521, a, "lookouts", [1, 1, 1, 1]).counts).toEqual([4]);
    const two = scaledFoeCounts(registry, S521, a, "lookouts", [1, 1]);
    expect(two.counts).toEqual([2]);
    expect(two.note).toMatch(/×4 → ×2/);
    expect(scaledFoeCounts(registry, S521, a, "lookouts", [1, 1, 1]).counts).toEqual([3]);
    expect(scaledFoeCounts(registry, S521, a, "lookouts", [1, 1, 1, 1, 1, 1]).counts[0]).toBeGreaterThan(4);
  });
});

describe("3.3 simultaneous combat", () => {
  function fight(sessionId = "sess-p3") {
    return combatSvc.startCombat(
      sessionId,
      [
        { id: "pc-a", name: "Ava", initiative: 20, hp: 12, maxHp: 12, isPc: true },
        { id: "gob-1", name: "Goblin 1", initiative: 15, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin-warrior" },
        { id: "gob-2", name: "Goblin 2", initiative: 5, hp: 0, maxHp: 7, isPc: false, monsterSlug: "goblin-warrior" },
      ],
      { combatMode: "simultaneous" },
    );
  }

  it("Dodge imposes Disadvantage; downed actors skip; readied actions go last; players never see AC", () => {
    const c = fight();
    beginPlanning({ combatId: c.id, campaignId: "camp-p3", sessionId: "sess-p3", round: 1, timerSec: 30 });
    upsertIntent(c.id, { combatantId: "pc-a", name: "Ava", isPc: true, kind: "ready", label: "Ready an attack", targetId: "gob-1" });
    upsertIntent(c.id, { combatantId: "gob-1", name: "Goblin 1", isPc: false, kind: "dodge", label: "Dodge" });
    upsertIntent(c.id, { combatantId: "gob-2", name: "Goblin 2", isPc: false, kind: "attack", label: "Stab", targetId: "pc-a" });
    forcePhase(c.id, "reactions");
    const { state } = buildResolve(c.id, {});
    // Goblin 2 is down (no beat); the readied attack comes after Goblin 1's dodge despite higher initiative.
    expect(state.beats.map((b) => b.name)).toEqual(["Goblin 1", "Ava"]);
    advanceBeat(c.id, { rng: () => 0.5 });
    const st = advanceBeat(c.id, { rng: () => 0.5 });
    const atk = st.beats[1];
    expect(atk.summary).toMatch(/Disadvantage \(Goblin 1 is dodging\)/);
    expect(atk.summary).not.toMatch(/AC/);
    expect(atk.dmSummary).toMatch(/vs AC/);
    expect(st.phase).toBe("done");
  });

  it("one PC locking in doesn't resolve the round while another standing PC hasn't planned", () => {
    const c = combatSvc.startCombat(
      "sess-p3b",
      [
        { id: "pc-a", name: "Ava", initiative: 20, hp: 12, maxHp: 12, isPc: true },
        { id: "pc-b", name: "Bram", initiative: 12, hp: 10, maxHp: 10, isPc: true },
        { id: "pc-c", name: "Cora", initiative: 8, hp: 0, maxHp: 9, isPc: true },
        { id: "gob-1", name: "Goblin 1", initiative: 15, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin-warrior" },
      ],
      { combatMode: "simultaneous" },
    );
    beginPlanning({ combatId: c.id, campaignId: "camp-p3b", sessionId: "sess-p3b", round: 1, timerSec: 30 });
    upsertIntent(c.id, { combatantId: "pc-a", name: "Ava", isPc: true, kind: "attack", label: "Attack", targetId: "gob-1" });
    expect(setIntentLocked(c.id, "pc-a", true).phase).toBe("planning");
    upsertIntent(c.id, { combatantId: "pc-b", name: "Bram", isPc: true, kind: "dodge", label: "Dodge" });
    // Cora is down: she doesn't hold the round.
    expect(setIntentLocked(c.id, "pc-b", true).phase).toBe("reactions");
  });

  it("player intents may target a map token id; the montage plays itself and the next round opens", async () => {
    process.env.TF_SIM_BEAT_MS = "5";
    process.env.TF_SIM_NEXT_MS = "5";
    try {
      const s = await setup();
      await s.req("PUT", `/campaigns/${s.campaign.id}/settings`, s.dm.token, { combatMode: "simultaneous" });
      const st = await executeTool("start_encounter", { monsters: [{ monster: "goblin-warrior", count: 2 }], deadly: true }, s.ctx as any);
      expect(st.ok, JSON.stringify(st)).toBe(true);
      const combatId = (st as any).data.combatId;
      let plan = getSimPlan(combatId);
      if (!plan) {
        await s.req("POST", `/combat/${combatId}/sim/begin`, s.dm.token, { timerSec: 60 });
        plan = getSimPlan(combatId);
      }
      expect(plan?.phase).toBe("planning");
      const map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
      const tok = map.tokens.find((t: any) => /^Goblin Warrior 1$/.test(t.name)) ?? map.tokens.find((t: any) => t.kind === "monster");
      expect(tok, JSON.stringify(map.tokens.map((t: any) => t.name))).toBeTruthy();
      const put = await s.req("PUT", `/combat/${combatId}/sim/intent`, s.player.token, { combatantId: s.character.id, kind: "attack", label: "Attack", targetId: tok.id });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      const mine = put.body.state.intents.find((i: any) => i.combatantId === s.character.id);
      expect(mine.targetName).toBe(tok.name);
      expect(mine.targetId).not.toBe(tok.id);
      const round0 = combatSvc.getCombat(combatId)!.round;
      const ready = await s.req("POST", `/combat/${combatId}/sim/ready`, s.player.token, { combatantId: s.character.id });
      expect(ready.status).toBe(200);
      // Driver: reactions → resolve → beats → done → next planning window.
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        const p = getSimPlan(combatId);
        if (p?.phase === "planning" && p.round > round0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      const next = getSimPlan(combatId)!;
      expect(next.phase).toBe("planning");
      expect(next.round).toBeGreaterThan(round0);
      expect(s.messages.some((m) => m.type === "fx")).toBe(true);
    } finally {
      delete process.env.TF_SIM_BEAT_MS;
      delete process.env.TF_SIM_NEXT_MS;
    }
  }, 15000);

  it("a potion intent heals from the pack and uses the potion up", async () => {
    const s = await setup();
    await s.req("POST", `/characters/${s.character.id}/hp-adjust`, s.player.token, { amount: 5, kind: "damage" });
    const { characterGrantItem } = await import("../src/services/characters");
    characterGrantItem(s.db, registry, s.character.id, { slug: "potion-of-healing", qty: 1 });
    const hpBefore = (getCharacter(s.db, s.character.id)!.sheet as any).currentHp;
    const c = combatSvc.startCombat(s.session.id, [{ id: s.character.id, name: "Ava Thorn", initiative: 10, hp: hpBefore, maxHp: (getCharacter(s.db, s.character.id)!.sheet as any).maxHp, isPc: true }], { combatMode: "simultaneous" });
    beginPlanning({ combatId: c.id, campaignId: s.campaign.id, sessionId: s.session.id, round: 1, timerSec: 30 });
    upsertIntent(c.id, { combatantId: s.character.id, name: "Ava Thorn", isPc: true, kind: "item", label: "Drink a potion", itemName: "Potion of Healing" });
    forcePhase(c.id, "resolving");
    buildResolve(c.id, {});
    const st = advanceBeat(c.id, { db: s.db, registry, catalogId: S521, rng: () => 0.5 });
    expect(st.beats[0].heal).toBeGreaterThanOrEqual(4);
    const after = getCharacter(s.db, s.character.id)!.sheet as any;
    expect(after.currentHp).toBeGreaterThan(hpBefore);
    expect((after.inventory ?? []).some((i: any) => i.slug === "potion-of-healing")).toBe(false);
  });
});

describe("engine-owned numbers in narration (smoke fixes)", () => {
  it("request_check reuses the referee's pending card instead of stacking a second", async () => {
    const s = await setup();
    const first = await executeTool("request_check", { character: "Ava", check: "Stealth", dc: 15, reason: "creep to the door" }, s.ctx as any);
    expect(first.ok).toBe(true);
    // Simulate the referee's own card for the same action (requestedBy unset).
    const r = getRuling(s.db, (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending[0].id)!;
    const { requestedBy: _drop, ...plain } = r.ruling as any;
    saveRuling(s.db, { ...r, ruling: plain });
    const second = await executeTool("request_check", { character: "Ava", check: "Stealth", dc: 15 }, s.ctx as any);
    expect(second.ok).toBe(true);
    expect((second as any).data.existing).toBe(true);
    expect((await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending).toHaveLength(1);
  });
  it("roll_dice for initiative during a fight is refused (the engine rolled it)", async () => {
    const s = await setup();
    await executeTool("start_encounter", { monsters: [{ monster: "goblin-warrior" }], deadly: true }, s.ctx as any);
    const r = await executeTool("roll_dice", { expr: "1d20+2", reason: "Goblin Warrior initiative" }, s.ctx as any);
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/already rolled by the engine/);
  });
});

describe("classic fights at AI-DM tables (smoke fixes)", () => {
  it("a DM turn that leaves a monster up hands the turn to the engine until a player is up", async () => {
    const s = await setup();
    s.db.$client.prepare("UPDATE campaigns SET dm_mode = 'ai_alone' WHERE id = ?").run(s.campaign.id);
    const st = await executeTool("start_encounter", { monsters: [{ monster: "goblin-warrior" }], deadly: true }, s.ctx as any);
    expect(st.ok).toBe(true);
    const cid = activeCombat(s.campaign.id)!.id;
    while (combatSvc.getCombat(cid)!.combatants[combatSvc.getCombat(cid)!.turnIndex]!.isPc) combatSvc.combatNextTurn(cid);
    const r = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: "I look around." });
    expect(r.status).toBe(200);
    const t0 = Date.now();
    while (Date.now() - t0 < 5000 && !combatSvc.getCombat(cid)!.combatants[combatSvc.getCombat(cid)!.turnIndex]!.isPc) await new Promise((x) => setTimeout(x, 50));
    expect(combatSvc.getCombat(cid)!.combatants[combatSvc.getCombat(cid)!.turnIndex]!.isPc).toBe(true);
  });
});

describe("Phase 2 gaps", () => {
  it("the canon ledger travels with campaign export/import", async () => {
    const s = await setup();
    addCanon(s.db, s.campaign.id, { kind: "reward", text: "Marta promised 20 gp for Wendel's return" });
    addCanon(s.db, s.campaign.id, { kind: "note", text: "The miller is the smuggler", visibility: "dm" });
    const exp = await s.req("GET", `/campaigns/${s.campaign.id}/export`, s.dm.token);
    expect(exp.body.canon.length).toBeGreaterThanOrEqual(2);
    const imp = await s.req("POST", `/campaigns/import`, s.dm.token, exp.body);
    expect(imp.status, JSON.stringify(imp.body)).toBe(201);
    expect(imp.body.canon).toBeGreaterThanOrEqual(2);
    const copy = listCanon(s.db, imp.body.campaign.id);
    expect(copy.map((e) => e.text)).toEqual(expect.arrayContaining(["Marta promised 20 gp for Wendel's return", "The miller is the smuggler"]));
    expect(copy.find((e) => /miller/.test(e.text))?.visibility).toBe("dm");
  });

  it("held actions are persisted in order (a restart keeps the queue)", async () => {
    const s = await setup();
    // A pending roll for Ava holds another player's action.
    await executeTool("request_check", { character: "Ava", check: "Stealth", dc: 12 }, s.ctx as any);
    const other = await registerUser(s.app, { displayName: "Sam" });
    const { code } = await (await s.app.request(`/api/campaigns/${s.campaign.id}/join-code/current`, { method: "POST", headers: H(s.dm.token) })).json();
    await s.app.request(`/api/join`, { method: "POST", headers: H(other.token), body: JSON.stringify({ code }) });
    const held = await s.req("POST", `/sessions/${s.session.id}/chat`, other.token, { message: "I check the window." });
    expect(held.status).toBe(202);
    expect(listHeld(s.db, s.campaign.id).map((h) => h.message)).toEqual(["I check the window."]);
    expect(campaignsWithHeld(s.db)).toContain(s.campaign.id);
    pushHeld(s.db, { campaignId: s.campaign.id, sessionId: s.session.id, userId: other.user.id, message: "second" });
    expect(shiftHeld(s.db, s.campaign.id)?.message).toBe("I check the window.");
    expect(listHeld(s.db, s.campaign.id).map((h) => h.message)).toEqual(["second"]);
  });
});
