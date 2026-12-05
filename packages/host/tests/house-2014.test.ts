import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, vi } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import { applyHousePack } from "../src/catalog/house";
import { bootCatalogs, resolveCatalogRoot } from "../src/boot";
import { takeRest } from "../src/services/spellbook";
import { getCharacter, saveSheet } from "../src/services/characters";
import { acOf } from "../src/services/simultaneous";
import * as combatSvc from "../src/services/combat";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const S51 = "dnd.srd51.ccby.v1";

describe("house pack on the 2014 catalog", () => {
  it("keeps Death Domain, Ancients, Toll the Dead, Soldier, Charlatan, and Mountain Dwarf out of the SRD files and on the live catalog", () => {
    const plain = new CatalogRegistry();
    const disk = loadCatalogFromDisk(root, S51);
    plain.register(S51, { manifest: disk.manifest, index: disk.index, rules: disk.rules });
    expect(plain.get(S51).index.get("subclass:death-domain")).toBeUndefined();
    expect(plain.get(S51).index.get("spell:toll-the-dead")).toBeUndefined();
    applyHousePack(plain);
    const death = plain.get(S51).index.get("subclass:death-domain")!;
    const oath = plain.get(S51).index.get("subclass:oath-of-the-ancients")!;
    const toll = plain.get(S51).index.get("spell:toll-the-dead")!;
    const soldier = plain.get(S51).index.get("background:soldier")!;
    const charlatan = plain.get(S51).index.get("background:charlatan")!;
    expect(death.data.source).toBe("tableforge-house");
    expect((death.data.features as any[]).map((f) => f.name)).toEqual(expect.arrayContaining(["Reaper", "Channel Divinity: Touch of Death", "Inescapable Destruction"]));
    expect((oath.data.features as any[]).map((f) => f.name)).toEqual(expect.arrayContaining(["Nature's Wrath", "Turn the Faithless", "Aura of Warding"]));
    expect(plain.get(S51).index.get("subclass:oath-of-vengeance")!.data.source).toBe("tableforge-house");
    expect(plain.get(S51).index.get("subclass:oath-of-redemption")!.data.source).toBe("tableforge-house");
    expect(disk.index.get("subclass:oath-of-vengeance")).toBeUndefined();
    expect(disk.index.get("subclass:oath-of-redemption")).toBeUndefined();
    expect(toll.data.houseRule).toBe("toll-the-dead");
    expect(String(toll.textMarkdown)).not.toMatch(/Xanathar/);
    expect(soldier.data.skillProficiencies).toEqual(["Athletics", "Intimidation"]);
    expect(charlatan.data.skillProficiencies).toEqual(["Deception", "Sleight of Hand"]);
    const dwarf = plain.get(S51).index.get("species:dwarf")!;
    const lineages = dwarf.data.lineages as Array<{ slug: string; abilityBonuses?: { ability: string; bonus: number }[] }>;
    expect(lineages.some((l) => l.slug === "hill-dwarf")).toBe(true);
    const mountain = lineages.find((l) => l.slug === "mountain-dwarf")!;
    expect(mountain.abilityBonuses).toEqual([{ ability: "str", bonus: 2 }]);
    expect(dwarf.data.abilityBonuses).toEqual([{ ability: "con", bonus: 2 }]);
  });
});

