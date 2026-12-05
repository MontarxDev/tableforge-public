import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";
import { decideProposal, checkWaitLine, withCheckWait, type Proposal } from "../src/services/copilot-proposals";
import { pendingRulings } from "../src/services/referee";

describe("co-pilot check on approve", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("staples a wait line so approved narration does not imply the roll already happened", () => {
    const check = { skill: "Perception", dc: 15, who: "Mira Reed" };
    expect(withCheckWait("You lean in to study the cracks.", check)).toContain(checkWaitLine(check));
    const already = `You lean in.\n\n${checkWaitLine(check)}`;
    expect(withCheckWait(already, check)).toBe(already);
    expect(withCheckWait("Just flavor.", null)).toBe("Just flavor.");
  });

  it("puts a roll card on the named character's phone when the DM approves a proposed check", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token: dmToken } = await registerUser(app, { displayName: "DM" });
    const { token: playerToken, user: player } = await registerUser(app, { email: `p-${Math.random().toString(16).slice(2)}@test.co`, displayName: "Mira" });
    const campaign = await createCampaign(app, dmToken, { dmMode: "human_copilot" });
    const { code } = await (await app.request(`/api/campaigns/${campaign.id}/join-code/current`, {
      method: "POST",
      headers: { authorization: `Bearer ${dmToken}` },
    })).json();
    await app.request(`/api/join`, {
      method: "POST",
      headers: { authorization: `Bearer ${playerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const chRes = await app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: { authorization: `Bearer ${playerToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Mira Reed",
        speciesSlug: "human",
        classSlug: "fighter",
        level: 1,
        maxHp: 12,
        currentHp: 12,
        ac: 16,
        abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 14, cha: 8 },
        skills: ["perception"],
      }),
    });
    const character = await chRes.json();
    expect(chRes.status, JSON.stringify(character)).toBeLessThan(300);
    const session = await (await app.request(`/api/campaigns/${campaign.id}/sessions/current`, {
      method: "POST",
      headers: { authorization: `Bearer ${dmToken}` },
    })).json();

    const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
    // Seed a pending proposal the way a stubbed draft would (no LLM).
    const id = "11111111-1111-4111-8111-111111111111";
    const pending: Proposal = {
      id,
      sessionId: session.id,
      campaignId: campaign.id,
      userId: player.id,
      playerText: "I look around the shrine carefully. Do I notice anything hidden?",
      status: "pending",
      narration: "The pale moonlight catches a faint metallic glimmer in the masonry.",
      check: { skill: "Perception", dc: 15, who: "Mira Reed" },
      damage: [],
      createdAt: new Date().toISOString(),
    };
    db.$client.exec(`CREATE TABLE IF NOT EXISTS copilot_proposals (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, campaign_id TEXT NOT NULL, json TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL)`);
    db.$client.prepare(`INSERT INTO copilot_proposals (id, session_id, campaign_id, json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(id, session.id, campaign.id, JSON.stringify(pending), "pending", pending.createdAt);

    const approve = await app.request(`/api/sessions/${session.id}/copilot/proposals/${id}/approve`, {
      method: "POST",
      headers: H(dmToken),
      body: JSON.stringify({}),
    });
    const body = await approve.json();
    expect(approve.status, JSON.stringify(body)).toBe(200);
    expect(body.proposal.status).toBe("approved");
    expect(body.proposal.checkResolution).toMatchObject({ skill: "Perception", dc: 15, who: "Mira Reed", requested: true });
    expect(body.proposal.checkResolution.rulingId).toBeTruthy();
    expect(body.proposal.narration).toMatch(/outcome waits on Mira Reed's Perception check \(DC 15\)/i);
    // Must not treat the check as already rolled.
    expect(body.proposal.checkResolution.total).toBeUndefined();
    const cards = pendingRulings(db, session.id);
    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(body.proposal.checkResolution.rulingId);
    expect(cards[0].characterId).toBe(character.id);
    expect(cards[0].ruling.check).toMatchObject({ skill: "Perception", dc: 15 });
  });

  it("records a hook error instead of silently dropping the check", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token: dmToken } = await registerUser(app, { displayName: "DM" });
    const campaign = await createCampaign(app, dmToken, { dmMode: "human_copilot" });
    const session = await (await app.request(`/api/campaigns/${campaign.id}/sessions/current`, {
      method: "POST",
      headers: { authorization: `Bearer ${dmToken}` },
    })).json();
    const id = "22222222-2222-4222-8222-222222222222";
    const pending: Proposal = {
      id,
      sessionId: session.id,
      campaignId: campaign.id,
      userId: "u1",
      playerText: "I search the altar.",
      status: "pending",
      narration: "You reach toward the bowl.",
      check: { skill: "Investigation", dc: 12, who: "Missing Person" },
      damage: [],
      createdAt: new Date().toISOString(),
    };
    db.$client.exec(`CREATE TABLE IF NOT EXISTS copilot_proposals (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, campaign_id TEXT NOT NULL, json TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL)`);
    db.$client.prepare(`INSERT INTO copilot_proposals (id, session_id, campaign_id, json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(id, session.id, campaign.id, JSON.stringify(pending), "pending", pending.createdAt);
    const out = decideProposal(db, id, { action: "approve", userId: "dm" }, {
      damageCombatant: () => false,
      requestCheck: () => ({ ok: false, error: "No player character named \"Missing Person\"" }),
    });
    expect(out.proposal.status).toBe("approved");
    expect(out.checkResolution).toMatchObject({ requested: false, error: expect.stringMatching(/Missing Person/) });
    expect(out.proposal.narration).not.toMatch(/outcome waits on/);
    expect(pendingRulings(db, session.id)).toHaveLength(0);
  });
});
