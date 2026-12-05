import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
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
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) });
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  return { ...t, dm, player, campaign, req };
}

describe("Build view map APIs", () => {
  it("paints stairs, duplicates a map, and keeps the copy off the table", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", biome: "dungeon", cols: 16, rows: 12, name: "Watchtower Cellar" });
    expect(made.status).toBe(201);
    const mid = made.body.map.id;
    const paint = await s.req("POST", `/battlemaps/${mid}/paint`, s.dm.token, { terrain: "^", cells: [{ x: 3, y: 3 }, { x: 3, y: 4 }] });
    expect(paint.status).toBe(200);
    expect(paint.body.map.tiles[3][3]).toBe("^");
    const theme = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { biome: "cave" });
    expect(theme.body.map.biome).toBe("cave");
    const copy = await s.req("POST", `/battlemaps/${mid}/duplicate`, s.dm.token);
    expect(copy.status).toBe(201);
    expect(copy.body.map.id).not.toBe(mid);
    expect(copy.body.map.name).toBe("Copy of Watchtower Cellar");
    expect(copy.body.map.tiles[3][3]).toBe("^");
    const list = await s.req("GET", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token);
    const rows = list.body.maps as { id: string; name: string; active: boolean }[];
    expect(rows.some((r) => r.id === mid && r.active)).toBe(true);
    expect(rows.some((r) => r.id === copy.body.map.id && r.active === false)).toBe(true);
    const loaded = await s.req("GET", `/battlemaps/${copy.body.map.id}`, s.dm.token);
    expect(loaded.status).toBe(200);
    expect(loaded.body.map.name).toBe("Copy of Watchtower Cellar");
    expect((await s.req("GET", `/battlemaps/${copy.body.map.id}`, s.player.token)).status).toBe(403);
  });

  it("places DM-only pins and journal-linked tokens that players never see as pins", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Cellar" });
    const mid = made.body.map.id;
    const pin = await s.req("POST", `/battlemaps/${mid}/pins`, s.dm.token, { x: 8, y: 6, title: "Tunnel to the Ridge Crypt", text: "Behind the east rack" });
    expect(pin.status).toBe(201);
    expect(pin.body.pin.title).toMatch(/Ridge Crypt/);
    const tok = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, {
      name: "Marta Reed",
      kind: "npc",
      x: 2,
      y: 2,
      journalEntryId: "j-marta",
      hidden: false,
    });
    expect(tok.status).toBe(201);
    expect(tok.body.token.journalEntryId).toBe("j-marta");
    await s.req("PATCH", `/battlemaps/${mid}/tokens/${tok.body.token.id}`, s.dm.token, { encounterId: "cellar-ambush" });
    const asDm = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token);
    expect(asDm.body.map.pins?.some((p: any) => p.title.includes("Ridge"))).toBe(true);
    const asPlayer = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    expect(asPlayer.body.map.pins).toBeUndefined();
    const marta = asPlayer.body.map.tokens.find((t: any) => t.name === "Marta Reed");
    // Visible token, but journal linkage is DM-only.
    if (marta) {
      expect(marta.journalEntryId).toBeUndefined();
      expect(marta.encounterId).toBeUndefined();
    }
    const gone = await s.req("DELETE", `/battlemaps/${mid}/pins/${pin.body.pin.id}`, s.dm.token);
    expect(gone.status).toBe(200);
    const after = await s.req("GET", `/battlemaps/${mid}`, s.dm.token);
    expect(after.body.map.pins ?? []).toHaveLength(0);
  });
});

