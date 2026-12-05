import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { applySheetCondition } from "@tableforge/shared";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { executeTool } from "../src/ai/tools";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import { getRuling, pendingRulings, resolveStoredRuling } from "../src/services/referee";
import { activeCombat } from "../src/routes/table";
import * as combatSvc from "../src/services/combat";
import { getCharacter, saveSheet } from "../src/services/characters";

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

async function setup() {
  const t = createTestApp();
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const character = await (await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(player.token), body: JSON.stringify(AVA) })).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const ctx = { rng: Math.random, characterId: character.id, userId: player.user.id, campaignId: campaign.id, sessionId: session.id, catalogId: S521, db: t.db, registry };
  return { ...t, dm, player, campaign, character, session, req, ctx };
}

function markHelped(db: any, characterId: string) {
  const ch = getCharacter(db, characterId)!;
  saveSheet(db, characterId, applySheetCondition(ch.sheet, "helped"));
}

describe("Help marks clear after the next qualifying roll", () => {
  it("a helped ally rolls a check with Advantage, then the mark is gone for the next roll", async () => {
    const s = await setup();
    markHelped(s.db, s.character.id);
    expect((getCharacter(s.db, s.character.id)!.sheet as any).conditions).toContain("helped");

    await executeTool("request_check", { character: "Ava", check: "Perception", dc: 13 }, s.ctx as any);
    const view = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending[0];
    expect(view.math.mode).toBe("advantage");
    expect(view.math.modeReasons.join(" ")).toMatch(/Helped/);
    const rolled = await s.req("POST", `/rulings/${view.id}/roll`, s.player.token, {});
    expect(rolled.status, JSON.stringify(rolled.body)).toBe(200);
    expect(rolled.body.roll.mode).toBe("advantage");
    expect(rolled.body.roll.dice).toHaveLength(2);
    expect((getCharacter(s.db, s.character.id)!.sheet as any).conditions ?? []).not.toContain("helped");

    await executeTool("request_check", { character: "Ava", check: "Perception", dc: 13 }, s.ctx as any);
    const next = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending[0];
    expect(next.math.mode).toBe("normal");
    const second = await s.req("POST", `/rulings/${next.id}/roll`, s.player.token, {});
    expect(second.body.roll.dice).toHaveLength(1);
  });

  it("a save does not consume the helped mark", async () => {
    const s = await setup();
    markHelped(s.db, s.character.id);
    const ok = await s.req("POST", `/sessions/${s.session.id}/check-requests`, s.dm.token, { characterId: s.character.id, check: "Dex save", dc: 14 });
    expect(ok.status).toBe(201);
    expect(ok.body.ruling.math.mode).toBe("normal");
    const rolled = await s.req("POST", `/rulings/${ok.body.ruling.id}/roll`, s.player.token, {});
    expect(rolled.status).toBe(200);
    expect(rolled.body.roll.dice).toHaveLength(1);
    expect((getCharacter(s.db, s.character.id)!.sheet as any).conditions).toContain("helped");
  });

  it("an attack against a distracted foe is rolled with Advantage, then the mark clears", async () => {
    const s = await setup();
    const st = await executeTool("start_encounter", { monsters: [{ monster: "ogre" }], deadly: true }, s.ctx as any);
    expect(st.ok).toBe(true);
    const cid = activeCombat(s.campaign.id)!.id;
    while (combatSvc.getCombat(cid)!.combatants[combatSvc.getCombat(cid)!.turnIndex]!.name !== "Ava Thorn") combatSvc.combatNextTurn(cid);
    const ogre = combatSvc.getCombat(cid)!.combatants.find((c) => c.name === "Ogre")!;
    combatSvc.combatAddCondition(cid, ogre.id, "distracted");

    const r = await executeTool("request_check", { character: "Ava", check: "attack", target: "Ogre" }, s.ctx as any);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const pv = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending[0];
    expect(pv.math.mode).toBe("advantage");
    expect(pv.math.modeReasons.join(" ")).toMatch(/Helped|distract/i);
    const { applyWorldEffects } = await import("../src/services/world");
    const res = await resolveStoredRuling(s.db, registry, getRuling(s.db, pv.id)!, {
      userId: s.player.user.id,
      rng: () => 0.5,
      apply: async (effects, c) => (await applyWorldEffects({ db: s.db, registry, catalogId: S521, campaignId: c.campaignId, sessionId: c.sessionId, userId: c.userId, characterId: c.characterId }, effects, { label: "attack" })).applied,
    });
    expect(res.roll.mode).toBe("advantage");
    expect(res.roll.dice).toHaveLength(2);
    const after = combatSvc.getCombat(cid)!.combatants.find((c) => c.name === "Ogre")!;
    expect(after.conditions).not.toContain("distracted");
  });
});
