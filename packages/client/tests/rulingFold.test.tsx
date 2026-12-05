import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RulingCard, RulingChip } from "../src/components/referee/RulingCard";
import { foldState, pendingStore } from "../src/components/referee/useRulings";
import type { RulingView } from "../src/components/referee/useRulings";

const r: RulingView = {
  id: "r-fold",
  characterId: "c1",
  characterName: "Bram",
  userId: "u1",
  action: "I climb onto the roof",
  status: "pending",
  createdAt: new Date().toISOString(),
  line: "Bram: climb onto the roof",
  ruling: { verdict: "check", summary: "climb onto the roof", reason: "Slick.", check: { type: "skill", ability: "str", skill: "Athletics", dc: 12, difficulty: "Medium" }, mode: "normal", time: { cost: "action" }, onSuccess: "Up.", onFailure: "Down." } as any,
  result: null,
  bonus: 5,
};
const noop = () => {};

describe("phone: a pending ruling folds to a chip", () => {
  it("the card has a fold button on phones (not on desktop)", () => {
    expect(renderToStaticMarkup(<RulingCard r={r} mine isDm={false} onGone={noop} onChanged={noop} onFold={noop} />)).toContain("Fold the ruling to a chip");
    expect(renderToStaticMarkup(<RulingCard r={r} mine isDm={false} onGone={noop} onChanged={noop} />)).not.toContain("Fold the ruling");
  });
  it("the chip is one line with what's waiting and how to open it", () => {
    const mine = renderToStaticMarkup(<RulingChip r={r} mine onOpen={noop} />);
    expect(mine).toContain("Your roll");
    expect(mine).toContain("climb onto the roof · Athletics DC 12");
    expect(mine).toContain(">Roll<");
    const blocked = renderToStaticMarkup(<RulingChip r={{ ...r, economy: { slot: "action", ok: false, reason: "no action" } }} mine={false} onOpen={noop} />);
    expect(blocked).toContain("Bram");
    expect(blocked).toContain("Needs DM");
  });
  it("the DM's view of a player's card starts folded (never covers DM controls); your own starts open; the choice sticks", () => {
    expect(foldState.isFolded("x1", true)).toBe(true);
    expect(foldState.isFolded("x2", false)).toBe(false);
    foldState.set("x1", false);
    foldState.set("x2", true);
    expect(foldState.isFolded("x1", true)).toBe(false);
    expect(foldState.isFolded("x2", false)).toBe(true);
  });
  it("the dock publishes what's waiting for the nav badge", () => {
    const seen: number[] = [];
    const off = pendingStore.subscribe(() => seen.push(pendingStore.get().count));
    pendingStore.set({ count: 2, mine: 1 });
    pendingStore.set({ count: 2, mine: 1 }); // no change → no notify
    pendingStore.set({ count: 0, mine: 0 });
    off();
    expect(seen).toEqual([2, 0]);
  });
});