describe("Build view backgrounds and library thumbs", () => {
  it("sets lighting and a solid background, lists tiles for thumbnails, and rejects a bad colour", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", biome: "dungeon", cols: 12, rows: 10, name: "Ridge Crypt" });
    const mid = made.body.map.id;
    const lit = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { lighting: "night" });
    expect(lit.status).toBe(200);
    expect(lit.body.map.lighting).toBe("night");
    const bg = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { background: { kind: "solid", color: "#224466" } });
    expect(bg.status).toBe(200);
    expect(bg.body.map.background).toEqual({ kind: "solid", color: "#224466" });
    const tex = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { background: { kind: "texture", texture: "wood" } });
    expect(tex.body.map.background).toEqual({ kind: "texture", texture: "wood" });
    const bad = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { background: { kind: "solid", color: "red" } });
    expect(bad.status).toBe(400);
    const list = await s.req("GET", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token);
    const row = (list.body.maps as any[]).find((r) => r.id === mid);
    expect(row.tiles).toBeTruthy();
    expect(row.tiles[0].length).toBe(12);
    expect(row.background.kind).toBe("texture");
    expect(row.lighting).toBe("night");
    const biome = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { background: { kind: "biome" } });
    expect(biome.body.map.background).toEqual({ kind: "biome" });
    expect(biome.body.map.image ?? null).toBeNull();
  });
});

describe("Build view stages", () => {
  it("captures, activates, and undoes a stage without leaking stages to players", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Ridge Crypt" });
    const mid = made.body.map.id;
    await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Snag", kind: "monster", x: 2, y: 2, hidden: true });
    const arrival = await s.req("POST", `/battlemaps/${mid}/stages`, s.dm.token, { name: "Arrival", music: "dungeon" });
    expect(arrival.status).toBe(201);
    expect(arrival.body.stage.name).toBe("Arrival");
    expect(arrival.body.stage.snapshot.tokens.some((t: any) => t.hidden && t.spawn?.name === "Snag")).toBe(true);
    const tokId = arrival.body.map.tokens.find((t: any) => t.name === "Snag").id;
    await s.req("PATCH", `/battlemaps/${mid}/tokens/${tokId}`, s.dm.token, { x: 8, y: 7, hidden: false });
    await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { lighting: "indoor" });
    const alarm = await s.req("POST", `/battlemaps/${mid}/stages`, s.dm.token, { name: "Alarm raised", music: "combat" });
    expect(alarm.body.stage.snapshot.music).toBe("combat");
    const back = await s.req("POST", `/battlemaps/${mid}/stages/${arrival.body.stage.id}/activate`, s.dm.token);
    expect(back.status).toBe(200);
    const snag = back.body.map.tokens.find((t: any) => t.name === "Snag");
    expect(snag.x).toBe(2);
    expect(snag.y).toBe(2);
    expect(snag.hidden).toBe(true);
    expect(back.body.map.activeStageId).toBe(arrival.body.stage.id);
    const asPlayer = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    expect(asPlayer.body.map.stages).toBeUndefined();
    expect(asPlayer.body.map.activeStageId).toBeUndefined();
    const gone = await s.req("DELETE", `/battlemaps/${mid}/stages/${alarm.body.stage.id}`, s.dm.token);
    expect(gone.status).toBe(200);
    expect((gone.body.map.stages ?? []).some((st: any) => st.name === "Alarm raised")).toBe(false);
    expect((await s.req("POST", `/battlemaps/${mid}/stages/${arrival.body.stage.id}/activate`, s.player.token)).status).toBe(403);
  });
});


