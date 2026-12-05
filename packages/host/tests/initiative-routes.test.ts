import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("initiative tracker routes", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });

  it("adds with rolled initiative, re-sorts, hides, delays, prev, removes", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const h = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const session = await (await app.request(`/api/campaigns/${campaign.id}/sessions`, { method: "POST", headers: h })).json();
    const st = await (await app.request(`/api/sessions/${session.id}/combat`, { method: "POST", headers: h, body: JSON.stringify({ combatants: [
      { id: "durek", name: "Durek", initiative: 14, hp: 24, maxHp: 24, isPc: true },
      { id: "maren", name: "Maren", initiative: 9, hp: 17, maxHp: 17, isPc: true },
    ] }) })).json();
    const post = async (p: string, body: any) => (await app.request(`/api/combat/${st.id}/${p}`, { method: "POST", headers: h, body: JSON.stringify(body) })).json();
    let s = await post("combatants", { id: "ogre", name: "Ogre", hp: 59, dexMod: -1, rollInitiative: true, hidden: true });
    const ogre = s.combatants.find((c: any) => c.id === "ogre");
    expect(ogre.initiative).toBeGreaterThanOrEqual(0);
    expect(ogre.initiative).toBeLessThanOrEqual(19);
    expect(ogre.hidden).toBe(true);
    s = await post("initiative", { combatantId: "maren", initiative: 20 });
    expect(s.combatants[0].id).toBe("maren");
    expect(s.combatants[s.turnIndex].id).toBe("durek");
    s = await post("delay", {});
    expect(s.combatants.findIndex((c: any) => c.id === "durek")).toBeGreaterThan(1);
    s = await post("prev", {});
    s = await post("remove", { combatantId: "ogre" });
    expect(s.combatants.map((c: any) => c.id)).not.toContain("ogre");
    s = await post("ready", { combatantId: "maren", note: "Toll the Dead when it appears" });
    expect(s.combatants.find((c: any) => c.id === "maren").readied).toMatch(/Toll/);
    const bad = await app.request(`/api/combat/${st.id}/initiative`, { method: "POST", headers: h, body: JSON.stringify({ combatantId: "maren" }) });
    expect(bad.status).toBe(400);
  });
});
