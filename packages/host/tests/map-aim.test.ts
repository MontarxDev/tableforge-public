import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { subscribe, type RealtimeMessage } from "../src/services/realtime";
import { executeTool, toolsForDmMode, TOOL_DEFINITIONS } from "../src/ai/tools";
import { activateMap, getActiveMap } from "../src/services/battlemap";
import { activeCombat, restoreLiveCombats } from "../src/routes/table";
import * as combatSvc from "../src/services/combat";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";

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
  while (cleanups.length) cleanups.pop()!();
});

async function setup() {
  const t = createTestApp();
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const outsider = await registerUser(t.app, { displayName: "Eve" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const character = await (
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: H(player.token),
      body: JSON.stringify({ name: "Mira", speciesSlug: "elf", classSlug: "wizard", level: 5, maxHp: 27, currentHp: 27, ac: 12, abilities: { dex: 14, con: 14, int: 17 } }),
    })
  ).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const messages: RealtimeMessage[] = [];
  cleanups.push(subscribe(campaign.id, (m) => messages.push(m)));
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { ...t, dm, player, outsider, campaign, character, session, messages, req };
}


describe("map previews: aim → confirm (engine adjudicates)", () => {
  it("lists aim profiles + resources, clamps range, attacks via a roll card, and Dash adds movement", async () => {
    const s = await setup();
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 16, rows: 10, fog: false })).body.map;
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: ".", cells: Array.from({ length: 160 }, (_, i) => ({ x: i % 16, y: Math.floor(i / 16) })) });
    const map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    const me = map.tokens.find((t: any) => t.characterId === s.character.id);
    await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.dm.token, { x: 2, y: 2, override: true });
    await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: "Ogre", monsterSlug: "ogre", x: 3, y: 2 });
    await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: "Far Ogre", monsterSlug: "ogre", x: 12, y: 8 });
    const started = await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatants: [
        { id: s.character.id, name: s.character.name, initiative: 20, hp: 12, maxHp: 12, isPc: true },
        { id: "ogre-1", name: "Ogre", initiative: 5, hp: 68, maxHp: 68, isPc: false, monsterSlug: "ogre" },
      ],
    });
    expect(started.status).toBe(201);

    const acts = await s.req("GET", `/campaigns/${s.campaign.id}/combat/actions`, s.player.token);
    expect(acts.status).toBe(200);
    expect(acts.body.weapons.length).toBeGreaterThan(0);
    expect(acts.body.resources).toBeTruthy();
    const melee = acts.body.weapons.find((w: any) => w.kind === "melee") ?? acts.body.weapons[0];

    const far = await s.req("POST", `/campaigns/${s.campaign.id}/combat/aim/confirm`, s.player.token, { kind: "weapon", weapon: melee.label, point: { x: 12, y: 8 } });
    expect(far.status).toBe(400);

    const near = await s.req("POST", `/campaigns/${s.campaign.id}/combat/aim/confirm`, s.player.token, { kind: "weapon", weapon: melee.label, point: { x: 3, y: 2 } });
    expect(near.status, JSON.stringify(near.body)).toBe(200);
    expect(near.body.kind).toBe("attack");
    expect(near.body.card).toBeTruthy();

    const outsider = await s.req("PUT", `/campaigns/${s.campaign.id}/combat/aim`, s.outsider.token, { tokenId: me.id, profile: melee, point: { x: 3, y: 2 } });
    expect(outsider.status).toBe(403);
    const aim = await s.req("PUT", `/campaigns/${s.campaign.id}/combat/aim`, s.player.token, { tokenId: me.id, profile: melee, point: { x: 3, y: 2 } });
    expect(aim.status).toBe(200);

    const dash = await s.req("POST", `/campaigns/${s.campaign.id}/combat/dash`, s.player.token, {});
    expect(dash.status, JSON.stringify(dash.body)).toBe(200);
    expect(dash.body.dashFt).toBe(30);
    const again = await s.req("POST", `/campaigns/${s.campaign.id}/combat/dash`, s.player.token, {});
    expect(again.status).toBe(409); // action already spent
    s.cleanup?.();
  });

  it("confirms a Fireball: host re-checks range, every creature in the sphere saves, slot + action spent", async () => {
    const s = await setup();
    const wiz = (await s.req("POST", `/campaigns/${s.campaign.id}/characters`, s.player.token, { name: "Mira", speciesSlug: "human", classSlug: "wizard", level: 5, maxHp: 28, currentHp: 28, ac: 12, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ["arcana"] })).body;
    expect(wiz.id).toBeTruthy();
    await s.req("PUT", `/characters/${wiz.id}/spellbook`, s.player.token, { cantrips: ["fire-bolt"], known: ["fireball"], prepared: ["fireball"] });
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 48, rows: 12, fog: false })).body.map;
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: ".", cells: Array.from({ length: 48 * 12 }, (_, i) => ({ x: i % 48, y: Math.floor(i / 48) })) });
    const map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    const me = map.tokens.find((t: any) => t.characterId === wiz.id);
    await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.dm.token, { x: 1, y: 5, override: true });
    const other = map.tokens.find((t: any) => t.characterId === s.character.id);
    if (other) await s.req("PATCH", `/battlemaps/${m.id}/tokens/${other.id}`, s.dm.token, { x: 0, y: 0, override: true });
    const foes: any[] = [];
    for (const [n, x, y] of [["G1", 14, 5], ["G2", 15, 6], ["Far", 45, 5]] as const) foes.push((await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: n, monsterSlug: "goblin-warrior", x, y })).body.token);
    await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatants: [{ id: wiz.id, name: "Mira", initiative: 20, hp: 28, maxHp: 28, isPc: true }, ...foes.map((t, i) => ({ id: t.id, name: t.name, initiative: 9 - i, hp: 40, maxHp: 40, isPc: false, monsterSlug: "goblin-warrior" }))],
    });
    const acts = (await s.req("GET", `/campaigns/${s.campaign.id}/combat/actions?characterId=${wiz.id}`, s.player.token)).body;
    const fb = acts.spells.find((x: any) => x.slug === "fireball");
    expect(fb).toMatchObject({ kind: "area", shape: "sphere", sizeFt: 20, rangeFt: 150, damage: "8d6", damageType: "fire", halfOnSave: true });
    expect(fb.save.ability).toBe("dex");
    const ok = await s.req("POST", `/campaigns/${s.campaign.id}/combat/aim/confirm`, s.player.token, { characterId: wiz.id, kind: "spell", slug: "fireball", point: { x: 15, y: 6 } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.affected.sort()).toEqual(["G1", "G2"]);
    expect(ok.body.lines.length).toBe(2);
    const st = (await s.req("GET", `/campaigns/${s.campaign.id}/table-state`, s.dm.token)).body.combat;
    const hp = Object.fromEntries(st.combatants.map((c: any) => [c.name, c.hp]));
    expect(hp.G1).toBeLessThan(40);
    expect(hp.G2).toBeLessThan(40);
    expect(hp.Far).toBe(40);
    const after = (await s.req("GET", `/campaigns/${s.campaign.id}/combat/actions?characterId=${wiz.id}`, s.player.token)).body.resources;
    expect(after.action.left).toBe(0);
    expect(after.slots.find((x: any) => x.level === 3).left).toBe(1);
    const again = await s.req("POST", `/campaigns/${s.campaign.id}/combat/aim/confirm`, s.player.token, { characterId: wiz.id, kind: "spell", slug: "fireball", point: { x: 15, y: 6 } });
    expect(again.status).toBe(409);
    s.cleanup?.();
  });
});