describe("Build view triggers", () => {
  it("fires THEN or ELSE, dry-runs without saving, undoes, and hides triggers from players", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Ridge Crypt" });
    const mid = made.body.map.id;
    const body = {
      name: "Pit trap",
      when: { type: "trap", tokenId: "pit-1" },
      then: [{ type: "spawn", tokens: [
        { name: "Goblin 1", x: 6, y: 3 },
        { name: "Goblin 2", x: 7, y: 3 },
        { name: "Goblin 3", x: 8, y: 3 },
      ]}],
      else: [{ type: "show-narration", text: "The plate clicks, but nothing happens." }],
      once: true,
    };
    const created = await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, body);
    expect(created.status).toBe(201);
    expect(created.body.trigger.name).toBe("Pit trap");

    const dry = await s.req("POST", `/battlemaps/${mid}/triggers/test`, s.dm.token, { type: "trap", tokenId: "pit-1" });
    expect(dry.status).toBe(200);
    expect(dry.body.test).toBe(true);
    expect(dry.body.map.tokens.filter((t: any) => t.name.startsWith("Goblin"))).toHaveLength(3);
    const still = await s.req("GET", `/battlemaps/${mid}`, s.dm.token);
    expect(still.body.map.tokens.filter((t: any) => t.name.startsWith("Goblin"))).toHaveLength(0);
    expect(still.body.map.triggerLog ?? []).toHaveLength(0);

    const ev = await s.req("POST", `/battlemaps/${mid}/triggers/events`, s.dm.token, { type: "trap", tokenId: "pit-1" });
    expect(ev.status).toBe(200);
    expect(ev.body.fired[0].usedElse).toBe(false);
    expect(ev.body.map.tokens.filter((t: any) => t.name.startsWith("Goblin"))).toHaveLength(3);
    const logId = ev.body.fired[0].id;

    const again = await s.req("POST", `/battlemaps/${mid}/triggers/events`, s.dm.token, { type: "trap", tokenId: "pit-1" });
    expect(again.body.fired ?? []).toHaveLength(0);

    const undone = await s.req("POST", `/battlemaps/${mid}/triggers/log/${logId}/undo`, s.dm.token);
    expect(undone.status).toBe(200);
    expect(undone.body.map.tokens.filter((t: any) => t.name.startsWith("Goblin"))).toHaveLength(0);

    const missed = await s.req("POST", `/battlemaps/${mid}/triggers/events`, s.dm.token, { type: "trap", tokenId: "pit-1", happened: false });
    expect(missed.body.fired[0].usedElse).toBe(true);

    const asPlayer = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    expect(asPlayer.body.map.triggers).toBeUndefined();
    expect(asPlayer.body.map.triggerLog).toBeUndefined();
    expect((await s.req("POST", `/battlemaps/${mid}/triggers/test`, s.player.token, { type: "trap", tokenId: "pit-1" })).status).toBe(403);
  });

  it("fires enter-zone on a token move and a DM button that jumps to a stage", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Ridge Crypt" });
    const mid = made.body.map.id;
    const snag = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Snag", kind: "monster", x: 1, y: 1 });
    const sid = snag.body.token.id;
    await s.req("POST", `/battlemaps/${mid}/stages`, s.dm.token, { name: "Arrival" });
    await s.req("PATCH", `/battlemaps/${mid}/tokens/${sid}`, s.dm.token, { x: 8, y: 7 });
    const alarm = await s.req("POST", `/battlemaps/${mid}/stages`, s.dm.token, { name: "Alarm raised" });
    await s.req("POST", `/battlemaps/${mid}/stages/${(await s.req("GET", `/battlemaps/${mid}`, s.dm.token)).body.map.stages.find((st: any) => st.name === "Arrival").id}/activate`, s.dm.token);
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Cross the hall",
      when: { type: "enter-zone", zone: { x: 6, y: 6, w: 4, h: 3 } },
      then: [{ type: "go-to-stage", stageId: alarm.body.stage.id }],
    });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Raise the alarm",
      when: { type: "dm-button", label: "Raise alarm" },
      then: [{ type: "change-music", trackId: "combat" }],
    });
    const moved = await s.req("PATCH", `/battlemaps/${mid}/tokens/${sid}`, s.dm.token, { x: 7, y: 7 });
    expect(moved.status).toBe(200);
    expect(moved.body.map.activeStageId).toBe(alarm.body.stage.id);
    const btn = await s.req("POST", `/battlemaps/${mid}/triggers/buttons`, s.dm.token, { label: "Raise alarm" });
    expect(btn.body.fired[0].name).toBe("Raise the alarm");
    expect(btn.body.effects.some((e: any) => e.type === "music" && e.mood === "combat")).toBe(true);
  });
});


