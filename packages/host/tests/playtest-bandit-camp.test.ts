/**
 * Regressions from the 4-player bandit-camp playtest (head 7ad5797).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import { executeTool } from "../src/ai/tools";
import { activeCombat } from "../src/routes/table";
import { attackIntent, isEscape } from "../src/services/attack-guard";
import { createMap, getActiveMap, saveMap } from "../src/services/battlemap";
import * as combatSvc from "../src/services/combat";
import { saveSheet } from "../src/services/characters";
import { beginPlanning, buildReactions, buildResolve, advanceBeat, clearSimPlan, fillMonsterIntents, forcePhase, getSimPlan, upsertIntent } from "../src/services/simultaneous";
import { configureSimDriver } from "../src/services/sim-driver";
import { dropHeldExceptLatest, listHeld, pushHeld } from "../src/services/held-actions";
import { pcHasShield } from "../src/routes/simultaneous";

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

async function table() {
  const t = createTestApp();
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request("/api/join", { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const character = await (
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: H(player.token),
      body: JSON.stringify({ name: "Mira", speciesSlug: "human", classSlug: "wizard", level: 1, maxHp: 8, currentHp: 8, ac: 12, abilities: { int: 16, dex: 14, con: 12, str: 8, wis: 10, cha: 10 } }),
    })
  ).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    return { status: r.status, body: json };
  };
  return { ...t, dm, player, campaign, character, session, req };
}

describe("bandit camp: ally NPCs are not planned as monsters", () => {
  it("Vessa plans against the bandit, never the party", async () => {
    const s = await table();
    let map = createMap(s.db, s.campaign.id, { mode: "blank", cols: 16, rows: 10, name: "Camp", biome: "road" }, { activate: true, placeParty: false, fog: false });
    map = saveMap(s.db, {
      ...map,
      tokens: [
        { id: "pc", name: "Mira", kind: "pc", x: 2, y: 4, size: 1, combatantId: s.character.id, hp: 8, maxHp: 8, speedFt: 30 },
        { id: "vessa", name: "Vessa", kind: "npc", x: 3, y: 4, size: 1, combatantId: "vessa", hp: 11, maxHp: 11, speedFt: 30, side: "ally" },
        { id: "bandit", name: "Bandit", kind: "monster", x: 8, y: 4, size: 1, combatantId: "b1", monsterSlug: "bandit", hp: 11, maxHp: 11, speedFt: 30 },
      ],
    }, "test");
    const combat = combatSvc.startCombat(s.session.id, [
      { id: s.character.id, name: "Mira", initiative: 14, hp: 8, maxHp: 8, isPc: true },
      { id: "vessa", name: "Vessa", initiative: 12, hp: 11, maxHp: 11, isPc: false, side: "ally" },
      { id: "b1", name: "Bandit", initiative: 8, hp: 11, maxHp: 11, isPc: false, monsterSlug: "bandit" },
    ], { combatMode: "simultaneous" });
    beginPlanning({ combatId: combat.id, campaignId: s.campaign.id, sessionId: s.session.id, round: 1, timerSec: 30 });
    const filled = fillMonsterIntents(combat.id, { db: s.db, campaignId: s.campaign.id, registry, catalogId: S521, seed: 3 });
    const vessa = filled.state.intents.find((i) => i.combatantId === "vessa");
    expect(vessa, JSON.stringify(filled.state.intents)).toBeTruthy();
    expect(vessa!.targetId).not.toBe(s.character.id);
    expect(vessa!.targetName).not.toBe("Mira");
    if (vessa!.kind === "attack") expect(vessa!.targetName).toBe("Bandit");
    expect(map.tokens.find((t) => t.name === "Vessa")?.kind).toBe("npc");
  });
});

describe("bandit camp: start_encounter uses the scene", () => {
  it("keeps the ally, reuses the bandit already there, and spawns the rest beside the party", async () => {
    const s = await table();
    let map = createMap(s.db, s.campaign.id, { mode: "blank", cols: 40, rows: 16, name: "Camp", biome: "road" }, { activate: true, placeParty: false, fog: false });
    const existingId = "tok-bandit-1";
    map = saveMap(s.db, {
      ...map,
      starts: { party: { x: 2, y: 5 }, foes: { x: 30, y: 9 } },
      tokens: [
        { id: "tok-mira", name: "Mira", kind: "pc", x: 2, y: 5, size: 1, characterId: s.character.id, hp: 8, maxHp: 8, speedFt: 30 },
        { id: "tok-vessa", name: "Vessa", kind: "npc", x: 3, y: 5, size: 1, hp: 11, maxHp: 11, speedFt: 30, side: "ally" },
        { id: existingId, name: "Bandit", kind: "monster", x: 6, y: 5, size: 1, monsterSlug: "bandit", hp: 11, maxHp: 11, speedFt: 30 },
      ],
    }, "scene");
    const ctx = { rng: () => 0.4, characterId: s.character.id, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    const started = await executeTool("start_encounter", { monsters: [{ monster: "bandit", count: 2 }], deadly: true }, ctx as any);
    expect(started.ok, JSON.stringify(started)).toBe(true);
    const fight = activeCombat(s.campaign.id)!;
    const names = fight.combatants.map((c: any) => c.name);
    expect(names).toContain("Vessa");
    expect(fight.combatants.find((c: any) => c.name === "Vessa")?.side).toBe("ally");
    expect(fight.combatants.filter((c: any) => c.monsterSlug === "bandit" || c.name === "Bandit")).toHaveLength(1);
    const after = getActiveMap(s.db, s.campaign.id)!;
    expect(after.tokens.some((t) => t.id === existingId)).toBe(true);
    expect(after.tokens.some((t) => t.id === "tok-vessa" && t.combatantId)).toBe(true);
    for (const t of after.tokens) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThan(after.cols);
      expect(t.y).toBeLessThan(after.rows);
      if (t.kind === "monster") expect(t.x).toBeLessThan(20);
    }
  });

  it("a foe with no token yet is placed in bounds beside the party, not at the far start", async () => {
    const s = await table();
    let map = createMap(s.db, s.campaign.id, { mode: "blank", cols: 40, rows: 16, name: "Camp", biome: "road" }, { activate: true, placeParty: false, fog: false });
    map = saveMap(s.db, {
      ...map,
      starts: { party: { x: 2, y: 5 }, foes: { x: 30, y: 9 } },
      tokens: [{ id: "tok-mira", name: "Mira", kind: "pc", x: 2, y: 5, size: 1, characterId: s.character.id, hp: 8, maxHp: 8, speedFt: 30 }],
    }, "scene");
    const ctx = { rng: () => 0.2, characterId: s.character.id, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    const started = await executeTool("start_encounter", { monsters: [{ monster: "bandit", count: 1 }], deadly: true }, ctx as any);
    expect(started.ok, JSON.stringify(started)).toBe(true);
    const bandits = getActiveMap(s.db, s.campaign.id)!.tokens.filter((t) => t.kind === "monster");
    expect(bandits.length).toBeGreaterThanOrEqual(1);
    for (const t of bandits) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThan(20);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeLessThan(16);
    }
  });
});

describe("bandit camp: Magic Missile", () => {
  it("auto-hits with three 1d4+1 darts and changes HP", async () => {
    const s = await table();
    const ch = s.character;
    const sheet = { ...(ch.sheet ?? {}), classSlug: "wizard", level: 1, spellbook: { cantrips: ["fire-bolt"], known: ["magic-missile"], prepared: ["magic-missile"], slotsUsed: {}, pactUsed: 0, freeUsed: [], concentration: null } };
    saveSheet(s.db, ch.id, sheet);
    const combat = combatSvc.startCombat(s.session.id, [
      { id: ch.id, name: "Mira", initiative: 16, hp: 8, maxHp: 8, isPc: true },
      { id: "b1", name: "Bandit", initiative: 4, hp: 11, maxHp: 11, isPc: false, monsterSlug: "bandit" },
    ], { combatMode: "simultaneous" });
    beginPlanning({ combatId: combat.id, campaignId: s.campaign.id, sessionId: s.session.id, round: 1, timerSec: 30 });
    upsertIntent(combat.id, { combatantId: ch.id, name: "Mira", isPc: true, kind: "cast", label: "Magic Missile", spellSlug: "magic-missile", targetId: "b1" });
    forcePhase(combat.id, "resolving");
    buildResolve(combat.id, {});
    const st = advanceBeat(combat.id, { db: s.db, registry, catalogId: S521, rng: () => 0 });
    const beat = st.beats[0];
    expect(beat?.summary ?? "").toMatch(/Magic Missile/);
    expect(beat?.summary ?? "").not.toMatch(/takes hold/);
    expect(beat?.damage).toBe(6);
    expect(combatSvc.getCombat(combat.id)!.combatants.find((c) => c.id === "b1")!.hp).toBe(5);
  });
});

describe("bandit camp: Shield and escape", () => {
  it("offers Shield once, and only when the spell is prepared with a slot", async () => {
    const s = await table();
    const sheet = s.character.sheet ?? {};
    saveSheet(s.db, s.character.id, { ...sheet, classSlug: "fighter", inventory: [{ slug: "shield", name: "Shield", qty: 1, equipped: true }], spells: ["shield"] });
    expect(pcHasShield(s.db, registry, S521, s.character.id)).toBe(false);
    saveSheet(s.db, s.character.id, { ...sheet, classSlug: "wizard", level: 1, inventory: [{ slug: "shield", name: "Shield", qty: 1 }], spellbook: { cantrips: [], known: ["shield"], prepared: ["shield"], slotsUsed: { "1": 2 }, pactUsed: 0, freeUsed: [], concentration: null } });
    expect(pcHasShield(s.db, registry, S521, s.character.id)).toBe(false);
    saveSheet(s.db, s.character.id, { ...sheet, classSlug: "wizard", level: 1, spellbook: { cantrips: [], known: ["shield"], prepared: ["shield"], slotsUsed: {}, pactUsed: 0, freeUsed: [], concentration: null } });
    expect(pcHasShield(s.db, registry, S521, s.character.id)).toBe(true);

    const combat = combatSvc.startCombat(s.session.id, [
      { id: s.character.id, name: "Mira", initiative: 10, hp: 8, maxHp: 8, isPc: true },
      { id: "b1", name: "Bandit", initiative: 8, hp: 11, maxHp: 11, isPc: false },
      { id: "b2", name: "Bandit 2", initiative: 6, hp: 11, maxHp: 11, isPc: false },
    ], { combatMode: "simultaneous" });
    beginPlanning({ combatId: combat.id, campaignId: s.campaign.id, sessionId: s.session.id, round: 1, timerSec: 30 });
    upsertIntent(combat.id, { combatantId: "b1", name: "Bandit", isPc: false, kind: "attack", label: "Scimitar", targetId: s.character.id });
    upsertIntent(combat.id, { combatantId: "b2", name: "Bandit 2", isPc: false, kind: "attack", label: "Scimitar", targetId: s.character.id });
    const rx = buildReactions(combat.id, { hasShield: () => true });
    expect(rx.filter((r) => r.kind === "shield" && r.reactorId === s.character.id)).toHaveLength(1);
  });

  it("does not treat a flight as an attack, and ending the escape clears the fight", async () => {
    expect(isEscape("We flee into the trees!")).toBe(true);
    expect(attackIntent("We flee into the trees, away from the bandits!", ["Bandit"])).toBeNull();
    expect(attackIntent("I attack the nearest bandit with my staff!", ["Bandit"])).toMatchObject({ targetWord: "Bandit" });
    const s = await table();
    const started = await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatMode: "simultaneous",
      combatants: [
        { id: s.character.id, name: "Mira", initiative: 12, hp: 8, maxHp: 8, isPc: true },
        { id: "b1", name: "Bandit", initiative: 4, hp: 11, maxHp: 11, isPc: false },
      ],
    });
    expect(started.status).toBe(201);
    expect(started.body.combatMode).toBe("simultaneous");
    const classic = await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatMode: "classic",
      combatants: [{ id: s.character.id, name: "Mira", initiative: 1, hp: 8, maxHp: 8, isPc: true }],
    });
    expect(classic.body.combatMode).toBe("classic");
    const live = await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatants: [
        { id: s.character.id, name: "Mira", initiative: 12, hp: 8, maxHp: 8, isPc: true },
        { id: "b1", name: "Bandit", initiative: 4, hp: 11, maxHp: 11, isPc: false },
      ],
    });
    expect(live.status).toBe(201);
    const fled = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: "We flee into the trees!" });
    expect(fled.status).toBeLessThan(300);
    expect(activeCombat(s.campaign.id)?.status ?? "ended").not.toBe("active");
  });
});

describe("bandit camp: the DM can rewrite an auto intent", () => {
  it("overrides a locked monster plan", async () => {
    const s = await table();
    createMap(s.db, s.campaign.id, { mode: "blank", cols: 12, rows: 8, name: "Camp", biome: "road" }, { activate: true, placeParty: false, fog: false });
    const combat = combatSvc.startCombat(s.session.id, [
      { id: s.character.id, name: "Mira", initiative: 15, hp: 8, maxHp: 8, isPc: true },
      { id: "b1", name: "Bandit", initiative: 5, hp: 11, maxHp: 11, isPc: false, monsterSlug: "bandit" },
    ], { combatMode: "simultaneous" });
    const map = getActiveMap(s.db, s.campaign.id)!;
    saveMap(s.db, { ...map, tokens: [...map.tokens, { id: "tb", name: "Bandit", kind: "monster", x: 6, y: 3, size: 1, combatantId: "b1", hp: 11, maxHp: 11, speedFt: 30 }] }, "tok");
    beginPlanning({ combatId: combat.id, campaignId: s.campaign.id, sessionId: s.session.id, round: 1, timerSec: 30 });
    fillMonsterIntents(combat.id, { db: s.db, campaignId: s.campaign.id, registry, catalogId: S521, seed: 1 });
    expect(() => upsertIntent(combat.id, { combatantId: "b1", name: "Bandit", isPc: false, kind: "dodge", label: "Dodge" })).toThrow(/Intent locked/);
    const next = upsertIntent(combat.id, { combatantId: "b1", name: "Bandit", isPc: false, kind: "dodge", label: "Dodge", dmOverride: true });
    expect(next.intents.find((i) => i.combatantId === "b1")?.kind).toBe("dodge");
  });
});

describe("bandit camp: plain NPC tokens join the fight", () => {
  it("pulls an unmarked NPC in as an ally", async () => {
    const s = await table();
    let map = createMap(s.db, s.campaign.id, { mode: "blank", cols: 20, rows: 12, name: "Camp", biome: "road" }, { activate: true, placeParty: false, fog: false });
    map = saveMap(s.db, {
      ...map,
      tokens: [
        { id: "tok-mira", name: "Mira", kind: "pc", x: 2, y: 5, size: 1, characterId: s.character.id, hp: 8, maxHp: 8, speedFt: 30 },
        { id: "tok-sera", name: "Sera", kind: "npc", x: 3, y: 5, size: 1, hp: 9, maxHp: 9, speedFt: 30 },
        { id: "tok-bandit", name: "Bandit", kind: "monster", x: 6, y: 5, size: 1, monsterSlug: "bandit", hp: 11, maxHp: 11, speedFt: 30 },
      ],
    }, "scene");
    const ctx = { rng: () => 0.4, characterId: s.character.id, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    const started = await executeTool("start_encounter", { monsters: [{ monster: "bandit", count: 1 }], deadly: true }, ctx as any);
    expect(started.ok, JSON.stringify(started)).toBe(true);
    const sera = activeCombat(s.campaign.id)!.combatants.find((c: any) => c.name === "Sera");
    expect(sera).toMatchObject({ side: "ally", isPc: false });
  });
});

describe("bandit camp: a named group keeps its name", () => {
  it("spawns Hask's crew instead of folding them into the bandit token", async () => {
    const s = await table();
    let map = createMap(s.db, s.campaign.id, { mode: "blank", cols: 24, rows: 12, name: "Camp", biome: "road" }, { activate: true, placeParty: false, fog: false });
    map = saveMap(s.db, {
      ...map,
      tokens: [
        { id: "tok-mira", name: "Mira", kind: "pc", x: 2, y: 5, size: 1, characterId: s.character.id, hp: 8, maxHp: 8, speedFt: 30 },
        { id: "tok-bandit", name: "Bandit", kind: "monster", x: 6, y: 5, size: 1, monsterSlug: "bandit", hp: 11, maxHp: 11, speedFt: 30 },
      ],
    }, "scene");
    const ctx = { rng: () => 0.4, characterId: s.character.id, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    const started = await executeTool("start_encounter", { monsters: [{ monster: "bandit", name: "Hask's crew", count: 2 }], deadly: true }, ctx as any);
    expect(started.ok, JSON.stringify(started)).toBe(true);
    const names = activeCombat(s.campaign.id)!.combatants.map((c: any) => c.name);
    expect(names.filter((n: string) => n.startsWith("Hask's crew"))).toHaveLength(2);
    expect(names).not.toContain("Bandit");
    const after = getActiveMap(s.db, s.campaign.id)!;
    expect(after.tokens.find((t) => t.id === "tok-bandit")?.name).toBe("Bandit");
    expect(after.tokens.filter((t) => String(t.name).startsWith("Hask's crew"))).toHaveLength(2);
  });
});

describe("bandit camp: the DM answers the latest line", () => {
  it("does not reply again to a player message that a newer one replaced", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let calls = 0;
    const t = createTestApp({
      ollama: {
        chatCompletion: async (opts: any) => {
          calls += 1;
          const msgs = opts?.messages ?? [];
          const current = String([...msgs].reverse().find((m: any) => m.role === "user")?.content ?? "");
          const tag = current.startsWith("We sprint") ? "oaks" : current.startsWith("What was in the tent") ? "lantern" : "other";
          const content = tag === "oaks"
            ? "The grass bends as they run. The oaks close over the path."
            : tag === "lantern"
              ? "The canvas smells of smoke. A lantern still burns on the crate."
              : "The scene holds still. Nothing else moves.";
          if (calls === 1) await gate;
          return { choices: [{ message: { role: "assistant", content } }] };
        },
      } as any,
    });
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
    const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
    const send = (message: string) => t.app.request(`/api/sessions/${session.id}/chat`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ message }) });
    const first = send("What was in the tent two turns ago?");
    for (let i = 0; i < 50 && calls < 1; i++) await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(1);
    const secondP = send("We sprint for the tree line.");
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 15));
    release();
    const second = await secondP;
    await first;
    expect(second.status).toBeLessThan(300);
    const ev = await (await t.app.request(`/api/sessions/${session.id}/events`, { headers: H(dm.token) })).json();
    const replies = (ev.events ?? ev).filter((e: any) => e.kind === "assistant_message").map((e: any) => String(e.payload?.text ?? ""));
    const said = replies.join("\n");
    expect(said, said).toContain("oaks");
    expect(said, said).not.toContain("lantern");
  });

  it("keeps only the latest held action", async () => {
    const s = await table();
    pushHeld(s.db, { campaignId: s.campaign.id, sessionId: s.session.id, userId: s.player.user.id, message: "What was in the tent?" });
    pushHeld(s.db, { campaignId: s.campaign.id, sessionId: s.session.id, userId: s.player.user.id, message: "Wait, check the wagon." });
    pushHeld(s.db, { campaignId: s.campaign.id, sessionId: s.session.id, userId: s.player.user.id, message: "We sprint for the trees." });
    const dropped = dropHeldExceptLatest(s.db, s.campaign.id);
    expect(dropped.map((h) => h.message)).toEqual(["What was in the tent?", "Wait, check the wagon."]);
    expect(listHeld(s.db, s.campaign.id).map((h) => h.message)).toEqual(["We sprint for the trees."]);
  });
});

describe("bandit camp: round narration stays in the round", () => {
  it("opens the next planning window only after the montage settles", async () => {
    const s = await table();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    process.env.TF_SIM_NEXT_MS = "0";
    configureSimDriver({
      db: s.db,
      registry,
      record: () => {},
      narrate: async () => { await gate; },
    });
    createMap(s.db, s.campaign.id, { mode: "blank", cols: 12, rows: 8, name: "Camp", biome: "road" }, { activate: true, placeParty: false, fog: false });
    const combat = combatSvc.startCombat(s.session.id, [
      { id: s.character.id, name: "Mira", initiative: 15, hp: 8, maxHp: 8, isPc: true },
      { id: "b1", name: "Bandit", initiative: 5, hp: 11, maxHp: 11, isPc: false, monsterSlug: "bandit" },
    ], { combatMode: "simultaneous" });
    beginPlanning({ combatId: combat.id, campaignId: s.campaign.id, sessionId: s.session.id, round: 1, timerSec: 30 });
    forcePhase(combat.id, "done");
    await new Promise((r) => setTimeout(r, 30));
    expect(getSimPlan(combat.id)?.phase).toBe("done");
    release();
    await new Promise((r) => setTimeout(r, 40));
    expect(getSimPlan(combat.id)?.phase).toBe("planning");
    clearSimPlan(combat.id);
  });
});
