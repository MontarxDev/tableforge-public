import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { subscribe, type RealtimeMessage } from "../src/services/realtime";
import { executeTool, toolsForDmMode } from "../src/ai/tools";
import type { ImageGenClient } from "../src/services/image-gen";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function fakeImageGen(): ImageGenClient & { prompts: string[] } {
  const prompts: string[] = [];
  return { model: "fake-imagine", prompts, generate: async (p) => (prompts.push(p), PNG) };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function setup(imageGen: ImageGenClient | null = null) {
  const t = createTestApp({ imageGen });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const character = await (
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: H(player.token),
      body: JSON.stringify({ name: "Mira", speciesSlug: "elf", classSlug: "wizard", level: 3, maxHp: 17, currentHp: 17, ac: 12, abilities: { con: 14, int: 16 } }),
    })
  ).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const messages: RealtimeMessage[] = [];
  cleanups.push(subscribe(campaign.id, (m) => messages.push(m)));
  return { ...t, dm, player, campaign, character, session, messages, scenes: (t.app as any).scenes };
}

describe("living scene art", () => {
  it("offline: picks a curated backdrop by keyword, players read, only the DM sets", async () => {
    const s = await setup(null);
    const denied = await s.app.request(`/api/campaigns/${s.campaign.id}/scene`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ title: "Inn" }) });
    expect(denied.status).toBe(403);
    const res = await s.app.request(`/api/campaigns/${s.campaign.id}/scene`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ title: "The Rusty Flagon", description: "A smoky tavern with a roaring hearth", sessionId: s.session.id }),
    });
    expect(res.status).toBe(201);
    const out = await res.json();
    expect(out.pending).toBe(false);
    expect(out.reason).toBe("offline");
    expect(out.scene.url).toBe("/api/art/scenes/tavern.webp");
    const state = await (await s.app.request(`/api/campaigns/${s.campaign.id}/scene`, { headers: H(s.player.token) })).json();
    expect(state.current.title).toBe("The Rusty Flagon");
    expect(state.imageGen).toBe(false);
    expect(state.presets).toHaveLength(20);
    expect(s.messages.some((m) => m.type === "scene" && m.scene?.title === "The Rusty Flagon")).toBe(true);
  });

  it("cloud: paints in the background, reuses art when returning, respects the session budget", async () => {
    const gen = fakeImageGen();
    const s = await setup(gen);
    const post = (body: any) => s.app.request(`/api/campaigns/${s.campaign.id}/scene`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ sessionId: s.session.id, ...body }) });
    const first = await (await post({ title: "Sunken Crypt", description: "Flooded tomb lit by green ghostlight", mood: "eerie" })).json();
    expect(first.pending).toBe(true);
    expect(first.scene.url).toBe("/api/art/scenes/crypt.webp"); // placeholder while painting
    await s.scenes.flush();
    expect(gen.prompts[0]).toMatch(/no real people/i);
    expect(gen.prompts[0]).toMatch(/Sunken Crypt/);
    const state = await (await s.app.request(`/api/campaigns/${s.campaign.id}/scene?sessionId=${s.session.id}`, { headers: H(s.player.token) })).json();
    expect(state.current.source).toBe("generated");
    expect(state.current.url).toMatch(new RegExp(`^/api/scenes/${s.campaign.id}/`));
    expect(state.budget.used).toBe(1);
    expect((await s.app.request(state.current.url)).status).toBe(401);
    const img = await s.app.request(state.current.url, { headers: H(s.player.token) });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toMatch(/^image\//);

    // Elsewhere, then back to the crypt: reused, no new generation.
    await post({ title: "Market", description: "busy bazaar" });
    await s.scenes.flush();
    const back = await (await post({ title: "Sunken Crypt", description: "Flooded tomb again" })).json();
    expect(back.reused).toBe(true);
    expect(back.scene.url).toBe(state.current.url);
    expect(gen.prompts).toHaveLength(2);

    // Budget: cap at 2 → a third new place falls back to a backdrop.
    await s.app.request(`/api/campaigns/${s.campaign.id}/scene/settings`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ maxImagesPerSession: 2 }) });
    const capped = await (await post({ title: "Frozen Pass", description: "snowy mountain pass" })).json();
    expect(capped.pending).toBe(false);
    expect(capped.reason).toBe("budget");
    expect(capped.scene.url).toBe("/api/art/scenes/mountain-pass.webp");
  });

  it("DM upload overrides generated art for that place", async () => {
    const gen = fakeImageGen();
    const s = await setup(gen);
    await s.app.request(`/api/campaigns/${s.campaign.id}/scene`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ title: "Wizard Tower", description: "arcane study" }) });
    await s.scenes.flush();
    const fd = new FormData();
    fd.append("file", new File([PNG], "tower.png", { type: "image/png" }));
    const up = await s.app.request(`/api/campaigns/${s.campaign.id}/scene/upload`, { method: "POST", headers: { authorization: `Bearer ${s.dm.token}` }, body: fd });
    expect(up.status).toBe(201);
    const { scene } = await up.json();
    expect(scene.source).toBe("upload");
    // Regenerate paints a new image but the upload stays current.
    const regen = await s.app.request(`/api/campaigns/${s.campaign.id}/scene/regenerate`, { method: "POST", headers: H(s.dm.token), body: "{}" });
    expect(regen.status).toBe(200);
    await s.scenes.flush();
    const again = await (await s.app.request(`/api/campaigns/${s.campaign.id}/scene`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ title: "Wizard Tower", description: "the study again" }) })).json();
    expect(again.reused).toBe(true);
    expect(again.scene.source).toBe("upload");
  });

  it("set_scene DM tool is offered and sets the scene", async () => {
    const s = await setup(null);
    expect(toolsForDmMode("ai_alone").map((t) => t.function.name)).toContain("set_scene");
    const r = await executeTool(
      "set_scene",
      { title: "Moonlit Glade", description: "a fey glade with glowing flowers", mood: "whimsical" },
      { rng: Math.random, characterId: null, userId: s.dm.user?.id ?? "u", campaignId: s.campaign.id, sessionId: s.session.id, scenes: s.scenes },
    );
    expect(r.ok).toBe(true);
    expect(s.scenes.getState(s.campaign.id).current.url).toBe("/api/art/scenes/feywild-glade.webp");
    const off = await executeTool("set_scene", { title: "x", description: "y" }, { rng: Math.random, characterId: null, userId: "u", campaignId: s.campaign.id, sessionId: s.session.id });
    expect(off.ok).toBe(false);
  });
});

