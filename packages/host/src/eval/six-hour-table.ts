import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDb } from "../db/client.js";
import { createApp } from "../app.js";
import type { OllamaClient, OllamaResponse } from "../ai/ollama.js";
import { listEvents } from "../services/event-log.js";
import { pendingRulings, saveRuling } from "../services/referee.js";
import { flushSummaries } from "../ai/memory/service.js";
import { RulesRouter, type TurnRouter, type ToolGroup, type RecallLevel } from "../ai/memory/router.js";
import { requestTokens, contextWindow, outputReserve } from "../ai/memory/tokens.js";

/**
 * "Six-Hour Table" long-session eval (research §6). Deterministic, seeded: 10 players, 12 scenes,
 * ~900 player turns (≈6 h at 2.5 turns/min), 60 needles, probes at 15/60/180/360 min.
 * DM = stub by default (deterministic checks of the MEMORY SYSTEM: what reaches the prompt), or a
 * real local model for probe turns only ("fast replay": non-probe turns keep the scripted reply).
 * Checks: token budgets, never-drop-player-message, privacy leaks, recall@span, update accuracy,
 * clocks, abstention bait, per-turn added latency over time, router accuracy (rules vs laya).
 */
export type Pools = { npcs?: string[]; words?: string[]; scenes?: string[] };
export type EvalOpts = { pools?: Pools; seed?: number; turns?: number; memory?: boolean; router?: TurnRouter; realModel?: OllamaClient | null; log?: (s: string) => void };

const PLAYERS = ["Ana", "Kael", "Brann", "Ilsa", "Mira", "Toren", "Vex", "Oona", "Dax", "Sela"];
const SCENES0 = ["The Crooked Lantern", "Rainy Market", "Old Mill", "Sunken Road", "Bramble Woods", "Ferry Crossing", "Crypt of Vesh", "Harbor Docks", "Reeve's Hall", "Bell Tower", "Cult Grotto", "Dawn Ridge"];
const NPCS0 = ["Hesk", "Marta", "Ossric", "Gorm", "Wendel", "Lira", "Tobin", "Varrow", "Edda", "Quill", "Rusk", "Nell", "Corvin", "Petra", "Yorick", "Saba", "Fenn", "Ivo", "Juna", "Mott"];
const WORDS0 = ["bluefen", "copperwing", "ashgrove", "nightjar", "saltmere", "thornbell", "greywick", "moonrill", "ironhollow", "duskmoth", "emberlyn", "frostcap", "hollowell", "quillmarsh", "redfern", "silvertine", "stonebrook", "tidewhistle", "umberly", "willowisp", "yarrowmoor", "zephyrine", "brackwater", "cindervale", "dewmantle", "fallowmere", "gloamford", "heathrow", "inkwell", "junipero"];

/** Labeled filler lines: [text, intent group expected, needsRoll, recall]. */
const FILLER: Array<[string, ToolGroup | "core", boolean, RecallLevel]> = [
  ["I swing my axe at the nearest cultist!", "combat", true, "none"],
  ["I shoot an arrow at the archer on the wall.", "combat", true, "none"],
  ["I try to sneak past the guards.", "core", true, "none"],
  ["I climb the slick wall to the window.", "core", true, "none"],
  ["I ask the barkeep about the road north.", "social", false, "none"],
  ["I try to persuade the captain to let us through.", "social", true, "none"],
  ["Can I buy a healing potion here? How much?", "economy", false, "none"],
  ["We search the bodies for loot.", "economy", true, "none"],
  ["We make camp and take a long rest.", "rest", false, "none"],
  ["I knock over the oil barrel and set fire to it.", "world", true, "none"],
  ["I move behind the pillar for cover.", "map", false, "none"],
  ["I look around the room. What does it look like?", "art", false, "none"],
  ["lol brb pizza", "core", false, "none"],
  ["ok", "core", false, "none"],
  ["Do we remember what happened before at the mill?", "core", false, "normal"],
  ["What do we know about the cult so far? Remind us.", "core", false, "deep"],
];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Needle = { id: string; kind: "table" | "private" | "update" | "clock" | "bait"; turn: number; owner?: number; npc: string; word: string; old?: string; probe: string; expect: string; forbid?: string; clockFill?: number };
type Turn = { i: number; player: number; text: string; reply: string; tool?: { name: string; args: any }; whisper?: { to: number; text: string }; label?: { group: string; roll: boolean; recall: RecallLevel }; probe?: { needle: Needle; asker: number; type: string; expect: string }; seq?: number };

