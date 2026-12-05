import { describe, it, expect } from "vitest";
import { setup, townMap } from "./helpers/referee";

const ruling = (summary: string, cost: string, verdict: "check" | "feasible" = "check") =>
  JSON.stringify({
    verdict,
    summary,
    reason: "Uncertain.",
    ...(verdict === "check" ? { check: { type: "skill", ability: "str", skill: "Athletics", dc: 10, difficulty: "Easy" } } : {}),
    mode: "normal",
    time: { cost },
    onSuccess: "It works.",
    onFailure: "It doesn't.",
    effects: { always: [], success: [], failure: [], failBy5: [] },
  });

async function fightSetup() {
  let next = ruling("shove the cart", "action");
  const s = await setup(() => next);
  townMap(s);
  const fight = (
    await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatants: [
        { id: s.bram.id, name: "Bram", initiative: 20, hp: 24, maxHp: 24, isPc: true },
        { id: s.quinn.id, name: "Quinn", initiative: 15, hp: 24, maxHp: 24, isPc: true },
        { id: "g1", name: "Goblin 1", initiative: 10, hp: 10, maxHp: 10, monsterSlug: "goblin-warrior" },
      ],
    })
  ).body;
  const say = async (token: string, message: string, reply: string) => {
    next = reply;
    s.llm.resetAttempts();
    const r = await s.req("POST", `/sessions/${s.session.id}/chat`, token, { message });
    expect(r.status).toBe(200);
    return r.body.ruling;
  };
  const used = async (id: string) => (await s.req("GET", `/combat/${fight.id}`, s.dm.token)).body.combatants.find((c: any) => c.id === id)?.used ?? {};
  return { ...s, fight, say, used };
}

describe("action economy in combat", () => {
  it("one action per turn: the second is refused (409) until the DM allows it; bonus actions are separate", async () => {
    const s = await fightSetup();
    const first = await s.say(s.player.token, "I shove the cart into the goblin", ruling("shove the cart", "action"));
    expect(first.economy).toEqual({ slot: "action", ok: true });
    expect((await s.req("POST", `/rulings/${first.id}/roll`, s.player.token, {})).status).toBe(200);
    expect(await s.used(s.bram.id)).toMatchObject({ action: 1, notes: ["shove the cart"] });

    const second = await s.say(s.player.token, "Now I kick the barrel at it", ruling("kick the barrel", "action"));
    expect(second.status).toBe("pending");
    expect(second.economy).toMatchObject({ slot: "action", ok: false });
    expect(second.economy.reason).toMatch(/already used their action this turn/);
    const refused = await s.req("POST", `/rulings/${second.id}/roll`, s.player.token, { override: true }); // players can't override
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/already used their action/);
    expect(refused.body.ruling.status).toBe("pending");
    // The DM's "Allow anyway".
    const allowed = await s.req("POST", `/rulings/${second.id}/roll`, s.dm.token, { override: true });
    expect(allowed.status).toBe(200);
    expect(await s.used(s.bram.id)).toMatchObject({ action: 2, notes: ["shove the cart", "kick the barrel (DM allowed)"] });

    // A bonus action is its own slot; a no-roll (feasible) bonus action resolves on the spot and spends it.
    const bonus = await s.say(s.player.token, "I try to gulp a potion while dodging", ruling("drink a potion", "bonus_action", "feasible"));
    expect(bonus.status).toBe("applied");
    expect(await s.used(s.bram.id)).toMatchObject({ bonus: 1 });
    // …and a second no-roll bonus action waits for the DM instead of happening.
    const bonus2 = await s.say(s.player.token, "I try to gulp another potion", ruling("drink another potion", "bonus_action", "feasible"));
    expect(bonus2.status).toBe("pending");
    expect(bonus2.economy).toMatchObject({ slot: "bonus", ok: false });
  });

  it("actions only on your turn, reactions any time once per round; the turn resets the slate", async () => {
    const s = await fightSetup();
    const offTurn = await s.say(s.p2.token, "I try to throw a dagger past the cart", ruling("throw a dagger", "action"));
    expect(offTurn.economy).toMatchObject({ ok: false });
    expect(offTurn.economy.reason).toMatch(/isn't Quinn's turn/);
    expect((await s.req("POST", `/rulings/${offTurn.id}/roll`, s.p2.token, {})).status).toBe(409);
    const react = await s.say(s.p2.token, "I try to duck behind the cart as it swings", ruling("duck behind the cart", "reaction"));
    expect(react.economy).toEqual({ slot: "reaction", ok: true });
    expect((await s.req("POST", `/rulings/${react.id}/roll`, s.p2.token, {})).status).toBe(200);
    const react2 = await s.say(s.p2.token, "I try to duck behind the cart again", ruling("duck again", "reaction"));
    expect(react2.economy.reason).toMatch(/already used their reaction this round/);
    // Free actions and non-combat time are never gated.
    const free = await s.say(s.p2.token, "I try to shout a warning over the din", ruling("shout a warning", "free", "feasible"));
    expect(free.status).toBe("applied");
    expect(free.economy).toBeNull();
    // Quinn's turn: everything back.
    await s.req("POST", `/combat/${s.fight.id}/next`, s.dm.token);
    expect(await s.used(s.quinn.id)).toEqual({});
    const now = await s.say(s.p2.token, "I try to throw a dagger past the cart", ruling("throw a dagger", "action"));
    expect(now.economy).toEqual({ slot: "action", ok: true });
  });

  it("the DM tracker endpoint spends, restores and grants slots; players get 403", async () => {
    const s = await fightSetup();
    const url = `/combat/${s.fight.id}/economy`;
    expect((await s.req("POST", url, s.player.token, { combatantId: s.bram.id, slot: "action", op: "restore" })).status).toBe(403);
    expect((await s.req("POST", url, s.player.token, { combatantId: s.bram.id, slot: "action", op: "grant" })).status).toBe(403);
    expect((await s.req("POST", url, s.dm.token, { combatantId: s.bram.id, slot: "nap" })).status).toBe(400);
    expect((await s.req("POST", url, s.dm.token, { combatantId: "nobody", slot: "action" })).status).toBe(404);
    expect((await s.req("POST", url, s.dm.token, { combatantId: s.bram.id, slot: "action", op: "spend", note: "Dodge" })).status).toBe(200);
    expect(await s.used(s.bram.id)).toMatchObject({ action: 1, notes: ["Dodge"] });
    const blocked = await s.say(s.player.token, "I try to tackle the goblin off the cart", ruling("attack", "action"));
    expect(blocked.economy.ok).toBe(false);
    // Action Surge: the DM grants a second action and the card can be rolled.
    const g = await s.req("POST", url, s.dm.token, { combatantId: s.bram.id, slot: "action", op: "grant" });
    expect(g.status).toBe(200);
    expect(g.body.combatants.find((c: any) => c.id === s.bram.id).used.extra).toEqual({ action: 1 });
    expect((await s.req("POST", `/rulings/${blocked.id}/roll`, s.player.token, {})).status).toBe(200);
    // Restore undoes a spend.
    await s.req("POST", url, s.dm.token, { combatantId: s.bram.id, slot: "action", op: "restore" });
    expect((await s.used(s.bram.id)).action).toBe(1);
    // Players can read the tracker (their view of the fight carries the spent slots).
    const pv = (await s.req("GET", `/combat/${s.fight.id}`, s.player.token)).body;
    expect(pv.combatants.find((c: any) => c.id === s.bram.id).used.action).toBe(1);
  });
});
