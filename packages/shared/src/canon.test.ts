import { describe, it, expect } from "vitest";
import { auditRecapBeats, canonRecapText, coinsInText, detectTravel, isTravelIntent, ledgerPromptBlock, ledgerRecapBeats, rewardPromisesFromText, type CanonEntry } from "./canon";

const entry = (p: Partial<CanonEntry> & Pick<CanonEntry, "kind" | "text">, i = 0): CanonEntry => ({
  id: `e${i}`,
  campaignId: "c",
  sessionId: "s1",
  key: `${p.kind}:${i}`,
  source: "test",
  visibility: "table",
  createdAt: `2026-10-06T10:00:0${i}Z`,
  updatedAt: `2026-10-06T10:00:0${i}Z`,
  ...p,
});

const LEDGER: CanonEntry[] = [
  entry({ kind: "npc", text: "Met Marta Hobb, innkeeper of the Bent Nail.", status: "friendly" }, 0),
  entry({ kind: "reward", text: "Marta Hobb promised 25 gp for bringing Old Wendel home: “Bring him home and 25 gold is yours.”", status: "promised" }, 1),
  entry({ kind: "combat", text: "Fight vs Goblin Warrior ×4: ended with Goblin Warrior 1, Goblin Warrior 2, Goblin Warrior 3 untouched and Goblin Warrior 4 wounded (3/10 HP) still standing.", status: "ended" }, 2),
  entry({ kind: "place", text: "The party is at The road up Chapel Hill.", status: "current" }, 3),
];

describe("canon ledger — coins and promises", () => {
  it("reads numeric and worded coin amounts", () => {
    expect(coinsInText("She offers 25 gp and free rooms")).toEqual([{ amount: 25, unit: "gp" }]);
    expect(coinsInText("twenty-five gold crowns to any honest soul")).toEqual([{ amount: 25, unit: "gp" }]);
    expect(coinsInText("a hundred silver pieces")).toEqual([{ amount: 100, unit: "sp" }]);
  });

  it("finds a promised reward in an NPC line but ignores tavern prices", () => {
    const segs = [
      { kind: "narration", text: "Marta wrings her apron." },
      { kind: "npc", name: "Marta Hobb", text: "Bring Wendel home safe and I'll pay you 25 gold, and free rooms besides." },
      { kind: "narration", text: "Behind the bar, a mug of ale costs 4 cp." },
    ];
    const got = rewardPromisesFromText(segs.map((s) => s.text).join(" "), { segments: segs });
    expect(got).toHaveLength(1);
    expect(got[0].who).toBe("Marta Hobb");
    expect(got[0].coins).toEqual([{ amount: 25, unit: "gp" }]);
    expect(rewardPromisesFromText("The room costs 5 sp a night.")).toEqual([]);
  });

  it("attributes a narrated offer to a known name", () => {
    const got = rewardPromisesFromText("Marta Hobb leans in. She offers 25 gp if you bring the old man home.", { knownNames: ["Marta Hobb", "Dunstan Coll"] });
    expect(got[0]?.who).toBe("Marta Hobb");
  });
});

