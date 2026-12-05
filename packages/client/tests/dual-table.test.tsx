import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DualTableView } from "../src/components/table/DualTableView";

describe("dual table screen", () => {
  it("shows the party, the current turn, and a revealed handout without enemy hit points", () => {
    const html = renderToStaticMarkup(
      <DualTableView
        campaignName="Candlekeep"
        live
        party={[{ id: "pc", name: "Mira", classSlug: "wizard", level: 5, portraitUrl: "", hp: 17, maxHp: 27, status: "healthy", conditions: ["poisoned"] }]}
        combat={{
          round: 2,
          turnIndex: 1,
          combatants: [
            { id: "pc", name: "Mira", initiative: 15, isPc: true, hpState: "healthy", conditions: ["poisoned"], artUrl: null, hp: 17, maxHp: 27 },
            { id: "g", name: "Goblin", initiative: 12, isPc: false, hpState: "bloodied", conditions: [], artUrl: null },
          ],
        }}
        reveal={{ kind: "handout", title: "Oak", imageUrl: null, body: "Meet at the oak." }}
        map={<div>map</div>}
      />,
    );
    expect(html).toContain("Candlekeep");
    expect(html).toContain("Meet at the oak.");
    expect(html).toContain("Bloodied");
    expect(html).toContain("17/27");
    expect(html).not.toContain("6/13");
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Goblin");
  });
});
