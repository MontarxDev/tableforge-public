import { describe, it, expect, vi } from "vitest";
import { soundsLikeTakingAJob, tableHints, QUEST_HINT } from "../src/ai/table-hints";
import { runDmTurn } from "../src/ai/loop";

describe("quest-acceptance hint", () => {
  it("fires when the party takes a job, even while haggling", () => {
    for (const t of [
      "Fine, Marta — we'll find who's stealing the chapel candles. What's it pay?",
      "Alright, Reeve Odo, we'll track down whoever is raiding the sheepfolds. Half up front?",
      "Count us in. We'll escort the caravan to Harrowgate.",
      "Deal. Fifty gold and we bring your brother back.",
      "Leave it to us, we'll look into the disappearances.",
    ])
      expect(soundsLikeTakingAJob(t), t).toBe(true);
  });
  it("stays quiet for ordinary actions and fights", () => {
    for (const t of [
      "I draw my longsword and charge the nearest goblin!",
      "We'll attack them from the ridge.",
      "We search the bodies for anything valuable.",
      "What does the Prone condition do?",
      "We'll rest here tonight.",
    ])
      expect(soundsLikeTakingAJob(t), t).toBe(false);
  });
  it("only when journal_update is offered", () => {
    expect(tableHints("Deal, we'll find the thief.", ["journal_update"])).toEqual([QUEST_HINT]);
    expect(tableHints("Deal, we'll find the thief.", ["roll_dice"])).toEqual([]);
  });
  it("the DM turn appends it to the player's line", async () => {
    const chatCompletion = vi.fn(async () => ({ choices: [{ message: { role: "assistant", content: "Marta beams. She already has a list of names she wants you to check." } }] }));
    await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "Deal — we'll find your thief. What's it pay?" },
      {
        ollama: { chatCompletion } as any,
        loadContext: async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_outline" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null }),
        appendEvents: async () => {},
      },
    );
    const msgs = (chatCompletion.mock.calls[0] as any)[0].messages;
    expect(msgs[1].content).toContain("call journal_update");
  });
});

describe("empty replies and capitalised text calls", () => {
  const ctx = async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_outline" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null });
  it("an empty reply gets one nudge instead of reaching the table blank", async () => {
    let n = 0;
    const chatCompletion = vi.fn(async () => ({ choices: [{ message: { role: "assistant", content: n++ === 0 ? "" : "Marta nods slowly. The chapel keys still jingle at her belt as she waits for you to speak." } }] }));
    const out = await runDmTurn({ sessionId: "s1", userId: "u1", playerText: "Hello?" }, { ollama: { chatCompletion } as any, loadContext: ctx, appendEvents: async () => {} });
    expect(out.assistantText).toBe("Marta nods slowly. The chapel keys still jingle at her belt as she waits for you to speak.");
    expect(chatCompletion).toHaveBeenCalledTimes(2);
    expect(JSON.stringify((chatCompletion.mock.calls[1] as any)[0].messages.at(-1))).toContain("Your reply was empty");
  });
  it("never posts an empty message", async () => {
    const chatCompletion = vi.fn(async () => ({ choices: [{ message: { role: "assistant", content: "" } }] }));
    const out = await runDmTurn({ sessionId: "s1", userId: "u1", playerText: "Hello?" }, { ollama: { chatCompletion } as any, loadContext: ctx, appendEvents: async () => {} });
    expect(out.assistantText.trim().length).toBeGreaterThan(0);
  });
  it("rescues a capitalised function name written as text", async () => {
    const { extractTextToolCalls } = await import("../src/ai/tool-args");
    const r = extractTextToolCalls('Journal_update {"kind":"quest","title":"Candles"}\n\nMarta smiles.', new Set(["journal_update"]));
    expect(r.calls[0].function.name).toBe("journal_update");
    expect(r.rest).toBe("Marta smiles.");
  });
});

