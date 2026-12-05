import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseLooseJson } from "../src/ai/loose-json.js";
import { checkToolArgs, extractTextToolCalls } from "../src/ai/tool-args.js";
import { compactToolResult } from "../src/ai/memory/overflow.js";
import { RulesIndex, type RuleChunk } from "../src/rules/rules-index.js";

const def: any = { type: "function", function: { name: "apply_damage", parameters: { type: "object", required: ["target", "damage"], properties: { target: { type: "string" }, damage: { type: "integer" }, tags: { type: "array", items: { type: "string" } } } } } };

describe("jsonrepair salvage", () => {
  it("parses valid JSON unchanged and repairs model JSON", () => {
    expect(parseLooseJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseLooseJson("{'a': 1, 'b': [1,2,],}")).toEqual({ a: 1, b: [1, 2] });
    expect(parseLooseJson('{"a": "cut off')).toEqual({ a: "cut off" });
  });
  it("tool args: valid stays as-is, broken gets repaired, garbage still fails", () => {
    const ok = checkToolArgs(def, '{"target":"Goblin","damage":7}');
    expect(ok.ok).toBe(true);
    expect(ok.fixes).not.toContain("arguments: repaired JSON");
    const rep = checkToolArgs(def, "{'target': 'Goblin', 'damage': '7',}");
    expect(rep.ok).toBe(true);
    expect(rep.args).toEqual({ target: "Goblin", damage: 7 });
    expect(rep.fixes).toContain("arguments: repaired JSON");
    expect(checkToolArgs(def, "[1,2]").ok).toBe(false);
    expect(checkToolArgs(def, '{"target":"G","damage":3,"tags":"[\'fire\', \'cold\']"}').args.tags).toEqual(["fire", "cold"]);
  });
  it("text tool calls with python-ish JSON are rescued", () => {
    const r = extractTextToolCalls("The blade bites. apply_damage {'target': 'Goblin', 'damage': 5}", new Set(["apply_damage"]));
    expect(r.calls).toHaveLength(1);
    expect(JSON.parse(r.calls[0].function.arguments)).toMatchObject({ target: "Goblin", damage: 5 });
  });
  it("overflow compaction keeps prose and recovers truncated results", () => {
    expect(JSON.parse(compactToolResult("just prose here", "x")).gist).toBe("just prose here");
    expect(JSON.parse(compactToolResult('{"ok":true,"summary":"hit for 5', "x"))).toMatchObject({ ok: true, gist: "hit for 5" });
    const failed = JSON.parse(compactToolResult('{"ok":false,"error":"expr is required"}', "roll_dice"));
    expect(failed).toMatchObject({ compacted: true, name: "roll_dice", ok: false, error: "expr is required", gist: "expr is required" });
  });
});

const chunks: RuleChunk[] = ["grapple a foe", "cast fireball spell", "opportunity attack when leaving reach", "short rest hit dice"].map((t, i) => ({ id: `c${i}`, title: t, section: "Rules Glossary", text: t, cite: t }));
const vocab = ["grapple", "fireball", "attack", "rest", "spell", "reach"];
const embedder = { model: "fake", embed: async (ts: string[]) => ts.map((t) => { const v = vocab.map((w) => (t.includes(w) ? 1 : 0)); const n = Math.hypot(...v) || 1; return v.map((x) => x / n); }) };

describe("rules index on LanceDB", () => {
  it("matches the old JSON/brute-force ranking and migrates an existing JSON cache", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-lance-"));
    const a = new RulesIndex("srd", chunks);
    expect(await a.enableEmbeddings(embedder, dir, "h1")).toBe(true);
    expect(fs.existsSync(path.join(dir, "lance"))).toBe(true);
    const lance = await a.search("leaving reach attack", 3);
    // old path: force LanceDB away by pointing at a file where the lance dir must go
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "tf-json-"));
    fs.writeFileSync(path.join(dir2, "lance"), "not a dir");
    const b = new RulesIndex("srd", chunks);
    expect(await b.enableEmbeddings(embedder, dir2, "h1")).toBe(true);
    expect(fs.readdirSync(dir2).some((f) => f.endsWith(".json"))).toBe(true);
    const old = await b.search("leaving reach attack", 3);
    expect(lance.map((h) => h.id)).toEqual(old.map((h) => h.id));
    lance.forEach((h, i) => expect(h.score).toBeCloseTo(old[i].score, 2));
    // migration: JSON cache from dir2 seeds a fresh lance table without re-embedding
    fs.rmSync(path.join(dir2, "lance"));
    const c = new RulesIndex("srd", chunks);
    const noEmbed = { model: "fake", embed: async (ts: string[]) => { if (ts.length > 1) throw new Error("should not re-embed"); return embedder.embed(ts); } };
    expect(await c.enableEmbeddings(noEmbed, dir2, "h1")).toBe(true);
    expect(fs.existsSync(path.join(dir2, "lance"))).toBe(true);
    expect((await c.search("leaving reach attack", 3)).map((h) => h.id)).toEqual(old.map((h) => h.id));
  });
});
