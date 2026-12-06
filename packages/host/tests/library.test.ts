import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DM_ONLY_NPC, PLAYER_MEDIA } from "@tableforge/shared";
import { createDb } from "../src/db/client.js";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function wav(): Buffer {
  const samples = 4000;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE((Math.sin((2 * Math.PI * 440 * i) / 8000) * 8000) | 0, i * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const H = (token: string) => ({ authorization: `Bearer ${token}` });

describe("media library", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  function app() {
    const t = createTestApp();
    cleanups.push(() => {
      try {
        cleanupDb(t.db, t.dbPath);
      } catch {
        try {
          fs.rmSync(t.dbPath, { force: true });
        } catch {
          /* ignore */
        }
      }
      fs.rmSync(t.uploadRoot, { recursive: true, force: true });
      fs.rmSync(`${t.uploadRoot}-backups`, { recursive: true, force: true });
    });
    return t;
  }

  async function hero(t: ReturnType<typeof app>, token: string, campaignId: string, name = "Hero") {
    const res = await t.app.request(`/api/campaigns/${campaignId}/characters`, {
      method: "POST",
      headers: { ...H(token), "content-type": "application/json" },
      body: JSON.stringify({ name, classSlug: "fighter", level: 1, maxHp: 10, currentHp: 10, ac: 14, abilities: {} }),
    });
    expect(res.status).toBe(201);
    return res.json();
  }

  it("stores pictures and sounds, then renames, tags, replaces, and deletes them", async () => {
    const t = app();
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token);
    const form = new FormData();
    form.append("files", new File([PNG], "tavern-backdrop.png", { type: "image/png" }));
    form.append("files", new File([wav()], "tavern-band.wav", { type: "audio/wav" }));
    form.append("files", new File([Buffer.from("hello")], "notes.txt", { type: "text/plain" }));
    const up = await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(dm.token), body: form });
    expect(up.status).toBe(200);
    const body = await up.json();
    expect(body.assets).toHaveLength(2);
    expect(body.assets.find((a: any) => a.kind === "image").use).toBe("scene");
    expect(body.assets.find((a: any) => a.kind === "audio").use).toBe("music");
    expect(body.rejected).toEqual([expect.objectContaining({ name: "notes.txt", error: expect.stringMatching(/PNG, JPG/) })]);

    const image = body.assets.find((a: any) => a.kind === "image");
    const renamed = await t.app.request(`/api/campaigns/${campaign.id}/library/${image.id}`, {
      method: "PATCH",
      headers: { ...H(dm.token), "content-type": "application/json" },
      body: JSON.stringify({ name: "Common room", tags: ["tavern", "upstairs"] }),
    });
    expect(renamed.status).toBe(200);
    const found = await (await t.app.request(`/api/campaigns/${campaign.id}/library?q=upstairs`, { headers: H(dm.token) })).json();
    expect(found.assets.map((a: any) => a.name)).toEqual(["Common room"]);

    const replaced = new FormData();
    replaced.append("file", new File([PNG], "new.png", { type: "image/png" }));
    const rep = await t.app.request(`/api/campaigns/${campaign.id}/library/${image.id}`, { method: "PUT", headers: H(dm.token), body: replaced });
    expect(rep.status).toBe(200);
    expect((await rep.json()).asset.bytes).toBe(PNG.length);

    const file = await t.app.request(image.url, { headers: H(dm.token) });
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toContain("image/png");
    expect(Buffer.from(await file.arrayBuffer()).equals(PNG)).toBe(true);
    expect((await t.app.request(image.url)).status).toBe(401);

    const del = await t.app.request(`/api/campaigns/${campaign.id}/library/${image.id}`, { method: "DELETE", headers: H(dm.token) });
    expect(del.status).toBe(200);
    const left = await (await t.app.request(`/api/campaigns/${campaign.id}/library`, { headers: H(dm.token) })).json();
    expect(left.assets).toHaveLength(1);
    expect(left.assets[0].kind).toBe("audio");
  });

  it("assigns a portrait, an NPC image, scene art, and tavern music", async () => {
    const t = app();
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token);
    const pc = await hero(t, dm.token, campaign.id, "Lira");
    const npc = await (
      await t.app.request(`/api/campaigns/${campaign.id}/codex`, {
        method: "POST",
        headers: { ...H(dm.token), "content-type": "application/json" },
        body: JSON.stringify({ kind: "npc", title: "Maeve" }),
      })
    ).json();
    const form = new FormData();
    form.append("files", new File([PNG], "lira-portrait.png", { type: "image/png" }));
    form.append("files", new File([PNG], "maeve-bust.png", { type: "image/png" }));
    form.append("files", new File([wav()], "tavern-band.wav", { type: "audio/wav" }));
    const saved = await (await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(dm.token), body: form })).json();
    const portrait = saved.assets.find((a: any) => a.name.includes("lira"));
    const foe = saved.assets.find((a: any) => a.name.includes("maeve"));
    const music = saved.assets.find((a: any) => a.kind === "audio");

    const asPortrait = await t.app.request(`/api/campaigns/${campaign.id}/library/${portrait.id}/assign`, {
      method: "POST",
      headers: { ...H(dm.token), "content-type": "application/json" },
      body: JSON.stringify({ targetType: "character", targetId: pc.id, role: "portrait" }),
    });
    expect(asPortrait.status).toBe(200);
    expect((await asPortrait.json()).sheet.portraitUrl).toBe(portrait.url);

    const asNpc = await t.app.request(`/api/campaigns/${campaign.id}/library/${foe.id}/assign`, {
      method: "POST",
      headers: { ...H(dm.token), "content-type": "application/json" },
      body: JSON.stringify({ targetType: "npc", targetId: npc.entry.id, role: "portrait" }),
    });
    expect(asNpc.status).toBe(200);
    const codex = await (await t.app.request(`/api/campaigns/${campaign.id}/codex`, { headers: H(dm.token) })).json();
    const maeve = codex.entries.find((e: any) => e.id === npc.entry.id);
    expect(maeve.npc.portraitSource).toBe("upload");

    const sceneFile = new FormData();
    sceneFile.append("files", new File([PNG], "cellar.png", { type: "image/png" }));
    const sceneAsset = (await (await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(dm.token), body: sceneFile })).json()).assets[0];
    const asScene = await t.app.request(`/api/campaigns/${campaign.id}/library/${sceneAsset.id}/assign`, {
      method: "POST",
      headers: { ...H(dm.token), "content-type": "application/json" },
      body: JSON.stringify({ targetType: "scene", targetId: "current", role: "scene" }),
    });
    expect(asScene.status).toBe(200);
    const scene = await (await t.app.request(`/api/campaigns/${campaign.id}/scene`, { headers: H(dm.token) })).json();
    expect(scene.current.source).toBe("upload");

    const asMood = await t.app.request(`/api/campaigns/${campaign.id}/library/${music.id}/assign`, {
      method: "POST",
      headers: { ...H(dm.token), "content-type": "application/json" },
      body: JSON.stringify({ targetType: "mood", targetId: "tavern", role: "music" }),
    });
    expect(asMood.status).toBe(200);
    const moods = await (await t.app.request(`/api/campaigns/${campaign.id}/library/moods`, { headers: H(dm.token) })).json();
    expect(moods.moods.tavern.music).toBe(music.url);

    const stranger = await registerUser(t.app, { displayName: "Stranger" });
    expect((await t.app.request(music.url, { headers: H(stranger.token) })).status).toBe(403);
  });

  it("lets a player upload their portrait and refuses NPC images and music", async () => {
    const t = app();
    const dm = await registerUser(t.app, { displayName: "DM" });
    const player = await registerUser(t.app, { displayName: "Player" });
    const campaign = await createCampaign(t.app, dm.token);
    const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token), body: "{}" })).json();
    expect((await t.app.request(`/api/join`, { method: "POST", headers: { ...H(player.token), "content-type": "application/json" }, body: JSON.stringify({ code }) })).status).toBe(200);
    const pc = await hero(t, player.token, campaign.id, "Ann");

    const ok = new FormData();
    ok.append("files", new File([PNG], "ann.png", { type: "image/png" }));
    const up = await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(player.token), body: ok });
    expect(up.status).toBe(200);
    const asset = (await up.json()).assets[0];
    expect(asset.use).toBe("portrait");
    const assigned = await t.app.request(`/api/campaigns/${campaign.id}/library/${asset.id}/assign`, {
      method: "POST",
      headers: { ...H(player.token), "content-type": "application/json" },
      body: JSON.stringify({ targetType: "character", targetId: pc.id, role: "portrait" }),
    });
    expect(assigned.status).toBe(200);

    const token = new FormData();
    token.append("files", new File([PNG], "goblin.png", { type: "image/png" }));
    token.append("use", "token");
    const denied = await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(player.token), body: token });
    expect(denied.status).toBe(400);
    expect((await denied.json()).rejected[0].error).toBe(DM_ONLY_NPC);

    const sound = new FormData();
    sound.append("files", new File([wav()], "band.wav", { type: "audio/wav" }));
    const noSound = await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(player.token), body: sound });
    expect((await noSound.json()).rejected[0].error).toBe(PLAYER_MEDIA);

    const npcTry = await t.app.request(`/api/campaigns/${campaign.id}/library/${asset.id}/assign`, {
      method: "POST",
      headers: { ...H(player.token), "content-type": "application/json" },
      body: JSON.stringify({ targetType: "npc", targetId: "someone", role: "portrait" }),
    });
    expect(npcTry.status).toBe(403);
    expect((await npcTry.json()).error).toBe(DM_ONLY_NPC);
  });

  it("keeps files after the database is closed and opened again", async () => {
    const t = app();
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token);
    const form = new FormData();
    form.append("files", new File([wav()], "boss.wav", { type: "audio/wav" }));
    const up = await (await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(dm.token), body: form })).json();
    expect(up.assets[0].url).toMatch(/^\/api\/library-file\//);
    t.db.$client.close();
    const db2 = createDb(t.dbPath);
    const row = db2.$client.prepare(`SELECT display_name, stored_name FROM media_assets WHERE campaign_id = ?`).get(campaign.id) as { display_name: string; stored_name: string };
    expect(row.display_name).toBe("boss.wav");
    expect(fs.existsSync(path.join(t.uploadRoot, "library", campaign.id, row.stored_name))).toBe(true);
    db2.$client.close();
  });

  it("rejects an oversized picture with a clear message", async () => {
    const t = app();
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token);
    const big = Buffer.alloc(12 * 1024 * 1024 + 8);
    PNG.copy(big);
    const form = new FormData();
    form.append("files", new File([big], "mural.png", { type: "image/png" }));
    const up = await t.app.request(`/api/campaigns/${campaign.id}/library`, { method: "POST", headers: H(dm.token), body: form });
    expect(up.status).toBe(400);
    expect((await up.json()).rejected[0].error).toMatch(/too big/i);
    const dir = path.join(t.uploadRoot, "library");
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
  });
});
