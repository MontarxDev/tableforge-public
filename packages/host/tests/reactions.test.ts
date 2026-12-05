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

describe("server-side reaction prompts", () => {
  it("prefs saved per character, prompt published, answer applies Uncanny Dodge; labels on tokens", async () => {
    const s = await setup();
    const { saveSheet } = await import("../src/services/characters");
    const { offerReactions } = await import("../src/services/reactions");
    const sh: any = getCharacter(s.db, s.character.id)!.sheet;
    saveSheet(s.db, s.character.id, { ...sh, classSlug: "rogue", level: 5, currentHp: 30, maxHp: 40 } as any);
    const put = await s.req("PUT", `/characters/${s.character.id}/reaction-prefs`, s.player.token, { prefs: { "uncanny-dodge": "ask", bogus: "x" } });
    expect(put.status).toBe(200);
    expect(put.body.prefs).toEqual({ "uncanny-dodge": "ask" });
    expect((await s.req("PUT", `/characters/${s.character.id}/reaction-prefs`, s.dm.token, { prefs: {} })).status).toBeLessThan(300); // DM may edit
    await s.req("PUT", `/characters/${s.character.id}/reaction-prefs`, s.player.token, { prefs: { "uncanny-dodge": "ask" } });
    const c = combatSvc.startCombat(s.session.id, [
      { id: s.character.id, name: "Ava Thorn", initiative: 10, hp: 30, maxHp: 40, isPc: true },
      { id: "g1", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, isPc: false },
      { id: "g2", name: "Goblin", initiative: 8, hp: 7, maxHp: 7, isPc: false },
    ]);
    expect(c.combatants.filter((x: any) => !x.isPc).map((x: any) => x.label).sort()).toEqual(["Goblin A", "Goblin B"]);
    const lines = offerReactions(s.db, s.campaign.id, { combatId: c.id, characterId: s.character.id, trigger: "hit", text: "Goblin hits Ava for 10.", damage: 10 });
    expect(lines[0]).toMatch(/waiting for the player/);
    const msg: any = s.messages.find((m: any) => m.type === "reaction" && m.prompt);
    expect(msg.prompt.reaction).toBe("uncanny-dodge");
    expect(msg.prompt.userId).toBe(s.player.user.id);
    expect((await s.req("POST", `/reactions/${msg.prompt.id}/answer`, s.dm.token, { use: true })).status).toBe(200); // DM may answer
    expect((getCharacter(s.db, s.character.id)!.sheet as any).currentHp).toBe(35);
    expect((await s.req("POST", `/reactions/${msg.prompt.id}/answer`, s.player.token, { use: true })).status).toBe(404);
  });

  it("help_downed follows the house rule; magic loot arrives unidentified; hidden DC for players", async () => {
    const s = await setup();
    const { saveSheet } = await import("../src/services/characters");
    const { executeTool } = await import("../src/ai/tools");
    const loot = await import("../src/services/loot");
    const sh: any = getCharacter(s.db, s.character.id)!.sheet;
    saveSheet(s.db, s.character.id, { ...sh, currentHp: 0 } as any);
    let r: any = await executeTool("table_rule", { op: "help_downed", target: "Ava Thorn" }, s.ctx as any);
    expect(r.data.ok).toBe(false);
    expect(r.data.text).toMatch(/Medicine\) DC 10/);
    expect((await s.req("PUT", `/campaigns/${s.campaign.id}/settings`, s.dm.token, { houseRules: { helpRevives: true } })).status).toBe(200);
    r = await executeTool("table_rule", { op: "help_downed", target: "Ava" }, s.ctx as any);
    expect(r.data).toMatchObject({ ok: true, hp: 1, houseRule: true });
    expect((getCharacter(s.db, s.character.id)!.sheet as any).currentHp).toBe(1);

    const { items, missing } = loot.resolveItems(registry, S521, ["Bag of Holding"]);
    expect(missing).toEqual([]);
    const pile = loot.awardLoot(s.db, registry, s.campaign.id, { items, userId: s.dm.user.id, sessionId: s.session.id });
    loot.assignItem(s.db, registry, pile.id, { itemId: pile.items[0]!.id, characterId: s.character.id, userId: s.dm.user.id });
    const inv: any[] = (getCharacter(s.db, s.character.id)!.sheet as any).inventory;
    expect(inv.find((i) => /bag-of-holding/.test(i.slug))?.identified).toBe(false);
    const rest = await s.req("POST", `/characters/${s.character.id}/rest`, s.player.token, { type: "short" });
    expect(rest.status).toBe(200);
    expect(((getCharacter(s.db, s.character.id)!.sheet as any).inventory as any[]).find((i) => /bag-of-holding/.test(i.slug))?.identified).toBe(true);
  });
});
