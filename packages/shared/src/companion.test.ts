import { describe, it, expect } from "vitest";
import { parseInitiativeCallout, callsForInitiative, factsFromDmSpeech, contradictionNudges, secretNudges, ruleNudges, combatNudges, concentrationFromSpeech, gateNudges, transcriptMarkdown, transcriptText, extractiveRecap } from "./companion";

describe("companion: spoken initiative", () => {
  it("reads numbers and number words in initiative context", () => {
    expect(parseInitiativeCallout("I got a seventeen.", { awaitingInitiative: true })).toBe(17);
    expect(parseInitiativeCallout("Mine is twelve, with my dex bonus.", { awaitingInitiative: true })).toBe(12);
    expect(parseInitiativeCallout("I rolled a 19!", { awaitingInitiative: true })).toBe(19);
    expect(parseInitiativeCallout("initiative 14")).toBe(14);
    expect(parseInitiativeCallout("twenty one", { awaitingInitiative: true })).toBe(21);
  });
  it("survives real Whisper output from the 4-voice fixture", () => {
    expect(parseInitiativeCallout("minus 12 with my dex bonus.", { awaitingInitiative: true })).toBe(12);
    expect(parseInitiativeCallout("I got a 17.", { awaitingInitiative: true })).toBe(17);
    expect(callsForInitiative("The role for initiative, everyone, the goblins burst out of the brush.")).toBe(true);
    expect(parseInitiativeCallout("I hit it for 7 and then 12 more", { awaitingInitiative: true })).toBeNull();
  });
  it("ignores numbers outside an initiative call", () => {
    expect(parseInitiativeCallout("I got a 17")).toBeNull();
    expect(parseInitiativeCallout("I have 3 potions", { awaitingInitiative: false })).toBeNull();
  });
  it("detects the DM calling for initiative", () => {
    expect(callsForInitiative("Roll for initiative, everyone.")).toBe(true);
    expect(callsForInitiative("Roll for perception.")).toBe(false);
  });
});

describe("companion: canon from the DM's words", () => {
  const f = factsFromDmSpeech("The goblin chief, Grukk, snarls. He promised the mayor 50 gold for your heads. The old hermit Elric watches. He knows where the stolen idol is hidden.");
  it("NPCs, rewards, secrets (DM-only)", () => {
    expect(f.some((x) => x.kind === "npc" && x.name === "Grukk")).toBe(true);
    expect(f.some((x) => x.kind === "npc" && x.name === "Elric")).toBe(true);
    expect(f.find((x) => x.kind === "reward")?.text).toMatch(/50 gold/);
    const s = f.find((x) => x.kind === "secret");
    expect(s?.visibility).toBe("dm");
    expect(s?.text).toMatch(/idol/);
  });
  it("death becomes npc status", () => {
    expect(factsFromDmSpeech("Grukk is dead.", ["Grukk"]).find((x) => x.status === "dead")).toBeTruthy();
  });
  it("quests and places", () => {
    const q = factsFromDmSpeech("The mayor begs you to find the missing children. The rest flee toward the northern ruins.");
    expect(q.some((x) => x.kind === "quest" && /missing children/.test(x.text))).toBe(true);
    expect(q.some((x) => x.kind === "place" && /northern ruins/.test(x.text))).toBe(true);
  });
});

