import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RollMomentCard, AdvantageChips, MovementBar } from "../src/components/combat/TacticalCards";

describe("tactical-mode cards (smoke)", () => {
  it("roll moment hides the DC and shows the breakdown", () => {
    const html = renderToStaticMarkup(<RollMomentCard label="Athletics" d20s={[7, 15]} mode="advantage" parts={[{ label: "STR", value: 5 }]} dc={12} showDc={false} />);
    expect(html).toContain("DC ?");
    expect(html).toContain("d20 15 +5 STR");
  });
  it("adv chips say when they cancel; movement meter", () => {
    expect(renderToStaticMarkup(<AdvantageChips sources={[{ label: "Help", kind: "adv" }, { label: "Poisoned", kind: "dis" }]} />)).toContain("They cancel: one d20");
    expect(renderToStaticMarkup(<MovementBar speedFt={25} movedFt={10} />)).toContain("15 / 25 ft");
  });
});
