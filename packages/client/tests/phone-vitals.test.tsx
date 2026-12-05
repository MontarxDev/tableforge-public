import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PhoneVitals } from "../src/components/phone/PhoneVitals";

describe("phone vitals", () => {
  it("shows temp HP, death saves, and hit dice in large high-contrast type", () => {
    const html = renderToStaticMarkup(
      <PhoneVitals
        sheet={{
          currentHp: 0,
          maxHp: 24,
          tempHp: 7,
          hitDie: 10,
          level: 2,
          hitDiceUsed: 0,
          exhaustion: 2,
          deathSaves: { success: 1, fail: 1 },
          resources: { channelDivinity: { used: 0, max: 1 }, layOnHands: { left: 10, max: 10 }, divineSense: { used: 0, max: 4 } },
          inventory: [{ name: "Ring", requiresAttunement: true, attuned: false, bonusAc: 1 }],
        }}
        onTemp={() => {}}
        onDeath={() => {}}
        onSpendDie={() => {}}
        onExhaust={() => {}}
        onAttune={() => {}}
        onResource={() => {}}
      />,
    );
    expect(html).toContain("Temp 7");
    expect(html).toContain("1 success, 1 fail");
    expect(html).toContain("Hit dice 2d10");
    expect(html).toContain("Spend a Hit Die");
    expect(html).toContain("Roll death save");
    expect(html).toContain("Lay on Hands 10");
    expect(html).toContain("Attuned 0/3");
    expect(html).toContain("Speed halved");
    expect(html).toContain("#1a1206");
    expect(html).toContain("#fff8e7");
    expect(html).toContain("#ffe14a");
    expect(html).toContain("font-size:18px");
  });
});