describe("live sheet resources, rest, and attunement", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length) cleanups.pop()?.();
  });

  it("spends Lay on Hands, recharges the right pools, and offers Ancients at paladin 3", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const registry = bootCatalogs(t.db, resolveCatalogRoot());
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: S51 });
    const made = await (
      await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: H(dm.token),
        body: JSON.stringify({
          name: "Durek",
          speciesSlug: "dwarf",
          lineageSlug: "mountain-dwarf",
          backgroundSlug: "soldier",
          classSlug: "paladin",
          level: 2,
          maxHp: 24,
          currentHp: 10,
          ac: 16,
          abilities: { str: 18, dex: 10, con: 16, int: 10, wis: 12, cha: 16 },
        }),
      })
    ).json();
    const lay = await (
      await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "resource", kind: "lay", amount: 4 }) })
    ).json();
    expect(lay.sheet.resources.layOnHands.left).toBe(6);
    expect(lay.sheet.currentHp).toBe(14);
    const sense = await (
      await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "resource", kind: "sense" }) })
    ).json();
    expect(sense.sheet.resources.divineSense.used).toBe(1);
    const afterShort = takeRest(t.db, registry, made.id, "short");
    expect(afterShort.sheet.resources?.layOnHands.left).toBe(6);
    expect(afterShort.sheet.resources?.divineSense.used).toBe(1);
    saveSheet(t.db, made.id, { ...getCharacter(t.db, made.id)!.sheet, exhaustion: 2 });
    const hungry = takeRest(t.db, registry, made.id, "long", null, { food: false, force: true });
    expect(hungry.sheet.exhaustion).toBe(2);
    expect(hungry.sheet.resources?.layOnHands.left).toBe(10);
    expect(hungry.sheet.resources?.divineSense.used).toBe(0);
    saveSheet(t.db, made.id, { ...getCharacter(t.db, made.id)!.sheet, exhaustion: 2, lastLongRestAt: undefined });
    const fed = takeRest(t.db, registry, made.id, "long", null, { food: true, force: true });
    expect(fed.sheet.exhaustion).toBe(1);

    const view = await (await t.app.request(`/api/characters/${made.id}/level-up`, { headers: H(dm.token) })).json();
    const slugs = (view.plan?.subclass?.options ?? []).map((o: any) => o.slug);
    expect(slugs).toContain("oath-of-the-ancients");
    expect(slugs).toContain("oath-of-vengeance");
    expect(slugs).toContain("oath-of-redemption");
  });

  it("grants an armor bonus only while the item is attuned, and caps at 3", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: S51 });
    const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
    const made = await (
      await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: H(dm.token),
        body: JSON.stringify({ name: "Maren", classSlug: "cleric", subclassSlug: "death-domain", level: 2, maxHp: 17, currentHp: 17, ac: 14, abilities: { wis: 18, cha: 14, str: 12, dex: 12, con: 14, int: 10 } }),
      })
    ).json();
    saveSheet(t.db, made.id, {
      ...getCharacter(t.db, made.id)!.sheet,
      inventory: [
        { slug: "ring", name: "Ring", qty: 1, requiresAttunement: true, bonusAc: 1 },
        { slug: "cloak", name: "Cloak", qty: 1, requiresAttunement: true, bonusAc: 1 },
        { slug: "boots", name: "Boots", qty: 1, requiresAttunement: true, bonusAc: 1 },
        { slug: "fourth", name: "Fourth", qty: 1, requiresAttunement: true, bonusAc: 1 },
      ],
    });
    const on = await (await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "attune", index: 0, on: true }) })).json();
    expect(on.sheet.inventory[0].attuned).toBe(true);
    await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "attune", index: 1, on: true }) });
    await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "attune", index: 2, on: true }) });
    const blocked = await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "attune", index: 3, on: true }) });
    expect(blocked.status).toBe(400);
    const combat = combatSvc.startCombat(session.id, [{ id: made.id, name: "Maren", initiative: 10, hp: 17, maxHp: 17, isPc: true }]);
    expect(acOf(combat.id, made.id, { db: t.db })).toBe(17);
    const temp = await (await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "temp", amount: 6 }) })).json();
    const kept = await (await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "temp", amount: 2 }) })).json();
    expect(temp.sheet.tempHp).toBe(6);
    expect(kept.sheet.tempHp).toBe(6);
    saveSheet(t.db, made.id, { ...getCharacter(t.db, made.id)!.sheet, currentHp: 0 });
    // A natural 20 clears the tally and stands the creature up, so an unpinned Math.random
    // (or a leaked spy that forces a 20) makes success+fail come back as 0. Pin a success.
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const deathRes = await t.app.request(`/api/characters/${made.id}/house`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ op: "death" }) });
    expect(deathRes.status).toBe(200);
    const death = await deathRes.json();
    expect(death.sheet.deathSaves.success).toBe(1);
    expect(death.sheet.deathSaves.fail).toBe(0);
  });
});