describe("Build view handout triggers", () => {
  it("shows a letter on the table when a rule fires, but a test run does not", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Ridge Crypt" });
    const mid = made.body.map.id;
    const letter = await s.req("POST", `/campaigns/${s.campaign.id}/handouts`, s.dm.token, {
      kind: "letter",
      title: "A warning from Marta",
      body: "Do not touch the plate in the hall.",
      everyone: true,
    });
    expect(letter.status).toBe(201);
    const hid = letter.body.id;
    expect(letter.body.shownOnTable).toBe(false);
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Show the warning",
      when: { type: "dm-button", label: "Read the letter" },
      then: [{ type: "show-handout", handoutId: hid }],
    });
    const dry = await s.req("POST", `/battlemaps/${mid}/triggers/test`, s.dm.token, { type: "dm-button", buttonLabel: "Read the letter" });
    expect(dry.body.test).toBe(true);
    expect(dry.body.effects.some((e: any) => e.type === "handout" && e.handoutId === hid)).toBe(true);
    const still = await s.req("GET", `/campaigns/${s.campaign.id}/handouts/${hid}`, s.dm.token);
    expect(still.body.shownOnTable).toBe(false);
    const fired = await s.req("POST", `/battlemaps/${mid}/triggers/buttons`, s.dm.token, { label: "Read the letter" });
    expect(fired.body.effects.some((e: any) => e.type === "handout")).toBe(true);
    const shown = await s.req("GET", `/campaigns/${s.campaign.id}/handouts/${hid}`, s.player.token);
    expect(shown.status).toBe(200);
    expect(shown.body.shownOnTable).toBe(true);
    expect(shown.body.title).toBe("A warning from Marta");
  });
});


describe("Build view weather", () => {
  it("sets rain and nightfall on a map, captures it in a stage, and rejects a bad value", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Ridge Crypt" });
    const mid = made.body.map.id;
    const rain = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { weather: "rain" });
    expect(rain.status).toBe(200);
    expect(rain.body.map.weather).toBe("rain");
    const asPlayer = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    expect(asPlayer.body.map.weather).toBe("rain");
    await s.req("POST", `/battlemaps/${mid}/stages`, s.dm.token, { name: "Arrival" });
    const night = await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { weather: "nightfall" });
    expect(night.body.map.weather).toBe("nightfall");
    expect(night.body.map.lighting).toBe("night");
    const stages = (await s.req("GET", `/battlemaps/${mid}`, s.dm.token)).body.map.stages;
    const arrival = stages.find((st: any) => st.name === "Arrival");
    const back = await s.req("POST", `/battlemaps/${mid}/stages/${arrival.id}/activate`, s.dm.token);
    expect(back.body.map.weather).toBe("rain");
    expect((await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { weather: "hurricane" })).status).toBe(400);
  });
});


describe("Build view encounter tables", () => {
  it("rolls a random encounter, spawns tokens, and hides the table from players", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Ridge Crypt" });
    const mid = made.body.map.id;
    const created = await s.req("POST", `/battlemaps/${mid}/encounters`, s.dm.token, {
      name: "Cellar wanderers",
      zone: { x: 2, y: 2, w: 5, h: 4 },
      rows: [{ name: "Giant rat", weight: 1, count: 2, monsterSlug: "giant-rat" }],
    });
    expect(created.status).toBe(201);
    const rolled = await s.req("POST", `/battlemaps/${mid}/encounters/${created.body.table.id}/roll`, s.dm.token);
    expect(rolled.status).toBe(200);
    expect(rolled.body.row.name).toBe("Giant rat");
    expect(rolled.body.spawned).toHaveLength(2);
    expect(rolled.body.map.tokens.filter((t: any) => t.name.startsWith("Giant rat"))).toHaveLength(2);
    const asPlayer = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    expect(asPlayer.body.map.encounterTables).toBeUndefined();
    expect((await s.req("POST", `/battlemaps/${mid}/encounters/${created.body.table.id}/roll`, s.player.token)).status).toBe(403);
  });
});


