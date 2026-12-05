import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, vi } from "vitest";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import {
  classifyRulesIntent,
  groundRules,
  groundingPrompt,
  extractRulesClaims,
  unsupportedClaims,
  finalizeRulesReply,
  sourceForToolCall,
} from "../src/rules/grounding";
import { runDmTurn } from "../src/ai/loop";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const S521 = "dnd.srd521.ccby.v1";
const S51 = "dnd.srd51.ccby.v1";
let registry: CatalogRegistry;

beforeAll(() => {
  registry = new CatalogRegistry();
  for (const id of [S521, S51]) {
    const l = loadCatalogFromDisk(root, id);
    registry.register(id, { manifest: l.manifest, index: l.index, rules: l.rules });
  }
});

const EDITIONS = [
  [S521, "SRD 5.2.1"],
  [S51, "SRD 5.1"],
] as const;

describe("rules intent classifier", () => {
  it("flags mechanics, conditions, spells and explicit rules questions", () => {
    const g = classifyRulesIntent("How does grappling work?", registry, S521);
    expect(g.explicit).toBe(true);
    expect(g.mechanics).toContain("grapple");
    expect(classifyRulesIntent("I grab the goblin by the throat", registry, S521)).toMatchObject({ relevant: true, explicit: false });
    // Questions spoken in character are roleplay, not rules questions.
    expect(classifyRulesIntent(`I walk up to the halfling at the bar. 'We'll find your chapel-keeper. Where was he headed?' Then we set out.`, registry, S521).explicit).toBe(false);
    expect(classifyRulesIntent(`I ask the guard, "Have you seen the smugglers?"`, registry, S521).explicit).toBe(false);
    expect(classifyRulesIntent(`Can I grapple him while he's "flanked"?`, registry, S521).explicit).toBe(true);
    expect(classifyRulesIntent("I cast fireball at the bandits", registry, S521).spells).toContain("fireball");
    expect(classifyRulesIntent("what does the frightened condition do?", registry, S51).conditions).toContain("frightened");
  });
  it("leaves plain roleplay alone", () => {
    for (const t of ["I walk to the bar and order an ale", "Where is the blacksmith?", "How does this lever work?", "I tell her the light is beautiful tonight"]) {
      expect(classifyRulesIntent(t, registry, S521).relevant, t).toBe(false);
    }
  });
  it("does not treat in-fiction story questions as explicit rules queries (B3)", () => {
    const story = [
      "Rhea examines the broken fence post in the briars. Is there wax on it, or anything else?",
      "Tomas: did that halfling innkeeper ever say what she would pay us?",
      "Rhea rubs her bandaged shoulder. Where are we…?",
      "Tomas kneels by the cart and sniffs a smashed barrel.",
      "Rhea squints up at the bell tower. How far is it?",
    ];
    for (const t of story) {
      const g = classifyRulesIntent(t, registry, S521);
      expect(g.explicit, t).toBe(false);
    }
    // Soft "how does X work" with an unknown term is still a rules question.
    expect(classifyRulesIntent("How does flanking work?", registry, S521).explicit).toBe(true);
    // Extra fiction probes — must never become explicit rules queries (Phase 1.1).
    for (const t of [
      "Rhea asks about the wax drips along the fence — anything unusual?",
      "Tomas wonders aloud whether Marta still owes them for the lantern.",
      "Is the road muddy after last night's rain?",
    ]) {
      expect(classifyRulesIntent(t, registry, S521).explicit, t).toBe(false);
    }
  });
});

