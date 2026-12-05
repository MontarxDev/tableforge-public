import { describe, it, expect, vi } from "vitest";
import { runDmTurn } from "../src/ai/loop";

describe("runDmTurn", () => {
  it("executes roll_dice tool from model stub", async () => {
    const ollama = {
      chatCompletion: vi.fn()
        .mockResolvedValueOnce({
          choices: [{
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "1",
                type: "function",
                function: { name: "roll_dice", arguments: JSON.stringify({ expr: "1d4" }) },
              }],
            },
          }],
        })
        .mockResolvedValueOnce({
          choices: [{ message: { role: "assistant", content: "You roll a solid hit, and the goblin staggers back with a surprised snarl. Black blood beads on its shoulder as it readies a return swing — do you press the attack, or fall back behind the trees?" } }],
        }),
    };
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I attack" },
      {
        ollama: ollama as any,
        loadContext: async () => ({
          campaignId: "c1",
          catalogId: "dnd.srd51.ccby.v1",
          dmMode: "ai_alone" as const,
          outlineMarkdown: "",
          bibleMarkdown: "",
          sceneSummary: "A goblin snarls.",
          characterId: null,
        }),
        appendEvents: async () => {},
        rng: () => 0.0,
      },
    );
    expect(out.toolTraces[0].name).toBe("roll_dice");
    expect(out.assistantText).toContain("solid hit");
  });

  it("narrates instead of a canned line when the tool budget runs out", async () => {
    const toolTurn = {
      choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "roll_dice", arguments: JSON.stringify({ expr: "1d20" }) } }] } }],
    };
    const chatCompletion = vi.fn(async (req: any) => (req.tools ? toolTurn : { choices: [{ message: { role: "assistant", content: "The goblins fall back, snarling. Their wounded drag a comrade into the brush, and the path ahead is yours if you press or hold." } }] }));
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I attack" },
      {
        ollama: { chatCompletion } as any,
        loadContext: async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null }),
        appendEvents: async () => {},
        rng: () => 0.5,
        maxToolIters: 3,
      },
    );
    expect(out.toolTraces).toHaveLength(3);
    expect(out.assistantText).toBe("The goblins fall back, snarling. Their wounded drag a comrade into the brush, and the path ahead is yours if you press or hold.");
  });
});
