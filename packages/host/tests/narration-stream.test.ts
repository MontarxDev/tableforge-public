import { describe, it, expect, vi } from "vitest";
import { NarrationStream, firstVisibleAt } from "../src/ai/stream-filter";
import { readChatStream } from "../src/ai/ollama";
import { messageForViewer, visibleTo, type RealtimeMessage } from "../src/services/realtime";
import { runDmTurn } from "../src/ai/loop";

/** Feed text in small chunks; collect every visible state. */
function feed(text: string, size = 3) {
  const f = new NarrationStream();
  const seen: string[] = [];
  let lead: string | null = null;
  for (let i = 0; i < text.length; i += size) {
    const v = f.push(text.slice(i, i + size));
    seen.push(v.text);
    lead ??= v.lead;
  }
  return { seen, last: seen[seen.length - 1], lead };
}

describe("narration stream filter", () => {
  it("never shows a think block, open or closed", () => {
    const r = feed("<think>The user wants a shop. I should call open_shop with type blacksmith.</think>Rain drums on the forge roof. Brenna looks up from the anvil.");
    expect(r.seen.some((s) => /user|open_shop|think/i.test(s))).toBe(false);
    expect(r.last).toBe("Rain drums on the forge roof. Brenna looks up from the anvil.");
  });

  it("holds an untagged chain of thought for the whole round", () => {
    const r = feed("Okay, the player wants to pick the lock. I need to roll. Let me narrate: the lock clicks open.");
    expect(r.seen.every((s) => s === "")).toBe(true);
    const late = feed("The lock is stubborn and old. I'll call roll_dice with the function now.");
    expect(late.seen.some((s) => /roll_dice|call|I/.test(s.replace("The lock is stubborn and old.", "")))).toBe(false);
    expect(late.last).toBe("The lock is stubborn and old.");
  });

  it("cuts tool-call markup and half-written tags", () => {
    const r = feed('The goblin snarls and lunges for you. <tool_call>{"name":"roll_dice","arguments":{"expr":"1d20"}}</tool_call>');
    expect(r.seen.some((s) => /tool_call|roll_dice|\{/.test(s))).toBe(false);
    expect(r.last).toBe("The goblin snarls and lunges for you.");
    expect(feed('{"name":"open_shop","arguments":{}}').seen.every((s) => s === "")).toBe(true);
    const t = feed('Marta wipes the bar. <npc name="Marta">"Candles again?"</npc> She frowns.', 2);
    expect(t.seen.some((s) => /<|npc/.test(s))).toBe(false);
    expect(t.last).toBe('Marta wipes the bar. "Candles again?" She frowns.');
  });

  it("releases the first narrator sentence as the TTS lead", () => {
    const r = feed("Thunder rolls over Brindle Ford as you push inside. The common room smells of wet wool and stew, and every head turns.");
    expect(r.lead).toBe("Thunder rolls over Brindle Ford as you push inside.");
    // dialogue first: only the narrator part before the tag can lead
    const d = feed('The innkeeper leans in close to you. <npc name="Marta">"You look half drowned."</npc>');
    expect(d.lead).toBe("The innkeeper leans in close to you.");
    expect(feed("Short.").lead).toBe(null);
  });

  it("finds the first visible word index", () => {
    expect(firstVisibleAt(["<think>", "hmm", "</think>", "The door", " creaks"])).toBe(4);
    expect(firstVisibleAt(["Okay, ", "let me think about this. ", "Done."])).toBe(-1);
  });
});

function sse(lines: object[]) {
  const enc = new TextEncoder();
  const text = lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join("") + "data: [DONE]\n\n";
  // split mid-line to exercise buffering
  return (async function* () {
    for (let i = 0; i < text.length; i += 17) yield enc.encode(text.slice(i, i + 17));
  })();
}

describe("readChatStream", () => {
  it("assembles content and reports deltas", async () => {
    const deltas: string[] = [];
    const r = await readChatStream(sse([{ choices: [{ delta: { role: "assistant", content: "The door " } }] }, { choices: [{ delta: { content: "creaks." } }] }]), { onDelta: (d) => deltas.push(d) });
    expect(deltas).toEqual(["The door ", "creaks."]);
    expect(r.choices[0].message.content).toBe("The door creaks.");
  });
  it("assembles tool calls and flags the round", async () => {
    const onToolCall = vi.fn();
    const r = await readChatStream(
      sse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "roll_dice", arguments: '{"expr":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"1d20"}' } }] } }] },
      ]),
      { onToolCall },
    );
    expect(onToolCall).toHaveBeenCalledTimes(1);
    expect(r.choices[0].message.tool_calls).toEqual([{ id: "c1", type: "function", function: { name: "roll_dice", arguments: '{"expr":"1d20"}' } }]);
  });
});

