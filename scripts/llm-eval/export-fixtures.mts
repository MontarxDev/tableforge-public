/**
 * Snapshot Tableforge's real DM prompt + tool schemas + SRD passages into fixtures.json so the
 * bake-off runner (run.mjs) is dependency-free and can be copied to any machine with Ollama.
 *
 *   cd packages/host && npx tsx ../../scripts/llm-eval/export-fixtures.mts
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogRegistry, loadCatalogFromDisk } from "../../packages/host/src/catalog/loader.js";
import { lookupRule, lookupSpell, lookupCharacterOption } from "../../packages/host/src/ai/lookup.js";
import { toolsForDmMode } from "../../packages/host/src/ai/tools.js";
import { ADVENTURE_TOOLS } from "../../packages/host/src/ai/adventure-tools.js";
import { buildSystemPrompt } from "../../packages/host/src/ai/prompts.js";
import { adventureDocs } from "../../packages/host/src/services/adventures.js";
import { CANDLETHIEVES } from "../../packages/host/src/adventures/candlethieves.js";
import { refereeSources, srdBlock } from "../../packages/host/src/services/referee.js";
import { spellFacts, spellRulingPrompt } from "../../packages/host/src/services/spell-ruling.js";
import { refereePrompt, RULING_JSON_SCHEMA, tableGuidance, DEFAULT_TABLE_SETTINGS } from "../../packages/shared/src/index.js";
import { RULES_CASES, FREEFORM_CASES } from "./cases.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CATALOG = "dnd.srd521.ccby.v1";
const reg = new CatalogRegistry();
reg.register(CATALOG, loadCatalogFromDisk(path.resolve(here, "../../data/catalogs"), CATALOG) as any);

const docs = adventureDocs(CANDLETHIEVES, CATALOG);
const characterSummary = [
  "Ilsa Brightwater (characterId ch-ilsa): level 3 Fighter (Champion), Human, Soldier background. STR 16, DEX 14, CON 15, INT 10, WIS 12, CHA 8. AC 18 (chain mail + shield), HP 26/31, speed 30 ft. Proficient: Athletics, Intimidation, Perception, Survival. Weapons: longsword (+5, 1d8+3 slashing, mastery Sap), javelin (+5, 1d6+3). Second Wind 1/2, Action Surge 1/1. Inventory: rope (50 ft), torch ×4, rations ×5, thieves' tools (not proficient), 23 gp.",
  "Party: Brann Holloway (characterId ch-brann) level 3 Cleric (Life), HP 9/24 — prepared: Cure Wounds, Bless, Guiding Bolt, Shield of Faith, Spiritual Weapon; slots 1st 3/4, 2nd 2/2. Wren (characterId ch-wren) level 3 Wizard — cantrips Prestidigitation, Mage Hand, Minor Illusion, Fire Bolt; prepared Grease, Sleep, Shield, Misty Step.",
].join("\n");
const sceneSummary = "Dusk in Brindle Ford, early autumn rain. The party arrived from the north road two hours ago, found the chapel candles stolen for the third night running, and heard goblin laughter near the old mill. Marta Quill (innkeeper of the Bent Nail) suspects the miller's apprentice. Reeve Odo is short-tempered and wants it solved quietly.";
const codexSummary = "Known NPCs: Marta Quill (human innkeeper, friendly, Bent Nail); Reeve Odo (human reeve, indifferent, chapel square); Pell (miller's apprentice, nervous, not yet met). Active quests: none accepted yet. Places: Brindle Ford, the Bent Nail, Chapel Hill road, the old mill (not visited).";

const systemPrompt =
  buildSystemPrompt({ dmMode: "ai_outline" as any, outlineMarkdown: docs.outlineMarkdown, bibleMarkdown: docs.bibleMarkdown, sceneSummary, catalogId: CATALOG, characterSummary, codexSummary, tableGuidance: tableGuidance({ ...DEFAULT_TABLE_SETTINGS }, { xcard: null }) }) +
  "\n\nCurrent scene audio mood: tavern.\nBattle map: none active. No encounter running.";
const tools = [...toolsForDmMode("ai_outline"), ...ADVENTURE_TOOLS];

const rules: Record<string, { passages: { cite: string; text: string }[]; ok: boolean }> = {};
for (const c of RULES_CASES as any[]) {
  const passages: { cite: string; text: string }[] = [];
  if (c.kind) { const r: any = lookupCharacterOption(reg, CATALOG, c.kind, c.name); if (r.ok) passages.push({ cite: r.data.cite, text: r.data.text }); }
  if (c.spell) { const r: any = lookupSpell(reg, CATALOG, c.spell); if (r.ok) passages.push({ cite: r.data.cite, text: `${r.data.name} (level ${r.data.level}; range ${r.data.range}; duration ${r.data.duration})\n${r.data.text}` }); }
  if (c.query) { const r: any = await lookupRule(reg, CATALOG, c.query, 3); if (r.ok) for (const h of r.data.results) passages.push({ cite: h.cite, text: h.text }); }
  const blob = passages.map((p) => p.text).join("\n").toLowerCase();
  // The answer must be derivable from the passage (e.g. "3d6" from "1d6 per 10 feet"): check the raw facts we rely on.
  const facts: Record<string, string[]> = { falling: ["1d6", "10 feet"], concentration: ["half the damage"], "nat1": ["roll a 1", "miss"], exhaustion: ["2", "6"] };
  const ok = facts[c.id] ? facts[c.id].every((k: string) => blob.includes(k.toLowerCase())) : c.need.every((g: string[]) => g.some((k) => blob.includes(k.toLowerCase())));
  if (!ok) console.warn(`WARN rules ${c.id}: passage may not contain the answer`);
  rules[c.id] = { passages, ok };
}
const spells: Record<string, { cite: string; text: string; range: string; duration: string; components: string[] }> = {};
for (const c of FREEFORM_CASES as any[]) if (c.spell && !spells[c.spell]) {
  const r: any = lookupSpell(reg, CATALOG, c.spell);
  spells[c.spell] = { cite: r.data.cite, text: r.data.text, range: r.data.range, duration: r.data.duration, components: r.data.components };
}

// The real referee (docs/freeform-actions.md): its system prompt per case, with SRD grounding, the exact spell text
// (creative spells) and the session-zero guidance at the default Balanced Rule of cool.
const refereeActor = "Ilsa Brightwater: level 3 Fighter, STR 16 (+3), DEX 14 (+2), Athletics +5, Perception +3. Wren: level 3 Wizard, INT 16, spell save DC 13, cantrips Prestidigitation, Mage Hand, Minor Illusion, Thaumaturgy (via a charm), prepared Grease.";
const refereeScene = "Dusk in Brindle Ford; goblins hide in the alley behind the mayor's two-storey timber house; townsfolk are indoors; an ogre and cultists lurk in nearby scenes.";
const referee: Record<string, { system: string; user: string }> = {};
for (const c of FREEFORM_CASES as any[]) {
  const f = c.spell ? spellFacts(reg, CATALOG, c.spell) : null;
  const system = refereePrompt({
    srd: srdBlock(refereeSources(reg, CATALOG, c.say)),
    scene: refereeScene,
    actor: refereeActor,
    map: "",
    inCombat: false,
    table: tableGuidance({ ...DEFAULT_TABLE_SETTINGS }, { xcard: null }),
    spells: f ? spellRulingPrompt(f, "balanced") : undefined,
  });
  referee[c.id] = { system, user: `${c.spell ? "Wren" : "Ilsa"} attempts: "${c.say}"\nRule on it. JSON only.` };
}

// ~11k tokens of earlier play for the 16k-context latency test (deterministic filler built from real-ish beats).
const beats = [
  ["I check the chapel door for scratches or forced entry.", "Fresh gouges ring the lock — small blades, clumsy work, and a smear of tallow on the latch. Whoever came did it fast, and they were short. Somewhere downhill a dog starts barking, then stops all at once."],
  ["Brann prays over the empty candle stand.", "The stand is cold iron, but the air above it hums faintly, the way a bell does after it's struck. Brann feels the absence like a missing tooth — these candles were blessed, and someone wanted them for that reason."],
  ["We ask Reeve Odo whether anyone saw anything.", "Odo folds his arms. 'Saw? Half the village saw lights by the mill and the other half saw nothing because they were drunk.' He glances at the chapel. 'Keep it quiet. If the bishop hears, I'm finished.'"],
  ["I follow the tallow drips toward the river.", "The drips thin out at the ford, then pick up again on the far bank among reeds trampled flat. Three sets of small bare footprints, one set of boots. The boots stop at the mill race and do not come back."],
  ["Wren casts Light on her staff and we search the mill yard.", "White light floods the yard: a broken cart, sacks of mouldy grain, and a child's wooden horse nailed to the door at goblin height. Inside, something skitters away from the glow and a sack thumps to the floor."],
];
const history: { role: "user" | "assistant"; content: string }[] = [];
let n = 0;
while (JSON.stringify(history).length < 40000) {
  const [u, a] = beats[n % beats.length];
  history.push({ role: "user", content: `${u} (turn ${n + 1})` }, { role: "assistant", content: a });
  n++;
}

// Bundle the real referee validator (shared/referee.ts) so run.mjs scores rulings exactly like production
// (validate → one repair round → keyword fallback) without any dependencies on the eval machine.
{
  const pnpm = path.resolve(here, "../../node_modules/.pnpm");
  const esb = fs.readdirSync(pnpm).filter((d) => d.startsWith("esbuild@")).sort().pop();
  if (esb) {
    createRequire(import.meta.url)(path.join(pnpm, esb, "node_modules/esbuild")).buildSync({ entryPoints: [path.resolve(here, "../../packages/shared/src/referee.ts")], bundle: true, format: "esm", platform: "neutral", outfile: path.join(here, "referee-validate.mjs"), logLevel: "warning" });
    console.log("referee-validate.mjs bundled");
    // Production tool-argument coercion/validation and the live narration filter, same code as the host.
    for (const [src, out] of [["ai/tool-args.ts", "tool-args.mjs"], ["ai/stream-filter.ts", "stream-filter.mjs"], ["ai/table-hints.ts", "table-hints.mjs"]]) {
      createRequire(import.meta.url)(path.join(pnpm, esb, "node_modules/esbuild")).buildSync({ entryPoints: [path.resolve(here, "../../packages/host/src", src)], bundle: true, format: "esm", platform: "neutral", outfile: path.join(here, out), logLevel: "warning" });
      console.log(`${out} bundled`);
    }
  } else console.warn("WARN esbuild not found: referee-validate.mjs not rebuilt");
}

const out = { generatedAt: new Date().toISOString(), catalog: CATALOG, systemPrompt, tools, rules, spells, referee, rulingSchema: RULING_JSON_SCHEMA, longHistory: history };
fs.writeFileSync(path.join(here, "fixtures.json"), JSON.stringify(out, null, 1));
console.log(`fixtures.json: system ${systemPrompt.length} chars, ${tools.length} tools, ${Object.keys(rules).length} rules (${Object.values(rules).filter((r) => r.ok).length} grounded ok), ${Object.keys(spells).length} spells, history ${history.length} msgs`);
