import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DM_MODES } from "@tableforge/shared";
import { DmModeSelector, DM_MODE_HINTS, DM_MODE_LABELS } from "../src/components/DmModeSelector";

describe("DM modes exported for UI", () => {
  it("lists four modes", () => {
    expect(DM_MODES).toEqual([
      "ai_alone",
      "ai_outline",
      "human_bible",
      "human_copilot",
    ]);
  });
  it("labels the human-DM mode as I'm the DM, not an AI-run table", () => {
    expect(DM_MODE_LABELS.human_copilot).toBe("I'm the DM: AI drafts, I approve");
    expect(DM_MODE_HINTS.human_copilot).toMatch(/You run the game/);
    expect(DM_MODE_HINTS.human_copilot).not.toMatch(/The AI runs the table/);
    expect(DM_MODE_LABELS.human_bible).toBe("AI DM: treats my bible as canon");
    expect(DM_MODE_LABELS.ai_alone).toBe("AI DM: improvises");
    expect(DM_MODE_LABELS.ai_outline).toBe("AI DM: follows my outline");
  });
  it("renders those labels in the picker", () => {
    const html = renderToStaticMarkup(<DmModeSelector value="human_copilot" onChange={() => {}} />);
    expect(html).toContain("I&#x27;m the DM: AI drafts, I approve");
    expect(html).toContain("You run the game.");
    expect(html).toContain("Who runs the game?");
  });
});
