import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPanel } from "../src/components/ChatPanel";
import { copilotCheckLine } from "../src/components/utility/CopilotQueue";
import { XCardButton } from "../src/components/table-rules/XCardButton";
import { LoginPage, joinCodePath } from "../src/pages/LoginPage";

describe("co-pilot check copy", () => {
  it("says approving sends the roll to the player's phone", () => {
    const line = copilotCheckLine({ skill: "Perception", dc: 15, who: "Mira" });
    expect(line).toBe("Approving sends a Perception check (DC 15) to Mira's phone. The outcome waits for Mira's roll.");
    expect(line).not.toMatch(/Ask for a roll/);
  });
});

describe("composer locked until a hero exists", () => {
  it("hides Send and action chips and shows the locked message", () => {
    const html = renderToStaticMarkup(
      <ChatPanel
        items={[]}
        onSend={async () => {}}
        composerLocked="Make your hero first, or tap a ready-made one below. Then tell the DM what you do."
      />,
    );
    expect(html).toContain("Make your hero first");
    expect(html).toContain("data-testid=\"composer-locked\"");
    expect(html).not.toContain("Speak your action");
    expect(html).not.toContain(">Send</button>");
    expect(html).not.toContain("Look around carefully");
  });
  it("keeps the composer when unlocked", () => {
    const html = renderToStaticMarkup(<ChatPanel items={[]} onSend={async () => {}} />);
    expect(html).toContain("Speak your action");
    expect(html).toContain(">Send</button>");
  });
});

describe("X card button", () => {
  it("shows a visible X card label, not a bare close icon", () => {
    const html = renderToStaticMarkup(<XCardButton campaignId="c1" />);
    expect(html).toContain("X card");
    expect(html).toContain("aria-label=\"X card: skip this content\"");
  });
});

describe("login join code", () => {
  it("routes a typed 6-letter code to /j/CODE", () => {
    expect(joinCodePath("ab3k7q")).toBe("/j/AB3K7Q");
    expect(joinCodePath("  ab-3k-7q  ")).toBe("/j/AB3K7Q");
    expect(joinCodePath("ab")).toBeNull();
  });
  it("puts an Enter the 6-letter code field above Register", () => {
    const html = renderToStaticMarkup(<LoginPage onAuthed={() => {}} />);
    const joinAt = html.indexOf("Enter the 6-letter code");
    const registerAt = html.indexOf("Hosting a game?");
    expect(joinAt).toBeGreaterThan(0);
    expect(registerAt).toBeGreaterThan(joinAt);
    expect(html).toContain("data-testid=\"join-code-card\"");
    expect(html).toContain("Join table");
  });
});