describe("stream privacy", () => {
  const player = { userId: "p1", isDm: false };
  const other = { userId: "p2", isDm: false };
  const dm = { userId: "dm", isDm: true };
  const msg = (audience: any): RealtimeMessage => ({ type: "stream", sessionId: "s", streamId: "st", phase: "delta", text: "secret plan", audience });
  it("DM-only streams never reach players", () => {
    expect(messageForViewer(msg("dm"), player)).toBeNull();
    expect(visibleTo(msg("dm"), player)).toBe(false);
    expect(messageForViewer(msg("dm"), dm)).not.toBeNull();
  });
  it("whisper streams reach only their recipients (and the DM)", () => {
    const w = msg({ userIds: ["p1"] });
    expect(messageForViewer(w, player)).toMatchObject({ text: "secret plan", audience: "table" });
    expect(messageForViewer(w, other)).toBeNull();
    expect(visibleTo(w, dm)).toBe(true);
  });
  it("table streams reach everyone", () => {
    expect(messageForViewer(msg("table"), other)).not.toBeNull();
  });
});

describe("runDmTurn streaming", () => {
  const ctx = async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null });
  it("streams the narration round, holds a tool round's preface, and tags the final message", async () => {
    let n = 0;
    const chatCompletionStream = vi.fn(async (_req: any, h: any) => {
      n++;
      if (n === 1) {
        h.onDelta("I swing at the goblin with everything I have and");
        h.onToolCall("roll_dice");
        return { choices: [{ message: { role: "assistant", content: "", tool_calls: [{ id: "1", type: "function", function: { name: "roll_dice", arguments: '{"expr":"1d20+5"}' } }] } }] };
      }
      for (const d of ["<think>roll was 14</think>", "Steel bites ", "deep. ", "The goblin reels back, shrieking for its friends."]) h.onDelta(d);
      return { choices: [{ message: { role: "assistant", content: "Steel bites deep. The goblin reels back, shrieking for its friends." } }] };
    });
    const evs: any[] = [];
    const appended: any[] = [];
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I attack" },
      { ollama: { chatCompletion: vi.fn(), chatCompletionStream } as any, loadContext: ctx, appendEvents: async (e: any[]) => void appended.push(...e), rng: () => 0.5, onStream: (e) => evs.push(e), streamId: "st-1" },
    );
    expect(out.assistantText).toContain("Steel bites deep");
    const phases = evs.map((e) => e.phase);
    // The tool round's half-sentence preface is held back, so nothing needed resetting.
    expect(evs.some((e) => /swing at the goblin/.test(e.text))).toBe(false);
    expect(phases).not.toContain("reset");
    // The tool round shows a status line (no dead air), then the narration replaces it.
    expect(evs.find((e) => e.phase === "status")?.text).toBe("The DM is rolling…");
    expect(phases.indexOf("status")).toBeLessThan(phases.indexOf("delta"));
    const after = evs.slice(phases.lastIndexOf("reset") + 1);
    expect(after.every((e) => !/think|14/.test(e.text))).toBe(true);
    expect(after[after.length - 1].text).toBe("Steel bites deep. The goblin reels back, shrieking for its friends.");
    expect(after.find((e) => e.lead)?.lead).toBe("Steel bites deep.");
    expect(appended.find((e) => e.kind === "assistant_message").payload.streamId).toBe("st-1");
  });
});

describe("first-sentence hold (tool-capable rounds)", () => {
  it("never shows a short preface that a tool call would reset", () => {
    const f = new NarrationStream({ holdFirstSentence: true });
    const seen: string[] = [];
    for (const d of ["The door ", "swings open ", "and"]) seen.push(f.push(d).text);
    expect(seen.every((s) => s === "")).toBe(true);
  });
  it("releases at the first full sentence and then flows word by word", () => {
    const f = new NarrationStream({ holdFirstSentence: true });
    expect(f.push("Rain hammers the shutters as you step inside").text).toBe("");
    expect(f.push(". The room").text).toBe("Rain hammers the shutters as you step inside.");
    expect(f.push(" falls quiet when the stranger looks up").text).toBe("Rain hammers the shutters as you step inside. The room falls quiet when the stranger looks up");
  });
  it("a long first sentence is released after ~120 characters", () => {
    const f = new NarrationStream({ holdFirstSentence: true });
    expect(f.push("x ".repeat(40)).text).toBe("");
    expect(f.push("word ".repeat(10)).text.length).toBeGreaterThan(100);
  });
});

describe("tool-round status", () => {
  it("announces a status while functions resolve, generic and argument-free", async () => {
    const { toolStatus } = await import("../src/ai/table-hints");
    expect(toolStatus("roll_dice")).toBe("The DM is rolling…");
    expect(toolStatus("lookup_monster")).toBe("Consulting the rules…");
    expect(toolStatus("set_scene")).toBe("Setting the scene…");
    expect(toolStatus("journal_update")).toBe("Updating the journal…");
    expect(toolStatus("whatever")).toBe("The DM is thinking…");
  });
});
