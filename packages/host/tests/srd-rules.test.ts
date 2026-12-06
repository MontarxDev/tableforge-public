import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { CatalogRegistry, loadCatalogFromDisk, resolveCatalogId } from "../src/catalog/loader";
import { executeTool, toolsForDmMode } from "../src/ai/tools";
import { buildSystemPrompt } from "../src/ai/prompts";
import { RulesIndex } from "../src/rules/rules-index";
import type { Embedder } from "../src/rules/embedder";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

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

const count = (id: string, type: string) => [...registry.get(id).index.values()].filter((e: any) => e.entityType === type && e.catalogId === id).length;
const uniq = (id: string, type: string) =>
  new Set([...registry.get(id).index.values()].filter((e: any) => e.entityType === type).map((e: any) => e.slug)).size;

const ctx = (catalogId: string) => ({
  rng: Math.random,
  characterId: null,
  userId: "u1",
  campaignId: "c1",
  sessionId: "s1",
  catalogId,
  registry,
});

describe("SRD catalogs load", () => {
  it("SRD 5.2.1 has the full SRD content", () => {
    expect(uniq(S521, "class")).toBe(12);
    expect(uniq(S521, "subclass")).toBe(12);
    expect(uniq(S521, "species")).toBe(9);
    expect(uniq(S521, "background")).toBe(4);
    expect(uniq(S521, "spell")).toBe(339);
    expect(uniq(S521, "condition")).toBe(15);
    expect(uniq(S521, "monster")).toBeGreaterThanOrEqual(330);
    expect(uniq(S521, "item")).toBeGreaterThanOrEqual(400);
    expect(registry.rules(S521).size).toBeGreaterThan(900);
    expect(registry.get(S521).manifest.attribution).toMatch(/System Reference Document 5\.2\.1.*Creative Commons Attribution 4\.0/s);
  });
  it("SRD 5.1 has the full SRD content", () => {
    expect(uniq(S51, "class")).toBe(12);
    expect(uniq(S51, "spell")).toBe(319);
    expect(uniq(S51, "monster")).toBeGreaterThanOrEqual(320);
    expect(uniq(S51, "item")).toBeGreaterThan(500);
    expect(registry.rules(S51).size).toBeGreaterThan(100);
    expect(registry.get(S51).manifest.attribution).toMatch(/System Reference Document 5\.1/);
  });
  it("monster slugs are lowercase-hyphen (art keys)", () => {
    for (const id of [S521, S51]) {
      const idx = registry.get(id).index;
      expect(idx.get("monster:adult-red-dragon")?.name).toBe("Adult Red Dragon");
      for (const e of idx.values() as any) if (e.entityType === "monster") expect(e.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
    expect(count(S521, "monster")).toBeGreaterThan(0);
  });
  it("legacy item slugs resolve via aliases", () => {
    const idx = registry.get(S521).index;
    expect(idx.get("item:longsword")?.name).toBe("Longsword");
    expect(idx.get("item:padded")?.slug).toBe("padded-armor");
    expect(idx.get("item:rations-1-day")?.slug).toBe("rations");
  });
  it("edition aliases map to the locked catalogs", () => {
    expect(resolveCatalogId("2024")).toBe(S521);
    expect(resolveCatalogId("5.2.1")).toBe(S521);
    expect(resolveCatalogId("2014")).toBe(S51);
    expect(resolveCatalogId(S51)).toBe(S51);
  });
});

describe("DM lookup tools", () => {
  for (const [id, label] of [
    [S521, "SRD 5.2.1"],
    [S51, "SRD 5.1"],
  ] as const) {
    it(`lookup_rule finds grapple / opportunity attacks / concentration (${label})`, async () => {
      const cases: Array<[string, RegExp]> = [
        ["how does grappling work", /grappl/i],
        ["opportunity attack leaving reach", /opportunity attack/i],
        ["concentration saving throw when taking damage", /concentration/i],
      ];
      for (const [q, re] of cases) {
        const r = await executeTool("lookup_rule", { query: q }, ctx(id));
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        const top = r.data.results.slice(0, 2).map((x: any) => `${x.section}\n${x.text}`).join("\n");
        expect(top).toMatch(re);
        expect(r.data.results[0].cite).toContain(label);
      }
    });
  }
  it("lookup_monster returns a stat block and art slug", async () => {
    const r = await executeTool("lookup_monster", { name: "goblin warrior" }, ctx(S521));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.name).toBe("Goblin Warrior");
      expect(r.data.artSlug).toBe("goblin-warrior");
      expect(JSON.stringify(r.data)).toMatch(/AC|ac/);
    }
  });
  it("lookup_spell returns full spell fields", async () => {
    const r = await executeTool("lookup_spell", { name: "fireball" }, ctx(S521));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(JSON.stringify(r.data)).toMatch(/8d6/);
      expect(JSON.stringify(r.data)).toMatch(/SRD 5\.2\.1/);
    }
  });
  it("lookups never cross editions", async () => {
    const r = await executeTool("lookup_monster", { name: "goblin warrior" }, ctx(S51));
    if (r.ok) expect(r.data.name).not.toBe("Goblin Warrior");
  });
  it("lookup_item and lookup_character_option", async () => {
    const it1 = await executeTool("lookup_item", { name: "bag of holding" }, ctx(S521));
    expect(it1.ok).toBe(true);
    const cls = await executeTool("lookup_character_option", { kind: "class", name: "fighter", level: 2 }, ctx(S521));
    expect(cls.ok).toBe(true);
    if (cls.ok) expect(JSON.stringify(cls.data)).toMatch(/Action Surge/);
  });
  it("lookup tools are offered in every DM mode", () => {
    for (const mode of ["ai_alone", "ai_copilot", "human_only"] as const) {
      const names = toolsForDmMode(mode).map((t: any) => t.function?.name ?? t.name);
      if (names.length) expect(names).toContain("lookup_rule");
    }
  });
  it("system prompt enforces SRD rules for the edition", () => {
    const p = buildSystemPrompt({ dmMode: "ai_alone", outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", catalogId: S521 } as any);
    expect(p).toContain("SRD 5.2.1");
    expect(p).toMatch(/lookup_rule/);
    const p14 = buildSystemPrompt({ dmMode: "ai_alone", outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", catalogId: S51 } as any);
    expect(p14).toContain("SRD 5.1");
  });
});

describe("hybrid retrieval", () => {
  it("uses cached embeddings when an embedder is available, BM25 otherwise", async () => {
    const chunks = [
      { id: "a", title: "Grappling", section: "Rules › Grappling", text: "Unarmed strike grapple escape DC", page: 1 },
      { id: "b", title: "Cover", section: "Rules › Cover", text: "Half cover gives +2 AC", page: 2 },
    ] as any;
    const idx = new RulesIndex("t", chunks);
    expect((await idx.search("grapple", 1))[0].via).toBe("bm25");
    const fake: Embedder = {
      model: "fake",
      embed: async (texts) => texts.map((t) => (/grap|wrestl/i.test(t) ? [1, 0] : [0, 1])),
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-emb-"));
    expect(await idx.enableEmbeddings(fake, dir, "h1")).toBe(true);
    const hits = await idx.search("wrestle someone", 1);
    expect(hits[0].via).toBe("hybrid");
    expect(hits[0].id).toBe("a");
    expect(fs.readdirSync(dir).length).toBe(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("SRD routes and character creation", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("serves attribution and rules search", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const att = await (await app.request("/api/catalogs/attribution")).json();
    const n521 = att.notices.find((n: any) => n.catalogId === S521);
    expect(n521.license).toBe("CC-BY-4.0");
    expect(n521.attribution).toMatch(/online-sheet\.com\/srd/);
    const rs = await (await app.request(`/api/catalogs/${S521}/rules/search?q=opportunity%20attack`)).json();
    expect(rs.results[0].cite).toMatch(/SRD 5\.2\.1 p\.\d+/);
    const mon = await app.request(`/api/catalogs/${S521}/entities/monster/adult-red-dragon`);
    expect(mon.status).toBe(200);
  });

  it("creates a 2024 character with SRD species/background/spells and rejects invalid options", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token, { catalogId: "2024" });
    expect(campaign.catalogId).toBe(S521);
    const post = (body: any) =>
      app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const base = {
      name: "Mira",
      classSlug: "wizard",
      level: 1,
      maxHp: 8,
      ac: 12,
      abilities: { str: 8, dex: 14, con: 13, int: 17, wis: 12, cha: 10 },
      speciesSlug: "elf",
      backgroundSlug: "sage",
      spells: ["fire-bolt", "magic-missile"],
      skills: ["Arcana", "History"],
    };
    const ok = await post(base);
    expect(ok.status).toBe(201);
    const ch = await ok.json();
    expect(ch.sheet.speciesSlug).toBe("elf");
    expect(ch.sheet.spells).toContain("fire-bolt");
    expect(Object.values(ch.sheet).includes(undefined)).toBe(false);
    expect((await post({ ...base, spells: ["cure-wounds"] })).status).toBe(400);
    expect((await post({ ...base, speciesSlug: "kender" })).status).toBe(400);
  });
});
