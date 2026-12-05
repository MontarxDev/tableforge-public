import { describe, expect, it } from "vitest";
import { fallbackSuggestions } from "../src/services/suggest.js";

const ctx = { registry: {} as any, character: null, combat: undefined, session: { id: "s", sceneSummary: "A tavern." } };

describe("fallback suggestions are edition-aware (UX #16)", () => {
  it("uses Persuasion and Intelligence check wording for 2014 tables", () => {
    const out = fallbackSuggestions({ ...ctx, edition: "2014" });
    const text = out.map((s) => `${s.why} ${s.rule}`).join(" ");
    expect(text).toMatch(/Charisma \(Persuasion\) check/);
    expect(text).toMatch(/Intelligence check/);
    expect(text).not.toMatch(/Influence check/);
    expect(text).not.toMatch(/Study action/);
  });
  it("keeps Influence and Study wording for 2024 tables", () => {
    const out = fallbackSuggestions({ ...ctx, edition: "2024" });
    const text = out.map((s) => `${s.why} ${s.rule}`).join(" ");
    expect(text).toMatch(/Influence check/);
    expect(text).toMatch(/Study action/);
  });
});
