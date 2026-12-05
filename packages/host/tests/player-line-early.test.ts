import { describe, it, expect } from "vitest";
import { setup, GOOD } from "./helpers/referee";
import { listEvents } from "../src/services/event-log";

/** A reload while the DM is "Consulting the rules…" must still show the line the player just sent. */
describe("player line is logged when the turn starts", () => {
  it("is in the log during the referee ruling, and only once after the turn", async () => {
    const LINE = "I climb the rain barrel onto the stable roof.";
    let seenDuringRuling: number | null = null;
    let sid = "";
    let dbRef: any = null;
    const s = await setup(() => {
      if (seenDuringRuling === null && dbRef) seenDuringRuling = listEvents(dbRef, sid).filter((e: any) => e.kind === "player_message" && e.payload?.text === LINE).length;
      return GOOD;
    });
    sid = s.session.id;
    dbRef = s.db;
    const r = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: LINE });
    expect(r.status).toBe(200);
    expect(seenDuringRuling).toBe(1);
    const lines = (await s.events(s.dm.token)).filter((e) => e.kind === "player_message" && e.payload?.text === LINE);
    expect(lines).toHaveLength(1);
  });

  it("logs a plain (non-referee) action exactly once", async () => {
    const s = await setup(() => GOOD);
    const LINE = "I greet the innkeeper.";
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: LINE });
    const lines = (await s.events(s.dm.token)).filter((e) => e.kind === "player_message" && e.payload?.text === LINE);
    expect(lines).toHaveLength(1);
  });
});
