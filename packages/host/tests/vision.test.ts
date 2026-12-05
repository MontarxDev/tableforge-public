import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { executeTool } from "../src/ai/tools";
import { mapContextLine } from "../src/ai/map-tools";
import { getActiveMap, saveMap } from "../src/services/battlemap";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";

let srdRegistry: CatalogRegistry | null = null;
function registry() {
  if (srdRegistry) return srdRegistry;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
  const l = loadCatalogFromDisk(root, "dnd.srd521.ccby.v1");
  srdRegistry = new CatalogRegistry();
  srdRegistry.register("dnd.srd521.ccby.v1", { manifest: l.manifest, index: l.index, rules: l.rules });
  return srdRegistry;
}

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function setup(catalogId = S521) {
  const t = createTestApp();
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const p1 = await registerUser(t.app, { displayName: "Pat" });
  const p2 = await registerUser(t.app, { displayName: "Quinn" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const p of [p1, p2]) await t.app.request(`/api/join`, { method: "POST", headers: H(p.token), body: JSON.stringify({ code }) });
  const mk = async (token: string, body: any) => (await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(token), body: JSON.stringify({ level: 1, maxHp: 10, currentHp: 10, ac: 12, ...body }) })).json();
  const elf = await mk(p1.token, { name: "Aria", speciesSlug: "elf", classSlug: "wizard" });
  const human = await mk(p2.token, { name: "Bram", speciesSlug: "human", classSlug: "fighter" });
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { ...t, dm, p1, p2, campaign, elf, human, req };
}

