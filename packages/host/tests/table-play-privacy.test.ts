import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { eventForViewer } from "@tableforge/shared";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

describe("table play secrets stay off the player payload", () => {
  it("secret rolls, DM ink, DM pins, secret conditions, locked doors, and table results", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const player = await registerUser(t.app, { displayName: "Pat" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
    const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
    await t.app.request("/api/join", { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
    const character = await (
      await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: H(player.token),
        body: JSON.stringify({ name: "Mira", speciesSlug: "elf", classSlug: "wizard", level: 3, maxHp: 17, currentHp: 17, ac: 12, skills: ["Perception"] }),
      })
    ).json();
    const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
    const req = async (method: string, p: string, token: string, body?: any) => {
      const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      return { status: r.status, body: json, text };
    };

    expect((await req("POST", `/characters/${character.id}/conditions`, dm.token, { action: "add", slug: "invisible", secret: true, sessionId: session.id })).status).toBe(200);
    expect((await req("POST", `/characters/${character.id}/conditions`, dm.token, { action: "add", slug: "poisoned", sessionId: session.id })).status).toBe(200);

    const map = await req("POST", `/campaigns/${campaign.id}/battlemaps`, dm.token, { mode: "blank", cols: 10, rows: 8, name: "Hall" });
    expect(map.status).toBe(201);
    const mid = map.body.map.id;
    await req("POST", `/battlemaps/${mid}/paint`, dm.token, { terrain: "+", cells: [{ x: 4, y: 3 }] });

    const ink = await req("POST", `/campaigns/${campaign.id}/marks`, dm.token, {
      kind: "text",
      layer: "dm",
      points: [{ x: 1, y: 1 }],
      text: "SENTINEL-INK",
    });
    expect(ink.status).toBe(201);
    const shared = await req("POST", `/campaigns/${campaign.id}/marks`, dm.token, {
      kind: "text",
      layer: "table",
      points: [{ x: 2, y: 1 }],
      text: "Stairs",
    });
    expect(shared.status).toBe(201);
    expect((await req("POST", `/campaigns/${campaign.id}/pins`, dm.token, { x: 3, y: 1, title: "SENTINEL-PIN", audience: "dm", refKind: "journal", refId: "j1" })).status).toBe(201);
    expect((await req("POST", `/campaigns/${campaign.id}/pins`, dm.token, { x: 3, y: 2, title: "Oak note", audience: "table", refKind: "handout", refId: "h1" })).status).toBe(201);

    await req("POST", `/sessions/${session.id}/combat`, dm.token, {
      combatants: [{ id: character.id, name: "Mira", initiative: 12, hp: 17, maxHp: 17, isPc: true, conditions: ["poisoned", "invisible"] }],
    });

    const pub = await req("GET", `/campaigns/${campaign.id}/battlemap?public=1`, dm.token);
    const pubText = JSON.stringify(pub.body);
    expect(pubText).not.toContain("SENTINEL-INK");
    expect(pubText).not.toContain("SENTINEL-PIN");
    expect(pubText).toContain("Stairs");
    expect(pubText).toContain("Oak note");
    const pc = pub.body.map.tokens.find((tok: any) => tok.name === "Mira");
    expect(pc?.conditions ?? []).not.toContain("invisible");
    expect(pc?.conditions ?? []).toContain("poisoned");
    expect(pubText).not.toContain("doorLocks");

    expect((await req("POST", `/campaigns/${campaign.id}/doors`, dm.token, { x: 4, y: 3, action: "lock" })).status).toBe(200);
    const locked = await req("POST", `/campaigns/${campaign.id}/doors`, player.token, { x: 4, y: 3, action: "toggle" });
    expect(locked.status).toBe(403);
    const still = await req("GET", `/campaigns/${campaign.id}/battlemap?public=1`, player.token);
    expect(still.body.map.tiles[3][4]).toBe("+");
    expect(JSON.stringify(still.body)).not.toContain("doorLocks");

    const secret = await req("POST", `/sessions/${session.id}/roll`, player.token, { kind: "skill", skill: "Perception", characterId: character.id, audience: "dm" });
    expect(secret.status).toBe(201);
    expect(secret.text).not.toMatch(/"total"/);
    expect(JSON.stringify(secret.body)).not.toMatch(/\d{1,2}/);
    const events = await req("GET", `/sessions/${session.id}/events`, player.token);
    expect(JSON.stringify(events.body)).not.toContain("dm_secret_roll");

    const self = await req("POST", `/sessions/${session.id}/roll`, player.token, { kind: "skill", skill: "Perception", characterId: character.id, audience: "self" });
    expect(self.body.roll.total).toBeTypeOf("number");
    const other = await registerUser(t.app, { displayName: "Sam" });
    await t.app.request("/api/join", { method: "POST", headers: H(other.token), body: JSON.stringify({ code }) });
    const otherEvents = await req("GET", `/sessions/${session.id}/events`, other.token);
    expect(JSON.stringify(otherEvents.body)).not.toContain("Perception");

    expect(eventForViewer({ kind: "dm_secret_roll", payload: { audience: "dm", userId: "p", total: 19, text: "SENTINEL-ROLL" } }, { userId: "p", isDm: false })).toBeNull();
    expect(eventForViewer({ kind: "dm_secret_roll", payload: { audience: "self", userId: "p", total: 14 } }, { userId: "p", isDm: false })).not.toBeNull();
    expect(eventForViewer({ kind: "dm_secret_roll", payload: { audience: "self", userId: "p", total: 14 } }, { userId: "q", isDm: false })).toBeNull();

    const table = await req("POST", `/campaigns/${campaign.id}/tables`, dm.token, { name: "Loot", rows: [{ label: "SENTINEL-LOOT", weight: 1 }] });
    expect(table.status).toBe(201);
    const rolled = await req("POST", `/campaigns/${campaign.id}/tables/${table.body.table.id}/roll`, dm.token);
    expect(rolled.body.label).toBe("SENTINEL-LOOT");
    expect((await req("GET", `/campaigns/${campaign.id}/tables`, player.token)).status).toBe(403);
    const tv = await req("GET", `/campaigns/${campaign.id}/table-display`, dm.token);
    expect(JSON.stringify(tv.body)).not.toContain("SENTINEL");
    const playerEvents = await req("GET", `/sessions/${session.id}/events`, player.token);
    expect(JSON.stringify(playerEvents.body)).not.toContain("SENTINEL-LOOT");

    const deck = await req("POST", `/campaigns/${campaign.id}/decks`, dm.token, { name: "Swords", cards: ["SENTINEL-CARD", "Lantern"] });
    expect(deck.status).toBe(201);
    const dealt = await req("POST", `/campaigns/${campaign.id}/decks/${deck.body.deck.id}/deal`, dm.token, { userId: player.user.id, n: 1 });
    expect(dealt.status).toBe(200);
    const seen = await req("GET", `/campaigns/${campaign.id}/decks`, player.token);
    const seenText = JSON.stringify(seen.body);
    const handTexts = JSON.stringify(seen.body.decks[0].hand);
    const tableTexts = JSON.stringify(seen.body.decks[0].table);
    expect(handTexts.includes("SENTINEL-CARD") || handTexts.includes("Lantern")).toBe(true);
    expect(tableTexts).not.toContain("SENTINEL-CARD");
    expect(seenText).not.toContain("holder");
    const display = await req("GET", `/campaigns/${campaign.id}/table-display`, player.token);
    expect(JSON.stringify(display.body.tableCards)).not.toContain("SENTINEL-CARD");
  });
});
