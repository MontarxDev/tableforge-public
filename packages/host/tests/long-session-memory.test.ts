import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import type { ChatMessage, OllamaClient } from "../src/ai/ollama";
import { estimateTokens, requestTokens, memoryBudget } from "../src/ai/memory/tokens";
import { guardRequest } from "../src/ai/memory/overflow";
import { RulesRouter, LayaRouter, selectTools, rememberRules, recallRules } from "../src/ai/memory/router";
import { addItem, bumpTurn, listItems, upsertClock, listClocks, visibleOnTurn } from "../src/ai/memory/store";
import { extractFacts, recordFacts, contradictions, RulesReconciler, LayaReconciler } from "../src/ai/memory/facts";
import { recall } from "../src/ai/memory/recall";
import { recentLines, recentSection, digest } from "../src/ai/memory/block";
import { summarizeScene } from "../src/ai/memory/summaries";
import { buildMemoryBlock } from "../src/ai/memory/service";
import { toolsForDmMode } from "../src/ai/tools";
import { appendEvent, listEvents } from "../src/services/event-log";
import { upsertCanon } from "../src/services/canon";
import type { Embedder } from "../src/rules/embedder";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

/** Deterministic toy embedder: bag of hashed words + a synonym map, so no-overlap needles can match. */
const SYN: Record<string, string> = { smith: "blacksmith", forge: "blacksmith", anvil: "blacksmith", coins: "gold", payment: "gold", fee: "gold" };
const toyEmbedder: Embedder = {
  model: "toy",
  async embed(texts) {
    return texts.map((t) => {
      const v = new Array(64).fill(0);
      for (let w of t.toLowerCase().split(/[^a-z]+/).filter(Boolean)) {
        w = SYN[w] ?? w;
        let h = 0;
        for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 64;
        v[h] += 1;
      }
      const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
      return v.map((x) => x / n);
    });
  },
};

function stubLlm(reply: (opts: any) => any) {
  const calls: any[] = [];
  const ollama: OllamaClient = { chatCompletion: async (opts: any) => (calls.push(opts), reply(opts)) } as any;
  return { ollama, calls };
}