describe("Build view room templates", () => {
  it("stamps a tavern onto a blank map, dresses it, and refuses players", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", biome: "plain", cols: 32, rows: 22, name: "Village Green" });
    const mid = made.body.map.id;
    const stamped = await s.req("POST", `/battlemaps/${mid}/stamps`, s.dm.token, { template: "tavern", x: 2, y: 2, seed: 42 });
    expect(stamped.status).toBe(200);
    expect(stamped.body.template).toBe("tavern");
    expect(stamped.body.map.tiles[2][2]).toBe("#");
    expect(stamped.body.map.tiles[12][8]).toBe("+");
    expect(stamped.body.map.rooms.some((r: any) => r.kind === "hall")).toBe(true);
    expect((stamped.body.map.decor ?? []).length).toBeGreaterThan(0);
    const asPlayer = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    expect(asPlayer.body.map.rooms).toBeUndefined();
    expect((await s.req("POST", `/battlemaps/${mid}/stamps`, s.player.token, { template: "cave", x: 0, y: 0 })).status).toBe(403);
    expect((await s.req("POST", `/battlemaps/${mid}/stamps`, s.dm.token, { template: "spaceship", x: 0, y: 0 })).status).toBe(400);
  });
});


describe("Build view countdown timers", () => {
  it("starts a round clock, ticks it to zero, fires a rule, and hides secret clocks from players", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 12, rows: 10, name: "Collapsing Hall" });
    const mid = made.body.map.id;
    const created = await s.req("POST", `/battlemaps/${mid}/timers`, s.dm.token, { name: "Ceiling collapse", kind: "rounds", duration: 1 });
    expect(created.status).toBe(201);
    const tid = created.body.timer.id;
    const rule = await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Rubble falls",
      when: { type: "timer-zero", timerId: tid },
      then: [{ type: "show-narration", text: "The ceiling comes down." }],
    });
    expect(rule.status).toBe(201);
    expect((await s.req("POST", `/battlemaps/${mid}/timers/${tid}/start`, s.dm.token)).status).toBe(200);
    const ticked = await s.req("POST", `/battlemaps/${mid}/timers/tick`, s.dm.token, { type: "round", combatRound: 2 });
    expect(ticked.status).toBe(200);
    expect(ticked.body.map.timers.find((t: any) => t.id === tid)).toMatchObject({ remaining: 0, expired: true, running: false });
    expect(ticked.body.map.triggerLog?.some((l: any) => l.name === "Rubble falls")).toBe(true);
    const hidden = await s.req("POST", `/battlemaps/${mid}/timers`, s.dm.token, { name: "Reinforcements", kind: "rounds", duration: 3, visible: false });
    const asPlayer = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    expect(asPlayer.body.map.timers.some((t: any) => t.name === "Ceiling collapse")).toBe(true);
    expect(asPlayer.body.map.timers.some((t: any) => t.id === hidden.body.timer.id)).toBeFalsy();
    expect((await s.req("POST", `/battlemaps/${mid}/timers`, s.player.token, { name: "Nope", kind: "rounds", duration: 1 })).status).toBe(403);
  });
});


