/**
 * B1/B2: players must reach sim intent/ready (not 403 DM-only from accessGuard),
 * and playback advance must change HP and advance the round.
 */
import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app.js";
import { startCombat, getCombat } from "../src/services/combat.js";
import { beginPlanning, upsertIntent, buildResolve, advanceBeat, forcePhase } from "../src/services/simultaneous.js";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";

async function table() {
  const t = createTestApp();
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions`, { method: "POST", headers: H(dm.token) })).json();
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code`, { method: "POST", headers: H(dm.token), body: "{}" })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const pc = await (
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: H(player.token),
      body: JSON.stringify({
        name: "Ava",
        abilityMethod: "standard",
        baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
        classSlug: "fighter",
        speciesSlug: "human",
        backgroundSlug: "soldier",
        backgroundBonus: { plus2: "str", plus1: "con" },
        skills: ["Perception", "Survival"],
        speciesSkills: ["Insight"],
        originFeat: "skilled",
        featChoices: { skilled: { skills: ["Arcana", "History", "Persuasion"] } },
      }),
    })
  ).json();
  if (!pc?.id) throw new Error(`character create failed: ${JSON.stringify(pc)}`);
  const req = async (token: string, path: string, method = "GET", body?: unknown) => {
    const r = await t.app.request(`/api${path}`, {
      method,
      headers: H(token),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: r.status, body: json };
  };
  return { ...t, dm, player, campaign, session, pc, req };
}

describe("simultaneous combat — player access (B1)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("lets a player PUT /sim/intent and POST /sim/ready (not 403 DM only)", async () => {
    const s = await table();
    cleanups.push(s.cleanup);

    const started = await s.req(s.dm.token, `/sessions/${s.session.id}/combat`, "POST", {
      combatants: [
        { id: s.pc.id, name: "Ava", initiative: 18, hp: 12, maxHp: 12, isPc: true },
        { id: "gob-1", name: "Goblin", initiative: 10, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin-warrior" },
      ],
    });
    expect(started.status).toBe(201);
    const combatId = started.body.id;

    const begin = await s.req(s.dm.token, `/combat/${combatId}/sim/begin`, "POST", { timerSec: 60 });
    expect(begin.status).toBe(201);

    const intent = await s.req(s.player.token, `/combat/${combatId}/sim/intent`, "PUT", {
      combatantId: s.pc.id,
      name: "Ava",
      isPc: true,
      kind: "attack",
      label: "Longsword → Goblin",
      targetId: "gob-1",
      targetName: "Goblin",
    });
    expect(intent.status, JSON.stringify(intent.body)).toBe(200);
    expect(intent.body.error).toBeUndefined();
    expect(intent.body.state?.intents?.some((i: any) => i.combatantId === s.pc.id)).toBe(true);

    const ready = await s.req(s.player.token, `/combat/${combatId}/sim/ready`, "POST", {
      combatantId: s.pc.id,
      locked: true,
    });
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.error).toBeUndefined();
  });

  it("rejects another player's combatant intent", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const other = await registerUser(s.app, { displayName: "Other" });
    const { code } = await (await s.app.request(`/api/campaigns/${s.campaign.id}/join-code`, { method: "POST", headers: H(s.dm.token), body: "{}" })).json();
    await s.app.request(`/api/join`, { method: "POST", headers: H(other.token), body: JSON.stringify({ code }) });

    const started = await s.req(s.dm.token, `/sessions/${s.session.id}/combat`, "POST", {
      combatants: [
        { id: s.pc.id, name: "Ava", initiative: 18, hp: 12, maxHp: 12, isPc: true },
        { id: "gob-1", name: "Goblin", initiative: 10, hp: 7, maxHp: 7, isPc: false },
      ],
    });
    const combatId = started.body.id;
    await s.req(s.dm.token, `/combat/${combatId}/sim/begin`, "POST", { timerSec: 60 });

    const denied = await s.req(other.token, `/combat/${combatId}/sim/intent`, "PUT", {
      combatantId: s.pc.id,
      name: "Ava",
      isPc: true,
      kind: "dodge",
      label: "Dodge",
    });
    expect(denied.status).toBe(403);
  });
});

describe("simultaneous resolve applies damage (B2)", () => {
  it("advanceBeat rolls vs AC, deals damage, and advances the round", () => {
    const combat = startCombat(
      "sess-sim",
      [
        { id: "pc-a", name: "Ava", initiative: 20, hp: 12, maxHp: 12, isPc: true },
        { id: "gob-1", name: "Goblin", initiative: 5, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin-warrior" },
      ],
      { combatMode: "simultaneous" },
    );
    beginPlanning({ combatId: combat.id, campaignId: "camp-sim", sessionId: "sess-sim", round: 1, timerSec: 30 });
    upsertIntent(combat.id, {
      combatantId: "pc-a",
      name: "Ava",
      isPc: true,
      kind: "attack",
      label: "Longsword → Goblin",
      targetId: "gob-1",
      targetName: "Goblin",
    });
    forcePhase(combat.id, "reactions");
    buildResolve(combat.id, {});

    // Deterministic: always roll 20 then damage 4
    let n = 0;
    const rng = () => {
      // rollD20 uses rng()*20 → first call nat 20; rollDice uses rng for each die
      n += 1;
      if (n === 1) return 0.999; // d20 = 20
      return 0.5; // mid dice
    };
    let st = advanceBeat(combat.id, { rng });
    expect(st.beats[0]?.outcome).toBe("hit");
    expect(st.beats[0]?.summary).toMatch(/hit|crit/i);
    expect(st.beats[0]?.dmSummary).toMatch(/vs AC/);
    const gob = getCombat(combat.id)!.combatants.find((c) => c.id === "gob-1")!;
    expect(gob.hp).toBeLessThan(7);

    // Finish remaining beats (none) → round advances
    while (st.phase !== "done") {
      st = advanceBeat(combat.id, { rng });
    }
    expect(getCombat(combat.id)!.round).toBe(2);
  });

  it("Dash beat does not claim a 'hit' without moving mechanics label", () => {
    const combat = startCombat(
      "sess-dash",
      [
        { id: "pc-a", name: "Ava", initiative: 15, hp: 12, maxHp: 12, isPc: true, speedFt: 30 },
        { id: "gob-1", name: "Goblin", initiative: 5, hp: 7, maxHp: 7, isPc: false },
      ],
      { combatMode: "simultaneous" },
    );
    beginPlanning({ combatId: combat.id, campaignId: "camp-dash", sessionId: "sess-dash", round: 1 });
    upsertIntent(combat.id, {
      combatantId: "pc-a",
      name: "Ava",
      isPc: true,
      kind: "dash",
      label: "Dash toward the door",
      path: [
        { x: 1, y: 1 },
        { x: 4, y: 1 },
      ],
    });
    forcePhase(combat.id, "reactions");
    buildResolve(combat.id, {});
    const st = advanceBeat(combat.id, {});
    expect(st.beats[0]?.kind).toBe("dash");
    expect(st.beats[0]?.outcome).toBe("hit"); // "resolved", not an attack hit
    expect(st.beats[0]?.summary).toMatch(/Dash/i);
    expect(st.beats[0]?.summary).not.toMatch(/vs AC/i);
  });
});
