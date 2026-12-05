import { describe, it, expect, afterEach } from "vitest";
import { subscribe } from "../src/services/realtime";
import { getActiveMap, saveMap } from "../src/services/battlemap";
import { recordCombat } from "../src/routes/table";
import { cleanups, setup, townMap } from "./helpers/referee";

const chatter = () => "ok";

describe("combat tracker portraits use the map's token art", () => {
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("PCs, SRD monsters and NPCs get the same art as their tokens on every combat update", async () => {
    const s = await setup(chatter);
    const m = townMap(s);
    saveMap(s.db, { ...m, tokens: [...m.tokens, { id: "t-tom", name: "Old Tom", kind: "npc", x: 3, y: 3, size: 1, artUrl: "/api/art/npcs/old-tom.webp" }] });
    const seen: any[] = [];
    const unsub = subscribe(s.campaign.id, (msg) => msg.type === "combat" && seen.push(msg.state));
    const start = await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, {
      combatants: [
        { id: s.bram.id, name: "Bram", initiative: 15, hp: 24, maxHp: 24, ac: 14, isPc: true },
        { id: "g1", name: "Goblin 1", initiative: 12, hp: 10, maxHp: 10, ac: 15, monsterSlug: "goblin-warrior" },
        { id: "tom", name: "Old Tom", initiative: 9, hp: 4, maxHp: 4, ac: 10 },
        { id: "x", name: "Hooded Stranger", initiative: 5, hp: 9, maxHp: 9, ac: 11 },
      ],
    });
    expect(start.status).toBe(201);
    unsub();
    const tokens = getActiveMap(s.db, s.campaign.id)!.tokens;
    const art = (st: any, id: string) => st.combatants.find((c: any) => c.id === id)?.displayArtUrl;
    for (const st of [start.body, seen.at(-1)]) {
      expect(art(st, s.bram.id)).toBe(tokens.find((t) => t.characterId === s.bram.id)!.artUrl);
      expect(art(st, "g1")).toBe(tokens.find((t) => t.name === "Goblin 1")!.artUrl);
      expect(art(st, "g1")).toMatch(/goblin/);
      expect(art(st, "tom")).toBe("/api/art/npcs/old-tom.webp");
      expect(art(st, "x")).toBeTruthy(); // no token yet / NPC bust — never "?"
    }
    expect(art(start.body, s.bram.id)).toBeTruthy();

    // Realtime / AI paths record raw states without any art: the tracker still gets portraits.
    const raw = { ...start.body, combatants: start.body.combatants.map(({ displayArtUrl: _d, ...c }: any) => c) };
    const seen2: any[] = [];
    const unsub2 = subscribe(s.campaign.id, (msg) => msg.type === "combat" && seen2.push(msg.state));
    recordCombat(s.db, s.campaign.id, raw);
    unsub2();
    expect(art(seen2[0], "g1")).toBe(art(start.body, "g1"));
    expect(art(seen2[0], "tom")).toBe("/api/art/npcs/old-tom.webp");
    expect(art(seen2[0], s.bram.id)).toBe(art(start.body, s.bram.id));
  });
});
