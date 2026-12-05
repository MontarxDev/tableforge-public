import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactionPause, reactionDecision } from "../src/components/combat/ReactionPause";

const prompt = (extra: Partial<Parameters<typeof ReactionPause>[0]> = {}) =>
  renderToStaticMarkup(
    <ReactionPause kind="shield" summary="Mira may cast Shield" reactorName="Mira" mine timeoutSec={8} onUse={() => {}} onSkip={() => {}} {...extra} />,
  );

describe("reaction pause prompt", () => {
  it("shows a high-contrast Use / Skip prompt for Shield, an opportunity attack, Counterspell, and a readied action", () => {
    for (const [kind, label] of [
      ["shield", "Shield"],
      ["opportunity_attack", "Opportunity Attack"],
      ["counterspell", "Counterspell"],
      ["readied", "Readied action"],
    ] as const) {
      const html = prompt({ kind });
      expect(html).toContain(`Reaction: ${label}`);
      expect(html).toContain("#ffe14a");
      expect(html).toContain("#1a1206");
      expect(html).toContain("#fff8e7");
      expect(html).toContain(">Use<");
      expect(html).toContain(">Skip<");
    }
  });

  it("accepts a Use and a Skip", () => {
    expect(reactionDecision({ elapsedSec: 1, timeoutSec: 8, click: "use" })).toBe("taken");
    expect(reactionDecision({ elapsedSec: 1, timeoutSec: 8, click: "skip" })).toBe("skipped");
    expect(prompt()).toContain('data-testid="reaction-use"');
    expect(prompt()).toContain('data-testid="reaction-skip"');
  });

  it("skips when the timeout runs out, and the length is the one passed in", () => {
    expect(reactionDecision({ elapsedSec: 7, timeoutSec: 8, click: null })).toBe("pending");
    expect(reactionDecision({ elapsedSec: 8, timeoutSec: 8, click: null })).toBe("skipped");
    expect(reactionDecision({ elapsedSec: 3, timeoutSec: 3, click: null })).toBe("skipped");
    const html = prompt({ timeoutSec: 3, elapsedSec: 3 });
    expect(html).toContain('data-choice="skip"');
    expect(html).toContain('data-timeout="3"');
    expect(html).toContain("Skipped");
    expect(html).not.toContain(">Use<");
  });

  it("tells the DM the table is waiting", () => {
    const html = prompt({ mine: false });
    expect(html).toContain('data-testid="reaction-waiting"');
    expect(html).toContain("Waiting for Mira");
    expect(html).not.toContain(">Use<");
  });
});
