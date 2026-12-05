import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { JournalPanel } from "../src/components/journal/JournalPanel";
import { JournalFixture } from "../src/components/journal/useJournal";
import type { CodexEntry } from "@tableforge/shared";

const entry = (p: Partial<CodexEntry> & Pick<CodexEntry, "kind" | "title">): CodexEntry => ({
  id: p.id ?? p.title.toLowerCase().replace(/\s+/g, "-"),
  campaignId: "c",
  kind: p.kind,
  key: p.key ?? p.title,
  title: p.title,
  summary: p.summary ?? "",
  hidden: false,
  createdAt: "2026-11-14T12:00:00Z",
  updatedAt: p.updatedAt ?? "2026-11-14T13:00:00Z",
  artUrl: null,
  secret: null,
  ...p,
});

describe("session journal", () => {
  it("opens on a Session overview with NPCs, Locations, and Loot labels", () => {
    const html = renderToStaticMarkup(
      <JournalFixture
        value={{
          isDm: true,
          entries: [
            entry({ kind: "quest", title: "Wolves in the Orchard", quest: { status: "active", giver: "Tobin", objectives: [] } as any }),
            entry({ kind: "npc", title: "Farmer Tobin", npc: { disposition: 1 } as any }),
            entry({ kind: "place", title: "The Rusty Flagon", place: { visits: 2 } as any }),
            entry({ kind: "item", title: "Silver locket", item: { rarity: "uncommon", holder: "Lira" } as any }),
          ],
        }}
      >
        <JournalPanel campaignId="c" sessionId="s1" />
      </JournalFixture>,
    );
    expect(html).toContain('data-testid="journal-session-tab"');
    expect(html).toContain('data-testid="journal-session-overview"');
    expect(html).toContain("NPCs");
    expect(html).toContain("Locations");
    expect(html).toContain("Loot");
    expect(html).toContain("Wolves in the Orchard");
    expect(html).toContain("Farmer Tobin");
    expect(html).toContain("The Rusty Flagon");
    expect(html).toContain("Silver locket");
    expect(html).not.toContain(">People<");
    expect(html).not.toContain(">Places<");
    expect(html).not.toContain(">Items<");
  });
});
