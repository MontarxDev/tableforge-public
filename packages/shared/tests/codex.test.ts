import { describe, it, expect } from "vitest";
import {
  codexKey,
  baseCreatureName,
  playerCodexView,
  pickNpcPortrait,
  parseDisposition,
  dispositionLabel,
  templateRecap,
  parseRecapJson,
  recapPlainText,
  speakerForParagraph,
  speakersForParagraphs,
  NPC_PRESETS,
  CODEX_LABELS,
  type CodexEntry,
} from "../src";

const base = (p: Partial<CodexEntry>): CodexEntry => ({ id: "1", campaignId: "c", kind: "npc", key: "k", title: "T", summary: "", hidden: false, createdAt: "", updatedAt: "", ...p });

describe("codex helpers", () => {
  it("keys match the voice system's npc ids and strip articles/accents", () => {
    expect(codexKey("The Rusty Flagon")).toBe("rusty-flagon");
    expect(codexKey("Maëve  Thornbury")).toBe("maeve-thornbury");
    expect(baseCreatureName("Goblin Warrior 2")).toBe("Goblin Warrior");
    expect(baseCreatureName("Orc (B)")).toBe("Orc");
    expect(baseCreatureName("Bandit #3")).toBe("Bandit");
  });

  it("dispositions parse words and clamp numbers", () => {
    expect(parseDisposition("friendly")).toBe(1);
    expect(parseDisposition("openly hostile")).toBe(-2);
    expect(parseDisposition("wary")).toBe(-1);
    expect(parseDisposition(9)).toBe(2);
    expect(parseDisposition("")).toBeUndefined();
    expect(dispositionLabel(0)).toBe("Indifferent");
  });

  it("player view drops hidden entries, secrets, hidden objectives and unearned creature stats", () => {
    expect(playerCodexView(base({ hidden: true }))).toBeNull();
    expect(playerCodexView(base({ secret: "spy" }))!.secret).toBeUndefined();
    const q = playerCodexView(base({ kind: "quest", quest: { status: "active", objectives: [{ id: "a", text: "x", done: false }, { id: "b", text: "y", done: false, hidden: true }] } }))!;
    expect(q.quest!.objectives.map((o) => o.text)).toEqual(["x"]);
    const stats = { size: "Small", type: "fey", ac: 15, hp: 10, cr: "1/4" };
    const seen = playerCodexView(base({ kind: "creature", creature: { knowledge: 1, encountered: 0, defeated: 0, learned: [], stats } }))!;
    expect(seen.creature!.stats).toBeUndefined();
    const fought = playerCodexView(base({ kind: "creature", creature: { knowledge: 2, encountered: 1, defeated: 0, learned: [], stats } }))!;
    expect(fought.creature!.stats).toEqual({ size: "Small", type: "fey" });
    const won = playerCodexView(base({ kind: "creature", creature: { knowledge: 3, encountered: 1, defeated: 1, learned: [], stats } }))!;
    expect(won.creature!.stats).toEqual(stats);
  });

  it("offline NPC portraits pick the closest bust or species × class portrait", () => {
    expect(NPC_PRESETS).toHaveLength(16);
    expect(pickNpcPortrait({ name: "Borin", role: "innkeeper" }).url).toBe("/api/art/npcs/innkeeper.webp");
    // Gender-aware presets and whole-word role matching.
    expect(pickNpcPortrait({ name: "Wren", role: "sailor", description: "she squints at the horizon" }).preset).toBe("sailor");
    expect(pickNpcPortrait({ name: "Brann", role: "sailor", description: "he hauls rope" }).preset).not.toBe("sailor");
    expect(pickNpcPortrait({ name: "Ysolde", species: "human", role: "noble", description: "a stern lady" }).preset).toBe("commoner-woman");
    expect(pickNpcPortrait({ name: "Wisp", role: "ghost" }).preset).not.toBe("innkeeper");
    expect(pickNpcPortrait({ name: "Maeve", species: "human", role: "innkeeper", description: "she wipes the bar" }).url).toBe("/api/art/npcs/commoner-woman.webp");
    expect(pickNpcPortrait({ name: "Brother Aldous", role: "temple priest" }).url).toBe("/api/art/npcs/priest.webp");
    expect(pickNpcPortrait({ name: "Grizzle", species: "dwarf", role: "guard captain" }).url).toBe("/api/art/npcs/guard-captain.webp");
    expect(pickNpcPortrait({ name: "Sir Kael", species: "dragonborn", role: "knight" }).url).toBe("/api/art/portraits/dragonborn-fighter.webp");
    expect(pickNpcPortrait({ name: "Vex", species: "tiefling", role: "pickpocket" }).url).toBe("/api/art/npcs/street-rogue.webp");
    expect(pickNpcPortrait({ name: "Lady Seraphine", role: "duchess" }).url).toBe("/api/art/npcs/noble-lady.webp");
    expect(pickNpcPortrait({ name: "Nobody" }).url).toMatch(/^\/api\/art\/npcs\//);
    // A human caravan master must not get the halfling merchant bust.
    expect(pickNpcPortrait({ name: "Thorne", species: "human", role: "caravan master", description: "weathered, thick gray beard" }).url).toBe("/api/art/npcs/hermit.webp");
  });

  it("template recap builds 4-8 beats from logged events", () => {
    const r = templateRecap(
      [
        { kind: "assistant_message", payload: { text: "Rain lashes the road as you reach the crossroads inn." } },
        { kind: "codex_event", payload: { type: "place", title: "The Rusty Flagon", artUrl: "/api/art/scenes/tavern.webp" } },
        { kind: "codex_event", payload: { type: "npc", title: "Maeve", role: "innkeeper", artUrl: "/api/art/npcs/innkeeper.webp" } },
        { kind: "codex_event", payload: { type: "creature-defeated", title: "Goblin", artUrl: "/api/art/monsters/goblin.webp" } },
        { kind: "assistant_message", payload: { text: "A cloaked figure slips out into the storm. Do you follow?" } },
      ],
      { campaignName: "Lantern Road" },
    );
    expect(r.title).toBe("Previously in Lantern Road…");
    expect(r.beats.length).toBeGreaterThanOrEqual(4);
    expect(r.beats[0].title).toBe("Where it began");
    expect(r.beats.at(-1)!.text).toMatch(/cloaked figure/);
    expect(r.beats.map((b) => b.artUrl).filter(Boolean)).toEqual(["/api/art/scenes/tavern.webp", "/api/art/npcs/innkeeper.webp", "/api/art/monsters/goblin.webp"]);
    expect(recapPlainText(r)).toMatch(/^Previously in Lantern Road… Rain lashes/);
    expect(templateRecap([]).beats[0].title).toBe("A tale yet untold");
  });

  it("parses LLM recap JSON inside code fences", () => {
    const j = parseRecapJson('Sure!\n```json\n{"title":"Previously…","beats":[{"title":"A","text":"One."},{"title":"B","text":"Two.","art":"a1"}]}\n```');
    expect(j!.beats).toHaveLength(2);
    expect(j!.beats[1].art).toBe("a1");
    expect(parseRecapJson("no json here")).toBeNull();
  });

  it("finds the NPC speaking in a paragraph", () => {
    const npcs = [{ npcId: "maeve-thornbury", title: "Maeve Thornbury" }, { npcId: "gorrim", title: "Gorrim" }];
    expect(speakerForParagraph('Maeve looks up. "Rooms are two silver."', npcs)?.npcId).toBe("maeve-thornbury");
    expect(speakerForParagraph("Maeve looks up and says nothing.", npcs)).toBeNull();
    expect(speakerForParagraph('<npc name="Gorrim">"Move along."</npc>', npcs)?.npcId).toBe("gorrim");
    const who = speakersForParagraphs(["Lantern light swings as Gorrim whirls around.", '"Who in the Nine Hells are you?" he growls.', 'A guard by the gate yells "Halt!"'], npcs);
    expect(who.map((w) => w?.npcId ?? null)).toEqual([null, "gorrim", null]);
  });
});

describe("speakersFromSegments", () => {
  it("uses voice segments for exact attribution and falls back to the heuristic", async () => {
    const { speakersFromSegments } = await import("../src/codex");
    const faces = [
      { npcId: "captain-elandor-vale", title: "Captain Elandor Vale", artUrl: "/v.webp" },
      { npcId: "thorne-blackwood", title: "Thorne Blackwood", artUrl: "/t.webp" },
    ];
    const paras = ["Thorne glances at the officer, who frowns. \"Voss, eh? That name turns up too often.\"", "Thorne mutters, \"Not again.\"", "Rain falls."];
    const segs = [
      { kind: "narration", text: "Thorne glances at the officer, who frowns." },
      { kind: "npc", npcId: "vale", name: "Vale", text: "\"Voss, eh? That name turns up too often.\"" },
    ];
    const out = speakersFromSegments(paras, faces, segs);
    expect(out.map((x) => x?.title ?? null)).toEqual(["Captain Elandor Vale", "Thorne Blackwood", null]);
    // Without segments the heuristic would credit Thorne (named in the paragraph).
    expect(speakersFromSegments(paras, faces, null)[0]?.title).toBe("Thorne Blackwood");
  });
});

describe("npcShortName", () => {
  it("skips titles", async () => {
    const { npcShortName } = await import("../src/codex");
    expect(npcShortName("Captain Elandor Vale")).toBe("Elandor");
    expect(npcShortName("Old Tam")).toBe("Tam");
    expect(npcShortName("Lira")).toBe("Lira");
    expect(npcShortName("The Duke")).toBe("Duke");
  });
});

describe("isPlaceholderName", () => {
  it("spots descriptive stand-ins, not proper names", async () => {
    const { isPlaceholderName } = await import("../src/codex");
    expect(isPlaceholderName("Scarred Man")).toBe(true);
    expect(isPlaceholderName("the Hooded Figure")).toBe(true);
    expect(isPlaceholderName("Old Elf")).toBe(true);
    expect(isPlaceholderName("Garrick Vane")).toBe(false);
    expect(isPlaceholderName("Old Tam")).toBe(false);
    expect(isPlaceholderName("Bess")).toBe(false);
  });
});


describe("journal labels", () => {
  it("labels the journal in plain table language", () => {
    expect(CODEX_LABELS).toMatchObject({
      quest: "Quests",
      npc: "NPCs",
      place: "Locations",
      item: "Loot",
    });
  });
});
