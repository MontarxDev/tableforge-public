import { describe, it, expect, vi } from "vitest";
import { checkToolArgs, ToolFailureGuard, TOOL_EXAMPLES } from "../src/ai/tool-args";
import { toolsForDmMode } from "../src/ai/tools";
import { ADVENTURE_TOOLS } from "../src/ai/adventure-tools";
import { FUNCTION_EXAMPLES } from "../src/ai/prompts";
import { runDmTurn } from "../src/ai/loop";

const tools: any[] = [...toolsForDmMode("ai_outline"), ...ADVENTURE_TOOLS];
const def = (n: string) => tools.find((t) => t.function.name === n);

describe("tool argument coercion + validation", () => {
  it("every built-in example is a valid call", () => {
    for (const [n, ex] of Object.entries(TOOL_EXAMPLES)) expect(checkToolArgs(def(n), ex), n).toMatchObject({ ok: true });
  });

  it("fixes gemma4's real open_shop misses", () => {
    // seen in the bake-off: type omitted, then "smithy"
    const a = checkToolArgs(def("open_shop"), JSON.stringify({ name: "Ironstep's Forge", keeper: "Haldan Ironstep, a stout dwarf", price_mod: "1" }));
    expect(a.ok).toBe(true);
    expect(a.args).toMatchObject({ type: "blacksmith", price_mod: 1 });
    const b = checkToolArgs(def("open_shop"), { type: "smithy", name: "Ironstep's Forge" });
    expect(b.args.type).toBe("blacksmith");
    expect(checkToolArgs(def("open_shop"), { type: "Tavern" }).args.type).toBe("tavern");
  });

  it("turns stringified lists into arrays (record_deed tags)", () => {
    const r = checkToolArgs(def("record_deed"), { deed: "Returned the candles", tags: "['candle heroes', 'goblin wranglers']", notoriety: "2" });
    expect(r.ok).toBe(true);
    expect(r.args.tags).toEqual(["candle heroes", "goblin wranglers"]);
    expect(r.args.notoriety).toBe(2);
    expect(checkToolArgs(def("journal_update"), { kind: "quest", title: "Candles", objectives: "Find the thief, Return the candles" }).args.objectives).toEqual(["Find the thief", "Return the candles"]);
    expect(checkToolArgs(def("record_deed"), { deed: "x", reputation: { name: "Brindle Ford", delta: "2" } }).args.reputation).toEqual([{ name: "Brindle Ford", delta: 2 }]);
  });

  it("explains what is missing with a correct example", () => {
    const r = checkToolArgs(def("award_loot"), { source: "bandits" });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/kind is required \(one of individual, hoard\)/);
    expect(r.message).toMatch(/A correct call looks like: award_loot \{"kind":"individual"/);
    expect(r.message).toMatch(/once more/);
    // jsonrepair salvages "{not json" into an object, so the model now gets the real schema error instead.
    expect(checkToolArgs(def("roll_dice"), "{not json").errors).toEqual(["expr is required"]);
    expect(checkToolArgs(undefined, {}).ok).toBe(false);
  });

  it("guard: one repair, then blocks after 2 identical failures", () => {
    const g = new ToolFailureGuard();
    expect(g.fail("open_shop", ["type is required"], "hint")).toBe("hint");
    expect(g.isBlocked("open_shop")).toBe(false);
    expect(g.fail("open_shop", ["type is required"], "hint")).toMatch(/switched off/);
    expect(g.isBlocked("open_shop")).toBe(true);
    const h = new ToolFailureGuard();
    h.fail("x", ["a"], "m");
    h.fail("x", ["b"], "m");
    expect(h.isBlocked("x")).toBe(false);
    h.fail("x", ["c"], "m");
    expect(h.isBlocked("x")).toBe(true);
  });

  it("prompt few-shot names real functions with valid JSON args", () => {
    let n = 0;
    for (const m of FUNCTION_EXAMPLES.matchAll(/(\w+) (\{.*?\})(?=[,.;)]|\s+and|\s+\(|$)/gm)) {
      n++;
      expect(def(m[1]), m[1]).toBeTruthy();
      expect(checkToolArgs(def(m[1]), JSON.parse(m[2])).ok, m[0]).toBe(true);
    }
    expect(n).toBeGreaterThanOrEqual(10);
  });
});

