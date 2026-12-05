import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("art serving and enemy upload", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("serves packaged art files from art root", async () => {
    const artRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tf-art-"));
    const portraits = path.join(artRoot, "portraits");
    fs.mkdirSync(portraits, { recursive: true });
    fs.writeFileSync(path.join(portraits, "human-fighter.webp"), PNG_1X1);
    const { app, db, dbPath, uploadRoot } = createTestApp();
    // recreate app with artRoot — helpers don't pass artRoot yet; use createApp via monkey
    cleanups.push(() => {
      cleanupDb(db, dbPath);
      try {
        fs.rmSync(uploadRoot, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      fs.rmSync(artRoot, { recursive: true, force: true });
    });

    // Use real createApp with artRoot
    const { createApp } = await import("../src/app.js");
    const { createDb } = await import("../src/db/client.js");
    const dbPath2 = path.join(os.tmpdir(), `tf-art-${Date.now()}.db`);
    const db2 = createDb(dbPath2);
    const upload2 = fs.mkdtempSync(path.join(os.tmpdir(), "tf-up-"));
    const catalogRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../data/catalogs",
    );
    const app2 = createApp({
      db: db2,
      sessionSecret: "test-secret",
      catalogRoot,
      uploadRoot: upload2,
      artRoot,
      ollama: {
        chatCompletion: async () => ({
          choices: [{ message: { role: "assistant", content: "ok" } }],
        }),
      },
    });
    cleanups.push(() => {
      cleanupDb(db2, dbPath2);
      fs.rmSync(upload2, { recursive: true, force: true });
    });

    const res = await app2.request("/api/art/portraits/human-fighter.webp");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/webp");
  });

  it("DM can upload custom enemy art onto a combatant", async () => {
    const { app, db, dbPath, uploadRoot, cleanup } = createTestApp();
    cleanups.push(cleanup);

    const dm = await registerUser(app, { displayName: "DM" });
    const campaign = await createCampaign(app, dm.token);
    const session = await (
      await app.request(`/api/campaigns/${campaign.id}/sessions`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}` },
      })
    ).json();

    const combat = await (
      await app.request(`/api/sessions/${session.id}/combat`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          combatants: [
            { id: "pc1", name: "Hero", initiative: 15, hp: 12, maxHp: 12, isPc: true },
            {
              id: "foe1",
              name: "Goblin",
              initiative: 10,
              hp: 7,
              maxHp: 7,
              isPc: false,
              monsterSlug: "goblin",
              creatureType: "humanoid",
            },
          ],
        }),
      })
    ).json();

    const form = new FormData();
    form.append("file", new File([PNG_1X1], "custom.png", { type: "image/png" }));
    const up = await app.request(`/api/combat/${combat.id}/combatants/foe1/art`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}` },
      body: form,
    });
    expect(up.status).toBe(200);
    const body = await up.json();
    const foe = body.combatants.find((c: any) => c.id === "foe1");
    expect(foe.artUrl).toMatch(/^\/api\/uploads\//);
    expect(foe.displayArtUrl).toBe(foe.artUrl);

    expect((await app.request(foe.artUrl)).status).toBe(401);
    const get = await app.request(foe.artUrl, { headers: { authorization: `Bearer ${dm.token}` } });
    expect(get.status).toBe(200);
  });

  it("character create stores speciesSlug/raceSlug for default portraits", async () => {
    const { app, cleanup } = createTestApp();
    cleanups.push(cleanup);
    const dm = await registerUser(app);
    const campaign = await createCampaign(app, dm.token);
    const ch = await (
      await app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Lyra",
          raceSlug: "elf",
          speciesSlug: "elf",
          classSlug: "wizard",
          level: 1,
          maxHp: 6,
          currentHp: 6,
          ac: 12,
          abilities: { int: 16 },
        }),
      })
    ).json();
    expect(ch.sheet.speciesSlug).toBe("elf");
    expect(ch.sheet.raceSlug).toBe("elf");
    expect(ch.sheet.classSlug).toBe("wizard");

    // Table screen (public view) shows the species×class default portrait.
    const ts = await (
      await app.request(`/api/campaigns/${campaign.id}/table-state`, { headers: { authorization: `Bearer ${dm.token}` } })
    ).json();
    const pc = ts.party.find((p: any) => p.id === ch.id);
    expect(pc.portraitUrl).toBe("/api/art/portraits/elf-wizard.webp");
  });

  it("players cannot upload NPC or enemy art (403)", async () => {
    const { app, cleanup } = createTestApp();
    cleanups.push(cleanup);
    const dm = await registerUser(app, { displayName: "DM" });
    const player = await registerUser(app, { displayName: "Player" });
    const campaign = await createCampaign(app, dm.token);
    const { code } = await (await app.request(`/api/campaigns/${campaign.id}/join-code/current`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}` },
    })).json();
    expect((await app.request(`/api/join`, { method: "POST", headers: { authorization: `Bearer ${player.token}`, "content-type": "application/json" }, body: JSON.stringify({ code }) })).status).toBe(200);

    const session = await (
      await app.request(`/api/campaigns/${campaign.id}/sessions`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}` },
      })
    ).json();
    const combat = await (
      await app.request(`/api/sessions/${session.id}/combat`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          combatants: [{ id: "foe1", name: "Goblin", initiative: 10, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin" }],
        }),
      })
    ).json();

    const form = new FormData();
    form.append("file", new File([PNG_1X1], "custom.png", { type: "image/png" }));
    form.append("campaignId", campaign.id);
    const up = await app.request(`/api/art/upload`, {
      method: "POST",
      headers: { authorization: `Bearer ${player.token}` },
      body: form,
    });
    expect(up.status).toBe(403);

    const noCampaign = new FormData();
    noCampaign.append("file", new File([PNG_1X1], "custom.png", { type: "image/png" }));
    expect((await app.request(`/api/art/upload`, { method: "POST", headers: { authorization: `Bearer ${player.token}` }, body: noCampaign })).status).toBe(403);

    const foe = new FormData();
    foe.append("file", new File([PNG_1X1], "custom.png", { type: "image/png" }));
    const combatUp = await app.request(`/api/combat/${combat.id}/combatants/foe1/art`, {
      method: "POST",
      headers: { authorization: `Bearer ${player.token}` },
      body: foe,
    });
    expect(combatUp.status).toBe(403);
  });
});
