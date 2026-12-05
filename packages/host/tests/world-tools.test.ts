import { describe, it, expect, afterEach, vi } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { createMap, getActiveMap, saveMap } from "../src/services/battlemap";
import { executeTool } from "../src/ai/tools";
import { worldFromMap, mindFor } from "@tableforge/shared";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});
let reg: CatalogRegistry | null = null;
const registry = () => {
  if (reg) return reg;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
  const l = loadCatalogFromDisk(root, S521);
  reg = new CatalogRegistry();
  reg.register(S521, { manifest: l.manifest, index: l.index, rules: l.rules });
  return reg;
};

async function setup() {
  const t = createTestApp();
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const ch = await (await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ name: "Bram", speciesSlug: "human", classSlug: "fighter", level: 3, maxHp: 30, currentHp: 30, ac: 16 }) })).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const m0 = createMap(t.db, campaign.id, { mode: "blank", cols: 20, rows: 12, biome: "plain" }, { fog: false, placeParty: false });
  saveMap(t.db, {
    ...m0,
    decor: [{ k: "hay-bale", x: 10.5, y: 5.5 }, { k: "hay-bale", x: 11.5, y: 5.5 }, { k: "table-round", x: 4.5, y: 4.5 }],
    tokens: [
      { id: "t-bram", name: "Bram", kind: "pc", x: 3, y: 5, size: 1, characterId: ch.id, hp: 30, maxHp: 30 },
      { id: "g1", name: "Goblin 1", kind: "monster", x: 14, y: 5, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
    ],
  });
  const ctx = { rng: () => 0.5, characterId: ch.id, userId: dm.user.id, campaignId: campaign.id, sessionId: session.id, catalogId: S521, db: t.db, registry: registry() };
  const req = async (method: string, p: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(dm.token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { ...t, dm, campaign, ch, session, ctx, req };
}

describe("AI DM world tools", () => {
  it("set_elevation, create_stimulus, change_prop_state, spawn_hazard, ignite, advance_world", async () => {
    const s = await setup();
    const up = await executeTool("set_elevation", { token: "Bram", heightFt: 20, surface: "tree" }, s.ctx);
    expect(up.ok).toBe(true);
    expect(getActiveMap(s.db, s.campaign.id)!.tokens.find((t) => t.id === "t-bram")!.elevationFt).toBe(20);
    const noise = await executeTool("create_stimulus", { kind: "noise", loudness: "loud", at: { x: 8, y: 5 }, text: "a crash of pots" }, s.ctx);
    expect(noise.ok && (noise as any).data.enemyReactions.length).toBeGreaterThan(0);
    const flip = await executeTool("change_prop_state", { prop: "table", state: "toppled" }, s.ctx);
    expect((flip as any).data.applied[0]).toMatch(/goes over/);
    const grease = await executeTool("spawn_hazard", { kind: "grease", at: { x: 6, y: 5 }, radiusFt: 10 }, s.ctx);
    expect(grease.ok).toBe(true);
    const fire = await executeTool("ignite", { at: { prop: "hay bale" } }, s.ctx);
    expect(fire.ok).toBe(true);
    const w = getActiveMap(s.db, s.campaign.id)!.world!;
    expect(w.hazards.some((h) => h.kind === "grease" && h.cells.length === 9)).toBe(true);
    expect(Object.keys(w.fire).length).toBe(1);
    const tick = await executeTool("advance_world", {}, s.ctx);
    expect(tick.ok).toBe(true);
    expect(getActiveMap(s.db, s.campaign.id)!.world!.round).toBe(1);
  });

  it("ignite on bare ground finds nothing to burn; a fire hazard (magic) still flares", async () => {
    const s = await setup();
    const bare = await executeTool("ignite", { at: { x: 7, y: 8 } }, s.ctx);
    expect(bare.ok).toBe(true);
    expect((bare as any).data.applied.join(" ")).toMatch(/Nothing catches at \(7,8\): bare ground with nothing to burn/);
    expect(Object.keys(getActiveMap(s.db, s.campaign.id)!.world?.fire ?? {})).toEqual([]);
    const magic = await executeTool("spawn_hazard", { kind: "fire", at: { x: 7, y: 8 }, radiusFt: 5 }, s.ctx);
    expect(magic.ok).toBe(true);
    expect(Object.keys(getActiveMap(s.db, s.campaign.id)!.world!.fire).length).toBeGreaterThan(0);
  });

  it("set_elevation honours a plausible height and corrects an implausible one", async () => {
    const s = await setup();
    const ok = await executeTool("set_elevation", { token: "Bram", heightFt: 35, surface: "tree" }, s.ctx);
    expect(ok.ok).toBe(true);
    expect(getActiveMap(s.db, s.campaign.id)!.tokens.find((t) => t.id === "t-bram")!.elevationFt).toBe(35);
    await executeTool("set_elevation", { token: "Bram", heightFt: 0 }, s.ctx);
    const wild = await executeTool("set_elevation", { token: "Bram", heightFt: 190, surface: "tree" }, s.ctx);
    const h = getActiveMap(s.db, s.campaign.id)!.tokens.find((t) => t.id === "t-bram")!.elevationFt!;
    expect(h).toBeGreaterThan(0);
    expect(h).toBeLessThanOrEqual(60);
    expect(JSON.stringify((wild as any).data.applied)).toMatch(/Height: 190 ft is/);
  });

  it("the planner runs a goblin's turn without the LLM: a broken goblin flees; next_turn hands the AI the plan", async () => {
    const s = await setup();
    const fight = await s.req("POST", `/sessions/${s.session.id}/combat`, {
      combatants: [
        { id: "gob", name: "Goblin 1", initiative: 20, hp: 2, maxHp: 10, isPc: false, monsterSlug: "goblin-warrior" },
        { id: s.ch.id, name: "Bram", initiative: 10, hp: 30, maxHp: 30, isPc: true },
      ],
    });
    expect(fight.status).toBe(201);
    // Nerve already shot (bloodied, friends dead): it will fail the Wisdom save.
    const m = getActiveMap(s.db, s.campaign.id)!;
    const gtok = m.tokens.find((t) => t.name === "Goblin 1")!;
    const w = worldFromMap(m);
    w.minds[gtok.id] = { ...mindFor(gtok, { abilities: { int: 6, wis: 8 } }), morale: 12 };
    saveMap(s.db, { ...m, world: w });
    vi.spyOn(Math, "random").mockReturnValue(0.05);
    const auto = await s.req("POST", `/campaigns/${s.campaign.id}/combat/auto-turn`);
    expect(auto.status).toBe(200);
    expect(auto.body.lines.join(" ")).toMatch(/flee|disengages|runs/i);
    const after = getActiveMap(s.db, s.campaign.id)!;
    const g2 = after.tokens.find((t) => t.id === gtok.id)!;
    expect(g2.x).toBeGreaterThan(gtok.x); // away from Bram (west)
    expect(after.world!.minds[gtok.id].alert).toBe("fleeing");
    expect(auto.body.nowUp).toBe("Bram");
  });

  it("a steady goblin closes and attacks (attack roll vs AC, damage) with no LLM", async () => {
    const s = await setup();
    await s.req("POST", `/sessions/${s.session.id}/combat`, {
      combatants: [
        { id: "gob", name: "Goblin 1", initiative: 20, hp: 10, maxHp: 10, isPc: false, monsterSlug: "goblin-warrior" },
        { id: s.ch.id, name: "Bram", initiative: 10, hp: 30, maxHp: 30, isPc: true },
      ],
    });
    const m = getActiveMap(s.db, s.campaign.id)!;
    saveMap(s.db, { ...m, tokens: m.tokens.map((t) => (t.name === "Goblin 1" ? { ...t, x: 6, y: 5 } : t)) });
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const auto = await s.req("POST", `/campaigns/${s.campaign.id}/combat/auto-turn`);
    expect(auto.body.lines.join(" ")).toMatch(/attacks Bram .*(hit|critical)/);
    const events = (await s.req("GET", `/sessions/${s.session.id}/events`)).body.events;
    expect(events.some((e: any) => e.kind === "roll" && e.payload.monster)).toBe(true);
  });
});
