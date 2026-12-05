import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { messageForViewer } from "../src/services/realtime";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function readSse(res: Response, pred: (frames: string[]) => boolean, ms = 3000) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((ok) => setTimeout(() => ok({ done: true, value: undefined }), Math.max(1, deadline - Date.now())))]);
    if (r.value) buf += dec.decode(r.value);
    const frames = buf.split("\n\n").filter(Boolean);
    if (pred(frames)) {
      await reader.cancel().catch(() => {});
      return frames;
    }
    if (r.done) break;
  }
  await reader.cancel().catch(() => {});
  return buf.split("\n\n").filter(Boolean);
}

describe("table screen payload", () => {
  it("the DM's table-display and display stream exclude secret data", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const player = await registerUser(t.app, { displayName: "Pat" });
    const stranger = await registerUser(t.app, { displayName: "Eve" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
    const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
    await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
    const character = await (
      await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: H(player.token),
        body: JSON.stringify({ name: "Mira", speciesSlug: "elf", classSlug: "wizard", level: 5, maxHp: 27, currentHp: 17, ac: 12 }),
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
      return { status: r.status, body: json, text };
    };

    expect((await req("PUT", `/campaigns/${campaign.id}/secrets`, dm.token, { secrets: "SENTINEL-CULT-LEADER" })).status).toBe(200);
    expect((await req("POST", `/characters/${character.id}/gold`, dm.token, { delta: 918273, sessionId: session.id, secret: true })).status).toBe(200);
    expect((await req("POST", `/characters/${character.id}/inventory`, dm.token, { action: "give", slug: "longsword", sessionId: session.id, secret: true })).status).toBe(200);
    expect((await req("POST", `/characters/${character.id}/conditions`, dm.token, { action: "add", slug: "poisoned", sessionId: session.id })).status).toBe(200);
    expect((await req("POST", `/characters/${character.id}/conditions`, dm.token, { action: "add", slug: "invisible", sessionId: session.id, secret: true })).status).toBe(200);
    expect((await req("POST", `/sessions/${session.id}/whisper`, dm.token, { toUserId: player.user.id, text: "SENTINEL-WHISPER" })).status).toBe(201);

    const map = await req("POST", `/campaigns/${campaign.id}/battlemaps`, dm.token, { mode: "blank", cols: 12, rows: 8, name: "Hall" });
    expect(map.status).toBe(201);
    expect((await req("POST", `/battlemaps/${map.body.map.id}/tokens`, dm.token, { name: "SENTINEL-VEILED", hidden: true, kind: "monster", x: 1, y: 1 })).status).toBe(201);

    const night = await req("POST", `/campaigns/${campaign.id}/handouts`, dm.token, {
      kind: "letter",
      title: "Night",
      body: "SENTINEL-NIGHTSHADE",
      characterIds: [character.id],
    });
    expect(night.status).toBe(201);
    const oak = await req("POST", `/campaigns/${campaign.id}/handouts`, dm.token, {
      kind: "letter",
      title: "Oak",
      body: "Meet at the oak.",
      everyone: true,
    });
    expect(oak.status).toBe(201);

    const stream = await t.app.request(`/api/campaigns/${campaign.id}/stream?token=${dm.token}&display=1`);
    expect(stream.status).toBe(200);
    setTimeout(() => {
      void req("POST", `/sessions/${session.id}/combat`, dm.token, {
        combatants: [
          { id: character.id, name: "Mira", initiative: 15, hp: 17, maxHp: 27, isPc: true, conditions: ["poisoned", "invisible"] },
          { id: "g1", name: "Goblin", initiative: 12, hp: 6, maxHp: 13, isPc: false, used: { notes: ["SENTINEL-AMBUSH-NOTE"] }, intent: "SENTINEL-INTENT" },
          { id: "veil", name: "SENTINEL-VEILED", initiative: 20, hp: 2, maxHp: 11, isPc: false },
        ],
      });
      void req("POST", `/sessions/${session.id}/roll`, dm.token, { kind: "dice", expr: "1d20" });
    }, 40);
    const frames = await readSse(stream, (f) => f.some((x) => x.includes("event: combat")));
    const wire = frames.join("\n");
    expect(wire).not.toContain("SENTINEL");
    expect(wire).not.toContain('"hp":6');
    expect(wire).not.toContain('"kind":"roll"');
    expect(wire).toContain("event: combat");

    const tv = await req("GET", `/campaigns/${campaign.id}/table-display`, dm.token);
    expect(tv.status).toBe(200);
    const raw = JSON.stringify(tv.body);
    expect(raw).not.toContain("SENTINEL");
    expect(raw).not.toContain("918273");
    expect(raw).not.toContain("invisible");
    expect(raw).not.toContain('"gold"');
    expect(raw).not.toContain('"inventory"');
    expect(raw).not.toContain('"coins"');
    expect(raw).not.toContain('"hp":6');
    expect(raw).not.toContain('"hp":2');
    expect(raw).not.toContain("longsword");
    expect(tv.body.party[0].name).toBe("Mira");
    expect(tv.body.party[0].hp).toBe(17);
    expect(tv.body.party[0].maxHp).toBe(27);
    expect(tv.body.party[0].conditions).toEqual(["poisoned"]);
    expect(tv.body.combat.combatants.map((c: any) => c.name)).toEqual(expect.arrayContaining(["Mira", "Goblin"]));
    expect(tv.body.combat.combatants.map((c: any) => c.name)).not.toContain("SENTINEL-VEILED");
    const gob = tv.body.combat.combatants.find((c: any) => c.name === "Goblin");
    expect(gob.hp).toBeUndefined();
    expect(gob.maxHp).toBeUndefined();
    expect(gob.hpState).toBe("bloodied");
    expect(gob.intent).toBeUndefined();
    expect(gob.used).toBeUndefined();

    const pubMap = await req("GET", `/campaigns/${campaign.id}/battlemap?public=1`, dm.token);
    expect(JSON.stringify(pubMap.body)).not.toContain("SENTINEL");

    expect((await req("GET", `/campaigns/${campaign.id}/table-display`, stranger.token)).status).toBe(403);
    expect((await req("POST", `/campaigns/${campaign.id}/table-reveal`, player.token, { imageUrl: "/api/art/x.webp", title: "Nope" })).status).toBe(403);
    expect((await req("POST", `/campaigns/${campaign.id}/table-reveal`, dm.token, { imageUrl: "https://evil.example/a.png", title: "Nope" })).status).toBe(400);

    const shown = await req("POST", `/campaigns/${campaign.id}/table-reveal`, dm.token, { handoutId: oak.body.id });
    expect(shown.status).toBe(200);
    const withOak = await req("GET", `/campaigns/${campaign.id}/table-display`, dm.token);
    expect(JSON.stringify(withOak.body)).toContain("Meet at the oak.");
    expect(JSON.stringify(withOak.body)).not.toContain("SENTINEL");

    expect((await req("POST", `/campaigns/${campaign.id}/table-reveal`, dm.token, { clear: true })).status).toBe(200);
    const cleared = await req("GET", `/campaigns/${campaign.id}/table-display`, dm.token);
    expect(cleared.body.reveal).toBeNull();
    expect(JSON.stringify(cleared.body)).not.toContain("Meet at the oak.");

    expect(messageForViewer({ type: "reveal", body: "SENTINEL-WHISPER" } as any, { userId: dm.user.id, isDm: true })).toEqual({ type: "reveal" });
  });
});
