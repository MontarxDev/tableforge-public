import sharp from "sharp";
import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { messageForViewer } from "../src/services/realtime";
import { appendEvent } from "../src/services/event-log";
import { revealedMaskSvg } from "../src/services/map-image";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";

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
      body: JSON.stringify({ name: "Mira", speciesSlug: "elf", classSlug: "wizard", level: 5, maxHp: 27, currentHp: 27, ac: 12 }),
    })
  ).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: r.status, body: json };
  };
  return { ...t, dm, player, outsider, campaign, character, session, req };
}

async function startFight(s: Awaited<ReturnType<typeof setup>>) {
  return s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
    combatants: [
      { id: s.character.id, name: "Mira", initiative: 15, hp: 27, maxHp: 27, isPc: true },
      { id: "g1", name: "Goblin", initiative: 12, hp: 3, maxHp: 7, isPc: false, monsterSlug: "goblin" },
    ],
  });
}

describe("privacy: combat HP", () => {
  it("/table-state shows foes as healthy / bloodied / down to players; the DM sees exact HP", async () => {
    const s = await setup();
    expect((await startFight(s)).status).toBe(201);
    const asPlayer = (await s.req("GET", `/campaigns/${s.campaign.id}/table-state`, s.player.token)).body;
    const gob = asPlayer.combat.combatants.find((c: any) => c.name === "Goblin");
    expect(gob.hp).toBeUndefined();
    expect(gob.maxHp).toBeUndefined();
    expect(gob.hpState).toBe("bloodied");
    expect(JSON.stringify(asPlayer)).not.toMatch(/"hp":3\b/);
    const pc = asPlayer.combat.combatants.find((c: any) => c.isPc);
    expect(pc.hp).toBe(27);
    const asDm = (await s.req("GET", `/campaigns/${s.campaign.id}/table-state`, s.dm.token)).body;
    expect(asDm.combat.combatants.find((c: any) => c.name === "Goblin").hp).toBe(3);
    // The shared table screen asks for the public view even on the DM's login.
    const tv = (await s.req("GET", `/campaigns/${s.campaign.id}/table-state?public=1`, s.dm.token)).body;
    expect(tv.combat.combatants.find((c: any) => c.name === "Goblin").hp).toBeUndefined();
  });

  it("combat routes: players read a redacted state and cannot change it; outsiders get nothing", async () => {
    const s = await setup();
    const st = (await startFight(s)).body;
    const read = await s.req("GET", `/combat/${st.id}`, s.player.token);
    expect(read.status).toBe(200);
    expect(read.body.combatants.find((c: any) => c.name === "Goblin").hp).toBeUndefined();
    expect((await s.req("GET", `/combat/${st.id}`, s.dm.token)).body.combatants.find((c: any) => c.name === "Goblin").hp).toBe(3);
    expect((await s.req("GET", `/combat/${st.id}`, s.outsider.token)).status).toBe(403);
    expect((await s.req("POST", `/combat/${st.id}/hp`, s.player.token, { combatantId: "g1", hp: 0 })).status).toBe(403);
    expect((await s.req("POST", `/combat/${st.id}/next`, s.player.token)).status).toBe(403);
    expect((await s.req("POST", `/combat/${st.id}/combatants`, s.outsider.token, { name: "X", hp: 1 })).status).toBe(403);
    expect((await s.req("POST", `/sessions/${s.session.id}/combat`, s.player.token, { combatants: [] })).status).toBe(403);
    expect((await s.req("POST", `/combat/${st.id}/hp`, s.dm.token, { combatantId: "g1", hp: 2 })).status).toBe(200);
  });

  it("SSE fan-out: combat is redacted per viewer; secret tool results and dm_* events are filtered", () => {
    const state = { id: "c", sessionId: "s", round: 1, turnIndex: 0, status: "active", combatants: [{ id: "g", name: "Ogre", initiative: 3, hp: 10, maxHp: 59, isPc: false, conditions: [] }] };
    const player = { userId: "p", isDm: false };
    const dm = { userId: "d", isDm: true };
    const c = messageForViewer({ type: "combat", state }, player) as any;
    expect(c.state.combatants[0].hp).toBeUndefined();
    expect(c.state.combatants[0].hpState).toBe("bloodied");
    expect((messageForViewer({ type: "combat", state }, dm) as any).state.combatants[0].hp).toBe(10);
    const ev = (kind: string, payload: any) => ({ type: "event" as const, event: { id: "e", sessionId: "s", seq: 1, kind, payload, createdAt: "" } });
    const stat = messageForViewer(ev("tool_result", { name: "lookup_monster", args: { name: "Lich" }, result: { ok: true, hp: 315, ac: 20 } }), player) as any;
    expect(stat.event.payload).toEqual({ name: "lookup_monster", args: {}, result: { ok: true, redacted: true } });
    const hidden = messageForViewer(ev("tool_result", { name: "place_tokens", args: { tokens: [{ name: "Assassin", hidden: true, x: 3, y: 4 }] }, result: { ok: true } }), player) as any;
    expect(JSON.stringify(hidden)).not.toContain("Assassin");
    // Codex tools carry DM-only notes in their args.
    const npc = messageForViewer(ev("tool_result", { name: "introduce_npc", args: { name: "Vale", secret: "is the cult leader" }, result: { ok: true } }), player) as any;
    expect(JSON.stringify(npc)).not.toContain("cult leader");
    expect((messageForViewer(ev("tool_result", { name: "roll_dice", args: { expr: "1d20" }, result: { ok: true, total: 12 } }), player) as any).event.payload.result.total).toBe(12);
    expect(messageForViewer(ev("dm_secret_gold", { amount: 5 }), player)).toBeNull();
    expect(messageForViewer(ev("dm_whisper", { toUserId: "p", text: "psst" }), player)).not.toBeNull();
    expect(messageForViewer(ev("dm_whisper", { toUserId: "q", text: "psst" }), player)).toBeNull();
    expect((messageForViewer(ev("tool_result", { name: "lookup_monster", args: {}, result: { hp: 1 } }), dm) as any).event.payload.result.hp).toBe(1);
  });
});

