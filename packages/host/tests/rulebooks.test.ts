import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createDb } from "../src/db/client.js";
import { migrate } from "../src/db/migrate.js";
import { bootCatalogs } from "../src/boot.js";
import { loadCatalogFromDisk } from "../src/catalog/loader.js";
import { extractFile, markdownBlocks, htmlToMarkdown, textBlocks, pdfXmlBlocks, BookError } from "../src/rulebooks/extract.js";
import { parseBook, detectEdition } from "../src/rulebooks/parse.js";
import { createRulebookService } from "../src/rulebooks/service.js";
import { inspectPlayerTurn } from "../src/ai/sheet-gate.js";
import { catalogMatcher } from "../src/rules/grounding.js";
import { explainMissing } from "../src/catalog/edition-check.js";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";

// Every fixture book is synthetic (invented names and sentences); see fixtures/rulebooks/README.md.txt.
const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures/rulebooks");
const CATALOGS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const MD = path.join(FIX, "Tome of Tinkers 2024.md");
const HTML = path.join(FIX, "Lore of the Lowlands (2014).html");
const TXT = path.join(FIX, "Pocket Guide.txt");
const MARKDOWN_EXPORT_51 = path.join(FIX, "Markdown Export SRD 5.1.md");
const MARKDOWN_EXPORT_521 = path.join(FIX, "Markdown Export SRD 5.2.1.md");
const S51 = "dnd.srd51.ccby.v1";
const S521 = "dnd.srd521.ccby.v1";
const hasPdftotext = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const tmps: string[] = [];
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tf-rb-test-"));
  tmps.push(d);
  return d;
}
function registry() {
  const dbPath = path.join(tmp(), "t.db");
  const db = createDb(dbPath);
  migrate(db);
  cleanups.push(() => db.$client.close());
  return bootCatalogs(db, CATALOGS);
}
const byKey = (p: ReturnType<typeof parseBook>, type: string, slug: string) => p.entities.find((e) => e.entityType === type && e.slug === slug);

