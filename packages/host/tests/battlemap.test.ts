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

describe("battle maps: routes", () => {
  it("DM creates a generated map; party tokens are placed; players get a fog-filtered view", async () => {
    const s = await setup();
    const denied = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.player.token, { biome: "cave" });
    expect(denied.status).toBe(403);
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "dungeon", seed: 42 });
    expect(made.status).toBe(201);
    const m = made.body.map;
    expect(m.cols).toBeGreaterThan(10);
    expect(m.fog.enabled).toBe(true);
    const pc = m.tokens.find((t: any) => t.characterId === s.character.id);
    expect(pc).toBeTruthy();
    expect(pc.ownerUserId).toBe(s.player.user.id);
    expect(pc.artUrl).toMatch(/portrait|\/api\//);
    expect(s.messages.some((x) => x.type === "battlemap")).toBe(true);

    // Hidden DM token far away in the fog: invisible to players, visible to the DM.
    const far = { x: m.cols - 2, y: m.rows - 2 };
    await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: "Lurker", monsterSlug: "goblin", ...far, hidden: true });
    const asPlayer = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token)).body;
    const asDm = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body;
    expect(asDm.isDm).toBe(true);
    expect(asDm.map.tokens.some((t: any) => t.name === "Lurker")).toBe(true);
    expect(asPlayer.map.tokens.some((t: any) => t.name === "Lurker")).toBe(false);
    // Unrevealed terrain is blanked for players.
    const hiddenCells = asPlayer.map.fog.revealed.join("").split("").filter((c: string) => c === "0").length;
    expect(hiddenCells).toBeGreaterThan(0);
    const blank = asPlayer.map.tiles.join("").split("").filter((c: string) => c === " ").length;
    expect(blank).toBeGreaterThanOrEqual(hiddenCells);
    expect(asPlayer.map.rooms).toBeUndefined();
    // The table screen (?public=1) shows the players' view even for the DM.
    const pub = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap?public=1`, s.dm.token)).body;
    expect(pub.map.tokens.some((t: any) => t.name === "Lurker")).toBe(false);
    // Outsiders can't read the map.
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.outsider.token)).status).toBe(403);
  });

  it("monster HP is public only as healthy / bloodied / down; DM sees exact HP", async () => {
    const s = await setup();
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 8, fog: false })).body.map;
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: ".", cells: Array.from({ length: 96 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12) })) });
    const tok = (await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: "Ogre", monsterSlug: "ogre", x: 6, y: 3 })).body.token;
    expect(tok.size).toBe(2); // Large
    expect(tok.maxHp).toBeGreaterThan(50);
    await s.req("PATCH", `/battlemaps/${m.id}/tokens/${tok.id}`, s.dm.token, { hp: 20 });
    const pv = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token)).body.map.tokens.find((t: any) => t.name === "Ogre");
    expect(pv.status).toBe("bloodied");
    expect(pv.hp).toBeUndefined();
    const dv = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map.tokens.find((t: any) => t.name === "Ogre");
    expect(dv.hp).toBe(20);
  });

  it("movement: own token only, on your turn, within speed (difficult terrain doubles); DM can override", async () => {
    const s = await setup();
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 16, rows: 8, fog: false })).body.map;
    const all = Array.from({ length: 16 * 8 }, (_, i) => ({ x: i % 16, y: Math.floor(i / 16) }));
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: ".", cells: all });
    let map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    let me = map.tokens.find((t: any) => t.characterId === s.character.id);
    // Put the PC at a known spot (DM override).
    await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.dm.token, { x: 1, y: 4, override: true });
    // Out of combat: free movement for the owner, but walls still block.
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: "#", cells: [0, 1, 2, 3, 4, 5, 6, 7].map((y) => ({ x: 8, y })) });
    const blocked = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.player.token, { x: 12, y: 4 });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toBeTruthy();
    const ok = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.player.token, { x: 3, y: 4 });
    expect(ok.status).toBe(200);
    expect(ok.body.moved.costFt).toBe(10);
    // Somebody else's token: no.
    const gob = (await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: "Goblin", monsterSlug: "goblin", x: 6, y: 1 })).body.token;
    expect((await s.req("PATCH", `/battlemaps/${m.id}/tokens/${gob.id}`, s.player.token, { x: 6, y: 2 })).status).toBe(403);

    // Combat: goblin goes first → the player must wait.
    const combat = (
      await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
        combatants: [
          { id: "g1", name: "Goblin", initiative: 20, hp: 7, maxHp: 7, monsterSlug: "goblin" },
          { id: s.character.id, name: "Mira", initiative: 10, hp: 27, maxHp: 27, isPc: true },
        ],
      })
    ).body;
    map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    expect(map.tokens.find((t: any) => t.combatantId === "g1")?.id).toBe(gob.id); // existing token adopted
    expect(map.activeTokenId).toBe(gob.id);
    const notTurn = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.player.token, { x: 4, y: 4 });
    expect(notTurn.status).toBe(409);
    expect(notTurn.body.error).toMatch(/turn/i);
    await s.req("POST", `/combat/${combat.id}/next`, s.dm.token);
    map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    me = map.tokens.find((t: any) => t.characterId === s.character.id);
    expect(map.activeTokenId).toBe(me.id);
    // Difficult terrain on the way costs double: 3 squares of rubble = 30 ft.
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: ",", cells: [4, 5, 6].map((x) => ({ x, y: 4 })) });
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: "#", cells: [3, 4, 5, 6, 7, 8].flatMap((x) => [{ x, y: 3 }, { x, y: 5 }]) });
    const tooFar = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.player.token, { x: 7, y: 4 });
    expect(tooFar.status).toBe(400); // 30 ft rubble + 5 = 35 > 30
    expect(tooFar.body.error).toMatch(/ft|speed|far/i);
    const step = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.player.token, { x: 5, y: 4 });
    expect(step.status).toBe(200);
    expect(step.body.moved.costFt).toBe(20);
    const rest = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.player.token, { x: 6, y: 4 });
    expect(rest.status).toBe(200); // 10 more = 30 total
    expect((await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.player.token, { x: 7, y: 4 })).status).toBe(400);
    // DM override ignores speed.
    expect((await s.req("PATCH", `/battlemaps/${m.id}/tokens/${me.id}`, s.dm.token, { x: 12, y: 4, override: true })).status).toBe(200);
  });

  it("combat sync: adding monsters places tokens; HP and conditions follow; killing blow fires from map damage", async () => {
    const s = await setup();
    await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "cave", seed: 7, fog: false });
    const combat = (
      await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
        combatants: [{ id: s.character.id, name: "Mira", initiative: 12, hp: 27, maxHp: 27, isPc: true }],
      })
    ).body;
    await s.req("POST", `/combat/${combat.id}/combatants`, s.dm.token, { id: "wolf", name: "Wolf", hp: 11, maxHp: 11, initiative: 14, monsterSlug: "wolf", creatureType: "beast" });
    let map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    const wolf = map.tokens.find((t: any) => t.combatantId === "wolf");
    expect(wolf).toBeTruthy();
    expect(wolf.kind).toBe("monster");
    expect(wolf.artUrl).toBeTruthy();
    expect(wolf.speedFt).toBe(40);
    await s.req("POST", `/combat/${combat.id}/condition`, s.dm.token, { combatantId: "wolf", condition: "prone" });
    map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    expect(map.tokens.find((t: any) => t.combatantId === "wolf").conditions).toContain("prone");
    // The map's token card damages through the combat tracker → killing-blow moment.
    await s.req("POST", `/combat/${combat.id}/hp`, s.dm.token, { combatantId: "wolf", hp: 0 });
    map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token)).body.map;
    expect(map.tokens.find((t: any) => t.combatantId === "wolf").status).toBe("down");
    expect(s.messages.some((x) => x.type === "moment" && (x as any).moment.kind === "killing-blow")).toBe(true);
    // Spell areas are cleared when the fight ends.
    await s.req("POST", `/battlemaps/${map.id}/templates`, s.player.token, { spellSlug: "fireball", ox: 5, oy: 5 });
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map.templates).toHaveLength(1);
    await s.req("POST", `/combat/${combat.id}/end`, s.dm.token);
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map.templates).toHaveLength(0);
  });

  it("area templates: spell areas from SRD data, affected tokens, removal rules", async () => {
    const s = await setup();
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 20, rows: 12, fog: false })).body.map;
    await s.req("POST", `/battlemaps/${m.id}/paint`, s.dm.token, { terrain: ".", cells: Array.from({ length: 240 }, (_, i) => ({ x: i % 20, y: Math.floor(i / 20) })) });
    for (const [x, y] of [
      [10, 5],
      [12, 6],
      [18, 1],
    ])
      await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: `Goblin ${x}`, monsterSlug: "goblin", x, y });
    const fb = await s.req("POST", `/battlemaps/${m.id}/templates`, s.player.token, { spellSlug: "fireball", ox: 11, oy: 6 });
    expect(fb.status).toBe(201);
    expect(fb.body.template.shape).toBe("sphere");
    expect(fb.body.template.sizeFt).toBe(20);
    expect(fb.body.affected.map((a: any) => a.name).sort()).toEqual(["Goblin 10", "Goblin 12"]);
    const cone = await s.req("POST", `/battlemaps/${m.id}/templates`, s.player.token, { spellSlug: "burning-hands", ox: 9, oy: 5.5, dir: 0 });
    expect(cone.body.template.shape).toBe("cone");
    expect(cone.body.template.sizeFt).toBe(15);
    expect(cone.body.affected.map((a: any) => a.name)).toContain("Goblin 10");
    const bad = await s.req("POST", `/battlemaps/${m.id}/templates`, s.player.token, { shape: "blob", sizeFt: 10, ox: 1, oy: 1 });
    expect(bad.status).toBe(400);
    // Players remove their own; the DM can clear all.
    const other = await s.req("POST", `/battlemaps/${m.id}/templates`, s.dm.token, { shape: "line", sizeFt: 60, ox: 0, oy: 3, dir: 0 });
    expect((await s.req("DELETE", `/battlemaps/${m.id}/templates/${other.body.template.id}`, s.player.token)).status).toBe(403);
    expect((await s.req("DELETE", `/battlemaps/${m.id}/templates/${fb.body.template.id}`, s.player.token)).status).toBe(200);
    expect((await s.req("DELETE", `/battlemaps/${m.id}/templates`, s.dm.token)).body.map.templates).toHaveLength(0);
  });

  it("fog editing, image maps with calibration and uploads", async () => {
    const s = await setup();
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "dungeon", seed: 3 })).body.map;
    const before = m.fog.revealed.join("").split("1").length;
    const rev = await s.req("POST", `/battlemaps/${m.id}/fog`, s.dm.token, { action: "reveal", rect: { x0: 0, y0: 0, x1: 5, y1: 5 } });
    expect(rev.body.map.fog.revealed.join("").split("1").length).toBeGreaterThan(before);
    expect((await s.req("POST", `/battlemaps/${m.id}/fog`, s.player.token, { action: "reveal-all" })).status).toBe(403);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const up = await s.app.request(`/api/campaigns/${s.campaign.id}/battlemaps/upload`, { method: "POST", headers: { authorization: `Bearer ${s.dm.token}`, "content-type": "image/png" }, body: png });
    expect(up.status).toBe(201);
    const { url } = await up.json();
    const img = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "image", url, cellPx: 70, imageWidth: 1400, imageHeight: 700 });
    expect(img.status).toBe(201);
    expect(img.body.map.cols).toBe(20);
    expect(img.body.map.rows).toBe(10);
    const cal = await s.req("PATCH", `/battlemaps/${img.body.map.id}`, s.dm.token, { image: { cellPx: 64, offsetX: 12, offsetY: -6 } });
    expect(cal.body.map.image).toMatchObject({ cellPx: 64, offsetX: 12, offsetY: -6 });
    // Only one active map at a time.
    const list = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token)).body.maps;
    expect(list.filter((x: any) => x.active)).toHaveLength(1);
  });
});

describe("battle maps: AI DM tools", () => {
  it("are offered to the AI DM", () => {
    const names = TOOL_DEFINITIONS.map((t: any) => t.function.name);
    for (const n of ["set_battle_map", "place_tokens", "move_token", "reveal_area", "start_encounter", "apply_damage", "next_turn", "end_encounter"]) expect(names).toContain(n);
    const offered = toolsForDmMode("ai_outline").map((t: any) => t.function.name);
    expect(offered).toContain("start_encounter");
  });

  it("set_battle_map / start_encounter dress the map from the narrated scene", async () => {
    const s = await setup();
    const base = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    const r = await executeTool("set_battle_map", { scene: "a candle-lit crypt beneath the chapel, bones everywhere" }, base as any);
    expect(r.ok).toBe(true);
    const m = getActiveMap(s.db, s.campaign.id)!;
    expect(m.biome).toBe("dungeon");
    expect(m.decor!.some((d) => d.k === "sarcophagus")).toBe(true);
    expect((r as any).data.rooms.join(" ")).toMatch(/crypt/);
    // No scene argument: the narration around the tool call picks the place.
    activateMap(s.db, s.campaign.id, null);
    const r2 = await executeTool("start_encounter", { monsters: [{ monster: "goblin" }] }, { ...base, sceneHint: "Bandits burst through the door of the Rusty Flagon tavern." } as any);
    expect(r2.ok).toBe(true);
    const t = getActiveMap(s.db, s.campaign.id)!;
    expect(t.biome).toBe("tavern");
    expect(t.decor!.some((d) => d.k === "bar-counter")).toBe(true);
  });

  it("start_encounter builds a map, rolls initiative and places monster tokens; move_token / reveal_area work", async () => {
    const s = await setup();
    const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    const r = await executeTool("start_encounter", { biome: "forest", monsters: [{ monster: "goblin", count: 3 }, { monster: "ogre", name: "Ogre Chief", boss: true }] }, ctx as any);
    expect(r.ok).toBe(true);
    const map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    expect(map.biome).toBe("forest");
    const foes = map.tokens.filter((t: any) => t.kind === "monster");
    expect(foes.filter((t: any) => /^Goblin Warrior \d$/.test(t.name)), JSON.stringify(foes.map((t: any) => t.name))).toHaveLength(3);
    expect(foes.some((t: any) => t.name === "Ogre Chief" && t.size === 2)).toBe(true);
    expect(foes).toHaveLength(4);
    expect(map.tokens.some((t: any) => t.characterId === s.character.id && t.combatantId)).toBe(true);
    expect(map.activeTokenId).toBeTruthy();
    expect(s.messages.some((x) => x.type === "combat")).toBe(true);
    // move a goblin toward the PC
    const mv = await executeTool("move_token", { token: "Goblin Warrior 1", toward: "Mira" }, ctx as any);
    expect(mv.ok, JSON.stringify(mv)).toBe(true);
    const rv = await executeTool("reveal_area", { all: true }, ctx as any);
    expect(rv.ok).toBe(true);
    const placed = await executeTool("place_tokens", { tokens: [{ name: "Wolf", monster: "wolf", count: 2 }] }, ctx as any);
    expect(placed.ok).toBe(true);
    const after = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    expect(after.tokens.filter((t: any) => /^Wolf/.test(t.name))).toHaveLength(2);
  });

  it("start_encounter scales a pile-on to the party's SRD XP budget (boss kept, minions trimmed)", async () => {
    const s = await setup();
    const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    const level = Number((await s.req("GET", `/characters/${s.character.id}`, s.player.token)).body.sheet?.level ?? 1);
    const r = await executeTool("start_encounter", { monsters: [{ monster: "ogre", count: 4 }], difficulty: "hard" }, ctx as any);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const foes = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map.tokens.filter((t: any) => t.kind === "monster");
    // 450 XP per ogre vs one character's "hard" budget: never more than fits (and never zero).
    const hard = [100, 200, 400, 500, 1100, 1400][Math.min(6, level) - 1];
    expect(foes.length).toBe(Math.max(1, Math.floor(hard / 450)));
    expect((r as any).data.encounter).toMatch(/Scaled to the party: Ogre ×4 → ×/);
    // `deadly: true` keeps the story's pile-on.
    const s2 = await setup();
    const ctx2 = { ...ctx, userId: s2.dm.user.id, campaignId: s2.campaign.id, sessionId: s2.session.id, db: s2.db };
    const d = await executeTool("start_encounter", { monsters: [{ monster: "ogre", count: 3 }], deadly: true }, ctx2 as any);
    expect(d.ok).toBe(true);
    expect((await s2.req("GET", `/campaigns/${s2.campaign.id}/battlemap`, s2.dm.token)).body.map.tokens.filter((t: any) => t.kind === "monster")).toHaveLength(3);
  });

  it("apply_damage / next_turn / end_encounter drive the tracker; PC damage hits the sheet", async () => {
    const s = await setup();
    const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    expect((await executeTool("apply_damage", { target: "Goblin", damage: 3 }, ctx as any)).ok).toBe(false);
    await executeTool("start_encounter", { monsters: [{ monster: "goblin", name: "Goblin Boss", boss: true }] }, ctx as any);
    const hit = await executeTool("apply_damage", { target: "goblin boss", damage: 6 }, ctx as any);
    expect(hit.ok, JSON.stringify(hit)).toBe(true);
    expect((hit as any).data.hp).toBe("bloodied");
    const kill = await executeTool("apply_damage", { target: "Goblin Boss", damage: 50 }, ctx as any);
    expect((kill as any).data).toMatchObject({ down: true, foesStillStanding: 0 });
    const before = (await s.req("GET", `/characters/${s.character.id}`, s.player.token)).body;
    const max = before.sheet?.maxHp ?? before.maxHp;
    const pc = await executeTool("apply_damage", { target: "Mira", damage: 2 }, ctx as any);
    expect(pc.ok, JSON.stringify(pc)).toBe(true);
    const after = (await s.req("GET", `/characters/${s.character.id}`, s.player.token)).body;
    expect(after.sheet?.currentHp ?? after.currentHp).toBe(max - 2);
    expect((await executeTool("next_turn", {}, ctx as any)).ok).toBe(true);
    const combatMsgs = s.messages.filter((x) => x.type === "combat");
    expect(combatMsgs.at(-1).state.combatants.find((c: any) => c.name === "Goblin Boss").hp).toBe(0);
    const end = await executeTool("end_encounter", {}, ctx as any);
    expect((end as any).data.ended).toBe(true);
    expect(s.messages.filter((x) => x.type === "combat").at(-1).state.status).toBe("ended");
    // The next fight doesn't inherit the last one's foe tokens.
    await executeTool("start_encounter", { monsters: [{ monster: "wolf" }] }, ctx as any);
    const map = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    expect(map.tokens.filter((t: any) => t.kind !== "pc").map((t: any) => t.name)).toEqual(["Wolf"]);
    // A running fight is persisted and comes back after a restart.
    const row = s.db.$client.prepare("SELECT state_json FROM live_combats WHERE campaign_id = ?").get(s.campaign.id) as any;
    const saved = JSON.parse(row.state_json);
    const revived = { ...saved, id: "restored-fight" };
    s.db.$client.prepare("UPDATE live_combats SET state_json = ? WHERE campaign_id = ?").run(JSON.stringify(revived), s.campaign.id);
    restoreLiveCombats(s.db);
    expect(activeCombat(s.campaign.id).id).toBe("restored-fight");
    expect(combatSvc.getCombat("restored-fight")?.combatants.some((c: any) => c.name === "Wolf")).toBe(true);
  });
});

describe("end turn from the phone", () => {
  it("lets the player whose character is up (or the DM) advance the tracker", async () => {
    const s = await setup();
    const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/combat/end-turn`, s.player.token, {})).status).toBe(409);
    await executeTool("start_encounter", { monsters: [{ monster: "goblin" }] }, ctx as any);
    const up = () => activeCombat(s.campaign.id).combatants[activeCombat(s.campaign.id).turnIndex];
    // If a goblin won initiative, auto-resolve until a PC is up (same path the AI montage uses).
    for (let i = 0; i < 8 && up() && !up().isPc; i++) {
      expect((await s.req("POST", `/campaigns/${s.campaign.id}/combat/auto-turn`, s.dm.token, {})).status).toBe(200);
    }
    expect(up().isPc).toBe(true);
    // Player ends turn → server-owned monster montage → a PC is up again.
    const r = await s.req("POST", `/campaigns/${s.campaign.id}/combat/end-turn`, s.player.token, {});
    expect(r.status).toBe(200);
    expect(r.body.monstersActing).toBe(true);
    expect(up().isPc).toBe(true);
    // DM tracker HP on a PC lands on the sheet, and sheet HP lands back on the tracker.
    const fight = activeCombat(s.campaign.id);
    expect(fight).toBeTruthy();
    const pcId = fight.combatants.find((c: any) => c.isPc).id;
    await s.req("POST", `/combat/${fight.id}/hp`, s.dm.token, { combatantId: pcId, hp: 10 });
    const sheet = (await s.req("GET", `/characters/${pcId}`, s.player.token)).body;
    expect(sheet.sheet?.currentHp ?? sheet.currentHp).toBe(10);
  });

  it("without AI auto-turns, a player cannot skip a monster's turn", async () => {
    const s = await setup();
    // human_bible: no AI monster montage
    s.db.$client.prepare("UPDATE campaigns SET dm_mode = ? WHERE id = ?").run("human_bible", s.campaign.id);
    const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: S521, db: s.db, registry };
    await executeTool("start_encounter", { monsters: [{ monster: "goblin" }] }, ctx as any);
    const up = () => activeCombat(s.campaign.id).combatants[activeCombat(s.campaign.id).turnIndex];
    if (up().isPc) expect((await s.req("POST", `/campaigns/${s.campaign.id}/combat/end-turn`, s.dm.token, {})).status).toBe(200);
    expect(up().isPc).toBe(false);
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/combat/end-turn`, s.player.token, {})).status).toBe(403);
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/combat/end-turn`, s.dm.token, {})).status).toBe(200);
    expect(up().isPc).toBe(true);
  });
});