describe("Build view play-through fixes", () => {
  it("springs a watched trap when a token walks onto it, logs it, and undoes it", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 14, rows: 10, name: "Pit Hall" });
    const mid = made.body.map.id;
    const pit = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Pit trap", kind: "object", x: 5, y: 5, hidden: true });
    const hero = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Wren", kind: "pc", x: 2, y: 5 });
    const g = (x: number, y: number) => ({ name: "Goblin", kind: "monster", x, y });
    const rule = await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Pit goblins",
      when: { type: "trap", tokenId: pit.body.token.id },
      then: [{ type: "spawn", tokens: [g(9, 2), g(10, 2), g(11, 2)] }],
      else: [{ type: "spawn", tokens: [g(1, 8), g(2, 8), g(3, 8)] }],
      elseRound: 3,
      once: true,
    });
    expect(rule.status).toBe(201);
    expect(rule.body.trigger.elseRound).toBe(3);
    const moved = await s.req("PATCH", `/battlemaps/${mid}/tokens/${hero.body.token.id}`, s.dm.token, { x: 5, y: 5, override: false });
    expect(moved.status).toBe(200);
    const goblins = moved.body.map.tokens.filter((t: any) => t.name === "Goblin");
    expect(goblins.map((t: any) => t.x)).toEqual([9, 10, 11]);
    const log = moved.body.map.triggerLog.at(-1);
    expect(log).toMatchObject({ name: "Pit goblins", usedElse: false });
    const undone = await s.req("POST", `/battlemaps/${mid}/triggers/log/${log.id}/undo`, s.dm.token);
    expect(undone.body.map.tokens.some((t: any) => t.name === "Goblin")).toBe(false);
  });

  it("runs ELSE at the deadline round when combat advances and the trap never went off", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 14, rows: 10, name: "Pit Hall" });
    const mid = made.body.map.id;
    const pit = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Pit trap", kind: "object", x: 5, y: 5, hidden: true });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Pit goblins",
      when: { type: "trap", tokenId: pit.body.token.id },
      then: [{ type: "spawn", tokens: [{ name: "Goblin", x: 9, y: 2 }] }],
      else: [{ type: "spawn", tokens: [{ name: "Goblin", x: 1, y: 8 }] }],
      elseRound: 3,
      once: true,
    });
    const { onCombatRound } = await import("../src/services/map-timers");
    onCombatRound(s.db, s.campaign.id, 2);
    let m = (await s.req("GET", `/battlemaps/${mid}`, s.dm.token)).body.map;
    expect(m.tokens.some((t: any) => t.name === "Goblin")).toBe(false);
    onCombatRound(s.db, s.campaign.id, 3);
    onCombatRound(s.db, s.campaign.id, 3);
    m = (await s.req("GET", `/battlemaps/${mid}`, s.dm.token)).body.map;
    expect(m.tokens.filter((t: any) => t.name === "Goblin").map((t: any) => [t.x, t.y])).toEqual([[1, 8]]);
    expect(m.triggerLog.at(-1)).toMatchObject({ name: "Pit goblins", usedElse: true });
  });

  it("lets a seconds clock run out on the host and fire its rule", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 10, rows: 8, name: "Hourglass" });
    const mid = made.body.map.id;
    const tm = await s.req("POST", `/battlemaps/${mid}/timers`, s.dm.token, { name: "Sand", kind: "realtime", duration: 1 });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, { name: "Sand runs out", when: { type: "timer-zero", timerId: tm.body.timer.id }, then: [{ type: "show-narration", text: "Time is up." }] });
    expect((await s.req("POST", `/battlemaps/${mid}/timers/${tm.body.timer.id}/start`, s.dm.token)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 1500));
    const m = (await s.req("GET", `/battlemaps/${mid}`, s.dm.token)).body.map;
    expect(m.timers[0]).toMatchObject({ expired: true, running: false });
    expect(m.triggerLog.at(-1).name).toBe("Sand runs out");
  });
});

