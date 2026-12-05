import { describe, expect, it } from "vitest";
import { stripReasoning } from "../src/ai/ollama";

describe("local model output hygiene", () => {
  it("strips leaked chain of thought (qwen3 MoE ignores think:false)", () => {
    expect(stripReasoning("Okay, let's see. The user...\nWait, check the journal.\n</think>\n\nRain slicks the cobbles.")).toBe("Rain slicks the cobbles.");
    expect(stripReasoning("<think>plan</think>The door creaks.")).toBe("The door creaks.");
    expect(stripReasoning("The torch gutters. <think>unfinished")).toBe("The torch gutters.");
    expect(stripReasoning("No tags here — just the story.")).toBe("No tags here — just the story.");
  });
});
