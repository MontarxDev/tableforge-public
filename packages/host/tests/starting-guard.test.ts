import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

const BASE_AB = { str: 15, dex: 14, con: 13, int: 8, wis: 12, cha: 10 };

describe("player starting anti-cheat (2014 SRD)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  async function table() {
    const t = createTestApp();
    cleanups.push(() => cleanupDb(t.db, t.dbPath));
    const dm = await registerUser(t.app, { displayName: "DM" });
    const player = await registerUser(t.app, { displayName: "Pat" });
    const campaign = await createCampaign(t.app, dm.token);
    const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
    await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
    const req = (token: string, path: string, method = "GET", body?: unknown) =>
      t.app.request(path, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { ...t, dm, player, campaign, req };
  }

  it("rejects a player's raw create with illegal L1 gear, gold, stats, or spells", async () => {
    const s = await table();
    const path = `/api/campaigns/${s.campaign.id}/characters`;
    const raw = (extra: Record<string, unknown>) =>
      s.req(s.player.token, path, "POST", {
        name: "Sneaky",
        classSlug: extra.classSlug ?? "fighter",
        raceSlug: "human",
        level: extra.level ?? 1,
        maxHp: extra.maxHp ?? 12,
        ac: extra.ac ?? 16,
        abilities: extra.abilities ?? BASE_AB,
        gold: extra.gold ?? 15,
        inventory: extra.inventory ?? [],
        spells: extra.spells,
      });

    const plus2 = await raw({ inventory: [{ slug: "weapon-2", name: "Weapon, +2", qty: 1 }] });
    expect(plus2.status).toBe(400);
    expect((await plus2.json()).error).toMatch(/rare|magic|starting/i);

    const bag = await raw({ inventory: [{ slug: "bag-of-holding", name: "Bag of Holding", qty: 1 }] });
    expect(bag.status).toBe(400);
    expect((await bag.json()).error).toMatch(/Bag of Holding|uncommon/i);

    const plate = await raw({ inventory: [{ slug: "plate-armor", name: "Plate Armor", qty: 1 }] });
    expect(plate.status).toBe(400);
    expect((await plate.json()).error).toMatch(/1,?500|starting gold/i);

    const gold = await raw({ gold: 5000 });
    expect(gold.status).toBe(400);
    expect((await gold.json()).error).toMatch(/gold/i);

    const stats = await raw({ abilities: { str: 18, dex: 18, con: 18, int: 18, wis: 18, cha: 18 }, maxHp: 99, ac: 22 });
    expect(stats.status).toBe(400);

    const fireball = await raw({ classSlug: "wizard", spells: ["fireball"], abilities: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 } });
    expect(fireball.status).toBe(400);
    expect((await fireball.json()).error).toMatch(/Fireball|3rd|slots/i);
  });

  it("still lets the DM raw-create or grant loot, and the player use the builder", async () => {
    const s = await table();
    const path = `/api/campaigns/${s.campaign.id}/characters`;
    const dmRaw = await s.req(s.dm.token, path, "POST", {
      name: "NPC Boss",
      classSlug: "fighter",
      level: 5,
      maxHp: 44,
      ac: 18,
      abilities: BASE_AB,
      gold: 800,
      inventory: [{ slug: "bag-of-holding", name: "Bag of Holding", qty: 1 }],
    });
    expect(dmRaw.status).toBe(201);

    const built = await s.req(s.player.token, path, "POST", {
      name: "Honest Ann",
      abilityMethod: "standard",
      baseAbilities: BASE_AB,
      classSlug: "fighter",
      speciesSlug: "human",
      raceSlug: "human",
      backgroundSlug: "acolyte",
      skills: ["Athletics", "Perception"],
      classKit: 0,
      backgroundKit: 0,
    });
    expect(built.status).toBe(201);
    const ann = await built.json();
    expect(ann.sheet.inventory.some((i: any) => i.slug === "longsword")).toBe(true);
    expect(ann.sheet.inventory.some((i: any) => i.slug === "shield" && i.equipped)).toBe(true);
    expect(ann.sheet.inventory.some((i: any) => i.slug === "chain-mail" && i.equipped)).toBe(true);

    const deny = await s.req(s.player.token, `/api/characters/${ann.id}/inventory`, "POST", {
      action: "give",
      slug: "bag-of-holding",
      qty: 1,
    });
    expect(deny.status).toBe(403);
    expect((await deny.json()).error).toMatch(/Bag of Holding|uncommon/i);

    const ok = await s.req(s.dm.token, `/api/characters/${ann.id}/inventory`, "POST", {
      action: "give",
      slug: "bag-of-holding",
      qty: 1,
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).inventory.some((i: any) => i.slug === "bag-of-holding")).toBe(true);

    const torch = await s.req(s.player.token, `/api/characters/${ann.id}/inventory`, "POST", {
      action: "give",
      slug: "torch",
      qty: 1,
    });
    expect(torch.status).toBe(200);
  });

  it("returns active:false for a normal campaign tutorial probe", async () => {
    const s = await table();
    const res = await s.req(s.dm.token, `/api/campaigns/${s.campaign.id}/tutorial`);
    expect(res.status).toBe(200);
    expect((await res.json()).active).toBe(false);
  });
});
