import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DmPartyPanel } from "../src/components/DmPartyPanel";

const party = [{ id: "c1", name: "Bram", ownerUserId: "u1", sheet: { level: 1, currentHp: 12, maxHp: 12, inventory: [] } }];
const base = { campaignId: "camp", sessionId: "s1", characters: party, catalogItems: [], catalogConditions: [], onRefresh: () => {} };

describe("DM tools panel", () => {
  it("renders nothing for a player", () => {
    expect(renderToStaticMarkup(<DmPartyPanel {...base} isDm={false} />)).toBe("");
    expect(renderToStaticMarkup(<DmPartyPanel {...base} characters={[]} isDm={false} />)).toBe("");
  });
  it("renders the tools for the DM", () => {
    const html = renderToStaticMarkup(<DmPartyPanel {...base} isDm />);
    expect(html).toContain("DM tools");
    expect(html).toContain("Whisper player");
    expect(html).toContain("Backups &amp; campaign file");
  });
});