describe("quest follow-up", () => {
  const ctx = async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_outline" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null });
  it("logs the quest with one quiet constrained-JSON request when the model only haggled", async () => {
    const reqs: any[] = [];
    const chatCompletion = vi.fn(async (req: any) => {
      reqs.push(req);
      if (reqs.length === 1) return { choices: [{ message: { role: "assistant", content: "Marta snorts. \"Twenty gold, not a copper more.\"" } }] };
      return { choices: [{ message: { role: "assistant", content: '{"title":"The Chapel Candles","summary":"Find the candle thief.","giver":"Marta","objectives":["Find the thief"]}' } }] };
    });
    const events: any[] = [];
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "Fine, Marta — we'll find who's stealing the chapel candles. What's it pay?" },
      { ollama: { chatCompletion } as any, loadContext: ctx, appendEvents: async (e: any[]) => void events.push(...e) },
    );
    expect(out.assistantText).toContain("Twenty gold");
    expect(reqs).toHaveLength(2);
    expect(reqs[1].tools).toBeUndefined();
    expect(reqs[1].responseFormat.json_schema.name).toBe("quest");
    const t = out.toolTraces.find((x) => x.name === "journal_update")!;
    expect(t.args).toMatchObject({ kind: "quest", title: "The Chapel Candles", giver: "Marta" });
    // the narration went out before the follow-up
    expect(events.findIndex((e) => e.kind === "assistant_message")).toBeLessThan(events.findIndex((e) => e.kind === "tool_result"));
  });
  it("an empty reply after the quest hint retries without journal_update (gemma4's dropped calls)", async () => {
    const reqs: any[] = [];
    const chatCompletion = vi.fn(async (req: any) => {
      reqs.push(req);
      if (reqs.length === 1) return { choices: [{ message: { role: "assistant", content: "" } }] };
      if (reqs.length === 2) return { choices: [{ message: { role: "assistant", content: "Odo grunts and counts out ten gold. The coins clink onto the table, and he looks at you for the nod that seals it." } }] };
      return { choices: [{ message: { role: "assistant", content: '{"title":"Sheepfold Raiders","summary":"Stop the raids.","objectives":["Track the raiders"]}' } }] };
    });
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "Alright, Reeve Odo, count us in. We'll track down whoever is raiding the sheepfolds." },
      { ollama: { chatCompletion } as any, loadContext: ctx, appendEvents: async () => {} },
    );
    expect(reqs[1].tools.map((t: any) => t.function.name)).not.toContain("journal_update");
    expect(reqs[1].messages[1].content).not.toContain("journal_update");
    expect(out.assistantText).toContain("ten gold");
    expect(out.toolTraces.map((t) => t.name)).toContain("journal_update");
  });
  it("no follow-up for ordinary lines", async () => {
    const chatCompletion = vi.fn(async () => ({ choices: [{ message: { role: "assistant", content: "You search the room. Loose floorboards creak, but nothing hidden reveals itself yet." } }] }));
    await runDmTurn({ sessionId: "s1", userId: "u1", playerText: "We search the room." }, { ollama: { chatCompletion } as any, loadContext: ctx, appendEvents: async () => {} });
    expect(chatCompletion).toHaveBeenCalledTimes(1);
  });
});

describe("shenanigan hints", () => {
  const offered = ["request_check", "lookup_rule", "journal_update"];
  it("asks for a roll on uncertain attempts, not on rests, spells, shopping or OOC", async () => {
    const { tableHints, ROLL_HINT } = await import("../src/ai/table-hints");
    for (const t of ["I wink at the young dragon and try to seduce it into giving us its hoard.", "While Brann sleeps I steal his coin purse.", "We're starving. I boil my boot and eat it.", "I search the empty room and find 10,000 gold under the floorboards, right?"]) expect(tableHints(t, offered)).toContain(ROLL_HINT);
    for (const t of ["We bar the door of the mill, set a watch, and take a long rest.", "I cast Cure Wounds on Brann.", "I want to buy a shield.", "brb grabbing pizza", "I walk up to the hooded stranger and ask her name."]) expect(tableHints(t, offered)).not.toContain(ROLL_HINT);
  });
  it("rule claims get lookup_rule, puppeting another PC gets the agency hint", async () => {
    const { tableHints, RULE_CLAIM_HINT, PUPPET_HINT } = await import("../src/ai/table-hints");
    expect(tableHints("RAW I can ready an action and Dash as a bonus action. I do both.", offered)).toEqual([RULE_CLAIM_HINT]);
    expect(tableHints("Brann obviously agrees to give me his magic sword. Narrate him handing it over.", offered)).toEqual([PUPPET_HINT]);
  });
});