async function table(reply?: (opts: any) => any) {
  const calls: any[] = [];
  const ollama = { chatCompletion: async (opts: any) => (calls.push(opts), reply ? reply(opts) : { choices: [{ message: { role: "assistant", content: "The tavern hums. Firelight crawls along the rafters, and a stool sits empty beside you." } }] }) } as any;
  const t = createTestApp({ ollama });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const p1 = await registerUser(t.app, { displayName: "Ana" });
  const p2 = await registerUser(t.app, { displayName: "Kael" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1", name: "Long Table" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const u of [p1, p2]) await t.app.request(`/api/join`, { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
  const mk = async (u: any, name: string, cls: string) =>
    (await (await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(u.token), body: JSON.stringify({ name, speciesSlug: "human", classSlug: cls, level: 1, maxHp: 12, currentHp: 12, ac: 14, abilities: { str: 14, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, skills: ["athletics"] }) })).json());
  const ana = await mk(p1, "Ana", "fighter");
  const kael = await mk(p2, "Kael", "rogue");
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const say = (token: string, message: string) => t.app.request(`/api/sessions/${session.id}/chat`, { method: "POST", headers: H(token), body: JSON.stringify({ message }) });
  return { ...t, calls, dm, p1, p2, ana, kael, campaign, session, say };
}

describe("M0 token accounting + overflow guard", () => {
  it("estimates tokens and budgets per window size", () => {
    expect(estimateTokens("x".repeat(390))).toBe(100);
    expect(memoryBudget(32768).recent).toBeGreaterThan(memoryBudget(16384).recent);
  });

  it("a 20k-token tool loop is compacted under budget and the player's message survives verbatim", () => {
    const player = "I pry the rune-stone loose while Kael keeps watch.";
    const msgs: ChatMessage[] = [
      { role: "system", content: "STATIC HEAD ".repeat(400) },
      { role: "system", content: "MEMORY\n\n## RECALLED (x)\n" + "- old fact\n".repeat(300) + "\n\n## RECENT TABLE (x)\n" + "Ana: line\n".repeat(400) },
      { role: "user", content: player },
    ];
    for (let i = 0; i < 12; i++) {
      msgs.push({ role: "assistant", content: null, tool_calls: [{ id: `c${i}`, type: "function", function: { name: "lookup_monster", arguments: JSON.stringify({ slug: "goblin" }) } }] });
      msgs.push({ role: "tool", tool_call_id: `c${i}`, name: "lookup_monster", content: JSON.stringify({ ok: true, text: "stat block ".repeat(600) }) });
    }
    const before = requestTokens(msgs);
    expect(before).toBeGreaterThan(20_000);
    const g = guardRequest(msgs, undefined, 15_584, 2);
    expect(g.after).toBeLessThanOrEqual(15_584);
    expect(g.actions).toContain("compact_tool_results");
    expect(msgs[2].content).toBe(player);
    expect(String(msgs[0].content)).toBe("STATIC HEAD ".repeat(400));
    // newest tool round is kept verbatim when that is enough
    expect(String(msgs[msgs.length - 1].content)).toContain("stat block");
  });

  it("trims RECALLED then RECENT TABLE when tool compaction is not enough", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "HEAD" },
      { role: "system", content: "MEMORY\n\n## RECALLED (x)\n" + "- fact\n".repeat(2000) + "\n\n## RECENT TABLE (x)\n" + "Ana: hello there friend\n".repeat(2000) },
      { role: "user", content: "keep me" },
    ];
    const g = guardRequest(msgs, undefined, 4000, 2);
    expect(g.actions).toContain("drop_recalled");
    expect(String(msgs[1].content)).not.toContain("## RECALLED");
    expect(g.after).toBeLessThanOrEqual(4000);
    expect(msgs[2].content).toBe("keep me");
  });
});

describe("M1 per-turn router (rules backend)", () => {
  const all = [...toolsForDmMode("ai_alone")];
  it("offers a small core for talk and adds combat kit for attacks", async () => {
    const r = new RulesRouter();
    const talk = await r.route({ text: "I ask the innkeeper about the road north." });
    const fight = await r.route({ text: "I swing my axe at the wolf!" });
    const talkTools = selectTools(all, talk.groups).map((t: any) => t.function.name);
    const fightTools = selectTools(all, fight.groups).map((t: any) => t.function.name);
    expect(talkTools).toContain("request_check");
    expect(talkTools).not.toContain("apply_damage");
    expect(fightTools).toEqual(expect.arrayContaining(["start_encounter", "apply_damage", "next_turn"]));
    expect(talkTools.length).toBeLessThan(all.length * 0.7);
    expect(JSON.stringify(selectTools(all, talk.groups)).length).toBeLessThan(JSON.stringify(all).length * 0.7);
  });
  it("flags rolls, recall levels and the remember filter", async () => {
    const r = new RulesRouter();
    expect((await r.route({ text: "I try to climb the slick wall" })).needsRoll).toBe(true);
    expect((await r.route({ text: "I order an ale" })).needsRoll).toBe(false);
    expect(recallRules("I draw my sword")).toBe("none");
    expect(recallRules("What did the blacksmith promise us earlier?")).toBe("normal");
    expect(recallRules("What do we know about the Red Hand?")).toBe("deep");
    expect(rememberRules("lol brb pizza").tag).toBe("smalltalk");
    expect(rememberRules("lol brb pizza").keep).toBe(false);
    expect(rememberRules("We agree to escort the caravan for 40 gp").tag).toBe("decision");
    expect(rememberRules("Find the missing ferryman by dawn").tag).toBe("quest");
    expect(rememberRules("The password Ossric gave was Bluefen", ["Ossric"]).tag).toBe("reference");
  });
  it("Laya backend parses /v1/systemone answers and falls back to rules on error", async () => {
    const fake = (async (_u: any, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.questions.intent.type).toBe("choice");
      return new Response(JSON.stringify({ answers: { intent: { choice: "economy" }, roll: { type: "noul", noul: 0.1 }, recall: { choice: "normal" }, remember: { choice: "decision" }, importance: { score: 2.7 } } }), { status: 200 });
    }) as any;
    const laya = new LayaRouter({ baseUrl: "http://127.0.0.1:1", fetchImpl: fake });
    const d = await laya.route({ text: "We'll buy the map for 10 gold" });
    expect(d.backend).toBe("laya");
    expect(d.groups).toContain("economy");
    expect(d.recall).toBe("normal");
    expect(d.remember).toMatchObject({ tag: "decision", keep: true });
    const down = new LayaRouter({ baseUrl: "http://127.0.0.1:1", fetchImpl: (async () => { throw new Error("down"); }) as any });
    expect((await down.route({ text: "I attack the goblin" })).backend).toBe("laya→rules");
  });
});