describe("spell rolls from the spellbook", () => {
  it("spell_attack uses the server's attack bonus; spell_damage rolls the spell's dice", async () => {
    const s = await setup();
    const sheet = await (await s.app.request(`/api/characters/${s.character.id}`, { headers: H(s.player.token) })).json();
    const known = sheet.sheet?.spellbook?.known ?? sheet.sheet?.spellbook?.prepared ?? [];
    // Learn Fire Bolt + Fireball if the builder didn't give them.
    for (const slug of ["fire-bolt", "fireball"]) {
      if (!JSON.stringify(known).includes(slug)) await s.app.request(`/api/characters/${s.character.id}/spellbook`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ action: "learn", slug }) });
    }
    const atk = await s.req("POST", `/sessions/${s.session.id}/roll`, s.player.token, { kind: "spell_attack", spell: "fire-bolt", characterId: s.character.id });
    expect(atk.status).toBe(201);
    expect(atk.body.roll.expr).toMatch(/^1d20\+\d+$/);
    expect(atk.body.text).toMatch(/Fire Bolt spell attack/);
    const dmg = await s.req("POST", `/sessions/${s.session.id}/roll`, s.player.token, { kind: "spell_damage", spell: "fireball", castLevel: 3, characterId: s.character.id });
    expect(dmg.status).toBe(201);
    expect(dmg.body.roll.expr).toBe("8d6");
    expect(dmg.body.roll.dice).toHaveLength(8);
  });
});