describe("privacy: event log and DM-only endpoints", () => {
  it("session events and the session bundle hide DM secrets from players", async () => {
    const s = await setup();
    appendEvent(s.db, s.session.id, "tool_result", { name: "start_encounter", args: { monsters: [{ monster: "lich" }] }, result: { ok: true, combat: { combatants: [{ name: "Lich", hp: 315 }] } } });
    appendEvent(s.db, s.session.id, "dm_secret_inventory", { item: "Cursed ring" });
    appendEvent(s.db, s.session.id, "assistant_message", { text: "A cold wind." });
    for (const p of [`/sessions/${s.session.id}/events`, `/sessions/${s.session.id}`]) {
      const asPlayer = await s.req("GET", p, s.player.token);
      expect(asPlayer.status).toBe(200);
      const text = JSON.stringify(asPlayer.body.events);
      expect(text).not.toContain(`"hp":315`);
      expect(text).not.toContain("Cursed ring");
      expect(text).toContain("A cold wind.");
      const asDm = JSON.stringify((await s.req("GET", p, s.dm.token)).body.events);
      expect(asDm).toContain(`"hp":315`);
      expect(asDm).toContain("Cursed ring");
      expect((await s.req("GET", p, s.outsider.token)).status).toBe(403);
    }
  });

  it("prep secrets, memory, exports, roll overrides and legacy maps are DM-only", async () => {
    const s = await setup();
    const id = s.campaign.id;
    expect((await s.req("PUT", `/campaigns/${id}/secrets`, s.dm.token, { secrets: "The mayor is the cult leader" })).status).toBe(200);
    for (const [m, p, body] of [
      ["GET", `/campaigns/${id}/secrets`],
      ["PUT", `/campaigns/${id}/secrets`, { secrets: "x" }],
      ["GET", `/campaigns/${id}/scenes`],
      ["GET", `/campaigns/${id}/memory`],
      ["POST", `/campaigns/${id}/memory/retrieve`, { query: "mayor" }],
      ["GET", `/campaigns/${id}/export`],
      ["POST", `/campaigns/${id}/roll-overrides`, { expr: "1d20", forcedTotal: 20, reason: "x" }],
      ["GET", `/campaigns/${id}/maps`],
      ["POST", `/sessions/${s.session.id}/veto-last`, { previousText: "a", replacement: "b" }],
    ] as [string, string, any?][]) {
      const r1 = await s.req(m, p, s.player.token, body);
      expect([m, p, r1.status]).toEqual([m, p, 403]);
      expect((await s.req(m, p, s.outsider.token, body)).status).toBe(403);
    }
    const secrets = await s.req("GET", `/campaigns/${id}/secrets`, s.dm.token);
    expect(secrets.body.secrets).toContain("mayor");
    expect((await s.req("GET", `/campaigns/${id}/export`, s.dm.token)).status).toBe(200);
  });

  it("character sheets and campaign data are members-only", async () => {
    const s = await setup();
    expect((await s.req("GET", `/characters/${s.character.id}`, s.outsider.token)).status).toBe(403);
    expect((await s.req("GET", `/characters/${s.character.id}`, s.player.token)).status).toBe(200);
    expect((await s.req("GET", `/campaigns/${s.campaign.id}`, s.outsider.token)).status).toBe(403);
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/characters`, s.outsider.token)).status).toBe(403);
  });
});

describe("privacy: image maps under fog", () => {
  it("players get a server-side fog-masked render; the raw upload is unreachable", async () => {
    const s = await setup();
    // 200x100 px solid red picture, 10 px squares → 20x10 grid.
    const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 220, g: 20, b: 20 } } }).png().toBuffer();
    const up = await s.app.request(`/api/campaigns/${s.campaign.id}/battlemaps/upload`, { method: "POST", headers: { authorization: `Bearer ${s.dm.token}`, "content-type": "image/png" }, body: png });
    expect(up.status).toBe(201);
    const { url, previewUrl } = await up.json();
    expect(url).toMatch(/^\/api\/uploads\/private\//);
    // Not served by the public uploads route.
    expect((await s.app.request(url)).status).toBe(404);
    expect((await s.app.request(previewUrl)).status).toBe(200);
    const made = await s.req("POST", `/campaigns/${s.campaign.id}/battlemaps`, s.dm.token, { mode: "image", url, cellPx: 10, imageWidth: 200, imageHeight: 100, fog: true, placeParty: false });
    expect(made.status).toBe(201);
    const mid = made.body.map.id;
    await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { fog: { enabled: true, mode: "dm" } });
    await s.req("POST", `/battlemaps/${mid}/fog`, s.dm.token, { action: "hide-all" });
    await s.req("POST", `/battlemaps/${mid}/fog`, s.dm.token, { action: "reveal", rect: { x0: 0, y0: 0, x1: 2, y1: 2 } });

    const dmView = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body.map;
    const plView = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token)).body.map;
    expect(dmView.image.url).toMatch(/^\/api\/map-img\/.*v=raw/);
    expect(plView.image.url).toMatch(/^\/api\/map-img\/.*v=fog-[0-9a-f]{16}/);
    expect(plView.image.url).not.toContain("v=raw");
    expect(JSON.stringify(plView)).not.toMatch(/uploads%2Fprivate%2F[^"]*v=raw/);

    // Tampering with the variant breaks the signature.
    expect((await s.app.request(plView.image.url.replace(/v=fog-[0-9a-f]+/, "v=raw"))).status).toBe(404);

    const res = await s.app.request(plView.image.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    const { data, info } = await sharp(Buffer.from(await res.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4));
    expect(px(15, 15)[3]).toBeGreaterThan(240); // revealed square: visible
    expect(px(15, 15)[0]).toBeGreaterThan(150);
    expect(px(150, 70)).toEqual([0, 0, 0, 0]); // unexplored: cut out, no colour data
    expect(px(45, 5)).toEqual([0, 0, 0, 0]);

    // Revealing more changes the URL (old renders never show new areas).
    await s.req("POST", `/battlemaps/${mid}/fog`, s.dm.token, { action: "reveal", rect: { x0: 10, y0: 5, x1: 19, y1: 9 } });
    const pl2 = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token)).body.map;
    expect(pl2.image.url).not.toBe(plView.image.url);
    const res2 = await s.app.request(pl2.image.url);
    const d2 = await sharp(Buffer.from(await res2.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(d2.data[(70 * d2.info.width + 150) * 4 + 3]).toBeGreaterThan(240);
    // The DM's raw picture.
    expect((await s.app.request(dmView.image.url)).status).toBe(200);
    // With fog off, players get the whole picture.
    await s.req("PATCH", `/battlemaps/${mid}`, s.dm.token, { fog: { enabled: false } });
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token)).body.map.image.url).toContain("v=raw");
  });

  it("mask SVG covers exactly the explored squares (run-length per row)", () => {
    const svg = revealedMaskSvg({ cols: 4, rows: 2, image: { url: "", cellPx: 10, offsetX: 5, offsetY: 0 }, fog: { enabled: true, mode: "dm", revealed: ["0110", "1111"] } }, 45, 20);
    expect(svg.match(/<rect /g)).toHaveLength(2);
    expect(svg).toContain('x="15.00" y="0.00" width="20.50"');
    expect(svg).toContain('x="5.00" y="10.00" width="40.50"');
  });
});

describe("privacy: DM prep", () => {
  it("players never receive the outline / bible / secrets; the DM does", async () => {
    const s = await setup();
    const asDm = (await s.req("GET", `/campaigns/${s.campaign.id}`, s.dm.token)).body;
    expect(asDm.dmDocs).toBeTruthy();
    const asPlayer = (await s.req("GET", `/campaigns/${s.campaign.id}`, s.player.token)).body;
    expect(asPlayer.name).toBe(s.campaign.name);
    expect(asPlayer.dmDocs).toBeUndefined();
    const list = (await s.req("GET", `/campaigns`, s.player.token)).body.campaigns;
    expect(list.every((c: any) => c.dmDocs === undefined)).toBe(true);
  });
});