describe("Build view rough-edge fixes", () => {
  it("undoes an older firing without rolling back later weather or the newer firing", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 14, rows: 10, name: "Pit Hall" });
    const mid = made.body.map.id;
    const pit = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Pit trap", kind: "object", x: 5, y: 5, hidden: true });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Pit goblins",
      when: { type: "trap", tokenId: pit.body.token.id },
      then: [{ type: "spawn", tokens: [{ name: "Goblin", x: 9, y: 2 }, { name: "Goblin", x: 10, y: 2 }, { name: "Goblin", x: 11, y: 2 }] }],
      once: true,
    });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, { name: "Bell", when: { type: "dm-button", label: "Ring" }, then: [{ type: "spawn", tokens: [{ name: "Guard", kind: "npc", x: 1, y: 1 }] }] });
    const sprung = await s.req("POST", `/battlemaps/${mid}/triggers/events`, s.dm.token, { type: "trap", tokenId: pit.body.token.id });
    const firstLog = sprung.body.map.triggerLog.at(-1).id;
    // Later: the DM sets rain by hand, then another rule fires.
    await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { weather: "rain" });
    await s.req("POST", `/battlemaps/${mid}/triggers/buttons`, s.dm.token, { label: "Ring" });
    const undone = await s.req("POST", `/battlemaps/${mid}/triggers/log/${firstLog}/undo`, s.dm.token);
    expect(undone.status).toBe(200);
    const m = undone.body.map;
    expect(m.tokens.some((t: any) => t.name === "Goblin")).toBe(false);
    expect(m.tokens.some((t: any) => t.name === "Guard")).toBe(true);
    expect(m.weather).toBe("rain");
    expect(m.triggerLog.map((l: any) => l.name)).toEqual(["Bell"]);
    expect(m.triggers.find((t: any) => t.name === "Pit goblins").firedCount).toBe(0);
    expect(undone.body.undone.reverts).toEqual(["Removes Goblin ×3"]);
  });

  it("test-runs every rule at once and flags a rule whose token is gone, without changing the table", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 14, rows: 10, name: "Pit Hall" });
    const mid = made.body.map.id;
    const pit = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Pit trap", kind: "object", x: 5, y: 5, hidden: true });
    const spare = await s.req("POST", `/battlemaps/${mid}/tokens`, s.dm.token, { name: "Old trap", kind: "object", x: 7, y: 7, hidden: true });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, { name: "Pit", when: { type: "trap", tokenId: pit.body.token.id }, then: [{ type: "spawn", tokens: [{ name: "Goblin", x: 9, y: 2 }] }], else: [{ type: "spawn", tokens: [{ name: "Goblin", x: 1, y: 8 }] }], elseRound: 3 });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, { name: "Bell", when: { type: "dm-button", label: "Ring" }, then: [{ type: "play-sound", soundId: "door" }] });
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, { name: "Stale", when: { type: "trap", tokenId: spare.body.token.id }, then: [{ type: "play-sound", soundId: "trap" }] });
    await s.req("DELETE", `/battlemaps/${mid}/tokens/${spare.body.token.id}`, s.dm.token);
    const before = (await s.req("GET", `/battlemaps/${mid}`, s.dm.token)).body.map;
    const r = await s.req("POST", `/battlemaps/${mid}/triggers/test`, s.dm.token, { all: true });
    expect(r.status).toBe(200);
    expect(r.body.rules.map((x: any) => [x.name, x.thenFires, x.elseFires])).toEqual([
      ["Pit", true, true],
      ["Bell", true, false],
      ["Stale", true, false],
    ]);
    expect(r.body.rules[2].problems).toEqual(["It watches a token that is no longer on the map"]);
    const after = (await s.req("GET", `/battlemaps/${mid}`, s.dm.token)).body.map;
    expect(after.version).toBe(before.version);
    expect(after.triggerLog ?? []).toHaveLength(0);
    expect((await s.req("POST", `/battlemaps/${mid}/triggers/test`, s.player.token, { all: true })).status).toBe(403);
  });

  it("gives spawned and rolled creatures their SRD stats (HP, AC, attacks) and leaves unknown names alone", async () => {
    const s = await setup();
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "blank", cols: 14, rows: 10, name: "Pit Hall" });
    const mid = made.body.map.id;
    await s.req("POST", `/battlemaps/${mid}/triggers`, s.dm.token, {
      name: "Ambush",
      when: { type: "dm-button", label: "Ambush" },
      then: [{ type: "spawn", tokens: [{ name: "Goblin 1", x: 9, y: 2 }, { name: "Mysterious Glorp", x: 10, y: 2 }] }],
    });
    const fired = await s.req("POST", `/battlemaps/${mid}/triggers/buttons`, s.dm.token, { label: "Ambush" });
    const gob = fired.body.map.tokens.find((t: any) => t.name === "Goblin 1");
    expect(gob).toMatchObject({ monsterSlug: "goblin-warrior", hp: 10, maxHp: 10, ac: 15 });
    expect(gob.attacks[0]).toMatchObject({ name: "Scimitar", toHit: 4 });
    const glorp = fired.body.map.tokens.find((t: any) => t.name === "Mysterious Glorp");
    expect(glorp.monsterSlug ?? null).toBeNull();
    expect(glorp.attacks ?? null).toBeNull();
    // Players never see the stat block.
    const pv = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token)).body.map;
    for (const t of pv?.tokens ?? []) expect(t.attacks).toBeUndefined();

    const table = await s.req("POST", `/battlemaps/${mid}/encounters`, s.dm.token, { name: "Cellar", rows: [{ name: "Goblin", count: 2, weight: 1 }] });
    const rolled = await s.req("POST", `/battlemaps/${mid}/encounters/${table.body.table.id}/roll`, s.dm.token);
    expect(rolled.body.spawned).toHaveLength(2);
    for (const t of rolled.body.spawned) expect(t).toMatchObject({ monsterSlug: "goblin-warrior", maxHp: 10, ac: 15 });
  });

  it("re-arms a running seconds clock after a host restart and fires its rule", async () => {
    const path = await import("node:path");
    const os = await import("node:os");
    const dbPath = path.join(os.tmpdir(), `tf-restart-${Date.now()}.db`);
    const first = createTestApp({ dbPath });
    const dm = await registerUser(first.app, { displayName: "DM" });
    const campaign = await createCampaign(first.app, dm.token, { catalogId: S521 });
    await first.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) });
    const req = async (app: any, method: string, p: string, body?: any) => {
      const r = await app.request(`/api${p}`, { method, headers: H(dm.token), body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };
    const made = await req(first.app, "POST", `/campaigns/${campaign.id}/battlemaps`, { mode: "blank", cols: 10, rows: 8, name: "Hourglass" });
    const mid = made.body.map.id;
    const tm = await req(first.app, "POST", `/battlemaps/${mid}/timers`, { name: "Sand", kind: "realtime", duration: 1 });
    await req(first.app, "POST", `/battlemaps/${mid}/triggers`, { name: "Sand runs out", when: { type: "timer-zero", timerId: tm.body.timer.id }, then: [{ type: "show-narration", text: "Time is up." }] });
    expect((await req(first.app, "POST", `/battlemaps/${mid}/timers/${tm.body.timer.id}/start`)).status).toBe(200);
    // "Restart": the old process's clocks are gone and its database handle closes.
    const { clearRealtimeTimers } = await import("../src/services/map-timers");
    clearRealtimeTimers();
    first.db.$client.close();
    const second = createTestApp({ dbPath });
    cleanups.push(second.cleanup);
    await new Promise((r) => setTimeout(r, 1500));
    const m = (await req(second.app, "GET", `/battlemaps/${mid}`)).body.map;
    expect(m.timers[0]).toMatchObject({ expired: true, running: false });
    expect(m.triggerLog.at(-1).name).toBe("Sand runs out");
  });

  it("posts one chat line per handout even when it is shown on the table again", async () => {
    const s = await setup();
    const letter = await s.req("POST", `/campaigns/${s.campaign.id}/handouts`, s.dm.token, { kind: "letter", title: "Ransom note", body: "Bring 50 gold.", everyone: true });
    expect(letter.status).toBe(201);
    const h = letter.body;
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/handouts/${h.id}/table`, s.dm.token, { show: true })).status).toBe(200);
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/handouts/${h.id}/table`, s.dm.token, { show: true })).status).toBe(200);
    const rows = s.db.$client.prepare("SELECT payload_json FROM event_log WHERE kind = 'handout'").all() as { payload_json: string }[];
    const payloads = rows.map((r) => JSON.parse(r.payload_json)).filter((p) => p.handoutId === h.id);
    expect(payloads.length).toBe(3);
    expect(payloads.filter((p) => typeof p.text === "string")).toHaveLength(1);
    expect(payloads.every((p) => p.title === "Ransom note")).toBe(true);
  });
});