describe("canon ledger — prompt block", () => {
  it("is compact, grouped and tells the model not to invent", () => {
    const block = ledgerPromptBlock(LEDGER);
    expect(block).toMatch(/CANON LEDGER/);
    expect(block).toMatch(/Rewards & promises:\n- \[promised\] Marta Hobb promised 25 gp/);
    expect(block).toMatch(/still standing/);
    expect(block).toMatch(/instead of inventing/);
    expect(block.length).toBeLessThan(1600);
  });

  it("skips deleted entries and labels DM-only ones", () => {
    const block = ledgerPromptBlock([...LEDGER, entry({ kind: "note", text: "The reeve is lying.", visibility: "dm" }, 5), entry({ kind: "note", text: "gone", deleted: true }, 6)]);
    expect(block).toMatch(/The reeve is lying\. \(DM only/);
    expect(block).not.toMatch(/gone/);
  });

  it("stays under the cap with many entries", () => {
    const many = Array.from({ length: 40 }, (_, i) => entry({ kind: "npc", text: `Met Villager Number ${i} who has a long and winding description of their life.` }, i % 10));
    expect(ledgerPromptBlock(many, { max: 900 }).length).toBeLessThanOrEqual(900);
  });
});

describe("recap honesty (B11)", () => {
  const corpus = "DM: Marta Hobb says she'll pay 25 gold. Goblins attack on the road. The DM ended the fight. Wendel is missing.";
  const scrub = (t: string) => t.split(/(?<=[.!?])\s+/).filter((s) => !/cold lady|candle priest/i.test(s)).join(" ");

  it("drops an invented rout and a leaked secret, keeps true beats, re-adds the reward", () => {
    const beats = [
      { title: "The Bent Nail", text: "You met Marta Hobb in the Bent Nail." },
      { title: "Goblins routed", text: "The goblins shrieked and fled into the night." },
      { title: "Whispers", text: "Wendel had gone to face the Cold Lady and the candle priest." },
      { title: "Where we left off", text: "You stand on the road up Chapel Hill." },
    ];
    const { beats: out, audit } = auditRecapBeats(beats, { ledger: LEDGER, corpus, scrub, knownNames: ["Tomas", "Rhea"] });
    const all = out.map((b) => b.text).join(" ");
    expect(all).not.toMatch(/fled|cold lady|candle priest/i);
    expect(all).toMatch(/25 gp/);
    expect(audit.dropped.map((d) => d.reason).join(" ")).toMatch(/fled|secret/);
    expect(out[out.length - 1].title).toBe("Where we left off");
  });

  it("drops invented kills, unknown names and invented coin amounts", () => {
    const beats = [
      { title: "Victory", text: "You slew every goblin on the road." },
      { title: "A stranger", text: "You met Lord Varrick at the crossroads." },
      { title: "Rich", text: "Marta paid you 100 gp on the spot." },
      { title: "Marta", text: "Marta Hobb begged you to find Wendel." },
    ];
    const { beats: out, audit } = auditRecapBeats(beats, { ledger: LEDGER, corpus, scrub });
    expect(out.map((b) => b.title)).toContain("Marta");
    expect(out.map((b) => b.title)).not.toContain("Victory");
    expect(out.map((b) => b.title)).not.toContain("A stranger");
    expect(out.map((b) => b.title)).not.toContain("Rich");
    expect(audit.dropped).toHaveLength(3);
  });

  it("only fight outcomes about foes count (\"you fled the rain\" is fine)", () => {
    const { audit } = auditRecapBeats([{ title: "A storm", text: "You fled the rain into the Bent Nail." }], { ledger: LEDGER, corpus });
    expect(audit.dropped).toHaveLength(0);
  });

  it("allows a kill the engine recorded", () => {
    const led = [...LEDGER, entry({ kind: "combat", text: "Fight vs Wolf: Wolf was slain. The fight ended with every foe down.", status: "ended" }, 7)];
    const { audit } = auditRecapBeats([{ title: "Wolf", text: "You slew the wolf." }], { ledger: led, corpus: "wolf" });
    expect(audit.dropped).toHaveLength(0);
  });

  it("ledger-only recap is built from facts and never from DM-only entries", () => {
    const beats = ledgerRecapBeats([...LEDGER, entry({ kind: "note", text: "Secret DM note", visibility: "dm" }, 8)], { firstNarration: "Rain hammers the Bent Nail.", lastNarration: "The road climbs into the dusk." });
    const all = beats.map((b) => b.text).join(" ");
    expect(all).toMatch(/25 gp/);
    expect(all).toMatch(/still standing/);
    expect(all).not.toMatch(/Secret DM note/);
    expect(beats[0].title).toBe("Where it began");
    expect(beats[beats.length - 1].title).toBe("Where we left off");
  });
});

describe("recap audit vs live-model phrasing", () => {
  it("Title Case beat titles and plurals of logged words are not invented names; ledger facts read like a recap", () => {
    const ledger = [
      { id: "c", campaignId: "x", sessionId: "s", kind: "combat", key: "combat:1", text: "Fight vs Goblin Warrior ×2 at The Bent Nail: Goblin Warrior 1, Goblin Warrior 2 were slain; ended with every foe down.", status: "ended", source: "engine", visibility: "table", createdAt: "1", updatedAt: "1", data: { foes: [{ name: "Goblin Warrior 1" }, { name: "Goblin Warrior 2" }] } },
    ] as any;
    const { beats, audit } = auditRecapBeats(
      [
        { title: "Goblin Ambush", text: "Two Goblin Warriors attack. You deal the killing blows, ending the battle with every foe down." },
        { title: "Spied on the Rooftops", text: "You leap onto the chandelier and swing across to the window." },
        { title: "Grizznak's Revenge", text: "Grizznak swore revenge on you." },
      ],
      { ledger, corpus: "The Bent Nail. You leap onto the chandelier and swing to the window. Goblin Warrior 1 attacks." },
    );
    expect(beats.map((b) => b.title)).toEqual(["Goblin Ambush", "Spied on the Rooftops"]);
    expect(audit.dropped.map((d) => d.title)).toEqual(["Grizznak's Revenge"]);
    expect(canonRecapText(ledger[0])).toBe("At The Bent Nail you fought Goblin Warrior ×2 — Goblin Warrior 1, Goblin Warrior 2 were slain; ended with every foe down.");
  });
});

describe("scene travel detection (B9)", () => {
  const current = { id: "tavern", title: "The Bent Nail" };
  const next = [{ id: "road", title: "The road up Chapel Hill", when: "the party sets out for Chapel Hill" }];
  const others = [{ id: "cave", title: "Grizznak's cave", when: "they follow the goblin tracks to the cave" }, { id: "crypt", title: "The chapel crypt" }];

  it("high confidence when the narration arrives somewhere named", () => {
    const sig = detectTravel({
      playerText: "We leave the Bent Nail and head up Chapel Hill.",
      narration: "You set out into the rain. An hour later you reach the hill road, where Chapel Hill rises dark against the dusk.",
      current,
      next,
      others,
    });
    expect(sig?.sceneId).toBe("road");
    expect(sig?.confidence).toBe("high");
  });

  it("low confidence (DM chip) when the player only says they're leaving", () => {
    const sig = detectTravel({ playerText: "Let's head to Chapel Hill.", narration: "Marta nods and hands you a lantern for the road.", current, next, others });
    expect(sig?.sceneId).toBe("road");
    expect(sig?.confidence).toBe("low");
  });

  it("no signal for talk that stays put", () => {
    expect(detectTravel({ playerText: "I ask Marta about the candles.", narration: "Marta sighs and pours you a drink.", current, next, others })).toBeNull();
    expect(detectTravel({ playerText: "Before we leave, I ask the reeve about the tracks.", narration: "The reeve shifts in his seat.", current, next, others })).toBeNull();
  });

  it("a set_scene title is a strong tool signal", () => {
    const sig = detectTravel({ playerText: "Onward.", narration: "You walk on.", current, next, others, toolPlaces: ["Road up Chapel Hill"] });
    expect(sig?.sceneId).toBe("road");
  });

  it("NPC dialogue about the road is not the party travelling (live smoke false positive)", () => {
    const narration = `You find nothing of value in the goblins' pockets. "The reward stands, dear heart," Marta says. "If you head up Chapel Hill and bring Wendel home, every crown is yours."`;
    expect(detectTravel({ playerText: "I check the goblins' pockets and ask Marta if the reward still stands.", narration, current, next, others })).toBeNull();
    const npc = `Marta nods. <npc name="Marta Hobb">You set off up Chapel Hill at first light, then.</npc>`;
    expect(detectTravel({ playerText: "What should we do?", narration: npc, current, next, others })).toBeNull();
  });

  it("isTravelIntent", () => {
    expect(isTravelIntent("We leave the inn")).toBe(true);
    expect(isTravelIntent("I ask about the candles")).toBe(false);
  });
});
