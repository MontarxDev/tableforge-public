import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";
import { listProposals, COPILOT_PENDING_LINE, type Proposal } from "../src/services/copilot-proposals";
import { listEvents } from "../src/services/event-log";

describe("co-pilot pending and failed drafts (UX #6)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("lists failed drafts in the DM queue and lets the DM dismiss them", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token: dmToken } = await registerUser(app, { displayName: "DM" });
    const { token: playerToken, user: player } = await registerUser(app, { email: `p-${Math.random().toString(16).slice(2)}@test.co`, displayName: "Mira" });
    const campaign = await createCampaign(app, dmToken, { dmMode: "human_copilot" });
    const session = await (await app.request(`/api/campaigns/${campaign.id}/sessions/current`, {
      method: "POST",
      headers: { authorization: `Bearer ${dmToken}` },
    })).json();
    const failed: Proposal = {
      id: "22222222-2222-4222-8222-222222222222",
      sessionId: session.id,
      campaignId: campaign.id,
      userId: player.id,
      playerText: "I search the rafters.",
      status: "failed",
      narration: "",
      check: null,
      damage: [],
      reason: "model unreachable",
      createdAt: new Date().toISOString(),
    };
    db.$client.exec(`CREATE TABLE IF NOT EXISTS copilot_proposals (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, campaign_id TEXT NOT NULL, json TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL)`);
    db.$client.prepare(`INSERT INTO copilot_proposals (id, session_id, campaign_id, json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(failed.id, session.id, campaign.id, JSON.stringify(failed), "failed", failed.createdAt);
    expect(listProposals(db, session.id).some((p) => p.id === failed.id && p.status === "failed")).toBe(true);
    const listed = await (await app.request(`/api/sessions/${session.id}/copilot/proposals`, { headers: { authorization: `Bearer ${dmToken}` } })).json();
    expect(listed.proposals.some((p: any) => p.status === "failed" && p.reason === "model unreachable")).toBe(true);
    const veto = await app.request(`/api/sessions/${session.id}/copilot/proposals/${failed.id}/veto`, {
      method: "POST",
      headers: { authorization: `Bearer ${dmToken}`, "content-type": "application/json" },
      body: JSON.stringify({ reason: "dismissed" }),
    });
    expect(veto.status).toBeLessThan(300);
    expect(listProposals(db, session.id).some((p) => p.id === failed.id)).toBe(false);
  });

  it("tells the player the DM is deciding when an action is sent for approval", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token: dmToken } = await registerUser(app, { displayName: "DM" });
    const { token: playerToken } = await registerUser(app, { email: `p-${Math.random().toString(16).slice(2)}@test.co`, displayName: "Mira" });
    const campaign = await createCampaign(app, dmToken, { dmMode: "human_copilot" });
    const { code } = await (await app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: { authorization: `Bearer ${dmToken}` } })).json();
    await app.request(`/api/join`, { method: "POST", headers: { authorization: `Bearer ${playerToken}`, "content-type": "application/json" }, body: JSON.stringify({ code }) });
    const ch = await app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: { authorization: `Bearer ${playerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "Mira Reed", speciesSlug: "human", classSlug: "fighter", level: 1, maxHp: 12, currentHp: 12, ac: 16, abilities: { str: 16, dex: 12, con: 14 } }),
    });
    expect(ch.status).toBeLessThan(300);
    const session = await (await app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: { authorization: `Bearer ${dmToken}` } })).json();
    const res = await app.request(`/api/sessions/${session.id}/chat`, {
      method: "POST",
      headers: { authorization: `Bearer ${playerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ message: "I look around the shrine." }),
    });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.proposed).toBe(true);
    const ev = listEvents(db, session.id).filter((e) => e.kind === "copilot_pending");
    expect(ev.some((e) => e.payload?.text === COPILOT_PENDING_LINE)).toBe(true);
  });
});