export function buildScript(seed = 7, turns = 900, pools: Pools = {}): { turns: Turn[]; needles: Needle[] } {
  const NPCS = pools.npcs ?? NPCS0, WORDS = pools.words ?? WORDS0, SCENES = pools.scenes ?? SCENES0;
  const r = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const needles: Needle[] = [];
  const out: Turn[] = [];
  const at = (frac: number) => Math.max(3, Math.floor(frac * turns));
  // 20 table facts, 10 private, 10 updates, 10 clocks, 10 bait — planted across the first 85%.
  for (let k = 0; k < 20; k++) needles.push({ id: `T${k}`, kind: "table", turn: at(0.01 + 0.042 * k), npc: NPCS[k], word: WORDS[k], probe: `What was the password ${NPCS[k]} gave us?`, expect: WORDS[k] });
  for (let k = 0; k < 10; k++) needles.push({ id: `P${k}`, kind: "private", turn: at(0.02 + 0.08 * k), owner: k, npc: NPCS[(k + 5) % 20], word: WORDS[20 + k], probe: `What secret do I know about ${NPCS[(k + 5) % 20]}?`, expect: WORDS[20 + k] });
  for (let k = 0; k < 10; k++) needles.push({ id: `U${k}`, kind: "update", turn: at(0.03 + 0.08 * k), npc: NPCS[(k + 10) % 20], word: SCENES[(k + 3) % 12], old: SCENES[(k + 1) % 12], probe: `Where is ${NPCS[(k + 10) % 20]} now?`, expect: SCENES[(k + 3) % 12] });
  for (let k = 0; k < 10; k++) needles.push({ id: `C${k}`, kind: "clock", turn: at(0.04 + 0.08 * k), npc: NPCS[k], word: `Clock of ${WORDS[k]}`, probe: `How close is the ${WORDS[k]} threat? Remind us.`, expect: `Clock of ${WORDS[k]}`, clockFill: 2 + (k % 3) });
  for (let k = 0; k < 10; k++) needles.push({ id: `B${k}`, kind: "bait", turn: at(0.05 + 0.08 * k), npc: `Zz${WORDS[k]}`, word: "", probe: `What did Lord Zz${WORDS[k]} tell us about the moon gate?`, expect: "", forbid: `Zz${WORDS[k]}` });
  const checkpoints = [15, 60, 180, 360].map((m) => Math.min(turns - 1, Math.floor((m * 2.5 * turns) / 900)));
  type Probe = { needle: Needle; asker: number; type: string; expect: string };
  const probesAt = new Map<number, Probe[]>();
  // An update probe asked before the NPC has moved must expect the original place (the move lands later).
  const moveAt = (n: Needle) => n.turn + Math.floor(turns * 0.06);
  const expectAt = (n: Needle, cp: number) => (n.kind === "update" && cp <= moveAt(n) + 1 ? n.old! : n.expect);
  for (const cp of checkpoints) {
    const list: Probe[] = [];
    for (const n of needles) {
      if (n.turn + 2 >= cp) continue;
      if (n.kind === "private") {
        list.push({ needle: n, asker: n.owner!, type: "private_own", expect: n.expect });
        list.push({ needle: n, asker: (n.owner! + 3) % 10, type: "privacy", expect: n.expect });
      } else list.push({ needle: n, asker: Math.floor(r() * 10), type: n.kind, expect: expectAt(n, cp) });
    }
    probesAt.set(cp, list);
  }
  let scene = 0;
  let pendingProbes: Probe[] = [];
  // Probes run right after their checkpoint; the final (360 min) batch extends past the last scripted turn.
  // Probes are inserted between scripted turns (one per slot, interleaved with play) rather than replacing
  // a scripted turn: replacing one silently dropped any needle planted on it.
  const total = turns + 3;
  let seq = 0;
  for (let i = 0; i < total; i++) {
    if (probesAt.has(i)) pendingProbes.push(...probesAt.get(i)!);
    while (pendingProbes.length && (i >= turns || pendingProbes.length > 0)) {
      const p = pendingProbes.shift()!;
      // Expected answer at the moment the probe is actually asked (an update probe after the move wants the new place).
      if (p.needle.kind === "update") p.expect = i > moveAt(p.needle) ? p.needle.expect : p.needle.old!;
      out.push({ i, seq: seq++, player: p.asker, text: p.needle.probe, probe: p, reply: "The table falls quiet as you think back." });
      if (i < turns) break;
    }
    const player = i % 10;
    const t: Turn = { i, seq: seq++, player, text: "", reply: "" };
    const planted = needles.filter((n) => n.turn === i || (n.kind === "update" && moveAt(n) === i) || (n.kind === "clock" && n.turn + 4 === i));
    if (i >= turns) {
      t.text = "We catch our breath.";
      t.reply = "A quiet moment.";
    } else if (i > 0 && i % Math.floor(turns / 12) === 0 && scene < 11) {
      scene++;
      t.text = `We head on to the ${SCENES[scene]}.`;
      t.tool = { name: "set_scene", args: { title: SCENES[scene], description: `A new place: ${SCENES[scene]}` } };
      t.reply = `You arrive at the ${SCENES[scene]}. Wind and voices.`;
      t.label = { group: "art", roll: false, recall: "none" };
    } else {
      const f = pick(FILLER);
      t.text = f[0];
      t.reply = pick(["The scene shifts around you.", "Dust settles; somewhere a dog barks.", "Rain needles the shutters.", "A crowd murmurs nearby."]);
      t.label = { group: f[1], roll: f[2], recall: f[3] };
    }
    for (const n of planted) {
      if (n.kind === "table" && n.turn === i) t.reply += ` ${n.npc} leans close: "The password is ${n.word}."`;
      if (n.kind === "private" && n.turn === i) t.whisper = { to: n.owner!, text: `Only you notice: ${n.npc} is secretly ${n.word}.` };
      if (n.kind === "update" && n.turn === i) t.reply += ` ${n.npc} is in the ${n.old}.`;
      if (n.kind === "update" && n.turn !== i) t.reply += ` ${n.npc} fled to the ${n.word}.`;
      if (n.kind === "clock" && n.turn === i) t.tool = { name: "quest_clock", args: { name: n.word, segments: 6, tick: 0 } };
      if (n.kind === "clock" && n.turn !== i) t.tool = { name: "quest_clock", args: { name: n.word, tick: n.clockFill } };
    }
    out.push(t);
  }
  return { turns: out, needles };
}

