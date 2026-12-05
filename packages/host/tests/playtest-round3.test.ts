/**
 * Playtest round 3 (copied setup from phase3)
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


describe("playtest round 3: one fight at a time", () => {
  it("the AI can't stack a second encounter on a live fight; a DM-triggered turn can", async () => {
    const s = await setup();
    const first = await executeTool("start_encounter", { monsters: [{ monster: "giant-rat", count: 2 }] }, s.ctx as any);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    const foes = () => activeCombat(s.campaign.id)!.combatants.filter((c: any) => !c.isPc).length;
    const before = foes();
    const again = await executeTool("start_encounter", { monsters: [{ monster: "giant-rat", count: 2 }] }, s.ctx as any);
    expect(again.ok).toBe(false);
    expect((again as any).error).toMatch(/already running/);
    expect((again as any).error).toMatch(/Only the DM can add reinforcements/);
    expect(foes()).toBe(before);
    const dmCtx = { ...s.ctx, userId: s.dm.user.id, characterId: null };
    const reinforce = await executeTool("start_encounter", { monsters: [{ monster: "giant-rat", count: 1 }], deadly: true }, dmCtx as any);
    expect(reinforce.ok, JSON.stringify(reinforce)).toBe(true);
    expect(foes()).toBe(before + 1);
  });
});

describe("playtest round 3: one name per foe", () => {
  it("the fight's foes have one name everywhere; a reinforcement continues the count", async () => {
    const s = await setup();
    const st = await executeTool("start_encounter", { monsters: [{ monster: "giant-rat", count: 2 }], deadly: true }, s.ctx as any);
    expect(st.ok, JSON.stringify(st)).toBe(true);
    const foes = () => activeCombat(s.campaign.id)!.combatants.filter((c: any) => !c.isPc);
    expect(foes().map((c: any) => c.name).sort()).toEqual(["Giant Rat 1", "Giant Rat 2"]);
    for (const c of foes()) expect((c as any).label ?? c.name).toBe(c.name);
    const dmCtx = { ...s.ctx, userId: s.dm.user.id, characterId: null };
    await executeTool("start_encounter", { monsters: [{ monster: "giant-rat", count: 1 }], deadly: true }, dmCtx as any);
    const names = foes().map((c: any) => c.name).sort();
    expect(names).toEqual(["Giant Rat 1", "Giant Rat 2", "Giant Rat 3"]);
    for (const c of foes()) expect((c as any).label ?? c.name).toBe(c.name);
  });
});

describe("playtest round 3: flavour guard and check names (units)", () => {
  it("flavour vs risk", async () => {
    const { isFlavourAction } = await import("../src/services/flavour-guard");
    expect(isFlavourAction("I'm tucking the locket deep into my pouch")).toBe(true);
    expect(isFlavourAction("I light my torch")).toBe(true);
    expect(isFlavourAction("I shout to Pip to look out")).toBe(true);
    expect(isFlavourAction("I grab the rat's tail and stash it")).toBe(false);
    expect(isFlavourAction("I sneak past and pocket the coin")).toBe(false);
    expect(isFlavourAction("I tuck the gem away while Giant Rat 2 watches", { foeNames: ["Giant Rat 2"] })).toBe(false);
    expect(isFlavourAction("I look around the cellar")).toBe(false);
  });
  it("the reply names the check on the card", async () => {
    const { fixCheckName } = await import("../src/ai/reply-guards");
    const cards = [{ name: "Nix Quickfingers", check: "Sleight of Hand", type: "check" as const }, { name: "Bram Oakhand", check: "str", type: "check" as const }];
    const r = fixCheckName("Nix, make an Athletics check to keep hold of it. Bram, give me a Strength (Athletics) check.\n\nWhat now?", { pendingCards: cards });
    expect(r.text).toBe("Nix, make a Sleight of Hand check to keep hold of it. Bram, give me a Strength check.\n\nWhat now?");
    expect(fixCheckName("Roll a Perception check.", { pendingCards: [] }).text).toBe("Roll a Perception check.");
  });
});

describe("playtest round 3: a won fight ends and pays XP on an AI-run table", () => {
  const tick = () => new Promise((r) => setTimeout(r, 20));
  async function winFight(s: any) {
    const st = await executeTool("start_encounter", { monsters: [{ monster: "giant-rat", count: 2 }], deadly: true }, s.ctx as any);
    expect(st.ok, JSON.stringify(st)).toBe(true);
    const { recordCombat } = await import("../src/routes/table");
    const live = activeCombat(s.campaign.id)!;
    let next: any = combatSvc.getCombat(live.id)!;
    for (const c of next.combatants.filter((x: any) => !x.isPc)) next = combatSvc.combatSetHp(live.id, c.id, 0);
    recordCombat(s.db, s.campaign.id, next);
    await tick();
    return live.id;
  }
  it("ai_outline: the engine closes the tracker, splits the SRD XP, and refuses the AI's duplicate award", async () => {
    const { resetAutoVictory } = await import("../src/services/auto-victory");
    resetAutoVictory();
    const s = await setup();
    s.db.$client.prepare("UPDATE campaigns SET dm_mode = 'ai_outline' WHERE id = ?").run(s.campaign.id);
    const before = Number(getCharacter(s.db, s.character.id)!.sheet.xp ?? 0);
    await winFight(s);
    expect(activeCombat(s.campaign.id)).toBeFalsy();
    const after = Number(getCharacter(s.db, s.character.id)!.sheet.xp ?? 0);
    expect(after - before).toBe(50); // 2 giant rats x 25 XP, one PC at the table
    const evs = (await s.req("GET", `/sessions/${s.session.id}/events`, s.dm.token)).body.events as any[];
    expect(evs.some((e) => e.kind === "xp_award")).toBe(true);
    expect(evs.some((e) => e.kind === "dm_world" && e.payload.label === "Engine ended the fight")).toBe(true);
    const dup = await executeTool("award_xp", { amount: 50, split: true, reason: "defeating the giant rats", character_names: ["Ava Thorn"] }, s.ctx as any);
    expect(dup.ok).toBe(false);
    expect((dup as any).error).toMatch(/already awarded 50 XP/);
    const quest = await executeTool("award_xp", { amount: 20, split: true, reason: "returned the miller's locket", character_names: ["Ava Thorn"] }, s.ctx as any);
    expect(quest.ok, JSON.stringify(quest)).toBe(true);
  });
  it("a human DM's table keeps control: nothing ends on its own", async () => {
    const s = await setup();
    s.db.$client.prepare("UPDATE campaigns SET dm_mode = 'human_bible' WHERE id = ?").run(s.campaign.id);
    await winFight(s);
    expect(activeCombat(s.campaign.id)).toBeTruthy();
  });
});