describe("cinematic moments", () => {
  const moments = (msgs: RealtimeMessage[]) => msgs.filter((m): m is Extract<RealtimeMessage, { type: "moment" }> => m.type === "moment").map((m) => m.moment);

  it("boss reveal and killing blow from combat, using monster art", async () => {
    const s = await setup(null);
    const start = await (
      await s.app.request(`/api/sessions/${s.session.id}/combat`, {
        method: "POST",
        headers: H(s.dm.token),
        body: JSON.stringify({
          combatants: [
            { id: "pc", name: "Mira", initiative: 15, hp: 17, maxHp: 17, isPc: true },
            { id: "g1", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin" },
          ],
        }),
      })
    ).json();
    expect(moments(s.messages)).toHaveLength(0);
    await s.app.request(`/api/combat/${start.id}/combatants`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ id: "boss", name: "Goblin Boss", initiative: 10, hp: 21, maxHp: 21, monsterSlug: "goblin-boss", isBoss: true }),
    });
    const reveal = moments(s.messages).find((m) => m.kind === "boss-reveal");
    expect(reveal?.line).toMatch(/Goblin Boss/);
    expect(reveal?.artUrl).toMatch(/^\/api\/art\/monsters\//);
    await s.app.request(`/api/combat/${start.id}/hp`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ combatantId: "g1", hp: 0 }) });
    const kill = moments(s.messages).find((m) => m.kind === "killing-blow");
    expect(kill?.line).toBe("Goblin is slain.");
    expect(kill?.artUrl).toBe("/api/art/monsters/goblin.webp");
  });

  it("hero falls at 0 HP, level-up and rare loot target the player's character", async () => {
    const s = await setup(null);
    await s.app.request(`/api/characters/${s.character.id}/hp-adjust`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ amount: 40, kind: "damage", sessionId: s.session.id }) });
    const down = moments(s.messages).find((m) => m.kind === "pc-down");
    expect(down?.characterId).toBe(s.character.id);
    expect(down?.insetUrl).toBe("/api/art/portraits/elf-wizard.webp");

    expect((await s.app.request(`/api/characters/${s.character.id}/level-up`, { method: "POST", headers: H(s.player.token), body: "{}" })).status).toBe(403);
    const lv = await s.app.request(`/api/characters/${s.character.id}/level-up`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ sessionId: s.session.id }) });
    expect(lv.status).toBe(200);
    const { sheet, gain } = await lv.json();
    expect(sheet.level).toBe(4);
    expect(gain).toBeGreaterThan(0);
    expect(moments(s.messages).find((m) => m.kind === "level-up")?.line).toMatch(/level 4/);

    // Secret DM gift: no card. Public gift of a rare item: card.
    await s.app.request(`/api/characters/${s.character.id}/inventory`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ action: "give", slug: "amulet-of-health", secret: true }) });
    expect(moments(s.messages).some((m) => m.kind === "rare-loot")).toBe(false);
    await s.app.request(`/api/characters/${s.character.id}/inventory`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ action: "give", slug: "armor-of-resistance" }) });
    const loot = moments(s.messages).find((m) => m.kind === "rare-loot");
    expect(loot?.characterId).toBe(s.character.id);
    // Common gear: no card.
    const before = moments(s.messages).length;
    await s.app.request(`/api/characters/${s.character.id}/inventory`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ action: "give", slug: "torch" }) });
    expect(moments(s.messages).length).toBe(before);
  });

  it("natural 20 / natural 1 on a player roll", async () => {
    const s = await setup(null);
    let seen = { crit: false, fumble: false };
    for (let i = 0; i < 400 && !(seen.crit && seen.fumble); i++) {
      await s.app.request(`/api/sessions/${s.session.id}/roll`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ kind: "dice", expr: "1d20", label: "Attack", characterId: s.character.id }) });
      const ms = moments(s.messages);
      seen = { crit: ms.some((m) => m.kind === "crit"), fumble: ms.some((m) => m.kind === "fumble") };
    }
    expect(seen.crit && seen.fumble).toBe(true);
    const crit = moments(s.messages).find((m) => m.kind === "crit")!;
    expect(crit.title).toBe("Critical Hit!");
    expect(crit.characterId).toBe(s.character.id);
  });
});