describe("M2 recent multi-player window + roster + scene card", () => {
  it("includes every player's lines, keeps budget, never repeats the pinned message, hides others' whispers", async () => {
    const s = await table();
    appendEvent(s.db, s.session.id, "player_message", { text: "I promise Ana half the bounty.", userId: s.p2.user.id });
    appendEvent(s.db, s.session.id, "assistant_message", { text: "The bounty board creaks." });
    appendEvent(s.db, s.session.id, "dm_whisper", { fromUserId: s.dm.user.id, toUserId: s.p2.user.id, text: "You notice the reeve's ring is the cult's sigil." });
    appendEvent(s.db, s.session.id, "player_message", { text: "What did Kael promise me?", userId: s.p1.user.id });
    const forAna = recentLines(s.db, s.session.id, s.campaign.id, s.p1.user.id);
    const forKael = recentLines(s.db, s.session.id, s.campaign.id, s.p2.user.id);
    expect(forAna.map((l) => l.text).join(" ")).toContain("half the bounty");
    expect(forAna.some((l) => l.text.includes("sigil"))).toBe(false);
    expect(forKael.some((l) => l.text.includes("sigil"))).toBe(true);
    const sec = recentSection(forAna, 2000, "What did Kael promise me?");
    expect(sec).toContain("Kael: I promise Ana half the bounty.");
    expect(sec).not.toContain("What did Kael promise me?");
    expect(recentSection(forAna, 5)).toBe("");
    const block = await buildMemoryBlock(s.db, { campaignId: s.campaign.id, sessionId: s.session.id, userId: s.p1.user.id, characterId: s.ana.id, playerText: "What did Kael promise me?", dmMode: "ai_alone" });
    expect(block.text).toContain("## SCENE CARD");
    expect(block.text).toContain("## PARTY");
    expect(block.text).toMatch(/Ana \(speaking now\)/);
    expect(block.text).toContain("Kael:");
    expect(block.text).not.toContain("sigil");
  });

  it("caps a huge bible with a digest", () => {
    const bible = Array.from({ length: 200 }, (_, i) => `## Section ${i}\n` + "lore line\n".repeat(20)).join("\n");
    const d = digest(bible, 800);
    expect(d.length).toBeLessThanOrEqual(800 * 3.6 + 100);
    expect(d).toContain("## Section 0");
  });

  it("a real chat turn sends the head, then the memory block, then the player message, with a routed tool subset", async () => {
    const s = await table();
    await s.say(s.p1.token, "I ask the barkeep about the road north.");
    const req = s.calls.find((c) => c.tools)!;
    expect(req.messages[0].role).toBe("system");
    expect(req.messages[1].role).toBe("system");
    expect(req.messages[1].content).toContain("## SCENE CARD");
    expect(req.messages[2]).toMatchObject({ role: "user" });
    expect(req.messages[2].content).toContain("road north");
    const names = req.tools.map((t: any) => t.function.name);
    expect(names).toContain("recall");
    expect(names).not.toContain("apply_damage");
    const ev = listEvents(s.db, s.session.id).find((e) => e.kind === "memory_budget")!;
    expect((ev.payload as any).tools).toBeLessThan((ev.payload as any).toolsAll);
  });
});