describe("vision + light on battle maps", () => {
  it("every new map starts with exploration fog; tokens get SRD senses, portraits and (on dark maps) a torch", async () => {
    const s = await setup();
    for (const body of [{ mode: "generate", biome: "forest", seed: 3 }, { mode: "blank" }, { mode: "generate", biome: "tavern", seed: 2 }]) {
      const r = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, body);
      expect(r.body.map.fog.enabled).toBe(true);
      expect(r.body.map.fog.mode).toBe("los");
    }
    const r = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "dungeon", seed: 42 });
    const m = r.body.map;
    expect(m.lighting).toBe("underground");
    const aria = m.tokens.find((t: any) => t.name === "Aria");
    const bram = m.tokens.find((t: any) => t.name === "Bram");
    expect(aria.senses).toEqual({ darkvision: 60 });
    expect(aria.light ?? null).toBeNull();
    expect(bram.senses).toEqual({});
    expect(bram.light).toMatchObject({ key: "torch", bright: 20, dim: 20 });
    expect(aria.artUrl).toMatch(/\/api\/art\/portraits\/elf-wizard\.webp/);
    // Monster from the stat block: senses + art.
    const g = await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: "Goblin", monsterSlug: "goblin-warrior" });
    expect(g.body.token.senses).toEqual({ darkvision: 60 });
    const dmView = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    expect(dmView.tokens.find((t: any) => t.name === "Goblin").artUrl).toMatch(/\/api\/art\/monsters\//);
    expect(dmView.fog.sight).toHaveLength(m.rows);
    // NPC token: an NPC portrait, not a letter.
    const n = await s.req("POST", `/battlemaps/${m.id}/tokens`, s.dm.token, { name: "Innkeeper Tobb", kind: "npc" });
    const view = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    expect(view.tokens.find((t: any) => t.id === n.body.token.id).artUrl).toMatch(/\/api\/art\/(npcs|portraits)\//);
  });

  it("each player sees through their own character; shared vision and the table screen use the party union", async () => {
    const s = await setup();
    const r = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 30, rows: 9 });
    const m0 = r.body.map;
    // Two rooms split by a wall; Aria left, Bram right with a goblin.
    const db = (s as any).db;
    const full = getActiveMap(db, s.campaign.id)!;
    const tiles = full.tiles.map((row, y) => row.slice(0, 10) + (y === 4 ? "+" : "#") + row.slice(11));
    const tokens = full.tokens.map((t) => (t.name === "Aria" ? { ...t, x: 2, y: 4 } : { ...t, x: 15, y: 4 }));
    saveMap(db, { ...full, tiles, tokens });
    await s.req("POST", `/battlemaps/${m0.id}/tokens`, s.dm.token, { name: "Goblin", monsterSlug: "goblin-warrior", x: 18, y: 4 });
    const see = async (token: string, q = "") => (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap${q}`, token)).body.map.tokens.map((t: any) => t.name);
    expect(await see(s.p1.token)).not.toContain("Goblin");
    expect(await see(s.p2.token)).toContain("Goblin");
    expect(await see(s.dm.token, "?public=1")).toContain("Goblin");
    await s.req("PATCH", `/battlemaps/${m0.id}`, s.dm.token, { fog: { shared: true } });
    expect(await see(s.p1.token)).toContain("Goblin");
  });

  it("players light their own torch; the DM sets ambient lighting", async () => {
    const s = await setup();
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "dungeon", seed: 42 })).body.map;
    const aria = m.tokens.find((t: any) => t.name === "Aria");
    const bram = m.tokens.find((t: any) => t.name === "Bram");
    const lit = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${aria.id}`, s.p1.token, { light: "light" });
    expect(lit.status).toBe(200);
    expect(lit.body.map.tokens.find((t: any) => t.id === aria.id).light).toMatchObject({ key: "light", bright: 20, dim: 20 });
    expect((await s.req("PATCH", `/battlemaps/${m.id}/tokens/${bram.id}`, s.p1.token, { light: null })).status).toBe(403);
    const lamp = await s.req("PATCH", `/battlemaps/${m.id}/tokens/${bram.id}`, s.p2.token, { light: "lamp" });
    expect(lamp.body.map.tokens.find((t: any) => t.id === bram.id).light).toMatchObject({ bright: 15, dim: 30 });
    const day = await s.req("PATCH", `/battlemaps/${m.id}`, s.dm.token, { lighting: "daylight" });
    expect(day.body.map.lighting).toBe("daylight");
    expect(day.body.map.fog.sight.join("")).not.toMatch(/[13]/);
    const sources = await s.req("GET", `/battlemaps/${m.id}/light-sources`, s.p1.token);
    expect(sources.body.sources.find((x: any) => x.key === "torch")).toMatchObject({ bright: 20, dim: 20 });
  });

  it("secret doors stay walls to players until a search meets the DC (route + AI tool)", async () => {
    const s = await setup();
    const m = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "dungeon", seed: 42 })).body.map;
    expect(m.secrets.length).toBe(1);
    const sd = m.secrets[0];
    const db = (s as any).db;
    const full = getActiveMap(db, s.campaign.id)!;
    // Stand Aria right next to the secret door and reveal everything so the square is explored.
    const spot = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ x: sd.x + dx, y: sd.y + dy })).find((p) => full.tiles[p.y]?.[p.x] === ".")!;
    saveMap(db, { ...full, tokens: full.tokens.map((t) => (t.name === "Aria" ? { ...t, ...spot } : t)) });
    await s.req("POST", `/battlemaps/${m.id}/fog`, s.dm.token, { action: "reveal-all" });
    const player = async () => (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.p1.token)).body.map;
    let v = await player();
    expect(v.tiles[sd.y][sd.x]).toBe("#");
    expect(v.secrets).toBeUndefined();
    expect(v.starts).toBeUndefined();
    const ctx = { campaignId: s.campaign.id, db, registry: (s as any).registry, catalogId: S521, sessionId: "x", userId: s.dm.user.id } as any;
    expect(mapContextLine(db, s.campaign.id)).toMatch(/secret door/);
    const miss = await executeTool("search_secrets", { name: "Aria", check_total: 9 }, ctx);
    expect(miss.data.found).toBe(0);
    const hit = await executeTool("search_secrets", { name: "Aria", check_total: 18 }, ctx);
    expect(hit.data.found).toBe(1);
    v = await player();
    expect(v.tiles[sd.y][sd.x]).toBe("+");
    // DM can paint one and hide it again.
    const add = await s.req("POST", `/battlemaps/${m.id}/secrets`, s.dm.token, { action: "add", x: 0, y: 0, dc: 12 });
    expect(add.body.map.secrets.some((x: any) => x.x === 0 && x.y === 0 && x.dc === 12)).toBe(true);
  });

  it("the AI DM gets light context and can light a torch", async () => {
    const s = await setup();
    await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "dungeon", seed: 42 });
    const db = (s as any).db;
    const ctx = { campaignId: s.campaign.id, db, registry: (s as any).registry, catalogId: S521, sessionId: "x", userId: s.dm.user.id } as any;
    const line = mapContextLine(db, s.campaign.id);
    expect(line).toMatch(/Lighting: Underground/);
    expect(line).toMatch(/Aria: in (darkness|dim light|bright light); darkvision 60 ft/);
    expect(line).toMatch(/heavily obscured/);
    const r = await executeTool("set_light", { name: "Aria", source: "torch" }, ctx);
    expect(r.ok).toBe(true);
    expect(getActiveMap(db, s.campaign.id)!.tokens.find((t) => t.name === "Aria")!.light).toMatchObject({ bright: 20, dim: 20 });
  });

  it("DM 'Preview as player' returns exactly that player's redacted view; players can't use it", async () => {
    const s = await setup();
    await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "generate", biome: "dungeon", seed: 42 });
    const own = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.p1.token)).body.map;
    const pv = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap?as=${s.p1.user.id}`, s.dm.token);
    expect(pv.body.preview).toBe(s.p1.user.id);
    expect(pv.body.map).toEqual(own);
    expect(pv.body.map.secrets).toBeUndefined();
    // A player asking for someone else's eyes just gets their own view.
    const sneaky = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap?as=${s.p2.user.id}`, s.p1.token)).body.map;
    expect(sneaky).toEqual(own);
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/battlemap?as=nobody`, s.dm.token)).status).toBe(400);
  });

  it("Darkness (cast_spell or a template) is SRD magical darkness: it hides what's inside from players, and ends with concentration", async () => {
    const s = await setup();
    const vex = (await s.req("POST", `/campaigns/${s.campaign.id}/characters`, s.p1.token, { name: "Vex", speciesSlug: "elf", classSlug: "wizard", level: 3, maxHp: 16, currentHp: 16, ac: 12 })).body;
    await s.req("PUT", `/characters/${vex.id}/spellbook`, s.p1.token, { cantrips: ["fire-bolt"], known: ["darkness", "magic-missile", "hold-person"], prepared: ["darkness", "hold-person"] });
    const m0 = (await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 30, rows: 15 })).body.map;
    const db = (s as any).db;
    const full = getActiveMap(db, s.campaign.id)!;
    const spots: Record<string, { x: number; y: number }> = { Aria: { x: 2, y: 2 }, Vex: { x: 2, y: 4 }, Bram: { x: 4, y: 7 } };
    saveMap(db, { ...full, lighting: "bright", tokens: full.tokens.map((t) => ({ ...t, ...(spots[t.name] ?? {}) })) });
    await s.req("POST", `/battlemaps/${m0.id}/tokens`, s.dm.token, { name: "Goblin", monsterSlug: "goblin-warrior", x: 14, y: 7 });
    const see = async (token: string) => (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, token)).body.map;
    expect((await see(s.p2.token)).tokens.map((t: any) => t.name)).toContain("Goblin");

    const ctx = { campaignId: s.campaign.id, db, registry: registry(), catalogId: S521, sessionId: "x", userId: s.p1.user.id, characterId: vex.id } as any;
    const r = await executeTool("cast_spell", { spell: "Darkness", at: { token: "Goblin" } }, ctx);
    expect(r.error ?? null).toBeNull();
    expect(r.ok).toBe(true);
    expect(r.data.area).toMatchObject({ placed: true, shape: "sphere", sizeFt: 15, at: { x: 14, y: 7 } });
    expect(r.data.area.rules).toMatch(/darkvision can't see through it/);
    const t = getActiveMap(db, s.campaign.id)!.templates.at(-1)!;
    expect(t).toMatchObject({ spellSlug: "darkness", effect: "darkness", casterId: vex.id });
    // Neither the human (bright daylight) nor the elves' darkvision can see into it.
    for (const tok of [s.p1.token, s.p2.token]) {
      const v = await see(tok);
      expect(v.tokens.map((x: any) => x.name)).not.toContain("Goblin");
      expect(JSON.stringify(v)).not.toMatch(/goblin-warrior/i);
    }
    expect(mapContextLine(db, s.campaign.id)).toMatch(/Magical darkness on the map \(Darkness\)/);
    expect(mapContextLine(db, s.campaign.id)).toMatch(/Goblin: in magical darkness/);
    // Dropping concentration removes the sphere: the goblin is in plain sight again.
    await s.req("POST", `/characters/${vex.id}/spellbook/concentration/end`, s.p1.token, {});
    expect(getActiveMap(db, s.campaign.id)!.templates).toHaveLength(0);
    expect((await see(s.p2.token)).tokens.map((x: any) => x.name)).toContain("Goblin");

    // The table's template tool: a Darkness spell template is magical darkness too; only the DM can mark a bare area.
    const pt = await s.req("POST", `/battlemaps/${m0.id}/templates`, s.p1.token, { spellSlug: "darkness", ox: 14.5, oy: 7.5 });
    expect(pt.status).toBe(201);
    expect(pt.body.template).toMatchObject({ shape: "sphere", sizeFt: 15, effect: "darkness" });
    const fake = await s.req("POST", `/battlemaps/${m0.id}/templates`, s.p2.token, { shape: "cube", sizeFt: 10, ox: 20, oy: 2, effect: "darkness" });
    expect(fake.body.template.effect).toBeUndefined();
    const lair = await s.req("POST", `/battlemaps/${m0.id}/templates`, s.dm.token, { shape: "cube", sizeFt: 10, ox: 20, oy: 2, effect: "darkness" });
    expect(lair.body.template.effect).toBe("darkness");
    // A new concentration spell from the same caster replaces its earlier area.
    await executeTool("cast_spell", { spell: "Darkness", at: { x: 10, y: 10 } }, ctx);
    expect(getActiveMap(db, s.campaign.id)!.templates.filter((x) => x.casterId === vex.id)).toHaveLength(1);
    // A Long Rest ends concentration too.
    await s.req("POST", `/characters/${vex.id}/rest`, s.p1.token, { type: "long" });
    expect(getActiveMap(db, s.campaign.id)!.templates.filter((x) => x.casterId === vex.id)).toHaveLength(0);
    // Switching concentration to Hold Person drops the Darkness.
    await executeTool("cast_spell", { spell: "Darkness" }, ctx); // defaults to the caster's own token
    expect(getActiveMap(db, s.campaign.id)!.templates.find((x) => x.casterId === vex.id)).toMatchObject({ ox: 2.5, oy: 4.5 });
    await s.req("POST", `/characters/${vex.id}/spellbook/cast`, s.p1.token, { slug: "hold-person" });
    expect(getActiveMap(db, s.campaign.id)!.templates.filter((x) => x.casterId === vex.id)).toHaveLength(0);
  });
});