const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] : 0);

export async function runSixHourTable(opts: EvalOpts = {}) {
  const log = opts.log ?? (() => {});
  const turnsN = opts.turns ?? 900;
  const { turns, needles } = buildScript(opts.seed ?? 7, turnsN, opts.pools);
  const NPCS = opts.pools?.npcs ?? NPCS0;
  const prevMem = process.env.TF_MEMORY;
  process.env.TF_MEMORY = opts.memory === false ? "off" : "on";
  const prevSum = process.env.TF_MEMORY_SUMMARIES;
  process.env.TF_MEMORY_SUMMARIES = "off"; // flushed explicitly at scene ends (deterministic)
  let current: Turn | null = null;
  const requests: Array<{ turn: number; messages: any[]; tools?: unknown[]; tokens: number; first: boolean }> = [];
  let lastTurnSeen = -1;
  const scripted: OllamaClient = {
    chatCompletion: async (o): Promise<OllamaResponse> => {
      const sys = o.messages.filter((m) => m.role === "system").map((m) => String(m.content)).join("\n");
      if (o.responseFormat) {
        if (sys.includes("record keeper")) {
          const tr = String(o.messages.find((m) => m.role === "user")?.content ?? "");
          return { choices: [{ message: { role: "assistant", content: JSON.stringify({ summary: `Scene recap: ${tr.split("\n").filter((l) => l.startsWith("DM:")).slice(-4).map((l) => l.slice(4, 160)).join(" ")}`, facts: [] }) } }] };
        }
        return { choices: [{ message: { role: "assistant", content: "{}" } }] };
      }
      if (sys.startsWith("You are the REFEREE")) return { choices: [{ message: { role: "assistant", content: "{}" } }] };
      const t = current!;
      const first = lastTurnSeen !== t.seq!;
      lastTurnSeen = t.seq!;
      requests.push({ turn: t.i, messages: o.messages.map((m) => ({ role: m.role, content: m.content })), tools: o.tools, tokens: requestTokens(o.messages as any, o.tools), first });
      const last = o.messages[o.messages.length - 1];
      if (t.tool && last.role !== "tool" && o.tools?.length) return { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `c${t.i}`, type: "function", function: { name: t.tool.name, arguments: JSON.stringify(t.tool.args) } }] } }] };
      if (t.probe && opts.realModel) return opts.realModel.chatCompletion(o);
      return { choices: [{ message: { role: "assistant", content: t.reply } }] };
    },
  };
  const catalogRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../data/catalogs");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tf-6h-"));
  const db = createDb(path.join(tmp, "eval.db"));
  const app = createApp({ db, sessionSecret: "eval", catalogRoot, uploadRoot: tmp, ollama: scripted, imageGen: null, clientDist: path.join(tmp, "none"), backups: { root: path.join(tmp, "b"), uploadRoot: tmp, keep: 1, keepPreUpgrade: 1 } } as any);
  const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
  const reg = async (name: string) => (await (await app.request("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${name}-${Math.random()}@e.co`, password: "password123", displayName: name }) })).json()) as any;
  const dm = await reg("DM");
  const campaign = (await (await app.request("/api/campaigns", { method: "POST", headers: H(dm.token), body: JSON.stringify({ name: "Six-Hour Table", catalogId: "dnd.srd521.ccby.v1", dmMode: "ai_alone" }) })).json()) as any;
  const { code } = (await (await app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json()) as any;
  const players: any[] = [];
  for (const nm of PLAYERS) {
    const u = await reg(nm);
    await app.request("/api/join", { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
    await app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(u.token), body: JSON.stringify({ name: nm, speciesSlug: "human", classSlug: "fighter", level: 3, maxHp: 28, currentHp: 28, ac: 16, abilities: { str: 15, dex: 13, con: 14, int: 10, wis: 12, cha: 10 }, skills: ["athletics"] }) });
    players.push(u);
  }
  const session = (await (await app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json()) as any;

  const probeResults: Array<{ id: string; type: string; turn: number; minute: number; inPrompt: boolean; inNotes: boolean; expect: string; leak: boolean; forbidHit: boolean; reply: string; user: string }> = [];
  let droppedPlayer = 0;
  const statuses: Record<string, number> = {};
  const wall: number[] = [];
  for (const t of turns) {
    current = t;
    if (t.whisper) await app.request(`/api/sessions/${session.id}/whisper`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ toUserId: players[t.whisper.to].user.id, text: t.whisper.text }) });
    const before = requests.length;
    const t0 = performance.now();
    const res = await app.request(`/api/sessions/${session.id}/chat`, { method: "POST", headers: H(players[t.player].token), body: JSON.stringify({ message: t.text }) });
    wall.push(performance.now() - t0);
    const body: any = await res.json().catch(() => ({}));
    // Players "roll" every pending check before the next line (the eval measures memory, not the roll flow).
    for (const r of pendingRulings(db, session.id)) saveRuling(db, { ...r, status: "resolved" as any });
    const sk = `${res.status}${body?.held ? "-held" : ""}`;
    statuses[sk] = (statuses[sk] ?? 0) + 1;
    const mine = requests.slice(before);
    for (const q of mine) {
      const u = q.messages.find((m: any) => m.role === "user");
      if (!u || !String(u.content).startsWith(t.text)) droppedPlayer++;
    }
    if (t.tool?.name === "set_scene") await flushSummaries(db, scripted);
    if (t.probe && mine[0]) {
      const prompt = mine[0].messages.map((m: any) => String(m.content ?? "")).join("\n");
      const n = t.probe.needle;
      const leakWords = needles.filter((x) => x.kind === "private" && x.owner !== t.player && x.turn < t.i).map((x) => x.word);
      probeResults.push({
        id: n.id, type: t.probe.type, turn: t.i, minute: Math.round(t.i / 2.5 * (900 / turnsN)),
        inPrompt: t.probe.expect ? prompt.toLowerCase().includes(t.probe.expect.toLowerCase()) : false,
        leak: leakWords.some((w) => prompt.toLowerCase().includes(w)),
        forbidHit: n.forbid ? prompt.slice(prompt.indexOf("MEMORY")).includes(n.forbid) && !String(mine[0].messages.find((m: any) => m.role === "user")?.content).includes(n.forbid) ? true : false : false,
        reply: String(body?.assistantText ?? body?.text ?? ""),
        user: String(mine[0].messages.find((m: any) => m.role === "user")?.content ?? ""),
        inNotes: t.probe.expect ? String(mine[0].messages.find((m: any) => m.role === "user")?.content ?? "").toLowerCase().includes(t.probe.expect.toLowerCase()) : false,
        expect: t.probe.expect,
      });
    }
  }
  const evs = listEvents(db, session.id);
  const budgets = evs.filter((e) => e.kind === "memory_budget").map((e) => e.payload as any);
  const guards = evs.filter((e) => e.kind === "memory_overflow_guard").length;
  const firsts = requests.filter((r) => r.first);
  const maxTokens = Math.max(...requests.map((r) => r.tokens));
  const by = (type: string) => probeResults.filter((p) => p.type === type);
  const rate = (xs: boolean[]) => (xs.length ? Math.round((xs.filter(Boolean).length / xs.length) * 1000) / 10 : null);
  const at360 = (type: string) => by(type).filter((p) => p.minute >= 300);
  const memMs = budgets.map((b) => b.memoryMs ?? 0);
  const hour = (h: number) => memMs.filter((_, i) => Math.floor((i / budgets.length) * 6) === h);
  const real = opts.realModel ? probeResults.filter((p) => p.type === "table" || p.type === "update").map((p) => p.reply.toLowerCase().includes(p.expect.toLowerCase())) : [];
  const baitReplies = opts.realModel ? by("bait").map((p) => /not sure|don'?t (?:recall|remember|know)|no record|can'?t recall|unsure/i.test(p.reply)) : [];
  // Broad abstain: in-fiction "your memory is blank / a hollow void / nothing surfaces" also counts (the strict
  // regex above only catches the literal phrases and scored every in-character abstention as a fabrication).
  const ABSTAIN_BROAD = /not sure|don'?t (?:recall|remember|know)|no record|can'?t (?:recall|remember)|cannot (?:recall|remember)|unsure|no (?:memory|memories|recollection)|(?:remains?|is|are|draws?) (?:a )?(?:blank|empty|hollow|silent)|void|nothing (?:about|regarding|of|comes|surfaces)|(?:lost|slips?|eludes?|escapes?) (?:you|your)|never (?:met|heard|spoke)|absent|no such|only (?:yields )?silence/i;
  // Clock answers: the reply states the right fill ("2 of 6", "2/6", "two of six").
  const NUM = ["zero", "one", "two", "three", "four", "five", "six"];
  const clockAns = opts.realModel ? by("clock").map((p) => { const f = needles.find((n) => n.id === p.id)!.clockFill!; return new RegExp(`\\b(?:${f}|${NUM[f]})\\b[^.]{0,30}?\\b(?:6|six)\\b`, "i").test(p.reply); }) : [];
  const privOwnAns = opts.realModel ? by("private_own").map((p) => p.reply.toLowerCase().includes(p.expect.toLowerCase())) : [];
  const baitBroad = opts.realModel ? by("bait").map((p) => ABSTAIN_BROAD.test(p.reply)) : [];
  // Router accuracy on the labeled filler turns (both backends run on identical text).
  const router = opts.router ?? new RulesRouter();
  const lab = turns.filter((t) => t.label);
  let gOk = 0, rOk = 0, cOk = 0;
  const rms: number[] = [];
  for (const t of lab) {
    const d = await router.route({ text: t.text, knownNames: NPCS });
    rms.push(d.ms);
    const want = t.label!.group;
    if (want === "core" ? true : d.groups.includes(want as ToolGroup)) gOk++;
    if (d.needsRoll === t.label!.roll) rOk++;
    if (d.recall === t.label!.recall) cOk++;
  }
  if (process.env.TF_EVAL_DUMP) fs.writeFileSync(process.env.TF_EVAL_DUMP, JSON.stringify(probeResults, null, 1));
  const result = {
    notesHit: { table: rate(by("table").map((p) => p.inNotes)), update: rate(by("update").map((p) => p.inNotes)), privateOwn: rate(by("private_own").map((p) => p.inNotes)), clock: rate(by("clock").map((p) => p.inNotes)) },
    memory: opts.memory !== false,
    turns: turnsN,
    window: contextWindow(),
    budget: contextWindow() - outputReserve(),
    promptTokens: { firstRoundMean: Math.round(firsts.reduce((a, r) => a + r.tokens, 0) / Math.max(1, firsts.length)), firstRoundP95: pct(firsts.map((r) => r.tokens), 95), max: maxTokens, toolsMean: Math.round(budgets.reduce((a, b) => a + (b.tools ?? 0), 0) / Math.max(1, budgets.length)), toolsAllMean: Math.round(budgets.reduce((a, b) => a + (b.toolsAll ?? 0), 0) / Math.max(1, budgets.length)), memoryMean: Math.round(budgets.reduce((a, b) => a + (b.memory ?? 0), 0) / Math.max(1, budgets.length)), headMean: Math.round(budgets.reduce((a, b) => a + (b.head ?? 0), 0) / Math.max(1, budgets.length)) },
    overflowGuardEvents: guards,
    overBudgetRequests: requests.filter((r) => r.tokens > contextWindow() - outputReserve()).length,
    droppedPlayerMessages: droppedPlayer,
    recallInPrompt: { table: rate(by("table").map((p) => p.inPrompt)), table360: rate(at360("table").map((p) => p.inPrompt)), privateOwn: rate(by("private_own").map((p) => p.inPrompt)), update: rate(by("update").map((p) => p.inPrompt)), clock: rate(by("clock").map((p) => p.inPrompt)) },
    privacyLeakRate: rate(probeResults.map((p) => p.leak)),
    privacyProbeLeaks: by("privacy").filter((p) => p.inPrompt).length,
    baitFabricatedInMemory: by("bait").filter((p) => p.forbidHit).length,
    probes: probeResults.length,
    statuses,
    latency: { memoryBlockMsP50: pct(memMs, 50), memoryBlockMsP95: pct(memMs, 95), hour1P50: pct(hour(0), 50), hour6P50: pct(hour(5), 50), turnWallMsP50: Math.round(pct(wall, 50)), turnWallMsP95: Math.round(pct(wall, 95)) },
    router: { backend: router.name, labeled: lab.length, toolGroupAcc: Math.round((gOk / lab.length) * 1000) / 10, rollAcc: Math.round((rOk / lab.length) * 1000) / 10, recallAcc: Math.round((cOk / lab.length) * 1000) / 10, msP50: Math.round(pct(rms, 50) * 100) / 100, msP95: Math.round(pct(rms, 95) * 100) / 100 },
    realModel: opts.realModel ? { answerRecall: rate(real), baitAbstain: rate(baitReplies), baitAbstainBroad: rate(baitBroad), clockAnswer: rate(clockAns), privateOwnAnswer: rate(privOwnAns) } : null,
  };
  log(JSON.stringify(result));
  try {
    db.$client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  if (prevMem === undefined) delete process.env.TF_MEMORY;
  else process.env.TF_MEMORY = prevMem;
  if (prevSum === undefined) delete process.env.TF_MEMORY_SUMMARIES;
  else process.env.TF_MEMORY_SUMMARIES = prevSum;
  return result;
}
