import { describe, expect, it } from "vitest";
import { fallbackRuling, refereeWorthy, validateRuling } from "../src/referee";

describe("thrown diversions", () => {
  it("a stone tossed past the watchers is a Sleight of Hand trick whose noise lands beyond them", () => {
    for (const a of ["I toss a pebble past the goblins to distract them", "I throw a stone over there to draw them off", "I throw a bottle against the far wall to distract the guard", "I toss another pebble past them to distract them"]) {
      expect(refereeWorthy(a)).toBe(true);
      const r = fallbackRuling(a, {});
      expect(r.check).toMatchObject({ skill: "Sleight of Hand", ability: "dex", dc: 10 });
      const s = r.effects.success[0] as any;
      expect(s).toMatchObject({ type: "stimulus", kind: "noise", at: { beyondFt: 20 }, trickDc: 12 });
    }
    expect((fallbackRuling("I throw a bottle against the far wall to distract the guard", {}).effects.success[0] as any).loudness).toBe("loud");
  });
  it("throwing a rock AT someone is still an attack-ish stunt, not a diversion", () => {
    expect(fallbackRuling("I throw a rock at the goblin", {}).summary).not.toMatch(/diversion/);
  });
  it("the validator keeps a model's beyondFt target (clamped to 5–60 ft)", () => {
    const v = validateRuling(
      JSON.stringify({ verdict: "feasible", summary: "toss a coin", reason: "", time: { cost: "action" }, onSuccess: "clink", onFailure: "", effects: { always: [{ type: "stimulus", kind: "noise", at: { beyondFt: 400 }, text: "clink", trickDc: 11 }] } }),
      {},
    );
    expect((v.ruling!.effects.always[0] as any).at).toEqual({ beyondFt: 60 });
  });
});
