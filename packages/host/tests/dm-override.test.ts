import { describe, it, expect, afterEach } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { bootCatalogs } from "../src/boot.js";
import { executeTool, toolsForDmMode } from "../src/ai/tools.js";
import { listEvents } from "../src/services/event-log.js";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const catalogRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");

async function setup() {
  const t = createTestApp();
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd51.ccby.v1" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  expect((await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) })).status).toBe(200);
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions`, { method: "POST", headers: H(dm.token) })).json();
  const res = await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
    method: "POST",
    headers: H(dm.token),
    body: JSON.stringify({
      name: "Mira",
      classSlug: "wizard",
      level: 3,
      maxHp: 17,
      currentHp: 8,
      ac: 12,
      abilities: { str: 8, dex: 8, con: 13, int: 16, wis: 12, cha: 10 },
      inventory: [{ slug: "dagger", name: "Dagger", qty: 1 }],
    }),
  });
  const character = await res.json();
  const registry = bootCatalogs(t.db, catalogRoot);
  const ov = (body: any, token = dm.token) =>
    t.app.request(`/api/campaigns/${campaign.id}/overrides`, { method: "POST", headers: H(token), body: JSON.stringify({ sessionId: session.id, ...body }) });
  return { ...t, dm, player, campaign, session, character, registry, ov };
}

describe("DM override API", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("is hidden from players", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const get = await s.app.request(`/api/campaigns/${s.campaign.id}/overrides`, { headers: H(s.player.token) });
    expect(get.status).toBe(403);
    const post = await s.ov({ kind: "hp", action: "set", characterId: s.character.id, reason: "nope", payload: { hp: 17 } }, s.player.token);
    expect(post.status).toBe(403);
    expect(s.character.currentHp ?? s.character.sheet?.currentHp).toBe(8);
  });

  it("forces a long rest past the 24-hour limit, allows a partial rest, and sets hit dice", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const first = await s.app.request(`/api/characters/${s.character.id}/rest`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ type: "long", sessionId: s.session.id }) });
    expect(first.status).toBe(200);
    const blocked = await s.app.request(`/api/characters/${s.character.id}/rest`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ type: "long", sessionId: s.session.id }) });
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).error).toMatch(/24 hours/);
    const playerForce = await s.app.request(`/api/characters/${s.character.id}/rest`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ type: "long", sessionId: s.session.id, override: true, reason: "please" }) });
    expect(playerForce.status).toBe(403);
    const forced = await s.app.request(`/api/characters/${s.character.id}/rest`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ type: "long", sessionId: s.session.id, override: true, reason: "a story night pass" }) });
    expect(forced.status, await forced.clone().text()).toBe(200);
    const forcedBody = await forced.json();
    expect(forcedBody.override).toBe(true);
    expect(forcedBody.text).toMatch(/Long Rest/);
    expect(forcedBody.sheet.currentHp).toBe(17);

    const dice = await s.ov({ kind: "rest", action: "set_hit_dice", characterId: s.character.id, reason: "spent two already", payload: { hitDiceUsed: 2 } });
    expect(dice.status).toBe(200);
    expect((await dice.json()).sheet.hitDiceUsed).toBe(2);

    // Spend current HP so a slots-only partial rest is visible
    await s.ov({ kind: "hp", action: "set", characterId: s.character.id, reason: "wounded", payload: { hp: 4 } });
    const partial = await s.app.request(`/api/characters/${s.character.id}/rest`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ type: "long", sessionId: s.session.id, override: true, partial: "slots", reason: "interrupted but slots return" }),
    });
    expect(partial.status).toBe(200);
    const pbody = await partial.json();
    expect(pbody.sheet.currentHp).toBe(4);
    expect(pbody.text).toMatch(/partial/);
  });

  it("overrides HP, conditions, death saves, spell slots, items, attunement, encumbrance, and jump", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const hp = await s.ov({ kind: "hp", action: "set", characterId: s.character.id, reason: "full recovery", payload: { hp: 17 } });
    expect((await hp.json()).sheet.currentHp).toBe(17);

    const cond = await s.ov({ kind: "condition", action: "add", characterId: s.character.id, reason: "poisoned dart", payload: { slug: "poisoned" } });
    expect(cond.status, await cond.clone().text()).toBe(200);
    expect((await cond.json()).sheet.conditions).toContain("poisoned");
    const cleared = await s.ov({ kind: "condition", action: "remove", characterId: s.character.id, reason: "antidote", payload: { slug: "poisoned" } });
    expect((await cleared.json()).sheet.conditions ?? []).not.toContain("poisoned");

    const ds = await s.ov({ kind: "death_saves", action: "set", characterId: s.character.id, reason: "stable", payload: { success: 3, fail: 1 } });
    expect((await ds.json()).sheet.deathSaves).toMatchObject({ success: 3, fail: 1, stable: true });

    const slots = await s.ov({ kind: "spell", action: "grant_slot", characterId: s.character.id, reason: "arcane recovery", payload: { level: 1, count: 1 } });
    expect(slots.status).toBe(200);
    const restored = await s.ov({ kind: "spell", action: "restore_slots", characterId: s.character.id, reason: "font of magic" });
    expect(restored.status).toBe(200);

    const item = await s.ov({ kind: "item", action: "grant", characterId: s.character.id, reason: "found in the hoard", payload: { slug: "ring-of-protection", name: "Ring of Protection", qty: 1 } });
    expect(item.status, await item.clone().text()).toBe(200);
    const attune = await s.ov({ kind: "attunement", action: "allow_extra", characterId: s.character.id, reason: "a fourth ring for the story", payload: { slug: "ring-of-protection" } });
    expect(attune.status, await attune.clone().text()).toBe(200);
    const asheet = (await attune.json()).sheet;
    expect(asheet.dmAllowExtraAttunement).toBe(true);
    expect(asheet.inventory.some((i: any) => i.slug === "ring-of-protection" && i.attuned)).toBe(true);

    const enc = await s.ov({ kind: "encumbrance", action: "ignore", characterId: s.character.id, reason: "bag of holding vibe" });
    expect((await enc.json()).sheet.dmIgnoreEncumbrance).toBe(true);
    const jump = await s.ov({ kind: "jump", action: "allow", characterId: s.character.id, reason: "the gap is 20 feet", payload: { feet: 20 } });
    expect((await jump.json()).sheet.dmJumpFt).toBe(20);
    const rng = await s.ov({ kind: "range", action: "allow", characterId: s.character.id, reason: "the shot is legendary" });
    expect((await rng.json()).sheet.dmIgnoreRange).toBe(true);
    const los = await s.ov({ kind: "line_of_sight", action: "allow", characterId: s.character.id, reason: "the arrow finds a crack" });
    expect((await los.json()).sheet.dmIgnoreLos).toBe(true);

    const keep = await s.ov({ kind: "spell", action: "keep_concentration", characterId: s.character.id, reason: "plot armor on Bless" });
    expect((await keep.json()).sheet.dmKeepConcentration).toBe(true);
  });

  it("lets the DM complete a level-up the prerequisites would block", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const blocked = await s.app.request(`/api/characters/${s.character.id}/level-up/complete`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ classSlug: "fighter", hp: { method: "average" } }),
    });
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).error).toMatch(/Choose a Fighting Style|Multiclassing/i);
    const ok = await s.ov({
      kind: "level_up",
      action: "allow",
      characterId: s.character.id,
      reason: "the mentor skipped the usual training",
      payload: { classSlug: "fighter", hp: { method: "average" } },
    });
    expect(ok.status, await ok.clone().text()).toBe(200);
    const body = await ok.json();
    expect(body.sheet.level === 4 || body.sheet.classSlug === "fighter" || JSON.stringify(body.sheet).includes("fighter")).toBe(true);
  });

  it("restores an action in a live fight and logs every override for the recap", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const fight = await (await s.app.request(`/api/sessions/${s.session.id}/combat`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ combatants: [{ id: s.character.id, name: "Mira", initiative: 15, hp: 8, maxHp: 17, isPc: true }] }),
    })).json();
    expect(fight.id).toBeTruthy();
    await s.app.request(`/api/combat/${fight.id}/economy`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ combatantId: s.character.id, slot: "action", spend: true }) }).catch(() => {});
    // spend via override if the economy route shape differs
    const spend = await s.ov({ kind: "action", action: "spend", characterId: s.character.id, reason: "already acted", payload: { slot: "action" } });
    expect(spend.status, await spend.clone().text()).toBe(200);
    const restore = await s.ov({ kind: "action", action: "restore", characterId: s.character.id, reason: "action surge from a boon", payload: { slot: "action" } });
    expect(restore.status, await restore.clone().text()).toBe(200);

    const list = await (await s.app.request(`/api/campaigns/${s.campaign.id}/overrides`, { headers: H(s.dm.token) })).json();
    expect(list.overrides.length).toBeGreaterThan(0);
    expect(list.overrides.some((e: any) => e.kind === "dm_override" || e.payload?.kind === "action")).toBe(true);
    const ev = listEvents(s.db, s.session.id).filter((e) => e.kind === "dm_override");
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((e) => e.payload?.text && !e.payload?.secret && !e.payload?.dmOnly)).toBe(true);
  });

  it("exposes dm_override to the AI DM and honors take_rest override", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const names = toolsForDmMode("ai_alone").map((t: any) => t.function?.name ?? t.name);
    expect(names).toContain("dm_override");
    const ctx = { rng: Math.random, characterId: s.character.id, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, db: s.db, registry: s.registry };
    await s.app.request(`/api/characters/${s.character.id}/rest`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ type: "long", sessionId: s.session.id }) });
    const blocked = await executeTool("take_rest", { type: "long" }, ctx);
    expect((blocked as any).data?.notRested?.length ?? 0).toBeGreaterThan(0);
    const forced = await executeTool("take_rest", { type: "long", override: true, reason: "the night skip serves the story" }, ctx);
    expect(forced.ok).toBe(true);
    expect(JSON.stringify(forced)).toMatch(/Long Rest|force_long|anyway/i);
    const hp = await executeTool("dm_override", { kind: "hp", action: "set", character: "Mira", reason: "full heal after the skip", payload: { hp: 17 } }, ctx);
    expect(hp.ok).toBe(true);
    const noReason = await executeTool("dm_override", { kind: "hp", action: "set", character: "Mira", payload: { hp: 1 } }, ctx);
    expect(noReason.ok).toBe(false);
  });
});