describe("loop tool-call repair", () => {
  it("sends the repair hint, then switches the tool off after an identical failure", async () => {
    const bad = { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "roll_dice", arguments: "{}" } }] } }] };
    const seen: any[] = [];
    const chatCompletion = vi.fn(async (req: any) => {
      seen.push({ tools: (req.tools ?? []).map((t: any) => t.function.name), last: req.messages[req.messages.length - 1] });
      return seen.length <= 2 ? bad : { choices: [{ message: { role: "assistant", content: "The lock holds. The tumblers refuse to move, and you will need another approach." } }] };
    });
    const events: any[] = [];
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I pick the lock" },
      {
        ollama: { chatCompletion } as any,
        loadContext: async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null }),
        appendEvents: async (e: any[]) => void events.push(...e),
        rng: () => 0.5,
      },
    );
    expect(JSON.parse(seen[1].last.content).error).toMatch(/expr is required.*A correct call looks like: roll_dice/);
    expect(JSON.parse(seen[2].last.content).error).toMatch(/switched off/);
    expect(seen[2].tools).not.toContain("roll_dice");
    expect(seen[0].tools).toContain("roll_dice");
    expect(out.assistantText).toBe("The lock holds. The tumblers refuse to move, and you will need another approach.");
    expect(events.filter((e) => e.kind === "tool_result")).toHaveLength(2);
  });

  it("runs a coerced call", async () => {
    const chatCompletion = vi
      .fn()
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "take_rest", arguments: JSON.stringify({ type: "Long Rest" }) } }] } }] })
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: "Dawn comes. The fire is ash, and you feel the night's rest in your bones." } }] });
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "We rest" },
      {
        ollama: { chatCompletion } as any,
        loadContext: async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null }),
        appendEvents: async () => {},
        rng: () => 0.5,
      },
    );
    expect(out.toolTraces[0].args).toEqual({ type: "long" });
  });
});

import { extractTextToolCalls } from "../src/ai/tool-args";
describe("text tool-call rescue", () => {
  const offered = new Set(["apply_damage", "roll_dice", "open_shop"]);
  it("rescues the few-shot style call qwen3:8b printed as narration", () => {
    const r = extractTextToolCalls('apply_damage {"target":"Ilsa","damage":6,"damage_type":"slashing"}', offered);
    expect(r.calls).toEqual([{ id: "text_0", type: "function", function: { name: "apply_damage", arguments: '{"target":"Ilsa","damage":6,"damage_type":"slashing"}' } }]);
    expect(r.rest).toBe("");
  });
  it("rescues tagged and bare JSON calls and keeps the prose", () => {
    const r = extractTextToolCalls('The blade bites. <tool_call>{"name":"roll_dice","arguments":{"expr":"1d8+3"}}</tool_call> Brann staggers.', offered);
    expect(r.calls[0].function).toEqual({ name: "roll_dice", arguments: '{"expr":"1d8+3"}' });
    expect(r.rest).toBe("The blade bites.  Brann staggers.");
    expect(extractTextToolCalls('{"name": "open_shop", "parameters": {"type": "magic"}}', offered).calls[0].function.arguments).toBe('{"type":"magic"}');
  });
  it("ignores functions not offered, broken JSON and ordinary braces", () => {
    expect(extractTextToolCalls('delete_campaign {"id":"x"}', offered).calls).toEqual([]);
    expect(extractTextToolCalls('roll_dice {"expr": ', offered).calls).toEqual([]);
    expect(extractTextToolCalls("The sign reads {closed}.", offered).calls).toEqual([]);
  });
  it("loop runs a rescued call instead of narrating it", async () => {
    const chatCompletion = vi
      .fn()
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: 'roll_dice {"expr":"1d20+3","reason":"Athletics"}' } }] })
      .mockResolvedValueOnce({ choices: [{ message: { role: "assistant", content: "The door gives with a crack. Cold air spills through the gap, and the hall beyond sits silent." } }] });
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "I force the door" },
      {
        ollama: { chatCompletion } as any,
        loadContext: async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null }),
        appendEvents: async () => {},
        rng: () => 0.5,
      },
    );
    expect(out.toolTraces[0].name).toBe("roll_dice");
    expect(out.assistantText).toBe("The door gives with a crack. Cold air spills through the gap, and the hall beyond sits silent.");
  });
});