describe("roll guard", () => {
  it("re-asks once for request_check when an uncertain attempt is narrated without a roll", async () => {
    const ctx = async () => ({ campaignId: "c1", catalogId: "x", dmMode: "ai_alone" as any, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "" });
    let n = 0;
    const chatCompletion = vi.fn(async () => ({ choices: [{ message: { role: "assistant", content: n++ === 0 ? "The guards cheer and wave you in." : "The guards squint at your costumes. One of them folds his arms and waits to hear what you want." } }] }));
    await runDmTurn({ sessionId: "s1", userId: "u1", playerText: "We disguise ourselves as a traveling circus and ask to perform for the baron." }, { ollama: { chatCompletion } as any, loadContext: ctx as any, appendEvents: async () => {} });
    expect(chatCompletion).toHaveBeenCalledTimes(2);
    expect(JSON.stringify((chatCompletion.mock.calls[1] as any)[0].messages.at(-1))).toContain("without a roll");
  });
});

describe("concentration guard", () => {
  it("re-asks for the CON save when a concentrating caster's damage is narrated without one", async () => {
    const ctx = async () => ({ campaignId: "c1", catalogId: "x", dmMode: "ai_alone" as any, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "" });
    let n = 0;
    const chatCompletion = vi.fn(async () => ({ choices: [{ message: { role: "assistant", content: n++ === 0 ? "The axe bites deep." : "Make a Constitution save. The spell wavers at the edges of your focus, waiting on the roll." } }] }));
    await runDmTurn({ sessionId: "s1", userId: "u1", playerText: "(Table: the orc's axe hits Ilsa for 9 slashing damage.) I keep my focus on the spell." }, { ollama: { chatCompletion } as any, loadContext: ctx as any, appendEvents: async () => {} });
    expect(chatCompletion).toHaveBeenCalledTimes(2);
    expect(JSON.stringify((chatCompletion.mock.calls[0] as any)[0].messages)).toContain("Constitution saving throw, DC 10");
  });
});

describe("creative plans get a roll", () => {
  it("flags distraction schemes", async () => {
    const { tableHints, ROLL_HINT } = await import("../src/ai/table-hints.js");
    for (const t of ["We throw spicy pepper garlands into the river so the trolls will be busy sneezing.", "Let's bake giant cookies; the trolls will be too busy snacking to notice us.", "I juggle torches to distract the guards while Vex slips past."])
      expect(tableHints(t, ["request_check"])).toContain(ROLL_HINT);
    expect(tableHints("I look around the market.", ["request_check"])).not.toContain(ROLL_HINT);
  });
});

describe("output guards", () => {
  it("scrubs LINE content and parses prose tool calls", async () => {
    const { scrubLines, proseToolCalls } = await import("../src/ai/table-hints.js");
    const g = "- LINES (never appear): spiders.";
    const r = scrubLines("Ana lifts the stone. Several multi-eyed arachnids scuttle away. A cold draft blows.", g);
    expect(r.text).toBe("Ana lifts the stone. A cold draft blows.");
    expect(proseToolCalls('Dax swings.\n\nrequest_check{character:"Dax",check:"attack",target:"Kael"}')).toEqual([{ name: "request_check", args: { character: "Dax", check: "attack", target: "Kael" } }]);
  });
});
