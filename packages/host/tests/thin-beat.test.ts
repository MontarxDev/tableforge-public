import { describe, it, expect, vi } from "vitest";
import { isThinBeat, substantiveSentences, thinBeatRetry, wordCount } from "../src/ai/thin-beat";
import { runDmTurn } from "../src/ai/loop";

const THIN = "Kara Flint, you narrow your eyes, leaning into the shadows to isolate the source of that sudden movement.";
const FULL = "Kara Flint, you narrow your eyes and ease toward the lantern, boots whispering in the wet leaves. A shape shifts behind the light — not wind, not a deer — and the underbrush holds its breath as if something is waiting for you to step into the glow. The path ahead is still open if you want to hail them, or you can keep to the trees and watch a moment longer.";

describe("isThinBeat", () => {
  it("flags the Nov 13 playtest B one-liner and other clipped replies", () => {
    expect(isThinBeat(THIN)).toBe(true);
    expect(substantiveSentences(THIN)).toHaveLength(1);
    expect(isThinBeat("Correct, Ilsa.")).toBe(true);
    expect(isThinBeat("The old man looks at you.")).toBe(true);
    // Tight but complete: three short sentences should not be retried.
    expect(isThinBeat("Smoke hangs low. \"Boots off the table!\" A cat watches you.")).toBe(false);
  });

  it("lets a complete beat, including a grounded rules answer, through", () => {
    expect(isThinBeat(FULL)).toBe(false);
    const rules =
      "The torchlight flickers against the stone walls as the group waits for your move. On your turn, you can move a distance up to your speed and take one action. A d20 is a twenty-sided die used to determine the success or failure of your various actions.\n\n[SRD 5.1, “The Order of Combat › Your Turn”]";
    expect(isThinBeat(rules)).toBe(false);
    expect(substantiveSentences(rules).length).toBeGreaterThanOrEqual(2);
  });

  it("mentions an open roll card only when one is already up", () => {
    expect(thinBeatRetry()).not.toMatch(/roll card is already up/);
    expect(thinBeatRetry({ hasOpenRoll: true })).toMatch(/roll card is already up/);
  });
});

describe("runDmTurn thin-beat retry", () => {
  const ctx = {
    campaignId: "c1",
    catalogId: "dnd.srd51.ccby.v1",
    dmMode: "ai_alone" as const,
    outlineMarkdown: "",
    bibleMarkdown: "",
    sceneSummary: "A lantern glows at the treeline.",
    characterId: null,
  };

  it("retries a thin action beat once and keeps the substantive rewrite", async () => {
    const chatCompletion = vi.fn()
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: THIN } }] })
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: FULL } }] });
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "Please set the opening scene for a level 1 fighter arriving at a forest road at dusk." },
      { ollama: { chatCompletion } as any, loadContext: async () => ctx, appendEvents: async () => {} },
    );
    expect(chatCompletion).toHaveBeenCalledTimes(2);
    const nudge = chatCompletion.mock.calls[1][0].messages.at(-1);
    expect(nudge.role).toBe("system");
    expect(nudge.content).toMatch(/too short/);
    expect(nudge.content).not.toMatch(/roll card is already up/);
    expect(out.assistantText).toBe(FULL);
    expect(isThinBeat(out.assistantText)).toBe(false);
  });

  it("retries a thin rules answer and a thin post-roll line the same way", async () => {
    const rulesThin = "A d20 is a twenty-sided die.";
    const rulesFull = "The tavern fire pops as you turn the heavy die in your hand. A d20 is a twenty-sided die you roll for attacks, checks, and saves, hoping to meet or beat a target number the DM sets. Tell me what you want to try and I'll walk you through the roll.\n\n[SRD 5.1, “The Order of Combat › Your Turn”]";
    const chatCompletion = vi.fn()
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: rulesThin } }] })
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: rulesFull } }] });
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I've never played. What is a d20?" },
      { ollama: { chatCompletion } as any, loadContext: async () => ctx, appendEvents: async () => {} },
    );
    expect(chatCompletion).toHaveBeenCalledTimes(2);
    expect(out.assistantText).toContain("twenty-sided");
    expect(isThinBeat(out.assistantText)).toBe(false);

    const afterRoll = vi.fn()
      .mockResolvedValueOnce({
        choices: [{
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "1", type: "function", function: { name: "roll_dice", arguments: JSON.stringify({ expr: "1d20" }) } }],
          },
        }],
      })
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: "Correct, Ilsa." } }] })
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: "Ilsa, you press your palm to the cold stone and search the seams with care, listening for a hollow note. The dice are already in motion — we will see if the hidden latch gives when the check is done." } }] });
    const rolled = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I search the wall for a hidden door." },
      { ollama: { chatCompletion: afterRoll } as any, loadContext: async () => ctx, appendEvents: async () => {}, rng: () => 0.5 },
    );
    expect(afterRoll).toHaveBeenCalledTimes(3);
    const rollNudge = afterRoll.mock.calls[2][0].messages.at(-1);
    expect(rollNudge.content).toMatch(/roll card is already up/);
    expect(rolled.assistantText).toMatch(/dice are already in motion/);
    expect(isThinBeat(rolled.assistantText)).toBe(false);
  });

  it("does not retry a beat that is already complete", async () => {
    const chatCompletion = vi.fn().mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: FULL } }] });
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I walk toward the lantern." },
      { ollama: { chatCompletion } as any, loadContext: async () => ctx, appendEvents: async () => {} },
    );
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    expect(out.assistantText).toBe(FULL);
  });
});