describe("round 12: set_battle_map lighting synonyms", () => {
  it("maps the words local models use onto the lighting enum", () => {
    const d = def("set_battle_map");
    expect(d).toBeTruthy();
    for (const [said, want] of [["dim", "dusk"], ["Torchlit", "indoor"], ["dark", "night"], ["cavern", "underground"], ["bright", "daylight"], ["indoor", "indoor"]] as const) {
      const r = checkToolArgs(d, { biome: "tavern", lighting: said, name: "The Bent Nail" });
      expect(r.ok, said).toBe(true);
      expect(r.args.lighting).toBe(want);
    }
    expect(checkToolArgs(d, { biome: "tavern", lighting: "sparkly", name: "x" }).ok).toBe(false);
  });
});

import { repeatedCall } from "../src/ai/tool-args";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import nodePath from "node:path";
import { fileURLToPath as toPath13 } from "node:url";
const reg13 = () => {
  const r = new CatalogRegistry();
  const l = loadCatalogFromDisk(nodePath.resolve(nodePath.dirname(toPath13(import.meta.url)), "../../../data/catalogs"), "dnd.srd51.ccby.v1");
  r.register("dnd.srd51.ccby.v1", { manifest: l.manifest, index: l.index, rules: l.rules } as any);
  return r;
};
describe("round 13: a repeated set-up call ends the tool rounds", () => {
  it("repeatedCall only matches the same set-up tool with the same arguments that succeeded", () => {
    const earlier = [{ name: "adventure_scene", args: { scene_id: "mill" }, result: { ok: true } }, { name: "roll_dice", args: { expr: "1d20" }, result: { ok: true } }];
    expect(repeatedCall("adventure_scene", { scene_id: "mill" }, earlier)).toBe(true);
    expect(repeatedCall("adventure_scene", { scene_id: "cellar" }, earlier)).toBe(false);
    expect(repeatedCall("roll_dice", { expr: "1d20" }, earlier)).toBe(false);
    expect(repeatedCall("adventure_scene", { scene_id: "mill" }, [{ name: "adventure_scene", args: { scene_id: "mill" }, result: { ok: false } }])).toBe(false);
  });
  it("the loop answers the repeat without running it and asks for narration with no tools", async () => {
    const call = (id: string) => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "lookup_rule", arguments: JSON.stringify({ query: "grappling" }) } }] } }] });
    const chatCompletion = vi
      .fn()
      .mockResolvedValueOnce(call("1"))
      .mockResolvedValueOnce(call("2"))
      .mockResolvedValueOnce(call("3"))
      .mockResolvedValue({ choices: [{ message: { role: "assistant", content: "Rain drums on the shutters of the Bent Nail as you step inside." } }] });
    const out = await runDmTurn(
      { sessionId: "s1", userId: "u1", playerText: "We step into the Bent Nail out of the rain." },
      {
        ollama: { chatCompletion } as any,
        registry: reg13(),
        loadContext: async () => ({ campaignId: "c1", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", characterId: null }),
        appendEvents: async () => {},
        rng: () => 0.5,
      },
    );
    const moods = out.toolTraces.filter((t) => t.name === "lookup_rule");
    expect(moods[0].result).toMatchObject({ ok: true });
    expect(moods.length).toBeGreaterThanOrEqual(2);
    for (const m of moods.slice(1)) expect((m.result as any).already).toBe(true);
    const third = chatCompletion.mock.calls[2][0];
    expect(third.tools ?? []).toHaveLength(0);
    expect(out.assistantText).toMatch(/Bent Nail/);
  });
});
