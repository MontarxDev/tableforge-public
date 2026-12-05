import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { executeTool, toolsForDmMode } from "../src/ai/tools";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

async function table() {
  const t = createTestApp();
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions`, { method: "POST", headers: H(dm.token) })).json();
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const req = (token: string, path: string, method = "GET", body?: unknown) =>
    t.app.request(path, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
  return { ...t, dm, player, campaign, session, req };
}

const fighter = (over: Record<string, unknown> = {}) => ({
  name: "Brann",
  abilityMethod: "standard",
  baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  classSlug: "fighter",
  speciesSlug: "human",
  backgroundSlug: "soldier",
  backgroundBonus: { plus2: "str", plus1: "con" },
  skills: ["Perception", "Survival"],
  speciesSkills: ["Insight"],
  originFeat: "skilled",
  featChoices: { skilled: { skills: ["Arcana", "History", "Medicine"] } },
  // client numbers are ignored on the builder path
  maxHp: 999,
  ac: 30,
  gold: 99999,
  ...over,
});

describe("character growth API", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("builder path: server rebuilds the sheet, validates origin choices and starting level", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const set = await (await s.req(s.dm.token, `/api/campaigns/${s.campaign.id}/settings`, "PUT", { startingLevel: 3 })).json();
    expect(set.settings.startingLevel).toBe(3);
    expect((await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/settings`, "PUT", { startingLevel: 9 })).status).toBe(403);

    const noFeat = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ originFeat: null }));
    expect(noFeat.status).toBe(400);
    expect((await noFeat.json()).errors.join()).toMatch(/Versatile/);
    const dupSkill = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ featChoices: { skilled: { skills: ["Athletics", "History", "Medicine"] } } }));
    expect((await dupSkill.json()).error).toMatch(/already proficient/);
    const overBudget = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ abilityMethod: "pointbuy", baseAbilities: { str: 15, dex: 15, con: 15, int: 10, wis: 8, cha: 8 } }));
    expect((await overBudget.json()).error).toMatch(/Point buy: 29\/27/);
    const pb = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ abilityMethod: "pointbuy", baseAbilities: { str: 15, dex: 14, con: 14, int: 8, wis: 10, cha: 8 } }));
    expect(pb.status).toBe(201);

    const res = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter());
    expect(res.status).toBe(201);
    const ch = await res.json();
    expect(ch.sheet.maxHp).toBe(10 + 2); // d10 + CON 15 (14 +1 from soldier)
    expect(ch.sheet.abilities.str).toBe(17);
    expect(ch.sheet.gold).toBeLessThan(1000);
    expect(ch.sheet.feats).toEqual(["savage-attacker", "skilled"]);
    expect(ch.sheet.skills).toEqual(expect.arrayContaining(["Athletics", "Intimidation", "Perception", "Survival", "Insight", "Arcana", "History", "Medicine"]));
    expect(ch.sheet.pendingLevels).toBe(2);
    expect(ch.sheet.abilityMethod).toBe("standard");
  });

  it("rolled abilities come from the server and are spent on creation", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const noRoll = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ abilityMethod: "roll" }));
    expect((await noRoll.json()).error).toMatch(/Roll your ability scores/);
    const r = await (await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/ability-rolls`, "POST", { sessionId: s.session.id, name: "Brann" })).json();
    expect(r.rolls).toHaveLength(6);
    expect(r.events).toHaveLength(6);
    expect(r.events[0].kind).toBe("roll");
    const again = await (await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/ability-rolls`, "POST", {})).json();
    expect(again.reused).toBe(true);
    expect(again.rolls).toEqual(r.rolls);
    const totals = r.rolls.map((x: any) => x.total);
    const base = { str: totals[0], dex: totals[1], con: totals[2], int: totals[3], wis: totals[4], cha: totals[5] };
    const cheat = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ abilityMethod: "roll", baseAbilities: { ...base, str: 18 === base.str ? 17 : 18 } }));
    expect(cheat.status).toBe(400);
    const ok = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ abilityMethod: "roll", baseAbilities: base }));
    expect(ok.status).toBe(201);
    const after = await (await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/ability-rolls`)).json();
    expect(after.rolls).toBeNull();
  });

  it("level-up wizard: pending levels, server Hit Die roll, subclass at 3, DM grant, XP", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const ch = await (await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter())).json();
    const base = `/api/characters/${ch.id}/level-up`;
    expect((await s.req(s.player.token, `${base}/complete`, "POST", { classSlug: "fighter", hp: { method: "average" } })).status).toBe(403);
    expect((await s.req(s.player.token, `${base}/grant`, "POST", { levels: 1 })).status).toBe(403);
    const g = await (await s.req(s.dm.token, `${base}/grant`, "POST", { levels: 2, sessionId: s.session.id, reason: "Cleared the crypt" })).json();
    expect(g.added).toBe(2);

    const view = await (await s.req(s.player.token, base)).json();
    expect(view.pendingLevels).toBe(2);
    expect(view.plan).toMatchObject({ classSlug: "fighter", toLevel: 2, hitDie: 10 });
    expect(view.plan.features.map((f: any) => f.name)).toEqual(expect.arrayContaining(["Action Surge"]));
    const wiz = view.classOptions.find((o: any) => o.slug === "wizard");
    expect(wiz.ok).toBe(false); // INT 8

    const noRoll = await s.req(s.player.token, `${base}/complete`, "POST", { classSlug: "fighter", hp: { method: "roll", roll: 10 } });
    expect((await noRoll.json()).error).toMatch(/Roll your Hit Die first/);
    const roll = await (await s.req(s.player.token, `${base}/roll`, "POST", { classSlug: "fighter", sessionId: s.session.id })).json();
    expect(roll.roll.value).toBeGreaterThanOrEqual(1);
    expect(roll.event.payload.kind).toBe("hit_die");
    const reroll = await (await s.req(s.player.token, `${base}/roll`, "POST", { classSlug: "fighter" })).json();
    expect(reroll.reused).toBe(true);
    const lv2 = await (await s.req(s.player.token, `${base}/complete`, "POST", { classSlug: "fighter", hp: { method: "roll", roll: 10 } })).json();
    expect(lv2.gain).toBe(Math.max(1, roll.roll.value + 2));
    expect(lv2.sheet.level).toBe(2);
    expect(lv2.sheet.pendingLevels).toBe(1);

    const multi = await s.req(s.player.token, `${base}/complete`, "POST", { classSlug: "wizard", hp: { method: "average" } });
    expect((await multi.json()).error).toMatch(/Multiclassing needs/);
    const noSub = await s.req(s.player.token, `${base}/complete`, "POST", { classSlug: "fighter", hp: { method: "average" } });
    expect((await noSub.json()).error).toMatch(/subclass/);
    const lv3 = await (await s.req(s.player.token, `${base}/complete`, "POST", { classSlug: "fighter", hp: { method: "average" }, subclassSlug: "champion" })).json();
    expect(lv3.sheet.level).toBe(3);
    expect(lv3.sheet.subclassSlug).toBe("champion");
    expect(lv3.sheet.classes[0]).toMatchObject({ slug: "fighter", level: 3, subclassSlug: "champion" });
    expect(lv3.line).toMatch(/Champion/);

    await s.req(s.dm.token, `/api/campaigns/${s.campaign.id}/settings`, "PUT", { advancement: "xp" });
    expect((await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/xp`, "POST", { amount: 100 })).status).toBe(403);
    const xp = await (await s.req(s.dm.token, `/api/campaigns/${s.campaign.id}/xp`, "POST", { amount: 2700, reason: "Dragon" })).json();
    expect(xp.characters[0]).toMatchObject({ xp: 2700, pendingLevels: 1 });
    const events = await (await s.req(s.player.token, `/api/sessions/${s.session.id}/events`)).json();
    const kinds = (events.events ?? events).map((e: any) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["level_ready", "level_up", "xp_award"]));
  });

  it("origin Magic Initiate: background list is fixed, spellcasting ability required, spells validated", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const mk = (over: Record<string, unknown>) => s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter({ backgroundSlug: "acolyte", backgroundBonus: "all", speciesSkills: ["Stealth"], baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, ...over }));
    const noAbility = await mk({});
    expect((await noAbility.json()).errors.join()).toMatch(/spellcasting ability/);
    const res = await mk({ featChoices: { skilled: { skills: ["Arcana", "History", "Medicine"] }, "magic-initiate": { ability: "wis" } }, spellbook: { picks: { "magic-initiate-cantrips": ["guidance", "light"], "magic-initiate-spell": ["bless"] } } });
    expect(res.status).toBe(201);
    const ch = await res.json();
    expect(ch.sheet.featChoices["magic-initiate"]).toEqual({ list: "cleric", ability: "wis" });
    expect(ch.sheet.spells).toEqual(expect.arrayContaining(["guidance", "light", "bless"]));
    const bad = await mk({ name: "Bad", featChoices: { skilled: { skills: ["Arcana", "History", "Medicine"] }, "magic-initiate": { ability: "wis" } }, spellbook: { picks: { "magic-initiate-spell": ["magic-missile"] } } });
    expect(bad.status).toBe(400);
  });

  it("legacy DM quick level-up stays DM-only and SRD-validated", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const ch = await (await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter())).json();
    expect((await s.req(s.player.token, `/api/characters/${ch.id}/level-up`, "POST", {})).status).toBe(403);
    const q = await (await s.req(s.dm.token, `/api/characters/${ch.id}/level-up`, "POST", { sessionId: s.session.id })).json();
    expect(q.sheet.level).toBe(2);
    expect(q.gain).toBe(6 + 2);
    expect(q.sheet.levelHistory).toHaveLength(1);
  });

  it("AI tools: grant_level (milestone) and award_xp", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const ch = await (await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", fighter())).json();
    expect(toolsForDmMode("ai_dm").map((t: any) => t.function.name)).toEqual(expect.arrayContaining(["award_xp", "grant_level"]));
    const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, db: s.db };
    const g: any = await executeTool("grant_level", { character_names: ["brann"], reason: "Saved the mill" }, ctx as any);
    expect(g.ok).toBe(true);
    expect(g.data.granted[0]).toMatch(/Brann can level up/);
    const miss: any = await executeTool("grant_level", { character_names: ["Nobody"] }, ctx as any);
    expect(miss.ok).toBe(false);
    const x: any = await executeTool("award_xp", { amount: 300, reason: "Goblins" }, ctx as any);
    expect(x.ok).toBe(true);
    const after = await (await s.req(s.player.token, `/api/characters/${ch.id}`)).json();
    expect(after.sheet.xp).toBe(300);
    expect(after.sheet.pendingLevels).toBe(1);
  });

  it("rogue level-1 Expertise is chosen in the builder and validated", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const rogue = (over: Record<string, unknown> = {}) =>
      fighter({ classSlug: "rogue", speciesSlug: "dwarf", backgroundSlug: "criminal", backgroundBonus: { plus2: "dex", plus1: "con" }, baseAbilities: { str: 8, dex: 15, con: 14, int: 12, wis: 13, cha: 10 }, skills: ["Acrobatics", "Deception", "Insight", "Perception"], speciesSkills: [], originFeat: null, featChoices: {}, ...over });
    const none = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", rogue());
    expect((await none.json()).error).toMatch(/Expertise/);
    const ok = await s.req(s.player.token, `/api/campaigns/${s.campaign.id}/characters`, "POST", rogue({ expertise: ["Stealth", "Perception"] }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).sheet.expertise).toEqual(["Stealth", "Perception"]);
  });
});