describe("rulebook parser (synthetic books)", () => {
  it("reads a 2024-style Markdown book into catalog entities and rules sections", async () => {
    const ex = await extractFile(MD);
    expect(ex.format).toBe("markdown");
    const p = parseBook(ex.blocks, { bookId: "tinkers", title: "Tome of Tinkers", edition: "2024" });
    expect(p.counts).toMatchObject({ spell: 3, item: 1, monster: 1, species: 1, background: 1, feat: 2, subclass: 1 });
    const spell = byKey(p, "spell", "glimmerward")!;
    expect(spell.data).toMatchObject({ level: 2, school: "abjuration", classes: ["cleric", "wizard"], concentration: true, components: ["V", "S", "M"], material: "a polished copper coin", damage: "2d6", damageType: "radiant", source: "Tome of Tinkers", edition: "2024", imported: true });
    expect(byKey(p, "spell", "spark-flick")!.data).toMatchObject({ level: 0, attackType: "ranged", damageType: "lightning" });
    expect(byKey(p, "item", "lantern-of-quiet-hours")!.data).toMatchObject({ rarity: "very rare", attunement: true, attunementBy: "a Wizard", magic: true });
    expect(byKey(p, "species", "thornkin")!.data).toMatchObject({ creatureType: "Humanoid", speed: 30, sizeOptions: ["Small", "Medium"] });
    expect((byKey(p, "species", "thornkin")!.data.traits as any[]).map((t) => t.name)).toEqual(["Barkskin", "Rootstep"]);
    expect(byKey(p, "background", "lamplighter")!.data).toMatchObject({ abilityScores: ["int", "wis", "cha"], feat: "ember-adept", skillProficiencies: ["Perception", "Investigation"] });
    expect(byKey(p, "feat", "ember-adept")!.data).toMatchObject({ category: "origin" });
    expect(byKey(p, "feat", "ironbark-stance")!.data).toMatchObject({ category: "general", prerequisite: "Level 4+" });
    const sub = byKey(p, "subclass", "path-of-the-thunderhoof")!;
    expect(sub.data.class).toBe("barbarian");
    expect((sub.data.features as any[]).map((f) => [f.level, f.name])).toEqual([[3, "Trampling Rage"], [6, "Rolling Thunder"], [10, "Herd Call"]]);
    const hound = byKey(p, "monster", "bramble-hound")!.data as any;
    expect(hound).toMatchObject({ size: "Medium", type: "plant", ac: 13, hp: 22, hitDice: "4d8", cr: "1", xp: 200, abilities: { str: 14, dex: 15, con: 12, int: 3, wis: 12, cha: 5 }, speed: { walk: "40 ft." } });
    expect(hound.actions[0]).toMatchObject({ name: "Bite", attackBonus: 4, damage: [{ dice: "1d10+2", type: "Piercing" }] });
    expect(hound.traits[0].name).toBe("Thorny Hide");
    const dream = p.rules.find((r) => r.title === "Chapter 8: Dream Travel")!;
    expect(dream.text).toMatch(/dream roads/);
    expect(dream.cite).toBe("Tome of Tinkers (2024), “Chapter 8: Dream Travel”");
    const tinker = byKey(p, "class", "tinker")!;
    expect(tinker.data.partial).toBeUndefined();
    expect(tinker.data).toMatchObject({ hitDie: 8, primaryAbility: ["int"], savingThrows: ["int", "dex"], skillChoices: { choose: 2 } });
    expect((tinker.data.levels as any[]).find((l) => l.level === 1).features).toEqual(["Gadgetier's Eye", "Spare Parts"]);
    expect((tinker.data.levels as any[]).find((l) => l.level === 2).features).toEqual(["Quick Fix"]);
    expect(byKey(p, "class", "warden")!.data).toMatchObject({ hitDie: 10, savingThrows: ["str", "wis"], partial: true });
  });

  it("reads a 2014-style HTML book: races with subraces, archetype groups, class spell lists", async () => {
    const ex = await extractFile(HTML);
    const p = parseBook(ex.blocks, { bookId: "lowlands", title: "Lore of the Lowlands", edition: "2014" });
    const moss = byKey(p, "species", "mossfolk")!.data as any;
    expect(moss).toMatchObject({ term: "race", size: "Small", speed: 25, abilityBonuses: [{ ability: "wis", bonus: 2 }], languages: ["Common", "Sylvan"] });
    expect(moss.lineages).toEqual([expect.objectContaining({ slug: "deep-mossfolk", abilityBonuses: [{ ability: "con", bonus: 1 }] })]);
    expect(moss.traits.map((t: any) => t.name)).toEqual(["Fen Sight"]);
    const mire = byKey(p, "subclass", "path-of-the-mire")!;
    expect(mire.data.class).toBe("barbarian");
    expect(mire.aliases).toEqual(["mire"]);
    expect((mire.data.features as any[]).map((f) => f.level)).toEqual([3, 6]);
    expect(byKey(p, "spell", "lantern-wisp")!.data).toMatchObject({ level: 1, school: "illusion", ritual: true, classes: ["wizard"], save: { ability: "wis" } });
    expect(byKey(p, "feat", "bog-walker")!.data).toMatchObject({ prerequisite: "Constitution 13 or higher" });
    expect(byKey(p, "background", "ferryman")!.data).toMatchObject({ skillProficiencies: ["Athletics", "Survival"], gold: 12, languages: 1, feature: { name: "River Toll" } });
    expect(byKey(p, "item", "cloak-of-small-hours")!.data).toMatchObject({ rarity: "rare", attunement: true });
    expect(byKey(p, "monster", "mire-toad")!.data).toMatchObject({ ac: 12, hp: 39, cr: "1", abilities: { str: 15, dex: 13, con: 13, int: 2, wis: 10, cha: 3 }, speed: { walk: "20 ft.", swim: "40 ft." } });
    // Page chrome (nav, scripts, footers) never becomes rules text.
    expect(p.rules.map((r) => r.text).join("\n")).not.toMatch(/var x|Home > Library/);
  });

  it("finds headings in plain text (PDF text, OCR) and strips running page headers", () => {
    const p = parseBook(textBlocks(fs.readFileSync(TXT, "utf8")), { bookId: "pocket", title: "Pocket Guide", edition: "2014" });
    expect(byKey(p, "spell", "quickstep-charm")!.data).toMatchObject({ level: 1, school: "transmutation", range: "Touch" });
    expect(byKey(p, "item", "ring-of-second-breakfast")!.data).toMatchObject({ rarity: "uncommon", itemType: "Ring", attunement: false });
    expect(p.rules.some((r) => r.title === "Lantern Etiquette")).toBe(true);
    const pages = Array.from({ length: 8 }, (_, i) => `Invented Header Line\nSection ${i}\n\nSome invented words for page ${i}.\n${i + 1}`).join("\f");
    const text = textBlocks(pages).map((b: any) => b.text).join("\n");
    expect(text).not.toMatch(/Invented Header Line/);
    expect(text).toMatch(/page 3/);
  });

  it("guesses the edition from how the book is written", () => {
    expect(detectEdition("Level 2 Abjuration (Wizard)\nOrigin Feat\nCreature Type: Humanoid").edition).toBe("2024");
    expect(detectEdition("2nd-level abjuration\nAbility Score Increase. Your Wisdom score increases by 2.\nSubraces").edition).toBe("2014");
    expect(detectEdition("A book with no rules markers at all.").edition).toBeNull();
  });

  it("parses Markdown and HTML structure", () => {
    expect(markdownBlocks("# Title\n\n**Bold Heading**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nText with *emphasis* and [a link](x).")).toEqual([
      { kind: "h", level: 1, text: "Title" },
      { kind: "h", level: 5, text: "Bold Heading" },
      { kind: "row", cells: ["a", "b"] },
      { kind: "row", cells: ["1", "2"] },
      { kind: "p", text: "Text with emphasis and a link." },
    ]);
    expect(htmlToMarkdown("<h2>Head &amp; Shoulders</h2><p>It&rsquo;s <strong>bold</strong>.</p>")).toMatch(/## Head & Shoulders\n+It’s \*\*bold\*\*\./);
  });
});

describe("online-sheet-style exports (public SRD text)", () => {
  it("reads a Markdown export layout of the 2014 SRD: species, class, subclass, feat, spell, and item", async () => {
    const ex = await extractFile(MARKDOWN_EXPORT_51);
    const p = parseBook(ex.blocks, { bookId: "srd51-beyond", title: "System Reference Document 5.1", edition: "2014" });
    expect(byKey(p, "species", "human")!.data).toMatchObject({ term: "race", size: "Medium", speed: 30, abilityBonuses: expect.arrayContaining([{ ability: "str", bonus: 1 }, { ability: "cha", bonus: 1 }]) });
    const fighter = byKey(p, "class", "fighter")!;
    expect(fighter.data.partial).toBeUndefined();
    expect(fighter.data).toMatchObject({ hitDie: 10, savingThrows: ["str", "con"], skillChoices: { choose: 2 } });
    expect((fighter.data.levels as any[]).find((l) => l.level === 1).features).toEqual(expect.arrayContaining(["Fighting Style", "Second Wind"]));
    const champ = byKey(p, "subclass", "champion")!;
    expect(champ.data.class).toBe("fighter");
    expect((champ.data.features as any[]).map((f: any) => [f.level, f.name])).toEqual(expect.arrayContaining([[3, "Improved Critical"], [7, "Remarkable Athlete"], [10, "Additional Fighting Style"]]));
    expect(byKey(p, "feat", "grappler")!.data).toMatchObject({ prerequisite: "Strength 13 or higher" });
    expect(byKey(p, "spell", "fire-bolt")!.data).toMatchObject({ level: 0, school: "evocation", range: "120 feet", components: ["V", "S"], attackType: "ranged", damage: "1d10", damageType: "fire" });
    expect(byKey(p, "item", "bag-of-holding")!.data).toMatchObject({ rarity: "uncommon", attunement: false, magic: true });
  });

  it("reads a Markdown export layout of the 2024 SRD, including a compact species subtitle", async () => {
    const ex = await extractFile(MARKDOWN_EXPORT_521);
    const p = parseBook(ex.blocks, { bookId: "srd521-beyond", title: "System Reference Document 5.2.1", edition: "2024" });
    expect(byKey(p, "species", "human")!.data).toMatchObject({ creatureType: "Humanoid", speed: 30, sizeOptions: ["Medium", "Small"] });
    expect((byKey(p, "species", "human")!.data.traits as any[]).map((t: any) => t.name)).toEqual(["Resourceful", "Skillful", "Versatile"]);
    const fighter = byKey(p, "class", "fighter")!;
    expect(fighter.data.partial).toBeUndefined();
    expect(fighter.data).toMatchObject({ hitDie: 10, savingThrows: ["str", "con"], primaryAbility: ["str", "dex"] });
    expect((fighter.data.levels as any[]).find((l) => l.level === 1).features).toEqual(expect.arrayContaining(["Fighting Style", "Second Wind", "Weapon Mastery"]));
    expect(byKey(p, "spell", "fire-bolt")!.data).toMatchObject({ level: 0, school: "evocation", classes: ["sorcerer", "wizard"], range: "120 feet" });
    expect(byKey(p, "feat", "grappler")!.data).toMatchObject({ category: "general", prerequisite: "Level 4+, Strength or Dexterity 13+" });
  });

  it.skipIf(!hasPdftotext)("reads a PrintedLayout-style PDF: stacked labels, a two-column spell grid, and class traits", async () => {
    const pdf = path.join(tmp(), "PrintedLayout SRD 5.1.pdf");
    const H = (text: string, size: number) => ({ text, size, bold: true });
    fs.writeFileSync(pdf, tinyPdf([
      H("System Reference Document 5.1", 16),
      "Public SRD text arranged like a PrintedLayout PDF export.",
      H("Human", 18),
      "Source: System Reference Document 5.1",
      H("Human Traits", 12),
      "Ability Score Increase. Your ability scores each increase by 1.",
      "Size. Humans vary widely in height and build, from barely 5 feet to well over 6 feet tall. Regardless of your position in that range, your size is Medium.",
      "Speed. Your base walking speed is 30 feet.",
      "Languages. You can speak, read, and write Common and one extra language of your choice.",
      H("Fighter", 18),
      "Source: System Reference Document 5.1",
      H("Hit Points", 12),
      "Hit Dice",
      "1d10 per fighter level",
      H("Proficiencies", 12),
      "Saving Throws",
      "Strength, Constitution",
      "Skills",
      "Choose two skills from Acrobatics, Animal Handling, Athletics, History, Insight, Intimidation, Perception, and Survival",
      "1st | +2 | Fighting Style, Second Wind",
      "2nd | +2 | Action Surge",
      H("Fighting Style", 14),
      "Beginning at 1st level, you adopt a particular style of fighting as your specialty.",
      H("Second Wind", 14),
      "You have a limited well of stamina that you can draw on to protect yourself from harm.",
      H("Fire Bolt", 18),
      "Evocation cantrip",
      "Casting Time",
      "1 action",
      "Range",
      "120 feet",
      "Components",
      "V, S",
      "Duration",
      "Instantaneous",
      "You hurl a mote of fire at a creature or object within range. Make a ranged spell attack against the target. On a hit, the target takes 1d10 fire damage.",
      H("Magic Missile", 18),
      "1st-level evocation",
      "Casting Time        Range",
      "1 action            120 feet",
      "Components          Duration",
      "V, S                Instantaneous",
      "You create three glowing darts of magical force. Each dart hits a creature of your choice that you can see within range and deals 1d4 + 1 force damage.",
      H("Bag of Holding", 18),
      "Wondrous item, uncommon",
      "This bag has an interior space considerably larger than its outside dimensions, roughly 2 feet in diameter at the mouth and 4 feet deep.",
      H("Grappler", 18),
      "Source: System Reference Document 5.1",
      "Prerequisite: Strength 13 or higher",
      "You've developed the skills necessary to hold your own in close-quarters grappling. You gain the following benefits:",
      "You have advantage on attack rolls against a creature you are grappling.",
    ]));
    const ex = await extractFile(pdf);
    const p = parseBook(ex.blocks, { bookId: "beyond-print", title: "System Reference Document 5.1", edition: "2014" });
    expect(byKey(p, "species", "human")!.data).toMatchObject({ size: "Medium", speed: 30 });
    const fighter = byKey(p, "class", "fighter")!;
    expect(fighter.data.partial).toBeUndefined();
    expect(fighter.data).toMatchObject({ hitDie: 10, savingThrows: ["str", "con"] });
    expect(byKey(p, "spell", "fire-bolt")!.data).toMatchObject({ level: 0, school: "evocation", range: "120 feet", components: ["V", "S"] });
    expect(byKey(p, "spell", "magic-missile")!.data).toMatchObject({ level: 1, school: "evocation", range: "120 feet", duration: "Instantaneous", damageType: "force" });
    expect(byKey(p, "item", "bag-of-holding")!.data).toMatchObject({ rarity: "uncommon" });
    expect(byKey(p, "feat", "grappler")!.data).toMatchObject({ prerequisite: "Strength 13 or higher" });
  });
});

describe("rulebook file reading", () => {
  it("explains missing tools and unsupported files in plain language", async () => {
    const enoent = async () => {
      throw Object.assign(new Error("spawn"), { code: "ENOENT" });
    };
    const d = tmp();
    fs.writeFileSync(path.join(d, "page.png"), "x");
    fs.writeFileSync(path.join(d, "book.pdf"), "x");
    fs.writeFileSync(path.join(d, "book.epub"), "x");
    await expect(extractFile(path.join(d, "page.png"), { run: enoent })).rejects.toThrow(/Tesseract/);
    await expect(extractFile(path.join(d, "book.pdf"), { run: enoent })).rejects.toThrow(/pdftotext.*poppler/);
    await expect(extractFile(path.join(d, "book.epub"))).rejects.toBeInstanceOf(BookError);
    const broken = async () => {
      throw Object.assign(new Error("fail"), { stderr: "Incorrect password" });
    };
    await expect(extractFile(path.join(d, "book.pdf"), { run: broken })).rejects.toThrow(/password-protected/);
  });

  it("OCRs a photo through tesseract", async () => {
    const d = tmp();
    const img = path.join(d, "page.jpg");
    fs.writeFileSync(img, "x");
    const calls: string[] = [];
    const run = async (cmd: string) => {
      calls.push(cmd);
      return "Ring of Second Breakfast\nRing, uncommon\nWhile wearing this invented ring, you need half as much food.";
    };
    const ex = await extractFile(img, { run });
    expect(calls).toEqual(["tesseract"]);
    const p = parseBook(ex.blocks, { bookId: "x", title: "Photo", edition: "2024" });
    expect(byKey(p, "item", "ring-of-second-breakfast")).toBeTruthy();
    expect(ex.warnings.join(" ")).toMatch(/OCR/);
  });

  it.skipIf(!hasPdftotext)("reads a real (generated) PDF with pdftotext", async () => {
    const pdf = path.join(tmp(), "Pocket Guide 2014.pdf");
    fs.writeFileSync(pdf, tinyPdf(fs.readFileSync(TXT, "utf8").split("\n")));
    const ex = await extractFile(pdf);
    const p = parseBook(ex.blocks, { bookId: "pocket", title: "Pocket Guide", edition: "2014" });
    expect(byKey(p, "spell", "quickstep-charm")?.data).toMatchObject({ level: 1, castingTime: "1 bonus action" });
    expect(byKey(p, "item", "ring-of-second-breakfast")).toBeTruthy();
  });

  it("uses PDF font sizes and bold for headings (poppler pdftohtml layout)", () => {
    const xml = `<pdf2xml>
<page number="1"><fontspec id="0" size="12" family="Body"/><fontspec id="1" size="24" family="Head"/><fontspec id="2" size="18" family="Head"/><fontspec id="3" size="10" family="Head"/>
<text top="20" left="50" width="80" height="12" font="0">Running Head</text>
<text top="60" left="50" width="200" height="24" font="1"><b>Races</b></text>
<text top="90" left="50" width="200" height="18" font="2"><b>Fenfolk</b></text>
<text top="120" left="50" width="300" height="12" font="0">Fenfolk are a made-up people of the</text>
<text top="135" left="50" width="300" height="12" font="0">marsh and reeds.</text>
<text top="150" left="50" width="100" height="12" font="0"><i><b>Speed.</b></i></text>
<text top="150" left="150" width="200" height="12" font="0"> Your base walking speed is 30 feet.</text>
<text top="170" left="50" width="100" height="12" font="0"><b>Fen Lore</b></text>
<text top="190" left="50" width="60" height="10" font="3"><b>Reed Step</b></text>
<text top="210" left="50" width="30" height="12" font="0">Level</text><text top="210" left="120" width="30" height="12" font="0">Bonus</text><text top="210" left="200" width="40" height="12" font="0">Feature</text>
<text top="800" left="300" width="20" height="12" font="0">17</text>
</page>
${[2, 3, 4, 5, 6].map((n) => `<page number="${n}"><text top="20" left="50" width="80" height="12" font="0">Running Head</text><text top="60" left="50" width="200" height="12" font="0">Page ${n} words go here.</text></page>`).join("\n")}
</pdf2xml>`;
    expect(pdfXmlBlocks(xml).slice(0, 8)).toEqual([
      { kind: "h", level: 1, text: "Races" },
      { kind: "h", level: 2, text: "Fenfolk" },
      { kind: "p", text: "Fenfolk are a made-up people of the marsh and reeds." },
      { kind: "p", text: "Speed. Your base walking speed is 30 feet." },
      { kind: "h", level: 3, text: "Fen Lore" },
      { kind: "h", level: 4, text: "Reed Step" },
      { kind: "row", cells: ["Level", "Bonus", "Feature"] },
      { kind: "p", text: "Page 2 words go here." },
    ]);
    expect(pdfXmlBlocks("<pdf2xml></pdf2xml>")).toEqual([]);
  });

  it.skipIf(!hasPdftotext)("reads headings from a real (generated) PDF's font sizes, so a race right under a chapter heading is found", async () => {
    const pdf = path.join(tmp(), "Fen Guide 2014.pdf");
    const H = (text: string, size: number) => ({ text, size, bold: true });
    fs.writeFileSync(pdf, tinyPdf([
      H("Fen Guide", 24), "An invented test book with no blank lines between headings and text.",
      H("Races", 18), H("Fenfolk", 14), "Fenfolk are a made-up people of the marsh.",
      H("Fenfolk Traits", 11),
      "Ability Score Increase. Your Wisdom score increases by 2.",
      "Size. Fenfolk stand about 4 feet tall. Your size is Small.",
      "Speed. Your base walking speed is 25 feet.",
      "Reed Sight. You can see through reeds as if they were clear air.",
      "Languages. You can speak, read, and write Common and Sylvan.",
      H("Magic Items", 18), H("Lamp of Long Nights", 14),
      "Wondrous item, rare (requires attunement)",
      "While holding this invented lamp, you need only 4 hours of sleep.",
    ]));
    const ex = await extractFile(pdf);
    expect(ex.blocks).toContainEqual({ kind: "h", level: 3, text: "Fenfolk" });
    const p = parseBook(ex.blocks, { bookId: "fen", title: "Fen Guide", edition: "2014" });
    expect(byKey(p, "species", "fenfolk")?.data).toMatchObject({ size: "Small", speed: 25 });
    expect(byKey(p, "item", "lamp-of-long-nights")?.data).toMatchObject({ rarity: "rare", attunement: true });
  });
});

describe("rulebook service: private catalogs layered over the SRD", () => {
  function setup(extra: Partial<Parameters<typeof createRulebookService>[0]> = {}) {
    const root = tmp();
    const booksDir = path.join(root, "Books");
    const dataDir = path.join(root, "data");
    fs.mkdirSync(path.join(booksDir, "2014"), { recursive: true });
    fs.copyFileSync(MD, path.join(booksDir, "Tome of Tinkers 2024.md"));
    fs.copyFileSync(HTML, path.join(booksDir, "2014", "Lore of the Lowlands.html"));
    fs.writeFileSync(path.join(booksDir, "notes.epub"), "x");
    const reg = registry();
    const svc = createRulebookService({ registry: reg, booksDir, dataDir, settleMs: 0, log: () => {}, ...extra });
    cleanups.push(() => svc.stop());
    return { reg, svc, booksDir, dataDir };
  }

  it("imports the folder, tags edition + source, and the book wins over the SRD", async () => {
    const { reg, svc, dataDir } = setup();
    const before = reg.get(S521).index.get("spell:fire-bolt")!;
    await svc.scan();
    const list = svc.list();
    expect(list.books.map((b) => [b.id, b.status, b.edition, b.editionSource])).toEqual([
      ["2014-lore-of-the-lowlands", "ok", "2014", "folder"],
      ["tome-of-tinkers-2024", "ok", "2024", "filename"],
    ]);
    expect(list.skipped).toEqual([{ source: "notes.epub", reason: expect.stringMatching(/can't read \.epub/) }]);
    expect(list.editions["2024"].books).toEqual(["Tome of Tinkers"]);

    const idx24 = reg.get(S521).index;
    const thornkin = idx24.get("species:thornkin")!;
    expect(thornkin.catalogId).toBe(S521);
    expect(thornkin.data).toMatchObject({ source: "Tome of Tinkers", edition: "2024", imported: true });
    // 2014 book content stays out of the 2024 catalog, and vice versa.
    expect(idx24.get("species:mossfolk")).toBeUndefined();
    expect(reg.get(S51).index.get("species:mossfolk")).toBeTruthy();
    expect(reg.get(S51).index.get("species:thornkin")).toBeUndefined();
    // Conflict: the book's range wins, SRD-only fields are kept, and the slug is unchanged.
    const fb = idx24.get("spell:fire-bolt")!;
    expect(fb.data.range).toBe("200 feet");
    expect(fb.data.source).toBe("Tome of Tinkers");
    for (const k of Object.keys(before.data)) expect(k in fb.data).toBe(true);
    // 2014 subclass merges with the SRD by its short name; the SRD Berserker is untouched.
    expect(reg.get(S51).index.get("subclass:mire")?.slug).toBe("path-of-the-mire");
    expect(reg.get(S51).index.get("subclass:berserker")?.data.source).toBe("SRD 5.1");

    // Rules grounding (BM25) finds the book's own sections, with the book citation.
    const hits = await reg.rules(S521).search("dream travel dreamstone exhaustion", 3);
    expect(hits[0].cite).toMatch(/Tome of Tinkers/);
    expect(reg.get(S521).manifest.content_hash).toMatch(/\+/);
    expect(catalogMatcher(reg, S521).spells.byLower.has("glimmerward")).toBe(true);

    // The private catalog uses the standard layout and loads like any catalog.
    const cat = loadCatalogFromDisk(path.join(dataDir, "catalogs"), "user.books.2024");
    expect(cat.manifest).toMatchObject({ layered_on: S521, license_spdx: "LicenseRef-Personal-Use-Only" });
    expect(cat.entities.find((e) => e.slug === "thornkin")).toBeTruthy();
    expect(cat.rules.size).toBeGreaterThan(5);
    expect(fs.existsSync(path.join(dataDir, "catalogs", "user.books.2024", "entities", "spell.json"))).toBe(true);
  });

  it("removes, restores, re-assigns edition, and drops books whose file is gone", async () => {
    const { reg, svc, booksDir } = setup();
    await svc.scan();
    svc.remove("tome-of-tinkers-2024");
    expect(reg.get(S521).index.get("species:thornkin")).toBeUndefined();
    expect(reg.get(S521).index.get("spell:fire-bolt")!.data.range).toBe("120 feet");
    await svc.scan(); // a removed book is not re-imported just because its file is still there
    expect(svc.list().books.find((b) => b.id === "tome-of-tinkers-2024")!.status).toBe("removed");
    await svc.restore("tome-of-tinkers-2024");
    expect(reg.get(S521).index.get("species:thornkin")).toBeTruthy();

    await svc.setEdition("tome-of-tinkers-2024", "2014");
    expect(reg.get(S521).index.get("species:thornkin")).toBeUndefined();
    expect(reg.get(S51).index.get("species:thornkin")?.data.edition).toBe("2014");

    fs.rmSync(path.join(booksDir, "Tome of Tinkers 2024.md"));
    const r = await svc.scan();
    expect(r.dropped).toEqual(["tome-of-tinkers-2024"]);
    expect(reg.get(S51).index.get("species:thornkin")).toBeUndefined();
  });

  it("reports unreadable books plainly and re-layers saved imports on restart without re-reading", async () => {
    const { svc, booksDir, dataDir } = setup();
    fs.writeFileSync(path.join(booksDir, "Empty Notes.txt"), "   \n\n  ");
    await svc.scan();
    const bad = svc.list().books.find((b) => b.id === "empty-notes")!;
    expect(bad.status).toBe("error");
    expect(bad.error).toMatch(/No readable text/);
    svc.stop();

    const reg2 = registry();
    let reads = 0;
    const svc2 = createRulebookService({ registry: reg2, booksDir, dataDir, settleMs: 0, log: () => {}, extract: { run: async () => { reads++; return ""; } } });
    cleanups.push(() => svc2.stop());
    expect(reg2.get(S521).index.get("species:thornkin")).toBeTruthy();
    await svc2.scan();
    expect(reads).toBe(0);
  });

  it("waits for a file that is still being copied in", async () => {
    const { svc } = setup({ settleMs: 60_000 });
    const r = await svc.scan();
    expect(r.queued).toEqual([]);
  });
});

describe("imported books feed the anti-cheat checks", () => {
  async function overlaid() {
    const root = tmp();
    const booksDir = path.join(root, "Books");
    fs.mkdirSync(booksDir, { recursive: true });
    fs.copyFileSync(MD, path.join(booksDir, "Tome of Tinkers 2024.md"));
    const reg = registry();
    const svc = createRulebookService({ registry: reg, booksDir, dataDir: path.join(root, "data"), settleMs: 0, log: () => {} });
    cleanups.push(() => svc.stop());
    await svc.scan();
    return reg;
  }
  const wizard = (catalogId: string) => ({ name: "Mira", catalogId, sheet: { classSlug: "wizard", level: 1, abilities: { int: 16 }, spells: ["fire-bolt", "magic-missile"], inventory: [{ slug: "dagger", name: "Dagger", qty: 1 }], gold: 10 } });

  it("refuses an imported spell the character doesn't have, and an imported magic item not on the sheet", async () => {
    const reg = await overlaid();
    const f1 = inspectPlayerTurn({ playerText: "I cast Glimmerward on myself.", character: wizard(S521), registry: reg });
    expect(f1.find((f) => f.kind === "missing_spell")?.claim).toMatch(/Glimmerward/);
    const f2 = inspectPlayerTurn({ playerText: "I hold up my Lantern of Quiet Hours.", character: wizard(S521), registry: reg });
    const item = f2.find((f) => f.kind === "missing_item")!;
    expect(item.rule).toMatch(/very rare magic item \(Tome of Tinkers\) that requires attunement/);
    expect(item.rule).toMatch(/level 1 character would not normally hold a very rare item/);
    const ok = inspectPlayerTurn({ playerText: "I cast Fire Bolt at the goblin.", character: wizard(S521), registry: reg });
    expect(ok.some((f) => f.kind === "missing_spell")).toBe(false);
  });

  it("flags options from the other edition's rules", async () => {
    const reg = await overlaid();
    const f = inspectPlayerTurn({ playerText: "I'm a Thornkin, so I cast Spark Flick at it.", character: wizard(S51), registry: reg });
    const out = f.filter((x) => x.kind === "out_of_edition");
    expect(out.map((x) => x.ban[0]).sort()).toEqual(["Spark Flick", "Thornkin"]);
    expect(out[0].rule).toMatch(/2024 rules \(Tome of Tinkers\); this campaign uses the 2014 rules/);
    expect(explainMissing(reg, S51, "species", "thornkin")).toBe("Thornkin (Tome of Tinkers) is a species from the 2024 rules; this campaign uses the 2014 rules.");
    // The same words in the right edition are fine.
    expect(inspectPlayerTurn({ playerText: "I'm a Thornkin.", character: wizard(S521), registry: reg }).some((x) => x.kind === "out_of_edition")).toBe(false);
  });

  it("flags an imported class from the other edition, and still checks imported spells for that class", async () => {
    const reg = await overlaid();
    const f = inspectPlayerTurn({ playerText: "I'm a Tinker, so I cast Glimmerward.", character: wizard(S51), registry: reg });
    expect(f.filter((x) => x.kind === "out_of_edition").map((x) => x.ban[0]).sort()).toEqual(expect.arrayContaining(["Tinker", "Glimmerward"]));
    const tinker = { name: "Pip", catalogId: S521, sheet: { classSlug: "tinker", level: 1, abilities: { int: 16 }, spells: ["spark-flick"], inventory: [], gold: 8 } };
    const missing = inspectPlayerTurn({ playerText: "I cast Glimmerward on myself.", character: tinker, registry: reg });
    expect(missing.find((x) => x.kind === "missing_spell")?.claim).toMatch(/Glimmerward/);
    const ok = inspectPlayerTurn({ playerText: "I cast Spark Flick at it.", character: tinker, registry: reg });
    expect(ok.some((x) => x.kind === "missing_spell")).toBe(false);
  });
});

describe("Rulebooks API, builder and campaign rules lock", () => {
  async function app() {
    const root = tmp();
    const booksDir = path.join(root, "Books");
    const t = createTestApp({ rulebooks: { booksDir, dataDir: path.join(root, "data"), settleMs: 0 } });
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    return { ...t, dm, booksDir };
  }

  it("uploads a book from the page, lists it, and only works on the host computer", async () => {
    const { app: a, dm, booksDir } = await app();
    expect((await a.request("/api/rulebooks")).status).toBe(401);
    const fd = new FormData();
    fd.append("files", new File([fs.readFileSync(MD)], "Tome of Tinkers 2024.md"));
    const up = await a.request("/api/rulebooks/upload", { method: "POST", headers: { authorization: `Bearer ${dm.token}` }, body: fd });
    expect(up.status).toBe(200);
    const body = await up.json();
    expect(body.books[0]).toMatchObject({ id: "tome-of-tinkers-2024", status: "ok", edition: "2024" });
    expect(fs.existsSync(path.join(booksDir, "Tome of Tinkers 2024.md"))).toBe(true);
    const bad = new FormData();
    bad.append("files", new File(["x"], "book.epub"));
    const r = await a.request("/api/rulebooks/upload", { method: "POST", headers: { authorization: `Bearer ${dm.token}` }, body: bad });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/can't read \.epub/);
    const remote = await a.request("/api/rulebooks", { headers: { authorization: `Bearer ${dm.token}`, "cf-connecting-ip": "203.0.113.9" } });
    expect(remote.status).toBe(403);
    const del = await a.request("/api/rulebooks/tome-of-tinkers-2024", { method: "DELETE", headers: { authorization: `Bearer ${dm.token}` } });
    expect((await del.json()).books[0].status).toBe("removed");
  });

  it("the builder offers and builds with imported options; the other edition gets a plain refusal", async () => {
    const { app: a, dm, booksDir } = await app();
    fs.mkdirSync(booksDir, { recursive: true });
    fs.copyFileSync(MD, path.join(booksDir, "Tome of Tinkers 2024.md"));
    const H = { authorization: `Bearer ${dm.token}`, "content-type": "application/json" };
    const scanned = await (await a.request("/api/rulebooks/scan", { method: "POST", headers: H })).json();
    expect(scanned.queued).toEqual(["tome-of-tinkers-2024"]);
    const species = await (await a.request(`/api/catalogs/${S521}/entities?entityType=species&summary=1`, { headers: H })).json();
    expect(species.entities.find((e: any) => e.slug === "thornkin")?.data).toMatchObject({ imported: true, source: "Tome of Tinkers", speed: 30 });
    const c24 = await createCampaign(a, dm.token, { catalogId: S521 });
    const made = await a.request(`/api/campaigns/${c24.id}/characters`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ name: "Bram", abilityMethod: "standard", baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, classSlug: "fighter", speciesSlug: "thornkin", backgroundSlug: "lamplighter", backgroundBonus: "all", skills: ["Athletics", "Survival"] }),
    });
    const ch = await made.json();
    expect(made.status, JSON.stringify(ch)).toBe(201);
    expect(ch.sheet).toMatchObject({ speciesSlug: "thornkin", backgroundSlug: "lamplighter" });
    const c14 = await createCampaign(a, dm.token, { catalogId: S51 });
    const wrong = await a.request(`/api/campaigns/${c14.id}/characters`, { method: "POST", headers: H, body: JSON.stringify({ name: "Oops", classSlug: "fighter", raceSlug: "thornkin", level: 1, maxHp: 12, ac: 16, abilities: { str: 15, dex: 14, con: 13, int: 8, wis: 12, cha: 10 } }) });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toMatch(/Thornkin \(Tome of Tinkers\) is a species from the 2024 rules; this campaign uses the 2014 rules/);

    const classes = await (await a.request(`/api/catalogs/${S521}/entities?entityType=class&summary=1`, { headers: H })).json();
    expect(classes.entities.find((e: any) => e.slug === "tinker")?.data).toMatchObject({ imported: true, source: "Tome of Tinkers", hitDie: 8 });
    expect(classes.entities.find((e: any) => e.slug === "tinker")?.data.partial).toBeUndefined();
    expect(classes.entities.find((e: any) => e.slug === "warden")?.data.partial).toBe(true);
    const tinkerMade = await a.request(`/api/campaigns/${c24.id}/characters`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ name: "Pip", abilityMethod: "standard", baseAbilities: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, classSlug: "tinker", speciesSlug: "thornkin", backgroundSlug: "lamplighter", backgroundBonus: "all", skills: ["Arcana", "History"] }),
    });
    const tinkerCh = await tinkerMade.json();
    expect(tinkerMade.status, JSON.stringify(tinkerCh)).toBe(201);
    expect(tinkerCh.sheet).toMatchObject({ classSlug: "tinker", speciesSlug: "thornkin" });
    const partial = await a.request(`/api/campaigns/${c24.id}/characters`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ name: "Vex", abilityMethod: "standard", baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, classSlug: "warden", speciesSlug: "thornkin", backgroundSlug: "lamplighter", backgroundBonus: "all", skills: ["Athletics", "Survival"] }),
    });
    expect(partial.status).toBe(400);
    expect((await partial.json()).error).toMatch(/partly imported/);
    const allowed = await a.request(`/api/campaigns/${c24.id}/characters`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ name: "Vex", abilityMethod: "standard", baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, classSlug: "warden", speciesSlug: "thornkin", backgroundSlug: "lamplighter", backgroundBonus: "all", skills: ["Athletics", "Survival"], dmOverride: true, reason: "we'll fill the class in as we go" }),
    });
    const vex = await allowed.json();
    expect(allowed.status, JSON.stringify(vex)).toBe(201);
    expect(vex.sheet.classSlug).toBe("warden");
  });
});

type PdfLine = string | { text: string; size?: number; bold?: boolean };
/** A minimal valid PDF, one line per row (Helvetica; optional size and bold per line), for the poppler tests. */
function tinyPdf(lines: PdfLine[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`).replace(/[^\x20-\x7e]/g, "?");
  const body = lines.map((l) => {
    const { text, size = 11, bold = false } = typeof l === "string" ? { text: l } : l;
    return `/${bold ? "F2" : "F1"} ${size} Tf 0 -${Math.round(size * 1.35)} Td (${esc(text)}) Tj`;
  });
  const content = ["BT", "50 800 Td", ...body, "ET"].join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