describe("companion: nudges", () => {
  const canon = [
    { kind: "npc", key: "n1", text: "Grukk is dead.", status: "dead", visibility: "table", data: { name: "Grukk" } },
    { kind: "reward", key: "r1", text: "Mayor promised 50 gold.", status: "promised", visibility: "table", data: { name: "Mayor" } },
    { kind: "secret", key: "s1", text: "Elric knows where the stolen idol is hidden.", status: "unrevealed", visibility: "dm" },
  ];
  it("contradiction quotes the canon line", () => {
    const n = contradictionNudges("Grukk walks in and smiles at you.", canon);
    expect(n[0]?.type).toBe("contradiction");
    expect(n[0]?.canon).toEqual(["Grukk is dead."]);
    expect(contradictionNudges("You find Grukk's body.", canon)).toEqual([]);
    expect(contradictionNudges("The Mayor offers 80 gold as a reward.", canon)[0]?.title).toMatch(/Reward/);
  });
  it("forgotten secret when the scene touches it", () => {
    expect(secretNudges("You pass Elric's hut on the road.", canon, "")[0]?.type).toBe("secret");
    expect(secretNudges("You pass a farm.", canon, "")).toEqual([]);
  });
  it("rules: 5e RAW, house rules flagged", () => {
    const hg = ruleNudges("The goblin attacks from the high ledge.", { inCombat: true }).find((n) => n.key === "rule:high-ground")!;
    expect(hg.houseRule).toBe(true);
    expect(hg.detail).toMatch(/RAW/);
    expect(ruleNudges("The goblins burst out of the brush.")[0]?.key).toBe("rule:surprise");
    expect(ruleNudges("It runs away", { inCombat: false }).some((n) => n.key === "rule:opportunity")).toBe(false);
  });
  it("concentration DC from spoken damage", () => {
    expect(concentrationFromSpeech("I cast bless and I'm concentrating on it.")).toBe("bless");
    const n = combatNudges({ text: "That's a hit on Ava, 22 damage.", concentrating: { Ava: "bless" } });
    expect(n[0]?.detail).toMatch(/DC 11/);
    const m = combatNudges({ text: "", combat: { round: 2, turnIndex: 0, combatants: [{ id: "a", name: "Ava", hp: 0, maxHp: 10, isPc: true, conditions: ["poisoned"] }] } });
    expect(m.map((x) => x.title).join()).toMatch(/conditions.*down/);
  });
  it("rate limit, cooldown and mute", () => {
    const c = ["a", "b", "c", "d"].map((k) => ({ key: k, type: "rule" as const }));
    expect(gateNudges(c, { sent: [], muted: [] }, 0)).toHaveLength(3);
    expect(gateNudges(c, { sent: [{ key: "x", at: 0 }, { key: "y", at: 0 }, { key: "z", at: 0 }], muted: [] }, 1000)).toHaveLength(0);
    expect(gateNudges([{ key: "a", type: "rule" }], { sent: [{ key: "a", at: 0 }], muted: [] }, 5 * 60_000)).toHaveLength(0);
    expect(gateNudges(c, { sent: [], muted: ["rule"] }, 0)).toHaveLength(0);
    expect(gateNudges([...c, { key: "k", type: "contradiction" as const }], { sent: [], muted: [] }, 0)[0]?.type).toBe("contradiction");
  });
});

describe("companion: transcript", () => {
  const segs = [
    { id: "1", sessionId: "s", speakerLabel: "dm", speakerName: "DM", start: 0, end: 3, text: "The old hermit Elric watches.", source: "typed" as const, createdAt: "" },
    { id: "2", sessionId: "s", speakerLabel: "p", speakerName: "Ava", start: 65, end: 67, text: "I wave.", source: "phone" as const, createdAt: "" },
  ];
  it("markdown + text with timestamps and speakers", () => {
    expect(transcriptText(segs)).toBe("[0:00] DM: The old hermit Elric watches.\n[1:05] Ava: I wave.\n");
    expect(transcriptMarkdown(segs, { recap: "R" })).toMatch(/## Recap\n\nR[\s\S]*\*\*\[1:05\] Ava:\*\* I wave\./);
    expect(extractiveRecap(segs)).toMatch(/At the table: Ava[\s\S]*Elric/);
  });
});

import { correctNames, matchName } from "./companion";
describe("companion: fuzzy spoken names", () => {
  it("fixes Whisper spellings of known names, leaves other words alone", () => {
    const known = ["Grukk", "Elric", "Ava", "Bram", "Cassandra"];
    expect(correctNames("Okay, the goblin chief, Gruck, snarls at you.", known).text).toBe("Okay, the goblin chief, Grukk, snarls at you.");
    expect(correctNames("the old Hermit Elrich watches", known).text).toBe("the old Hermit Elric watches");
    expect(correctNames("Kassandra's sword", known).text).toBe("Cassandra's sword");
    expect(correctNames("The Goblin and the Dragon", known).text).toBe("The Goblin and the Dragon");
    expect(matchName("Brim", known)).toBe("Bram");
    expect(matchName("Steve", known)).toBeNull();
  });
});