describe("battle maps: hero joins after the map exists (TF-004)", () => {
  it("places the PC token and reveals around them when the character is created later", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const player = await registerUser(t.app, { displayName: "Pat" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
    const made = await t.app.request(`/api/campaigns/${campaign.id}/battlemaps`, {
      method: "POST",
      headers: H(dm.token),
      body: JSON.stringify({ mode: "blank", cols: 20, rows: 12, biome: "city", fog: true, placeParty: true }),
    });
    expect(made.status).toBe(201);
    const before = (await made.json()).map;
    expect(before.tokens.filter((tok: any) => tok.kind === "pc")).toHaveLength(0);
    expect(before.fog.revealed.join("").includes("1")).toBe(false);

    const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
    await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
    const created = await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: H(player.token),
      body: JSON.stringify({ name: "Mira", speciesSlug: "human", classSlug: "fighter", level: 1, maxHp: 12, currentHp: 12, ac: 16, abilities: { str: 16, dex: 12, con: 14 } }),
    });
    expect(created.status).toBe(201);
    const character = await created.json();

    const asPlayer = await (await t.app.request(`/api/campaigns/${campaign.id}/battlemap`, { headers: H(player.token) })).json();
    const pc = asPlayer.map.tokens.find((tok: any) => tok.characterId === character.id);
    expect(pc).toBeTruthy();
    expect(pc.kind).toBe("pc");
    expect(pc.ownerUserId).toBe(player.user.id);
    const revealed = (asPlayer.map.fog.visible ?? asPlayer.map.fog.revealed).join("");
    expect(revealed.includes("1")).toBe(true);
  });
});