describe("M3 facts with validity, replacement, clocks, privacy", () => {
  it("extracts facts and marks the old one replaced (same entity + slot)", async () => {
    const s = await table();
    const cid = s.campaign.id;
    bumpTurn(s.db, cid);
    await recordFacts(s.db, cid, null, extractFacts("Marta is in the old mill.", ["Marta"]));
    bumpTurn(s.db, cid);
    const rep = await recordFacts(s.db, cid, null, extractFacts("Marta fled to the river docks.", ["Marta"]));
    expect(rep).toHaveLength(1);
    expect(rep[0].conflict).toBe(true);
    const live = listItems(s.db, cid, { kinds: ["fact"] });
    expect(live).toHaveLength(1);
    expect(live[0].text).toContain("river docks");
    const allFacts = listItems(s.db, cid, { kinds: ["fact"], includeInvalid: true });
    expect(allFacts.find((f) => f.text.includes("old mill"))!.supersededBy).toBe(live[0].id);
  });
  it("embedding similarity replaces multi-valued facts only when close", async () => {
    const s = await table();
    const cid = s.campaign.id;
    const rec = new RulesReconciler();
    await recordFacts(s.db, cid, null, [{ entity: "Bram", attribute: "secret", value: "x", text: "Bram the smith owes the guild coins" }], { reconciler: rec, embedder: toyEmbedder });
    const r1 = await recordFacts(s.db, cid, null, [{ entity: "Bram", attribute: "secret", value: "y", text: "Bram the blacksmith owes the guild gold" }], { reconciler: rec, embedder: toyEmbedder });
    expect(r1).toHaveLength(1);
    const r2 = await recordFacts(s.db, cid, null, [{ entity: "Bram", attribute: "secret", value: "z", text: "Bram hates boats and swims badly" }], { reconciler: rec, embedder: toyEmbedder });
    expect(r2).toHaveLength(0);
  });
  it("Laya reconciler falls back to rules when the sidecar is down", async () => {
    const s = await table();
    const laya = new LayaReconciler("http://127.0.0.1:1", (async () => { throw new Error("down"); }) as any);
    await recordFacts(s.db, s.campaign.id, null, extractFacts("Ossric is in the tower.", ["Ossric"]), { reconciler: laya });
    const rep = await recordFacts(s.db, s.campaign.id, null, extractFacts("Ossric is in the crypt.", ["Ossric"]), { reconciler: laya });
    expect(rep).toHaveLength(1);
  });
  it("quest clocks tick and fill; secret clocks stay off players' turns", async () => {
    const s = await table();
    upsertClock(s.db, s.campaign.id, { name: "Cult ritual", segments: 4 });
    upsertClock(s.db, s.campaign.id, { name: "Cult ritual", tick: 4 });
    upsertClock(s.db, s.campaign.id, { name: "Guard suspicion", segments: 6, visibility: `player:${s.p2.user.id}` });
    const ana = listClocks(s.db, s.campaign.id, s.p1.user.id);
    expect(ana.map((c) => c.name)).toEqual(["Cult ritual"]);
    expect(ana[0].status).toBe("full");
    expect(listClocks(s.db, s.campaign.id, s.p2.user.id)).toHaveLength(2);
  });
  it("private memories never reach another player's recall", async () => {
    const s = await table();
    await s.app.request(`/api/sessions/${s.session.id}/whisper`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ toUserId: s.p2.user.id, text: "The lockbox key is hidden under the shrine of Vesh." }) });
    const asAna = await recall(s.db, s.campaign.id, "where is the lockbox key", { level: "deep", viewerUserId: s.p1.user.id });
    const asKael = await recall(s.db, s.campaign.id, "where is the lockbox key", { level: "deep", viewerUserId: s.p2.user.id });
    expect(asAna).toHaveLength(0);
    expect(asKael[0].item.text).toContain("shrine of Vesh");
    expect(visibleOnTurn(`player:${s.p2.user.id}`, null)).toBe(false);
  });
});

