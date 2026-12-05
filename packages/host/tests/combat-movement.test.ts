import { describe, it, expect, afterEach } from "vitest";
import { cleanups, setup, townMap } from "./helpers/referee";
import { combatContextLine, mapContextLine } from "../src/ai/map-tools";
import { getActiveMap, saveMap } from "../src/services/battlemap";

describe("movement in a fight without a battle map", () => {
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("fills speed from stats (30 ft default) and the DM spends / gives back / Dashes by hand", async () => {
    const s = await setup(() => "ok");
    const start = await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatants: [
        { id: s.bram.id, name: "Bram", initiative: 20, hp: 24, maxHp: 24, isPc: true },
        { id: "z1", name: "Zombie", initiative: 5, hp: 15, maxHp: 15, monsterSlug: "zombie" },
        { id: "npc", name: "Old Tom", initiative: 3, hp: 4, maxHp: 4 },
        { id: "fast", name: "Courier", initiative: 2, hp: 4, maxHp: 4, speedFt: 40 },
      ],
    });
    expect(start.status).toBe(201);
    const speed = (st: any, id: string) => st.combatants.find((c: any) => c.id === id).speedFt;
    expect(speed(start.body, s.bram.id)).toBe(30);
    expect(speed(start.body, "z1")).toBe(20); // SRD zombie: Speed 20 ft.
    expect(speed(start.body, "npc")).toBe(30);
    expect(speed(start.body, "fast")).toBe(40);
    const id = start.body.id;
    const move = (body: any, token = s.dm.token) => s.req("POST", `/combat/${id}/economy`, token, { combatantId: s.bram.id, slot: "movement", ...body });
    const used = (r: any) => r.body.combatants.find((c: any) => c.id === s.bram.id).used ?? {};

    expect(used(await move({ op: "spend", ft: 10 })).moveFt).toBe(10);
    expect(used(await move({ op: "spend" })).moveFt).toBe(15); // 5 ft per tap by default
    expect(used(await move({ op: "restore", ft: 5 })).moveFt).toBe(10);
    expect(used(await move({ op: "spend", ft: 100 })).moveFt).toBe(30); // never past speed
    const dash = await move({ op: "grant" });
    expect(used(dash).dashFt).toBe(30);
    expect((await move({ op: "spend" }, s.player.token)).status).toBe(403); // DM control
    // Players see the feet moved (public view).
    const pub = await s.req("GET", `/combat/${id}`, s.player.token);
    expect(used(pub)).toMatchObject({ moveFt: 30, dashFt: 30 });
    // Next time Bram is up, movement is fresh.
    for (let i = 0; i < 4; i++) await s.req("POST", `/combat/${id}/next`, s.dm.token);
    const again = await s.req("GET", `/combat/${id}`, s.dm.token);
    expect(again.body.turnIndex).toBe(0);
    expect(used(again).moveFt ?? 0).toBe(0);
  });

  it("the AI DM's per-turn context says what the combatant who is up has left", async () => {
    const s = await setup(() => "ok");
    const start = await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatants: [
        { id: s.bram.id, name: "Bram", initiative: 20, hp: 24, maxHp: 24, isPc: true },
        { id: "z1", name: "Zombie", initiative: 5, hp: 15, maxHp: 15, monsterSlug: "zombie" },
      ],
    });
    const id = start.body.id;
    await s.req("POST", `/combat/${id}/economy`, s.dm.token, { combatantId: s.bram.id, slot: "action", op: "spend", note: "Attack" });
    await s.req("POST", `/combat/${id}/economy`, s.dm.token, { combatantId: s.bram.id, slot: "movement", op: "spend", ft: 10 });
    expect(combatContextLine(s.campaign.id, s.db)).toContain("Bram has left this turn: action ✗, bonus action ✓, reaction ✓, movement 20/30 ft.");
    await s.req("POST", `/combat/${id}/economy`, s.dm.token, { combatantId: s.bram.id, slot: "action", op: "grant" });
    expect(combatContextLine(s.campaign.id, s.db)).toContain("action 1/2");
    await s.req("POST", `/combat/${id}/next`, s.dm.token);
    expect(combatContextLine(s.campaign.id, s.db)).toContain("Zombie has left this turn: action ✓, bonus action ✓, reaction ✓, movement 20/20 ft.");

    // On a battle map the token's measured movement counts.
    await s.req("POST", `/combat/${id}/next`, s.dm.token);
    townMap(s);
    await s.req("POST", `/combat/${id}/hp`, s.dm.token, { combatantId: "z1", hp: 14 }); // any update syncs the map
    const m = getActiveMap(s.db, s.campaign.id)!;
    const tok = m.tokens.find((t) => t.combatantId === s.bram.id)!;
    expect(tok).toBeTruthy();
    saveMap(s.db, { ...m, tokens: m.tokens.map((t) => (t.id === tok.id ? { ...t, speedFt: 30, movedFt: 25 } : t)) });
    const line = mapContextLine(s.db, s.campaign.id);
    expect(line.match(/has left this turn/g)).toHaveLength(1); // one compact line
    expect(line).toContain("Bram has left this turn: action ✓, bonus action ✓, reaction ✓, movement 5/30 ft.");
  });
});
