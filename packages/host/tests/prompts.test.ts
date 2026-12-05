import { describe, it, expect } from "vitest";
import { buildSystemPrompt } from "../src/ai/prompts";
import { toolsForDmMode, executeTool } from "../src/ai/tools";

describe("buildSystemPrompt", () => {
  it("uses immersive in-world DM voice and keeps mechanics rules", () => {
    const text = buildSystemPrompt({
      dmMode: "ai_alone",
      outlineMarkdown: "",
      bibleMarkdown: "",
      sceneSummary: "Torchlight flickers in a damp crypt.",
      catalogId: "dnd.srd51.ccby.v1",
    });
    expect(text).toMatch(/Dungeon Master/i);
    expect(text).toMatch(/second person/i);
    expect(text).toMatch(/dnd\.srd51\.ccby\.v1/);
    expect(text).toMatch(/roll_dice/);
    expect(text).toMatch(/apply_condition/);
    expect(text).toMatch(/Torchlight flickers/);
    expect(text).toMatch(/vary them every turn/i);
    expect(text).toMatch(/What do you do\?/);
    expect(text).toMatch(/request_confirm is NOT available/i);
    expect(text).not.toMatch(/Thinking\/reasoning must stay off/);
  });

  it("includes bible and confirm guidance for human_copilot only", () => {
    const text = buildSystemPrompt({
      dmMode: "human_copilot",
      outlineMarkdown: "Find the relic.",
      bibleMarkdown: "The duke is already dead.",
      sceneSummary: "",
      catalogId: "dnd.srd51.ccby.v1",
    });
    expect(text).toContain("The duke is already dead.");
    expect(text).toContain("Find the relic.");
    expect(text).toMatch(/request_confirm is available ONLY/i);
    expect(text).not.toMatch(/request_confirm is NOT available/i);
  });

  it("forbids request_confirm for human_bible", () => {
    const text = buildSystemPrompt({
      dmMode: "human_bible",
      outlineMarkdown: "Arrive.",
      bibleMarkdown: "Secret.",
      sceneSummary: "",
      catalogId: "dnd.srd51.ccby.v1",
    });
    expect(text).toMatch(/request_confirm is NOT available/i);
    expect(text).toMatch(/Human bible mode/i);
  });
});

describe("toolsForDmMode", () => {
  it("offers request_confirm only in human_copilot", () => {
    const names = (mode: string) => toolsForDmMode(mode).map((t) => t.function.name);
    expect(names("human_copilot")).toContain("request_confirm");
    expect(names("human_bible")).not.toContain("request_confirm");
    expect(names("ai_alone")).not.toContain("request_confirm");
    expect(names("ai_outline")).not.toContain("request_confirm");
  });

  it("rejects request_confirm when not allowed", async () => {
    const denied = await executeTool(
      "request_confirm",
      { prompt: "Reveal the duke?" },
      {
        rng: Math.random,
        characterId: null,
        userId: "u1",
        campaignId: "c1",
        sessionId: "s1",
        allowRequestConfirm: false,
      },
    );
    expect(denied.ok).toBe(false);

    const allowed = await executeTool(
      "request_confirm",
      { prompt: "Reveal the duke?" },
      {
        rng: Math.random,
        characterId: null,
        userId: "u1",
        campaignId: "c1",
        sessionId: "s1",
        allowRequestConfirm: true,
      },
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.data.needsConfirm).toBe(true);
  });
});