describe("server-side SRD retrieval (both editions)", () => {
  for (const [id, label] of EDITIONS) {
    const cases: Array<[string, RegExp, RegExp]> = [
      ["How does grappling work?", /Grappling/, /grappl/i],
      ["If I run past the orc, does it get an opportunity attack?", /Opportunity Attacks/, /reach/i],
      ["Does my concentration break if I take damage?", /Concentration/, /Constitution saving throw/i],
      ["The goblin is behind a low wall - what cover does it get?", /Cover/, /\+2/],
      ["How long does Bless last?", /Bless/, /1 minute/i],
      ["What does the frightened condition do?", /Frightened/, /Disadvantage|disadvantage/],
      ["Can a prone creature stand up?", /Prone/, /half (?:its|their|your) Speed|half your speed|movement equal to half/i],
    ];
    for (const [q, citeRe, textRe] of cases) {
      it(`${label}: ${q}`, async () => {
        const g = await groundRules(registry, id, q);
        expect(g.intent.explicit).toBe(true);
        expect(g.notFound).toBe(false);
        expect(g.sources.length).toBeGreaterThan(0);
        expect(g.sources[0].cite).toContain(label);
        expect(g.sources.slice(0, 2).map((s) => s.cite).join(" | ")).toMatch(citeRe);
        expect(g.sources.map((s) => s.text).join("\n")).toMatch(textRe);
        const prompt = groundingPrompt(g);
        expect(prompt).toContain("RULES REFERENCE");
        expect(prompt).toContain(g.sources[0].cite);
        expect(prompt).toMatch(/cite|citation/i);
      });
    }
    it(`${label}: a rule the SRD doesn't have is reported as not found`, async () => {
      const g = await groundRules(registry, id, "How does flanking work?");
      expect(g.notFound).toBe(true);
      expect(g.intent.unknown).toContain("flanking");
      expect(groundingPrompt(g)).toMatch(/couldn't find that in the SRD/);
      // The previous beat (a Frightened answer) must not leak in as "sources" for a new topic.
      const after = await groundRules(registry, id, "How does flanking work?", { context: "While Frightened you have Disadvantage on attack rolls." });
      expect(after.notFound).toBe(true);
      expect(after.sources).toEqual([]);
    });
    it(`${label}: deictic follow-ups lean on the previous beat`, async () => {
      const g = await groundRules(registry, id, "Wait, does that still hold if I take damage?", { context: "You hold Concentration on the spell." });
      expect(g.sources.map((s) => s.title).join(" ")).toMatch(/Concentration/);
    });
  }
});

describe("rules claim validation", () => {
  it("catches numbers the retrieved text doesn't support", async () => {
    const g = await groundRules(registry, S521, "How long does Bless last?");
    const corpus = g.sources.map((s) => s.text).join("\n");
    const bad = unsupportedClaims(extractRulesClaims("Bless lasts 10 minutes while you keep concentration, and adds 1d6 to attack rolls."), corpus);
    expect(bad.map((c) => c.text)).toEqual(expect.arrayContaining(["10 minutes", "1d6"]));
    const ok = unsupportedClaims(extractRulesClaims("Bless lasts up to 1 minute with Concentration, adding 1d4 to attack rolls and saving throws."), corpus);
    expect(ok).toEqual([]);
  });
  it("ignores narration distances and DM-set check DCs", () => {
    const claims = extractRulesClaims("The cave mouth is 60 feet ahead. Make a DC 12 Strength (Athletics) check to haul yourself up.");
    expect(claims).toEqual([]);
  });
  it("flags invented action costs", async () => {
    const g = await groundRules(registry, S51, "How does grappling work?");
    const corpus = g.sources.map((s) => s.text).join("\n");
    const bad = unsupportedClaims(extractRulesClaims("Grappling is a free action that uses your bonus action."), corpus);
    expect(bad.map((c) => c.key)).toEqual(expect.arrayContaining(["free action"]));
  });
  it("always cites explicit questions and labels missing rules", async () => {
    const g = await groundRules(registry, S521, "How does grappling work?");
    const fin = finalizeRulesReply("You grab them and they're Grappled until they escape.", g, []);
    expect(fin.text).toMatch(/\[SRD 5\.2\.1 p\.\d+ — .*Grappling\]/);
    const nf = await groundRules(registry, S521, "How does flanking work?");
    const out = finalizeRulesReply("Flanking gives you advantage when an ally is opposite.", nf, []);
    expect(out.text).toMatch(/^I couldn't find that in the SRD 5\.2\.1/);
  });
});

describe("mechanics in play carry SRD text", () => {
  it("a condition applied or a grapple roll pulls the official text", async () => {
    const c = await sourceForToolCall(registry, S521, "apply_condition", { slug: "restrained" }, { ok: true, data: {} });
    expect(c?.title).toBe("Restrained");
    const r = await sourceForToolCall(registry, S51, "roll_dice", { expr: "1d20+5", reason: "grapple check (Athletics)" }, { ok: true, data: {} });
    expect(r?.cite).toMatch(/Grappling/);
  });
});

const ctxFor = (catalogId: string) => async () => ({
  campaignId: "c1",
  catalogId,
  dmMode: "ai_alone" as const,
  outlineMarkdown: "",
  bibleMarkdown: "",
  sceneSummary: "A goblin snarls across the table.",
  characterId: null,
});
const reply = (content: string) => ({ choices: [{ message: { role: "assistant", content } }] });

describe("runDmTurn grounding (any model)", () => {
  it("injects SRD text before generation and cites a rules answer that forgot to", async () => {
    const chatCompletion = vi.fn().mockResolvedValueOnce(reply("You lock your arm around its neck — it can't move away until it breaks free. It can use its action to try to escape."));
    const events: any[] = [];
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "Quick rules question: how does grappling work?" },
      { ollama: { chatCompletion } as any, loadContext: ctxFor(S521), appendEvents: async (e) => void events.push(...e), registry },
    );
    const sys = chatCompletion.mock.calls[0][0].messages[0].content as string;
    expect(sys).toContain("RULES REFERENCE");
    expect(sys).toMatch(/Grappling/);
    expect(out.assistantText).toMatch(/\[SRD 5\.2\.1 p\.\d+ — .*Grappling\]/);
    expect(out.sources?.[0]).toMatchObject({ kind: "rule" });
    expect(out.rules).toMatchObject({ explicit: true, citationAdded: true });
    expect(events.some((e) => e.kind === "rules_grounding")).toBe(true);
    expect(events.find((e) => e.kind === "assistant_message").payload.sources.length).toBeGreaterThan(0);
    // Citations are shown, not read aloud.
    expect(JSON.stringify(out.segments)).not.toMatch(/\[SRD/);
  });

  it("re-prompts once when the reply invents numbers, and keeps the corrected answer", async () => {
    const chatCompletion = vi
      .fn()
      .mockResolvedValueOnce(reply("Bless lasts 10 minutes. [SRD 5.1 — Bless]"))
      .mockResolvedValueOnce(reply("Bless lasts up to 1 minute, as long as you hold Concentration. You can bless up to three creatures you can see, and they add 1d4 to attack rolls and saving throws while it lasts. [SRD 5.1 — Bless]"));
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "How long does Bless last?" },
      { ollama: { chatCompletion } as any, loadContext: ctxFor(S51), appendEvents: async () => {}, registry },
    );
    expect(chatCompletion).toHaveBeenCalledTimes(2);
    const recheck = chatCompletion.mock.calls[1][0].messages.at(-1).content as string;
    expect(recheck).toMatch(/Rules check.*10 minutes/);
    expect(out.assistantText).toMatch(/1 minute/);
    expect(out.assistantText).not.toMatch(/10 minutes/);
    expect(out.rules).toMatchObject({ reprompted: true, unsupported: ["10 minutes"], stillUnsupported: [] });
  });

  it("appends the official text when the rewrite still over-reaches", async () => {
    const chatCompletion = vi.fn().mockResolvedValue(reply("Fireball deals 6d6 fire damage in a 40-foot radius."));
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "How much damage does fireball do?" },
      { ollama: { chatCompletion } as any, loadContext: ctxFor(S521), appendEvents: async () => {}, registry },
    );
    expect(out.assistantText).toMatch(/Official SRD text \[SRD 5\.2\.1 p\.\d+ — Fireball\]: “/);
    expect(out.rules?.stillUnsupported).toEqual(expect.arrayContaining(["6d6"]));
  });

  it("says it couldn't find a rule the SRD doesn't have", async () => {
    const chatCompletion = vi.fn().mockResolvedValueOnce(reply("Flanking gives you advantage when an ally stands opposite the foe. That is how some tables play it, at least."));
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "How does flanking work?" },
      { ollama: { chatCompletion } as any, loadContext: ctxFor(S51), appendEvents: async () => {}, registry },
    );
    expect(chatCompletion.mock.calls[0][0].messages[0].content).toMatch(/couldn't find that in the SRD/);
    expect(out.assistantText).toMatch(/^I couldn't find that in the SRD 5\.1/);
  });

  it("doesn't touch plain roleplay", async () => {
    const chatCompletion = vi.fn().mockResolvedValueOnce(reply("The barkeep slides a frothing mug your way. Condensation beads on the wood as he waits to see if you will pay."));
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I order an ale" },
      { ollama: { chatCompletion } as any, loadContext: ctxFor(S521), appendEvents: async () => {}, registry },
    );
    expect(chatCompletion.mock.calls[0][0].messages[0].content).not.toContain("RULES REFERENCE — official");
    expect(out.assistantText).toBe("The barkeep slides a frothing mug your way. Condensation beads on the wood as he waits to see if you will pay.");
    expect(out.sources).toEqual([]);
  });
});