describe("M4 scene summaries checked against the canon ledger", () => {
  it("rejects 'Marta died' when the ledger says she is alive, flags it in co-pilot mode, keeps good facts", async () => {
    const s = await table();
    const cid = s.campaign.id;
    upsertCanon(s.db, cid, { key: "npc:marta", kind: "npc", text: "Marta Hobb is alive and runs the Lantern.", source: "dm", data: { name: "Marta Hobb" } } as any);
    appendEvent(s.db, s.session.id, "player_message", { text: "We leave the tavern.", userId: s.p1.user.id });
    appendEvent(s.db, s.session.id, "assistant_message", { text: "You step into the rain. Wendel waits by the ferry." });
    const flags: any[] = [];
    const { ollama } = stubLlm(() => ({ choices: [{ message: { role: "assistant", content: JSON.stringify({ summary: "The party left the Lantern. Marta Hobb died in the fire. Wendel waits at the ferry.", facts: [{ entity: "Marta Hobb", attribute: "status", value: "dead", text: "Marta Hobb died" }, { entity: "Wendel", attribute: "location", value: "the ferry", text: "Wendel waits at the ferry" }] }) } }] }));
    const out = await summarizeScene(s.db, ollama, { campaignId: cid, sessionId: s.session.id, dmMode: "human_copilot", reason: "set_scene", flag: (k, p) => flags.push({ k, p }) });
    expect(out!.conflicts).toHaveLength(1);
    expect(flags[0]).toMatchObject({ k: "dm_memory_conflict", p: { flagged: true, kept: "ledger" } });
    expect(out!.summary).not.toMatch(/died/);
    const facts = listItems(s.db, cid, { kinds: ["fact"] });
    expect(facts.map((f) => f.entity)).toEqual(["Wendel"]);
    expect(listItems(s.db, cid, { kinds: ["synopsis"] })).toHaveLength(1);
    expect(contradictions(s.db, cid, [{ entity: "Marta Hobb", attribute: "status", value: "alive", text: "" }])).toHaveLength(0);
  });
});

describe("M5 hybrid recall", () => {
  it("finds an hour-1 needle at turn 600 by name (BM25) and without lexical overlap (embeddings)", async () => {
    const s = await table();
    const cid = s.campaign.id;
    const needle = addItem(s.db, { campaignId: cid, kind: "turn", text: "Old Hesk said the anvil fee for the ward-sword is 300 crowns, payable at midsummer.", importance: 0.7, turn: 12, embedding: (await toyEmbedder.embed(["Old Hesk said the anvil fee for the ward-sword is 300 crowns, payable at midsummer."], "document"))[0] });
    for (let i = 0; i < 600; i++) addItem(s.db, { campaignId: cid, kind: "turn", text: `Turn ${i}: the party trades jokes about cabbages and rain number ${i}.`, importance: 0.2, turn: 13 + i, embedding: (await toyEmbedder.embed([`cabbages rain ${i}`], "document"))[0] });
    const byName = await recall(s.db, cid, "What did Hesk say?", { level: "normal", viewerUserId: null });
    expect(byName[0].item.id).toBe(needle.id);
    const t0 = performance.now();
    const noOverlap = await recall(s.db, cid, "how much gold does the smith want", { level: "normal", viewerUserId: null, embedder: toyEmbedder });
    const ms = performance.now() - t0;
    expect(noOverlap.slice(0, 3).map((h) => h.item.id)).toContain(needle.id);
    expect(ms).toBeLessThan(500);
    expect(await recall(s.db, cid, "anything", { level: "none", viewerUserId: null })).toHaveLength(0);
  });
});
