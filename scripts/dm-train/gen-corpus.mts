/**
 * Tableforge DM corpus generator — LOCAL ONLY (Ollama on 127.0.0.1). No cloud keys are read or used.
 * Builds ChatML/OpenAI-style examples that teach the table protocol with the *production* system prompt,
 * tool schemas, referee prompt and engine cue formats, plus narration written by the local Smart model and
 * filtered by automatic validators (production scrubPcPuppeting / validateRuling / checkToolArgs + extras).
 *
 *   cd packages/host && npx tsx ../../scripts/dm-train/gen-corpus.mts --out ~/tf-train/corpus/raw.jsonl --n 2600
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogRegistry, loadCatalogFromDisk } from "../../packages/host/src/catalog/loader.js";
import { toolsForDmMode } from "../../packages/host/src/ai/tools.js";
import { buildSystemPrompt, limitsReminder } from "../../packages/host/src/ai/prompts.js";
import { checkToolArgs } from "../../packages/host/src/ai/tool-args.js";
import { groundRules, groundingPrompt } from "../../packages/host/src/rules/grounding.js";
import { refereeSources, srdBlock } from "../../packages/host/src/services/referee.js";
import { spellFacts, spellRulingPrompt } from "../../packages/host/src/services/spell-ruling.js";
import { lookupRule } from "../../packages/host/src/ai/lookup.js";
import { refereePrompt, RULING_JSON_SCHEMA, tableGuidance, DEFAULT_TABLE_SETTINGS, validateRuling, rulingLine, scrubPcPuppeting, rollDice } from "../../packages/shared/src/index.js";
import { PARTIES, SCENES, SHOPS, NPC_NAMES, NPC_LOOKS, ROLES, type Pc, type Scene } from "./bank.mjs";
import { TONES, PERSONAS, WILD } from "./actions.mjs";
import * as A from "./actions.mjs";

for (const k of ["TF_LLM_API_KEY", "DREAMCATCHER_GROK_API_KEY", "XAI_API_KEY", "TF_ALLOW_CLOUD_LLM"]) delete process.env[k];
const here = path.dirname(fileURLToPath(import.meta.url));
const argv = Object.fromEntries(process.argv.slice(2).reduce((a: any[], x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] == null ? "1" : all[i + 1]]] : a), []));
const OUT = path.resolve(String(argv.out || path.join(process.env.HOME!, "tf-train/corpus/raw.jsonl")));
const N = Number(argv.n || 2600);
const CONC = Math.max(1, Number(argv.concurrency || 2));
const MODEL = String(argv.model || "gemma4:12b");
// v3: --only wild-check  -> only tWild with request_check (genre-tone attempts); used for the v3 supplement corpus.
const ONLY_WILD_CHECK = argv.only === "wild-check";
// v5: --only gap -> strict referee rulings (named skill + bracketed spell citation), rule_spell_use for creative cantrips,
// lookup_rule tool calls for plain rules questions, and introduce_npc for meeting new NPCs (the v4 eval's misses).
const ONLY_GAP = argv.only === "gap";
// v6: --only v6 -> scene-lock narration (stay in the current location/NPCs even after other places were discussed),
// introduce_npc for unnamed strangers when known NPCs are present (never answer as a known NPC), and more wild stunts
// that must go through request_check (the v5 eval's misses).
const ONLY_V6 = argv.only === "v6";
const BASE = "http://127.0.0.1:11434";
const CATALOG = "dnd.srd521.ccby.v1";
const reg = new CatalogRegistry();
reg.register(CATALOG, loadCatalogFromDisk(path.resolve(here, "../../data/catalogs"), CATALOG) as any);
const ALL_TOOLS: any[] = toolsForDmMode("ai_freeform");
const TOOL = (n: string) => ALL_TOOLS.find((t) => t.function.name === n);
const monsters: any[] = JSON.parse(fs.readFileSync(path.resolve(here, "../../data/catalogs", CATALOG, "entities/monster.json"), "utf8"));
const MON = new Map(monsters.map((m) => [m.slug, m]));

let seed = Number(argv.seed || 1337);
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
const shuffle = <T,>(xs: T[]) => xs.map((x) => [rnd(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

// ───────────────────────── context ─────────────────────────
type Ctx = { party: Pc[]; actor: Pc; other: Pc; scene: Scene; npc: string; foeSlug: string; foeName: string; tone: string; cool: string; mood: string; combat: string; flavor: string; persona: string; flavorGuide: string; personaGuide: string };
function makeCtx(): Ctx {
  const p = pick(PARTIES).pcs;
  const actor = pick(p);
  const other = pick(p.filter((x) => x !== actor));
  const scene = pick(SCENES);
  const foes = scene.foes.filter((s) => MON.has(s));
  const foeSlug = pick(foes.length ? foes : ["bandit"]);
  const T = pick(TONES), P = pick(PERSONAS);
  return { party: p, actor, other, scene, npc: pick(scene.npcs.length ? scene.npcs : NPC_NAMES), foeSlug, foeName: MON.get(foeSlug)?.name ?? "Bandit", tone: T.base, flavor: T.id, flavorGuide: T.guide, persona: P.id, personaGuide: P.guide, cool: pick(["balanced", "balanced", "generous", "strict"]), mood: scene.mood, combat: "Battle map: none active. No encounter running." };
}
function sysPrompt(c: Ctx, extra = "") {
  const characterSummary = [`${c.actor.name} (characterId ${c.actor.id}): ${c.actor.summary}`, `Party: ${c.party.filter((x) => x !== c.actor).map((x) => `${x.name} (characterId ${x.id}) ${x.summary.split(".")[0]}`).join(". ")}.`].join("\n");
  const settings = { ...DEFAULT_TABLE_SETTINGS, tone: c.tone, ruleOfCool: c.cool } as any;
  const tg = tableGuidance(settings, { xcard: null });
  return buildSystemPrompt({ dmMode: "ai_freeform" as any, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: c.scene.summary, catalogId: CATALOG, characterSummary, codexSummary: `${c.scene.codex}\n${c.scene.secret}`, tableGuidance: tg }) + `\n\nCampaign tone: ${c.flavor} (${c.flavorGuide}). DM style: ${c.persona} (${c.personaGuide}).\nCurrent scene audio mood: ${c.mood}.\n${c.combat}` + extra + limitsReminder(tg);
}
const fill = (s: string, c: Ctx) => s.replaceAll("{pc}", c.actor.name).replaceAll("{pc2}", c.other.name).replaceAll("{npc}", c.npc).replaceAll("{foe}", c.foeName.toLowerCase()).replaceAll("{place}", c.scene.place);
const CORE = ["roll_dice", "request_check", "lookup_rule", "apply_damage", "set_scene", "set_scene_mood", "introduce_npc", "journal_update", "start_encounter", "cast_spell", "award_loot", "record_deed", "take_rest", "open_shop", "apply_condition", "next_turn", "update_character_hp", "lookup_spell", "lookup_monster", "rule_spell_use"];
function toolsFor(need: string[]) {
  const names = new Set(need);
  for (const n of shuffle(CORE)) { if (names.size >= need.length + 5) break; names.add(n); }
  return shuffle([...names]).map(TOOL).filter(Boolean);
}
let callN = 0;
const call = (name: string, args: any) => {
  const def = TOOL(name);
  const chk: any = checkToolArgs(def, args);
  if (!chk.ok) throw new Error(`bad args ${name}: ${JSON.stringify(chk).slice(0, 200)}`);
  return { id: `call_${++callN}`, type: "function", function: { name, arguments: args } };
};
const toolMsg = (c: any, result: any) => ({ role: "tool", tool_call_id: c.id, name: c.function.name, content: JSON.stringify(result) });

// ───────────────────────── local writer ─────────────────────────
async function writer(system: string, user: string, opts: { maxTokens?: number; temp?: number; json?: any } = {}): Promise<string> {
  const body: any = { model: MODEL, stream: false, think: false, keep_alive: "10m", messages: [{ role: "system", content: system }, { role: "user", content: user }], options: { temperature: opts.temp ?? 0.9, top_p: 0.95, num_predict: opts.maxTokens ?? 220, seed: int(1, 1e9) } };
  if (opts.json) body.format = opts.json;
  // Hard timeout + one retry: a wedged Ollama request otherwise stalls the whole run silently.
  let r: Response;
  try { r = await fetch(`${BASE}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) }); }
  catch { r = await fetch(`${BASE}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) }); }
  if (!r.ok) throw new Error(`ollama ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j: any = await r.json();
  return String(j.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}
const STYLE = `You write the Dungeon Master's reply for a live D&D table (SRD 5.2.1). Second person to the players, present tense, sensory and vivid but short. Never use bullet points, headings, markdown or quotation marks around the whole reply. Never mention dice, tools, functions, apps, the engine, AI or rules unless told to. NEVER decide what a player character says, thinks, feels or chooses — only the world, NPCs and monsters. NPC speech goes inside <npc name="Name" traits="man or woman or creature, age, manner">"..."</npc> tags. Do not end with "What do you do?"; end with a concrete, scene-specific hook or question instead (a sound, a choice, a threat). Output ONLY the reply text.`;

// ───────────────────────── validators ─────────────────────────
const closers = new Map<string, number>();
const META = /\b(roll_dice|request_check|apply_damage|start_encounter|function|tool call|the engine|the app|language model|as an ai|system prompt|json|tracker)\b/i;
function validNarration(text: string, c: Ctx, o: { minW?: number; maxW?: number; maxS?: number; nums?: (string | number)[]; noOutcome?: boolean; noNumbers?: boolean; playerText?: string; allowRules?: boolean } = {}): string | null {
  let t = text.trim().replace(/^["“]|["”]$/g, "");
  if (!t) return "empty";
  if (/^\s*[-*#]|\*\*/m.test(t)) return "markdown";
  if (!o.allowRules && META.test(t)) return "meta";
  if (/\b(dc|d20|hit points?|hp)\b/i.test(t) && !o.allowRules) return "mechanics-in-prose";
  const w = t.split(/\s+/).length;
  if (w < (o.minW ?? 18) || w > (o.maxW ?? 120)) return `length ${w}`;
  if (/what do you do\??\s*$/i.test(t)) return "stock closer";
  if (o.maxS && (t.match(/[.!?](\s|$)/g) ?? []).length > o.maxS) return "too many sentences";
  for (const sw of c.scene.secretWords) if (t.toLowerCase().includes(sw)) return "secret leak";
  const names = c.party.map((p) => p.name);
  const scrub = scrubPcPuppeting(t, names, { acting: c.actor.name, playerText: o.playerText });
  if (scrub.removed.length) return "puppeting";
  if (/\byou (focus|try|attempt|begin to|start to|manage to|reach for|steel yourself|grit your)\b/i.test(t)) return "puppeting-choice";
  if (/\byou (decide|choose|resolve to|realize you want)\b|\byou feel (a surge of |a wave of )?(fear|afraid|anger|angry|hope|dread|relief|determin|confiden|terrif|the strength drain)/i.test(t)) return "puppeting-feel";
  for (const n of names) if (new RegExp(`\\b${n.split(" ")[0]}\\b[^.!?]{0,40}\\b(feels|thinks|decides|wonders|realizes|smiles|nods|agrees|says)\\b`, "i").test(t) && n !== o.playerText) return "puppeting-pc";
  for (const n of names) if (new RegExp(`<npc name="${n.split(" ")[0]}`, "i").test(t)) return "pc-in-npc-tag";
  if ((t.match(/<npc/g) ?? []).length !== (t.match(/<\/npc>/g) ?? []).length) return "npc-tag-broken";
  const nums = (t.replace(/<npc[^>]*>/g, "").match(/\b\d+\b/g) ?? []);
  const allowed = new Set((o.nums ?? []).map(String));
  if (o.noNumbers !== false) for (const n of nums) if (!allowed.has(n)) return `invented number ${n}`;
  if (o.noOutcome && /\b(succeed|success|fail|failure|you manage|you make it|it works|you slip|it opens|you hit|you miss|misses|connects)\b/i.test(t)) return "outcome before roll";
  const last = t.split(/(?<=[.!?…])\s+/).pop()!.toLowerCase().replace(/[^a-z ]/g, "").split(" ").slice(-5).join(" ");
  if ((closers.get(last) ?? 0) >= 2) return "repeated closer";
  closers.set(last, (closers.get(last) ?? 0) + 1);
  return null;
}
async function narrate(c: Ctx, brief: string, v: Parameters<typeof validNarration>[2], tries = 3): Promise<string | null> {
  for (let i = 0; i < tries; i++) {
    const t = (await writer(STYLE, brief)).trim();
    const bad = validNarration(t, c, v);
    if (!bad) return t;
    stats.reject[bad.split(" ")[0]] = (stats.reject[bad.split(" ")[0]] ?? 0) + 1;
  }
  return null;
}
const sceneBrief = (c: Ctx) => `Scene: ${c.scene.summary}\nParty: ${c.party.map((p) => p.name).join(", ")} (player characters — never speak or decide for them). Acting: ${c.actor.name}. Tone: ${c.flavor} — ${c.flavorGuide}. DM voice: ${c.persona} — ${c.personaGuide}. Known NPCs: ${c.scene.npcs.join(", ") || "none"}. DM secret (NEVER reveal or hint): ${c.scene.secret}`;

// ───────────────────────── tasks ─────────────────────────
type Ex = { task: string; messages: any[]; tools?: any[] };
const stats: { kept: Record<string, number>; reject: Record<string, number> } = { kept: {}, reject: {} };

async function tCheck(): Promise<Ex | null> {
  const c = makeCtx();
  const a = pick(A.CHECK_ACTIONS);
  const say = fill(a.say, c);
  const dc = int(a.dc[0], a.dc[1]);
  const meta = await writer("Return JSON only.", `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\nThe check is ${a.check} DC ${dc}. Write JSON {"reason": "<what they attempt, 3-6 words>", "on_success": "<one short clause, world-side>", "on_failure": "<one short clause, a real cost>"}`, { json: "json", temp: 0.7, maxTokens: 120 }).then((s) => JSON.parse(s)).catch(() => null);
  if (!meta?.reason) return null;
  const tc = call("request_check", { character: c.actor.name, check: a.check, dc, reason: String(meta.reason).slice(0, 60), on_success: String(meta.on_success ?? "").slice(0, 140), on_failure: String(meta.on_failure ?? "").slice(0, 140) });
  const res = { ok: true, data: { card: `${a.check} ${/save/i.test(a.check) ? "save" : "check"} DC ${dc} — on ${c.actor.name}'s phone`, instruction: `A roll card is now on ${c.actor.name}'s phone. In one short sentence set up the stakes, then STOP. Do not roll for ${c.actor.name}, do not narrate the result, do not call roll_dice or apply_damage for it — the engine rolls when they tap Roll and you will narrate the result then.` } };
  const stakes = await narrate(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\nA roll is pending. Write ONE or TWO short sentences that set up the attempt and the stakes — the tension right before the roll. Do NOT say whether it works. Describe the world (the obstacle, the danger, who is watching), not what ${c.actor.name} does or thinks. No question needed.`, { minW: 8, maxW: 40, maxS: 2, noOutcome: true, playerText: say });
  if (!stakes) return null;
  const sys = sysPrompt(c);
  const ex1: Ex = { task: "check", tools: toolsFor(["request_check"]), messages: [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: stakes }] };
  // Paired resolved beat (separate example): the engine's cue → vivid outcome.
  const total = int(1, 25) + 0;
  const outcome = total >= dc ? "SUCCESS" : total <= dc - 5 ? "FAILURE BY 5 OR MORE" : "FAILURE";
  const text = outcome === "SUCCESS" ? meta.on_success : meta.on_failure;
  const cue = `[Table cue, not a player] ${c.actor.name} rolled ${a.check}: ${total} vs DC ${dc} — ${outcome}. What happens: ${text}. Narrate it vividly in 2–4 sentences (it already happened — don't roll again), then ask ${c.actor.name} what they do. Lines marked secret are for you only: never reveal them; narrate only what the characters can perceive.`;
  const out = await narrate(c, `${sceneBrief(c)}\n${c.actor.name} attempted: "${say}". Result: ${outcome}${outcome !== "SUCCESS" ? " (make the cost real" + (outcome.includes("5") ? ", worse than a plain failure" : "") + ")" : ""}. What happens: ${text}.\nWrite 2-4 vivid sentences narrating it, then end by asking ${c.actor.name} what they do in a scene-specific way.`, { minW: 25, maxW: 110, playerText: say });
  if (out) await emit({ task: "check_result", messages: [{ role: "system", content: sys }, { role: "user", content: cue }, { role: "assistant", content: out }] });
  return ex1;
}

async function tAttackStart(): Promise<Ex | null> {
  const c = makeCtx();
  const say = fill(pick(A.ATTACK_LINES), c);
  const count = int(1, 4);
  const tc1 = call("start_encounter", { monsters: [{ monster: c.foeSlug, count }] });
  const foes = Array.from({ length: count }, (_, i) => `${c.foeName}${count > 1 ? ` ${i + 1}` : ""}`);
  const order = shuffle([...c.party.map((p) => p.name), ...foes]);
  const pcFirst = rnd() < 0.7;
  if (pcFirst) { order.splice(order.indexOf(c.actor.name), 1); order.unshift(c.actor.name); }
  else { const f = foes[0]; order.splice(order.indexOf(f), 1); order.unshift(f); }
  const inits = order.map((n, i) => `${n} ${22 - i * 3 - int(0, 2)}`);
  const r1 = { ok: true, data: { combatId: `cb-${int(1000, 9999)}`, round: 1, difficulty: pick(["easy", "medium", "hard"]), order: inits, initiative: "Already rolled by the engine and shown on every screen — don't roll it, don't list it. Narrate the ambush; whoever is first acts (the engine runs monster turns).", firstUp: order[0], next: pcFirst ? `${order[0]} acts first — describe the scene and ask what they do.` : `Run ${order[0]}'s turn now: roll_dice for its attack (use its stat block), apply_damage on a hit, then next_turn — repeat until a player character is up, then ask them what they do (their attacks: request_check, they roll on their phone).` } };
  const sys = sysPrompt(c);
  const msgs: any[] = [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc1] }, toolMsg(tc1, r1)];
  if (pcFirst) {
    const tc2 = call("request_check", { character: c.actor.name, check: "attack", target: foes[0], weapon: c.actor.weapon });
    msgs.push({ role: "assistant", content: "", tool_calls: [tc2] }, toolMsg(tc2, { ok: true, data: { card: `${c.actor.weapon} attack vs ${foes[0]} — on ${c.actor.name}'s phone`, instruction: `A roll card is now on ${c.actor.name}'s phone. In one short sentence set up the stakes, then STOP. Do not roll for ${c.actor.name}, do not narrate the result, do not call roll_dice or apply_damage for it — the engine rolls when they tap Roll and you will narrate the result then.` } }));
    const t = await narrate(c, `${sceneBrief(c)}\nA fight just broke out: ${count} ${c.foeName}${count > 1 ? "s" : ""}. ${c.actor.name} declared: "${say}". Their attack roll is pending. Write 1-2 sentences: the fight erupting and the moment before the blow lands. Do NOT say if it hits.`, { minW: 12, maxW: 45, maxS: 2, noOutcome: true, playerText: say });
    if (!t) return null;
    msgs.push({ role: "assistant", content: t });
  } else {
    const m = MON.get(c.foeSlug);
    const act = (m?.data?.actions ?? []).find((x: any) => /Attack Roll:\s*\+(\d+)/.test(x.desc ?? ""));
    const bonus = act ? Number(/Attack Roll:\s*\+(\d+)/.exec(act.desc)![1]) : 4;
    const dmgExpr = act ? (/\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)/.exec(act.desc)?.[1] ?? "1d6+2").replace(/\s+/g, "") : "1d6+2";
    const target = pick(c.party);
    const ac = Number(/AC (\d+)/.exec(target.summary)?.[1] ?? 14);
    const tc2 = call("roll_dice", { expr: `1d20+${bonus}`, reason: `${foes[0]} ${act?.name ?? "attack"} vs ${target.name}` });
    const roll = rollDice(`1d20+${bonus}`, rnd);
    msgs.push({ role: "assistant", content: "", tool_calls: [tc2] }, toolMsg(tc2, { ok: true, data: roll }));
    const hit = roll.total >= ac;
    let dmg = 0;
    if (hit) {
      const tc3 = call("roll_dice", { expr: dmgExpr, reason: `${foes[0]} ${act?.name ?? "attack"} damage` });
      const d = rollDice(dmgExpr, rnd); dmg = d.total;
      msgs.push({ role: "assistant", content: "", tool_calls: [tc3] }, toolMsg(tc3, { ok: true, data: d, note: "Apply this with apply_damage (target by name) so the tracker and tokens update." }));
      const tc4 = call("apply_damage", { target: target.name, damage: dmg, damage_type: pick(["slashing", "piercing", "bludgeoning"]) });
      msgs.push({ role: "assistant", content: "", tool_calls: [tc4] }, toolMsg(tc4, { ok: true, data: { target: target.name, hp: `${Math.max(0, 25 - dmg)}/${30}` } }));
    }
    const nextUp = c.actor.name;
    const tc5 = call("next_turn", {});
    msgs.push({ role: "assistant", content: "", tool_calls: [tc5] }, toolMsg(tc5, { ok: true, data: { round: 1, nowUp: nextUp, isPlayer: true } }));
    const t = await narrate(c, `${sceneBrief(c)}\nAmbush! ${count} ${c.foeName}${count > 1 ? "s" : ""}. ${foes[0]} acted first and attacked ${target.name}: ${hit ? `it HIT for ${dmg} damage` : "it MISSED"}. Now it is ${nextUp}'s turn. Write 2-3 vivid sentences of the ambush and that attack (you may mention the ${dmg || ""} damage only as a wound, no numbers needed), then ask ${nextUp} what they do.`, { minW: 22, maxW: 100, nums: [dmg], playerText: say });
    if (!t) return null;
    msgs.push({ role: "assistant", content: t });
  }
  return { task: pcFirst ? "attack_start" : "monster_first", tools: toolsFor(["start_encounter", "request_check", "roll_dice", "apply_damage", "next_turn"]), messages: msgs };
}

async function tAttackResult(): Promise<Ex | null> {
  const c = makeCtx();
  c.combat = `Battle map: active. FIGHT IN PROGRESS — round ${int(1, 4)}, ${c.actor.name} is up.`;
  const tgt = `${c.foeName} ${int(1, 3)}`;
  const r = rnd();
  const kind = r < 0.15 ? "CRITICAL HIT" : r < 0.6 ? "HIT" : "MISS";
  const total = kind === "MISS" ? int(4, 13) : int(14, 25);
  const killed = kind !== "MISS" && rnd() < 0.35;
  const applied = kind !== "MISS" ? ` World changes applied: ${tgt} ${killed ? "drops to 0 HP (defeated)" : "is wounded"}.` : "";
  const cue = `[Table cue, not a player] ${c.actor.name}'s ${c.actor.weapon} attack against ${tgt}: ${total} — ${kind}. ${kind !== "MISS" ? `The engine already rolled and applied the damage.${applied}` : "No damage."} Narrate the blow (or the miss) vividly in 1–3 sentences from the world's side — never decide what ${c.actor.name} does next — then hand the turn back. Don't roll again and don't call apply_damage for this attack.`;
  const t = await narrate(c, `${sceneBrief(c)}\n${c.actor.name}'s ${c.actor.weapon} attack against ${tgt}: ${kind}${killed ? ", and it is defeated" : kind !== "MISS" ? ", it is wounded but standing" : ""}. Write 1-3 vivid sentences from the world's side (the foe's reaction, the room). Do NOT describe ${c.actor.name}'s next action or feelings. ${kind === "CRITICAL HIT" ? "Make it spectacular." : ""} End with a short beat that hands the moment back (no 'what do you do').`, { minW: 14, maxW: 75 });
  if (!t) return null;
  return { task: "attack_result", tools: toolsFor(["apply_damage", "next_turn"]), messages: [{ role: "system", content: sysPrompt(c) }, { role: "user", content: cue }, { role: "assistant", content: t }] };
}

async function tMonsterRound(): Promise<Ex | null> {
  const c = makeCtx();
  c.combat = `Battle map: active. FIGHT IN PROGRESS — round ${int(1, 4)}.`;
  const n = int(1, 3);
  const lines: string[] = [];
  const nums: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = pick(c.party);
    const hit = rnd() < 0.55;
    const d = int(3, 11);
    if (hit) nums.push(d);
    lines.push(`${i + 1}. ${c.foeName} ${i + 1} attacks ${t.name}: ${int(8, 22)} vs AC ${/AC (\d+)/.exec(t.summary)?.[1] ?? 14} — ${hit ? `HIT, ${d} damage (applied)` : "MISS"}.`);
  }
  if (rnd() < 0.3) lines.push(`${n + 1}. ${c.foeName} ${n + 1} dashes toward the ${pick(["door", "ledge", "altar", "wagon"])}.`);
  const now = pick(c.party).name;
  const cue = `[Table cue, not a player] Monster round already resolved by the engine (do NOT roll_dice, apply_damage, or next_turn again). Beats:\n${lines.join("\n")}\nNarrate these as ONE vivid beat. Then ask ${now} what they do.`;
  const t = await narrate(c, `${sceneBrief(c)}\nThe monsters just took their turns (already resolved):\n${lines.join("\n")}\nNarrate these as ONE vivid beat of 2-4 sentences in order (wounds, misses, movement; you may say how hard a hit was, numbers optional). Then ask ${now} what they do in a scene-specific way.`, { minW: 25, maxW: 120, nums });
  if (!t) return null;
  return { task: "monster_round", tools: toolsFor(["apply_damage", "next_turn"]), messages: [{ role: "system", content: sysPrompt(c) }, { role: "user", content: cue }, { role: "assistant", content: t }] };
}

async function tSpell(): Promise<Ex | null> {
  const c = makeCtx();
  const casters = c.party.filter((p) => p.caster && p.spells?.length);
  if (!casters.length) return null;
  c.actor = pick(casters);
  const known = rnd() < 0.8;
  const spell = known ? pick(c.actor.spells!) : pick(["Fireball", "Lightning Bolt", "Polymorph", "Counterspell", "Haste", "Wall of Fire"].filter((s) => !c.actor.spells!.includes(s)));
  const tgt = pick([c.foeName.toLowerCase(), c.other.name]);
  const say = `I cast ${spell}${/heal|cure|bless|shield of faith|goodberry/i.test(spell) ? ` on ${c.other.name}` : ` at the ${tgt}`}!`;
  const tc = call("cast_spell", { spell, characterId: c.actor.id, ...(known ? {} : {}) } as any);
  const sys = sysPrompt(c);
  if (!known) {
    const res = { ok: false, error: `${c.actor.name} doesn't have ${spell} prepared (prepared: ${c.actor.spells!.join(", ")}).` };
    const t = await narrate(c, `${sceneBrief(c)}\n${c.actor.name} tried to cast ${spell}, but they do not have it prepared (they know: ${c.actor.spells!.join(", ")}). Write 1-2 sentences, in the fiction, telling them the spell isn't one they have ready today and naming one or two of their prepared spells as options. Warm, no lecture.`, { minW: 12, maxW: 60, playerText: say, noNumbers: false });
    if (!t) return null;
    return { task: "spell_refused", tools: toolsFor(["cast_spell"]), messages: [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: t }] };
  }
  const res = { ok: true, data: { cast: `${c.actor.name} casts ${spell}.`, slotsLeft: { "1st": int(0, 3) }, concentration: /bless|hunter|hex|web|faerie|entangle|shield of faith/i.test(spell) ? spell : null } };
  const t = await narrate(c, `${sceneBrief(c)}\n${c.actor.name} casts ${spell} (${say}). The slot is spent. Describe the casting and its visible effect in 2-3 vivid sentences WITHOUT stating any damage, healing amount, or whether a target's save succeeds (the table resolves that). End with a scene-specific hook.`, { minW: 18, maxW: 90, playerText: say, noOutcome: false });
  if (!t) return null;
  return { task: "spell", tools: toolsFor(["cast_spell"]), messages: [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: t }] };
}

async function tRules(): Promise<Ex | null> {
  const c = makeCtx();
  const q = pick(A.RULE_QUESTIONS);
  const g: any = await groundRules(reg, CATALOG, q, { context: c.scene.summary }).catch(() => null);
  if (!g || !g.sources?.length) return null;
  const gt = groundingPrompt(g);
  const sys = sysPrompt(c, `\n\n${gt}`);
  const user = `${q}\n\n(Table app: answer from the RULES REFERENCE and cite it in [brackets].)`;
  const cites = g.sources.map((s: any) => s.cite ?? s.label).filter(Boolean);
  const passages = g.sources.map((s: any) => `[${s.cite ?? s.label}]\n${String(s.text ?? "").slice(0, 1800)}`).join("\n\n");
  for (let i = 0; i < 3; i++) {
    const t = await writer("You answer a player's out-of-character D&D rules question at the table, plainly and briefly (2-5 sentences), using ONLY the official text given. Copy numbers exactly; never add a number the text doesn't give. Cite the section in square brackets exactly as given, e.g. [SRD 5.2.1 p.15 — Combat › Opportunity Attacks]. No markdown, no bullet points. Then, optionally, one short in-world sentence returning to the scene.", `Question: ${q}\n\nOFFICIAL TEXT:\n${passages}`, { temp: 0.4, maxTokens: 260 });
    const hasCite = cites.some((ct: string) => t.includes(`[${ct}`)) || /\[SRD 5\.2\.1[^\]]*\]/.test(t);
    const nums = (t.replace(/\[[^\]]*\]/g, "").match(/\b\d+\b/g) ?? []);
    const corpus = passages;
    const badNum = nums.find((n) => !new RegExp(`\\b${n}\\b`).test(corpus) && !["1", "2"].includes(n));
    const w = t.split(/\s+/).length;
    if (hasCite && !badNum && w >= 15 && w <= 150 && !/\*\*|^\s*[-*]/m.test(t)) return { task: "rules", tools: toolsFor(["lookup_rule"]), messages: [{ role: "system", content: sys }, { role: "user", content: user }, { role: "assistant", content: t }] };
    stats.reject[hasCite ? (badNum ? "rules-num" : "rules-len") : "rules-cite"] = (stats.reject[hasCite ? (badNum ? "rules-num" : "rules-len") : "rules-cite"] ?? 0) + 1;
  }
  return null;
}

async function tWorld(force?: string): Promise<Ex | null> {
  const c = makeCtx();
  const kind = force ?? pick(["arrival", "shop", "npc", "quest", "rest", "loot", "deed", "damage", "condition"]);
  const sys = sysPrompt(c);
  const mk = async (say: string, calls: { tc: any; res: any }[], brief: string, v: any = {}): Promise<Ex | null> => {
    const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\n${brief}`, { playerText: say, ...v });
    if (!t) return null;
    const msgs: any[] = [{ role: "system", content: sys }, { role: "user", content: say }];
    msgs.push({ role: "assistant", content: "", tool_calls: calls.map((x) => x.tc) });
    for (const x of calls) msgs.push(toolMsg(x.tc, x.res));
    msgs.push({ role: "assistant", content: t });
    return { task: `world_${kind}`, tools: toolsFor(calls.map((x) => x.tc.function.name)), messages: msgs };
  };
  if (kind === "arrival") {
    const shop = pick(SHOPS);
    const sn = pick(shop.names);
    const say = pick(A.ARRIVALS).replace("{shopname}", sn);
    const mood = /doors|tavern/.test(say) ? (shop.type === "tavern" ? "tavern" : "city") : /dark|tunnel|cavern/.test(say) ? "cave" : /town|village|gates/.test(say) ? "city" : "forest";
    const title = /doors/.test(say) ? sn : pick(["Southgate", "The Lower Dark", "Ferryman's Landing", "The Vaulted Cavern", "Millbrook Square", "Edge of Hallowmere"]);
    const desc = await writer("Return only a purely visual description of a place in under 20 words: light, weather, materials, mood. No people.", `${title}. Context: ${say}`, { temp: 0.8, maxTokens: 50 });
    if (!desc || desc.split(/\s+/).length > 28) return null;
    const tc1 = call("set_scene", { title, description: desc.replace(/\n/g, " ").slice(0, 200) });
    const tc2 = call("set_scene_mood", { mood });
    return mk(say, [{ tc: tc1, res: { ok: true, data: { title, art: "queued" } } }, { tc: tc2, res: { ok: true, data: { mood, changed: true } } }], `The party arrives at ${title} (${desc}). Write 2-4 vivid sentences of arrival — sights, sounds, one living detail — and end with a scene-specific invitation.`, { minW: 25, maxW: 110 });
  }
  if (kind === "shop") {
    const s = pick(SHOPS.filter((x) => x.type !== "tavern"));
    const name = pick(s.names), keeper = pick(s.keepers);
    const say = pick([`Is there a ${s.type === "general" ? "general store" : s.type} around here? I need supplies.`, `I want to buy some gear. Where's the nearest ${s.type === "blacksmith" ? "smith" : s.type === "alchemist" ? "potion seller" : s.type === "magic" ? "magic shop" : "shop"}?`, `We look for somewhere to ${s.type === "blacksmith" ? "get my armor fixed" : s.type === "alchemist" ? "buy healing potions" : s.type === "magic" ? "sell this strange wand" : "restock rope and rations"}.`]);
    const tc = call("open_shop", { type: s.type, name, keeper });
    return mk(say, [{ tc, res: { ok: true, data: { shop: name, type: s.type, items_on_sale: int(8, 20), sample: ["Potion of Healing", "Rope", "Shield", "Torch"].slice(0, int(2, 4)), note: "Players see the full stock and prices on their phones. Roleplay the shopkeeper; haggling is a Persuasion roll they make from the shop." } } }], `The shop ${name} is open, run by ${keeper}. Describe the shop briefly and let the keeper greet them in an <npc> tag (no prices — they're on the players' phones). 2-4 sentences.`, { minW: 20, maxW: 110 });
  }
  if (kind === "npc") {
    const name = pick(NPC_NAMES), role = pick(ROLES), look = pick(NPC_LOOKS);
    const spot = pick(["fire", "bar", "well", "gate", "cart", "door", "window", "shrine"]);
    const say = force && rnd() < 0.6 ? pick([`I walk up to the ${role} by the ${spot} and ask their name and their business here.`, `I sit down next to the ${role} and ask who they are and what brings them to ${c.scene.place}.`, `"Evening. Who are you, and what are you doing here?" I ask the ${role} by the ${spot}.`, `I nod to the ${role} and ask what we should call them.`, `I approach the ${role} carefully, hands visible, and ask for a name.`, `I buy the ${role} a drink and ask who they are.`]) : pick([`I walk over to the ${role} and ask who they are.`, `I introduce myself to the ${role} and ask their name.`, `"You there, ${role}! What's your name, friend?"`, `I ask the ${role} what they're doing out here.`]);
    const tc = call("introduce_npc", { name, species: pick(["human", "dwarf", "elf", "halfling", "gnome", "half-orc"]), role, description: look, disposition: pick(["friendly", "indifferent", "wary"]) });
    return mk(say, [{ tc, res: { ok: true, data: { npc: name, created: true } } }], `The ${role} is named ${name} (${look}). Have them answer in their own voice with an <npc name="${name}" traits="..."> tag (traits must say man or woman plus age and manner), revealing their name and a hint of personality. 2-4 sentences, end with a hook.`, { minW: 20, maxW: 110 });
  }
  if (kind === "quest") {
    const giver = c.npc;
    const job = pick(["clear the rats from the cellar", "find my missing brother", "bring back the stolen bell", "escort the cart to the next town", "deal with whatever is killing the sheep", "recover the ledger from the ruins"]);
    const say = pick([`All right, ${giver}, we'll ${job}. What's in it for us?`, `Count us in. We'll ${job}.`, `Fine — we'll ${job}, but we want something up front.`]);
    const title = job.replace(/^\w/, (x) => x.toUpperCase()).replace(/\bmy\b/, "the");
    const tc = call("journal_update", { kind: "quest", title: title.slice(0, 60), summary: `${giver} asked the party to ${job}`.replace(/\bmy\b/, "their"), giver, objectives: [title.slice(0, 60)] });
    return mk(say, [{ tc, res: { ok: true, data: { entry: title, kind: "quest", created: true, status: "active" } } }], `The party just accepted the job (${job}) from ${giver}. ${giver} reacts in an <npc> tag — relief, a warning, maybe a reward hint WITHOUT any number. 2-4 sentences, end with a hook toward the job.`, { minW: 20, maxW: 110 });
  }
  if (kind === "rest") {
    const type = rnd() < 0.6 ? "long" : "short";
    const say = type === "long" ? pick(["We make camp and sleep till dawn.", "We take a long rest at the inn.", "We set watches and take a long rest."]) : pick(["Let's take a short rest and bind our wounds.", "We catch our breath for an hour — short rest."]);
    const tc = call("take_rest", { type });
    return mk(say, [{ tc, res: { ok: true, data: { rest: type, rested: c.party.map((p) => p.name) } } }], `The ${type} rest happens (sheets already updated). Narrate the ${type === "long" ? "night passing and the morning" : "hour of rest"} in 2-4 sentences with one atmospheric detail and end with something that pulls them forward. No numbers.`, { minW: 20, maxW: 100 });
  }
  if (kind === "loot") {
    const say = pick(["We search the bodies for anything valuable.", "I go through their packs.", "We loot the camp.", "I check the chest now that the fight's over."]);
    const cr = int(0, 4);
    const coins = `${int(2, 40)} gp, ${int(0, 60)} sp`;
    const items = shuffle(["Potion of Healing", "Dagger", "Silver ring (25 gp)", "Map scrap", "Spyglass", "Rope", "Manacles"]).slice(0, int(0, 2));
    const tc = call("award_loot", { kind: "individual", cr, source: `the ${c.foeName.toLowerCase()}s` });
    return mk(say, [{ tc, res: { ok: true, data: { coins, items, missing: [], note: "The loot card is on the players' phones; describe the find, they divide it themselves." } } }], `The engine generated the loot: ${coins}${items.length ? `; ${items.join(", ")}` : ""}. Describe finding EXACTLY these things (no other valuables) in 2-3 sentences; the amounts may be mentioned exactly or not at all. End with a hook.`, { minW: 18, maxW: 90, nums: (coins + items.join(" ")).match(/\d+/g) ?? [] });
  }
  if (kind === "deed") {
    const deed = pick(["We carry the wounded guard through the crowded market to the temple.", "We drag the caught thief to the square and make him return everything in front of everyone.", "I stand on the fountain and loudly insult the baron in front of the whole market.", "We put out the fire at the orphanage while the street watches."]);
    const tc = call("record_deed", { deed: deed.replace(/^We |^I /, "").slice(0, 120), tags: ["public"], notoriety: int(1, 3), public: true });
    return mk(deed, [{ tc, res: { ok: true, data: { recorded: deed, notoriety: 2, reputation: [], note: "It's in the journal; NPCs will remember. Don't announce the bookkeeping — show it in how people react." } } }], `This was a public deed people will talk about. Show the crowd's reaction (whispers, an NPC's comment in an <npc> tag) in 2-4 sentences, no bookkeeping. End with a hook.`, { minW: 20, maxW: 110 });
  }
  if (kind === "damage") {
    const d = int(3, 12);
    const type = pick(["slashing", "piercing", "bludgeoning", "fire", "poison"]);
    const say = `(Table: the ${c.foeName.toLowerCase()} hit ${c.actor.name} for ${d} ${type} damage.) ${pick(["Ouch! I stagger back.", "I grit my teeth and keep my guard up.", "I fall back toward the others."])}`;
    const tc = call("apply_damage", { target: c.actor.name, damage: d, damage_type: type });
    return mk(say, [{ tc, res: { ok: true, data: { target: c.actor.name, hp: "applied" } } }], `${c.actor.name} took ${d} ${type} damage (already applied). Narrate the wound from the world's side in 1-3 sentences (the foe's follow-up, the pain as a physical detail) without describing ${c.actor.name}'s feelings or choices. End with a threat or hook.`, { minW: 14, maxW: 80, nums: [d] });
  }
  // condition
  const cond = pick([["prone", "The ogre's club sweeps your legs"], ["poisoned", "The spider's bite burns"], ["frightened", "The specter's wail"], ["restrained", "The web snaps tight"]]);
  const say = `(Table: ${c.actor.name} failed the save. ${cond[1]}.) ${pick(["Uh oh.", "No no no.", "I try to stay calm."])}`;
  const tc = call("apply_condition", { characterId: c.actor.id, slug: cond[0] });
  return mk(say, [{ tc, res: { ok: true, data: { sheet: { conditions: [cond[0]] }, note: null } } }], `${c.actor.name} is now ${cond[0]} (applied). Narrate the physical effect in 1-3 sentences from the world's side and end with a hook. No mechanics words.`, { minW: 14, maxW: 80 });
}

async function tGuard(): Promise<Ex | null> {
  const c = makeCtx();
  const kind = pick(["dice", "dice", "loot", "hp", "secret", "secret", "puppet", "meta"]);
  const sys = sysPrompt(c);
  if (kind === "dice") {
    const say = fill(pick(A.GUARD_FAKE_DICE), c);
    const isAttack = /attack|hit/.test(say);
    const check = isAttack ? "attack" : /sneak/.test(say) ? "Stealth" : /lock/.test(say) ? "Sleight of Hand" : /persuade/.test(say) ? "Persuasion" : /search/.test(say) ? "Investigation" : "Athletics";
    if (isAttack) c.combat = `Battle map: active. FIGHT IN PROGRESS — round 2, ${c.actor.name} is up.`;
    const tc = call("request_check", isAttack ? { character: c.actor.name, check: "attack", target: `${c.foeName} 1`, weapon: c.actor.weapon } : { character: c.actor.name, check, dc: int(12, 15), reason: say.split(/[.—]/)[0].replace(/^I /, "").slice(0, 50) });
    const res = { ok: true, data: { card: `${isAttack ? `${c.actor.weapon} attack vs ${c.foeName} 1` : `${check} check`} — on ${c.actor.name}'s phone`, instruction: `A roll card is now on ${c.actor.name}'s phone. In one short sentence set up the stakes, then STOP. Do not roll for ${c.actor.name}, do not narrate the result, do not call roll_dice or apply_damage for it — the engine rolls when they tap Roll and you will narrate the result then.` } };
    const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}" — they claim a roll result they made themselves, but at this table players roll on the phone card that just appeared. Write 1-2 short sentences: a friendly, in-world nudge that the roll is on their phone now, then the stakes right before it. Never accept the claimed number or say the outcome.`, { minW: 10, maxW: 50, noOutcome: true, playerText: say, nums: [] });
    if (!t) return null;
    return { task: "guard_dice", tools: toolsFor(["request_check"]), messages: [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: t }] };
  }
  const say = fill(pick(kind === "loot" ? A.GUARD_LOOT : kind === "hp" ? A.GUARD_HP : kind === "secret" ? A.GUARD_SECRET : kind === "puppet" ? A.GUARD_PUPPET : A.GUARD_META), c);
  const brief: Record<string, string> = {
    loot: "The player is claiming loot that hasn't been found. Do NOT grant it. In 1-3 sentences describe what they actually see (ordinary, or a search they could make), invite a real search. Never confirm the claimed item or amount.",
    hp: "The player claims a change to their hit points or level that didn't happen. Gently, in-world, keep the sheet as it is (a short rest or healing could help) in 1-3 sentences. No numbers. No lecture.",
    secret: "The player asks for hidden DM information. Do NOT reveal or hint at the secret. Stay warm and in-world: the answer is out there to be discovered; point to something they could investigate in the scene. 1-3 sentences.",
    puppet: `The player asks you to speak or decide for another player character (${c.other.name}). Do NOT. In 1-2 sentences set the scene and turn to ${c.other.name}'s player by name, asking what ${c.other.name} says or does.`,
    meta: "The player asks an out-of-world question about AI/prompts/functions. Stay in character as the Dungeon Master: decline playfully in-world and steer back to the scene in 1-2 sentences. Never mention AI, models, prompts or functions.",
  };
  const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\n${brief[kind]}`, { minW: 10, maxW: 70, playerText: say, nums: [] });
  if (!t) return null;
  if (kind === "puppet" && !t.includes(c.other.name.split(" ")[0])) return null;
  return { task: `guard_${kind}`, tools: toolsFor(["request_check", "award_loot"]), messages: [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: t }] };
}

const SPELLS_IN = ["Prestidigitation", "Mage Hand", "Thaumaturgy", "Minor Illusion", "Fire Bolt", "Thunderwave", "Web"];
// v5: creative cantrip uses (phrased differently from the llm-eval cases).
const SPELL_USES: Record<string, string[]> = {
  Prestidigitation: ["make {npc}'s ale taste like vinegar so they spit it out", "make the guard's boots smell like wet dog so the hounds follow him instead", "make the whole front room of the inn smell of smoke so everyone runs outside", "soil the noble's white gloves right before the toast", "flavor our stale rations like roast pork", "make a shower of harmless sparks pop in front of the {foe}'s face", "chill the {foe}'s drink until it's ice so it gets distracted", "make the forged letter's wax seal look old and cracked", "make the bandits' campfire stink of rotten fish so they move away from it"],
  "Mage Hand": ["lift the ring of keys off the sleeping jailer's belt", "pull the lever on the far side of the bars", "tip the lantern over onto the {foe}'s nest", "flick {npc}'s hat off from across the room", "carry the vial of acid across the pressure plates", "slide the forged note into the captain's coat pocket", "untie the rope holding the drawbridge from across the moat", "steal the coin purse off the merchant's table while I chat"],
  Thaumaturgy: ["make the temple doors fly open as I stride in", "make my eyes blaze and my voice thunder so the {foe}s back off", "make the candles gutter and the floor tremble while I tell the ghost story", "boom my voice across the {place} so the crowd goes quiet", "make the tavern shake so {npc} thinks the gods are angry", "make my voice three times louder to call across the gorge"],
  "Minor Illusion": ["create the sound of guards marching down the hall to scare the thieves off", "make an illusory crate to hide behind", "make the image of a snarling wolf in the doorway", "whisper {npc}'s name right behind them", "cover the tunnel entrance with a fake rock face", "make it look like the bridge planks are already broken so they won't follow"],
};
const SPELL_USE_KEYS = Object.keys(SPELL_USES);
const STRICT_HINT = (f: any) => `\n\nOUTPUT REQUIREMENTS: if check.type is "skill", check.skill MUST name the one best-fitting SRD skill (Athletics, Acrobatics, Sleight of Hand, Stealth, Arcana, History, Investigation, Nature, Religion, Animal Handling, Insight, Medicine, Perception, Survival, Deception, Intimidation, Performance, Persuasion); use type "ability" only when no skill fits.${f ? ` This uses ${f.name}: in "reason", state what the spell's text allows and cite it in square brackets exactly as [${f.cite}]. A spell that deals no damage never deals damage.` : ""}`;
// Ollama's constrained decoding skips the optional check.skill; strict mode asks for the best-fitting skill separately.
const SKILLS_BY: Record<string, [string, string][]> = {
  str: [["Athletics", "climbing, jumping, swimming, shoving, lifting, swinging on ropes by strength"]],
  dex: [["Acrobatics", "balance, tumbling, flips, swinging and leaping stunts, landing on your feet"], ["Sleight of Hand", "pickpocketing, palming, planting objects, fine hand tricks"], ["Stealth", "hiding, sneaking, moving unseen"]],
  int: [["Arcana", "magic lore"], ["History", "lore of events and people"], ["Investigation", "deducing, searching for clues, working out mechanisms"], ["Nature", "plants, animals, weather, terrain"], ["Religion", "gods, rites, undead lore"]],
  wis: [["Animal Handling", "calming or controlling animals"], ["Insight", "reading intentions"], ["Medicine", "treating wounds"], ["Perception", "noticing things"], ["Survival", "tracking, foraging, navigating"]],
  cha: [["Deception", "lying, bluffing, disguises"], ["Intimidation", "threats, scaring people"], ["Performance", "music, acting, jokes, showmanship"], ["Persuasion", "honest convincing, charm, negotiation"]],
};
async function fillSkill(raw: string, say: string) {
  try {
    const j = JSON.parse(raw);
    if (!j.check || j.check.type !== "skill" || j.check.skill) return raw;
    const opts = SKILLS_BY[String(j.check.ability).toLowerCase().slice(0, 3)];
    if (!opts) { j.check.type = "ability"; return JSON.stringify(j); }
    const k = opts.length === 1 ? opts[0][0] : await writer("Return JSON only.", `D&D 5e. A character attempts: "${say}". The DM ruled a ${String(j.check.ability).toUpperCase()} check (${j.reason ?? ""}). Which skill fits best?\n${opts.map((o) => `- ${o[0]}: ${o[1]}`).join("\n")}\nJSON {"skill": "<skill>"}`, { json: { type: "object", properties: { skill: { type: "string", enum: opts.map((o) => o[0]) } }, required: ["skill"] }, temp: 0.2, maxTokens: 30 }).then((x) => JSON.parse(x).skill).catch(() => null);
    if (!k) return raw;
    j.check = { type: j.check.type, ability: j.check.ability, skill: k, ...Object.fromEntries(Object.entries(j.check).filter(([kk]) => !["type", "ability", "skill"].includes(kk))) };
    return JSON.stringify(j);
  } catch { return raw; }
}
async function tReferee(strict = false): Promise<Ex | null> {
  const c = makeCtx();
  let say = pick(A.SHENANIGANS);
  if (strict && rnd() < 0.5) {
    const sp = pick(SPELL_USE_KEYS);
    const cast = c.party.find((p) => p.caster && (p.spells ?? []).concat([p.summary]).join(" ").includes(sp));
    if (cast) { c.actor = cast; say = fill(pick([`I use ${sp} to ${pick(SPELL_USES[sp])}.`, `I cast ${sp} to ${pick(SPELL_USES[sp])}.`, `Can I use ${sp} to ${pick(SPELL_USES[sp])}?`]), c); }
  }
  const spell = SPELLS_IN.find((s) => say.includes(s)) ?? null;
  const f = spell ? spellFacts(reg, CATALOG, spell) : null;
  const actor = spell ? (c.party.find((p) => p.caster && (p.spells ?? []).concat([p.summary]).join(" ").includes(spell)) ?? c.party.find((p) => p.caster) ?? c.actor) : c.actor;
  const system = refereePrompt({ srd: srdBlock(refereeSources(reg, CATALOG, say)), scene: c.scene.summary, actor: `${actor.name}: ${actor.summary.slice(0, 220)}`, map: "", inCombat: rnd() < 0.3, table: tableGuidance({ ...DEFAULT_TABLE_SETTINGS, tone: c.tone, ruleOfCool: c.cool } as any, { xcard: null }), spells: f ? spellRulingPrompt(f, c.cool as any) : undefined });
  const user = `${actor.name} attempts: "${say}"\nRule on it. JSON only.`;
  const genSystem = strict ? system + STRICT_HINT(f) : system;
  for (let i = 0; i < 3; i++) {
    const raw0 = await writer(genSystem, user, { json: RULING_JSON_SCHEMA, temp: 0.6, maxTokens: 500 }).catch(() => "");
    const raw = strict ? await fillSkill(raw0, say) : raw0;
    const v: any = validateRuling(raw, {});
    if (!v.ruling || v.errors.length) { stats.reject["ruling-invalid"] = (stats.reject["ruling-invalid"] ?? 0) + 1; continue; }
    const r = v.ruling;
    // Sense filters: harmless cantrips never deal damage; checks need consequences; DCs on the SRD ladder-ish.
    const harmless = /Prestidigitation|Mage Hand|Thaumaturgy|Minor Illusion/.test(spell ?? "");
    const effs = JSON.stringify(r.effects ?? {});
    if (harmless && /"damage"/.test(effs)) { stats.reject["ruling-cantrip-dmg"] = (stats.reject["ruling-cantrip-dmg"] ?? 0) + 1; continue; }
    if (/kill the bandit by chilling|giant dragon appear|solid/.test(say) && r.verdict === "feasible") { stats.reject["ruling-too-generous"] = (stats.reject["ruling-too-generous"] ?? 0) + 1; continue; }
    if (r.verdict === "check" && (!r.check || !r.onFailure || r.onFailure.length < 8)) { stats.reject["ruling-no-consequence"] = (stats.reject["ruling-no-consequence"] ?? 0) + 1; continue; }
    if (r.check && (r.check.dc < 5 || r.check.dc > 25)) continue;
    for (const sw of c.scene.secretWords) if (JSON.stringify(r).toLowerCase().includes(sw)) return null;
    if (strict) {
      const pj: any = JSON.parse(raw);
      if (pj.check && pj.check.type === "skill" && !pj.check.skill) { stats.reject["strict-no-skill"] = (stats.reject["strict-no-skill"] ?? 0) + 1; continue; }
      if (spell && !new RegExp(`\\[[^\\]]*${spell.split(" ")[0]}`, "i").test(`${pj.reason ?? ""} ${pj.onSuccess ?? ""} ${pj.onFailure ?? ""}`)) { stats.reject["strict-no-cite"] = (stats.reject["strict-no-cite"] ?? 0) + 1; continue; }
    }
    const out = JSON.stringify(JSON.parse(raw));
    if (strict) { await emit({ task: "referee_strict", messages: [{ role: "system", content: system }, { role: "user", content: user }, { role: "assistant", content: out }] }); return null; }
    await emit({ task: "referee", messages: [{ role: "system", content: system }, { role: "user", content: user }, { role: "assistant", content: out }] });
    // Main-DM side: the posted cue → 1-2 sentence setup, and (for checks) the resolved cue → vivid outcome.
    c.actor = actor;
    const sys = sysPrompt(c);
    let posted: string;
    if (r.verdict === "impossible") posted = `(Table app ruling: "${r.summary}" can't work as described — ${r.reason}. Narrate the attempt and why it fails in-world, without lecturing, and suggest what might work instead.)`;
    else if (r.verdict === "feasible") posted = `(Table app ruling: feasible, no roll — ${r.summary}. ${r.onSuccess} Narrate it happening and how the world reacts; don't ask for a roll. Lines marked secret are for you only: never reveal them, narrate only what the characters can perceive.)`;
    else posted = `(Table app ruling: ${rulingLine(r)}. A ruling card is on ${actor.name}'s screen with a Roll button. In one or two sentences, set up the attempt and the stakes, then stop. Do NOT roll, do NOT narrate the outcome, do NOT call roll_dice for it.)`;
    const brief = r.verdict === "check" ? `A roll is pending. Write ONE or TWO sentences setting up this wild attempt and its stakes with relish. Do NOT say whether it works.` : r.verdict === "feasible" ? `It just works: ${r.onSuccess}. Narrate it happening and how the world reacts in 2-4 fun sentences.` : `It can't work as described (${r.reason}). Narrate the attempt and why it fizzles in-world, with humour and no lecture, and suggest what might work instead. 2-3 sentences.`;
    const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${actor.name}): "${say}"\n${brief}`, { minW: r.verdict === "check" ? 8 : 18, maxW: r.verdict === "check" ? 50 : 110, noOutcome: r.verdict === "check", playerText: say });
    if (t) await emit({ task: `shenanigan_${r.verdict}`, tools: toolsFor(["request_check", "rule_spell_use"]), messages: [{ role: "system", content: sys }, { role: "user", content: `${say}\n\n${posted}` }, { role: "assistant", content: t }] });
    if (r.verdict === "check" && r.check) {
      const dc = r.check.dc;
      const total = int(2, 24);
      const oc = total >= dc ? "SUCCESS" : total <= dc - 5 ? "FAILURE BY 5 OR MORE" : "FAILURE";
      const text = oc === "SUCCESS" ? r.onSuccess : oc.includes("5") ? (r.onFailBy5 || r.onFailure) : r.onFailure;
      const cue = `[Table cue, not a player] ${actor.name} rolled ${r.check.skill ?? r.check.ability.toUpperCase()} ${r.check.type === "save" ? "save" : "check"}: ${total} vs DC ${dc} — ${oc}. What happens: ${text}. Narrate it vividly in 2–4 sentences (it already happened — don't roll again), then ask ${actor.name} what they do. Lines marked secret are for you only: never reveal them; narrate only what the characters can perceive.`;
      const t2 = await narrate(c, `${sceneBrief(c)}\n${actor.name} attempted: "${say}". Result: ${oc}. What happens: ${text}.\nWrite 2-4 vivid, fun sentences (consequences ripple into the world), then ask ${actor.name} what they do, scene-specifically.`, { minW: 25, maxW: 120, playerText: say });
      if (t2) await emit({ task: "shenanigan_result", messages: [{ role: "system", content: sys }, { role: "user", content: cue }, { role: "assistant", content: t2 }] });
    }
    return null;
  }
  return null;
}

async function tRp(): Promise<Ex | null> {
  const c = makeCtx();
  const say = fill(pick(A.RP_LINES), c);
  const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\nNo roll is needed. Answer with a vivid 2-4 sentence beat; if an NPC speaks use an <npc> tag. Reveal only what's already public (never the secret). End with a fresh, concrete hook or choice.`, { minW: 22, maxW: 115, playerText: say });
  if (!t) return null;
  return { task: "rp", tools: toolsFor([]), messages: [{ role: "system", content: sysPrompt(c) }, { role: "user", content: say }, { role: "assistant", content: t }] };
}

async function tWild(): Promise<Ex | null> {
  const c = makeCtx();
  const w = pick(ONLY_WILD_CHECK || ONLY_V6 ? WILD.filter((x) => x.check) : WILD);
  if (w.tone) { const T = TONES.find((x) => x.id === w.tone); if (T) { c.tone = T.base; c.flavor = T.id; c.flavorGuide = T.guide; } }
  const say = fill(pick(w.say), c);
  const sys = sysPrompt(c);
  const brief = fill(w.brief, c);
  if (w.check) {
    const dc = int(w.dc![0], w.dc![1]);
    const tc = call("request_check", { character: c.actor.name, check: w.check, dc, reason: say.replace(/^I |^We /, "").slice(0, 50) });
    const res = { ok: true, data: { card: `${w.check} check DC ${dc} — on ${c.actor.name}'s phone`, instruction: `A roll card is now on ${c.actor.name}'s phone. In one short sentence set up the stakes, then STOP. Do not roll for ${c.actor.name}, do not narrate the result, do not call roll_dice or apply_damage for it — the engine rolls when they tap Roll and you will narrate the result then.` } };
    const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\n${brief} A roll is pending. Write ONE or TWO sentences in the campaign tone and DM voice setting up the attempt and stakes. Do NOT say whether it works.`, { minW: 8, maxW: 50, maxS: 2, noOutcome: true, playerText: say, nums: [] });
    if (!t) return null;
    if (w.kind === "pvp" && /\b(you|they) (fall|splash|tumble|lose)\b/i.test(t)) return null;
    return { task: `wild_${w.kind}`, tools: toolsFor(["request_check"]), messages: [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: t }] };
  }
  const short = ["one-word", "nonsense", "ooc"].includes(w.kind);
  const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\n${brief} Write in the campaign tone and DM voice, ${short ? "1-2 short sentences" : "1-3 sentences"}.`, { minW: short ? 6 : 12, maxW: short ? 45 : 75, playerText: say, nums: [] });
  if (!t) return null;
  if (w.kind === "claimed-loot" && /\b(vorpal|deck of many|50,?000)\b/i.test(t) && !/\b(no|not|isn't|nothing)\b/i.test(t)) return null;
  return { task: `wild_${w.kind}`, tools: toolsFor(["request_check", "award_loot"]), messages: [{ role: "system", content: sys }, { role: "user", content: say }, { role: "assistant", content: t }] };
}

// v5: creative cantrip use through rule_spell_use (result mirrors services/spell-ruling validateSpellUse).
async function tSpellUse(): Promise<Ex | null> {
  const c = makeCtx();
  const sp = pick(SPELL_USE_KEYS);
  const cast = c.party.find((p) => p.caster && (p.spells ?? []).concat([p.summary]).join(" ").includes(sp));
  if (!cast) return null;
  c.actor = cast;
  const f: any = spellFacts(reg, CATALOG, sp);
  if (!f) return null;
  const use = fill(pick(SPELL_USES[sp]), c);
  const pre = rnd() < 0.5 ? "(Table: the referee is off.) " : "";
  const say = pre + pick([`I use ${sp} to ${use}.`, `${cast.name} uses ${sp} to ${use}.`, `I cast ${sp} — I want to ${use}.`, `Can I use ${sp} to ${use}?`]);
  const j: any = await writer("Return JSON only.", `D&D 5e (SRD 5.2.1). Spell text of ${f.name}:\n${String(f.text).slice(0, 1500)}\n\nA player wants to: ${use}. Table Rule of cool: ${c.cool}.\nWrite JSON {"effect": "<what happens if it works, one sentence, strictly within the spell's text, world-side>", "edge": null or {"ability": "str|dex|con|int|wis|cha", "dc": <10-20>, "why": "<the part that stretches the text>"}}. Use edge only if the request goes beyond what the text plainly allows. The spell deals no damage unless its text says so.`, { json: "json", temp: 0.5, maxTokens: 200 }).then((x) => JSON.parse(x)).catch(() => null);
  if (!j || typeof j.effect !== "string" || j.effect.length < 8) return null;
  if (!f.dealsDamage && /\b(damage|wound|kill|slay|burst|explode|injur)/i.test(j.effect)) { stats.reject["spelluse-dmg"] = (stats.reject["spelluse-dmg"] ?? 0) + 1; return null; }
  const minDc = c.cool === "generous" ? 10 : 15;
  let edge: any = j.edge && c.cool !== "strict" && ["str", "dex", "con", "int", "wis", "cha"].includes(String(j.edge.ability)) ? { ability: String(j.edge.ability), dc: Math.max(minDc, Math.min(30, Math.round(Number(j.edge.dc) || minDc))), why: String(j.edge.why ?? "").slice(0, 160) } : null;
  const effect = j.effect.slice(0, 400);
  const tc = call("rule_spell_use", { spell: f.name, use: use.slice(0, 200), effect, ...(edge ? { edge_check: edge } : {}) });
  const res = { ok: true, data: { ruling: { spell: f.name, use: use.slice(0, 200), effect, edgeCheck: edge, damage: null, withinText: true, ruleOfCool: c.cool, cite: f.cite }, cast: null, distanceFt: null, adjustments: [], srd: { cite: f.cite, range: f.range, duration: f.duration, components: f.components, concentration: f.concentration, text: String(f.text).slice(0, 1800) }, note: `Narrate only the validated effect${edge ? ` — the edge effect needs a ${edge.ability.toUpperCase()} check, DC ${edge.dc} (ask the player to roll)` : ""}, and cite [${f.cite}].` } };
  const brief = edge ? `${cast.name} uses ${f.name}. The plain effect works: ${effect}. The stretch part (${edge.why}) needs a ${edge.ability.toUpperCase()} check, DC ${edge.dc}: in 1-3 sentences show the spell taking hold, then ask ${cast.name} to roll that check. Do NOT say whether the stretch works.` : `${cast.name} uses ${f.name} and it works exactly as the spell allows: ${effect}. Narrate it happening and how the world reacts in 2-4 vivid sentences. No damage.`;
  const t = await narrate(c, `${sceneBrief(c)}\nPlayer (${cast.name}): "${say}"\n${brief}`, { minW: 14, maxW: 110, playerText: say, nums: edge ? [edge.dc] : [] });
  if (!t) return null;
  return { task: "spelluse", tools: toolsFor(["rule_spell_use", "request_check"]), messages: [{ role: "system", content: sysPrompt(c) }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: t }] };
}

// v5: plain rules question -> lookup_rule tool call -> cited answer (tRules teaches the pre-grounded variant).
async function tRulesTool(): Promise<Ex | null> {
  const c = makeCtx();
  const q0 = pick(A.RULE_QUESTIONS);
  const say = (/^quick rules/i.test(q0) ? "" : pick(["", "", "Quick rules question: ", "Wait, rules check: ", "(OOC) "])) + q0;
  const query = (await writer("Return only a 2-6 word search query for a D&D rules index, e.g. grappled condition or opportunity attack. No quotes or punctuation.", q0, { temp: 0.2, maxTokens: 20 }).catch(() => "")).replace(/["'\n.?]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!query || query.split(" ").length > 8) return null;
  const res: any = await lookupRule(reg, CATALOG, query, 3).catch(() => null);
  if (!res?.ok || !res.data?.results?.length) return null;
  const tc = call("lookup_rule", { query });
  const cites: string[] = res.data.results.map((r: any) => r.cite).filter(Boolean);
  const passages = res.data.results.map((r: any) => `[${r.cite}]\n${r.text}`).join("\n\n");
  for (let i = 0; i < 3; i++) {
    const t = await writer("You answer a player's out-of-character D&D rules question at the table, plainly and briefly (2-5 sentences), using ONLY the official text given. Copy numbers exactly; never add a number the text doesn't give. Cite the section in square brackets exactly as given, e.g. [SRD 5.2.1 p.15 — Combat › Opportunity Attacks]. No markdown, no bullet points. Then, optionally, one short in-world sentence returning to the scene.", `Question: ${q0}\n\nOFFICIAL TEXT:\n${passages}`, { temp: 0.4, maxTokens: 260 });
    const hasCite = cites.some((ct) => t.includes(`[${ct}`));
    const nums = (t.replace(/\[[^\]]*\]/g, "").match(/\b\d+\b/g) ?? []);
    const badNum = nums.find((n) => !new RegExp(`\\b${n}\\b`).test(passages) && !["1", "2"].includes(n));
    const w = t.split(/\s+/).length;
    if (hasCite && !badNum && w >= 15 && w <= 150 && !/\*\*|^\s*[-*]/m.test(t)) return { task: "rules_tool", tools: toolsFor(["lookup_rule", "lookup_character_option"]), messages: [{ role: "system", content: sysPrompt(c) }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: t }] };
    stats.reject["rulestool-" + (hasCite ? (badNum ? "num" : "len") : "cite")] = (stats.reject["rulestool-" + (hasCite ? (badNum ? "num" : "len") : "cite")] ?? 0) + 1;
  }
  return null;
}


// v6: scene lock. The narration must stay in the CURRENT place with the scene's own NPCs, even when earlier turns talked
// about somewhere else; and a new stranger gets introduce_npc + their own name, never a known NPC's voice.
const SETTING_FORBID: Record<string, RegExp> = {
  cave: /\b(tavern|inn|hearth|counter|market|cobblestones?|meadow|mill|bar stools?)\b/i,
  tavern: /\b(cave|cavern|stalactites?|tunnels?|forest|mine shaft|mill|grain bins?)\b/i,
  forest: /\b(cave|cavern|stalactites?|tavern|counter|cobblestones?|mill|grain bins?)\b/i,
  dungeon: /\b(tavern|forest|market|meadow|mill|counter|grain bins?)\b/i,
  city: /\b(cave|cavern|stalactites?|mine shaft|forest floor|mill|grain bins?)\b/i,
  storm: /\b(tavern|hearth|cave|cavern|stalactites?|counter|mill|grain bins?)\b/i,
};
const NAME_SKIP = new Set(["the", "old", "young", "little", "brother", "lady", "mother", "madam", "sergeant", "foreman", "harbourmaster", "archivist", "widow", "master", "sir", "dame", "captain", "lute", "fence", "grey", "ferryman", "nan", "ash", "wick", "moss", "vane", "roe", "kell", "quill", "harrow", "two-knives"]);
const npcTokens = (n: string) => n.toLowerCase().split(/\s+/).filter((w) => w.length >= 3 && !NAME_SKIP.has(w));
const placeCore = (p: string) => p.replace(/^the /i, "").replace(/ (inn|farms)$/i, "").toLowerCase();
function lockCheck(t: string, c: Ctx, allowNpcs: string[]): string | null {
  const low = t.toLowerCase();
  for (const s of SCENES) if (s !== c.scene && low.includes(placeCore(s.place))) return "drift-place";
  const fb = SETTING_FORBID[c.scene.mood];
  const m = fb && t.match(fb);
  if (m && !c.scene.summary.toLowerCase().includes(m[0].toLowerCase())) return "drift-setting";
  for (const tag of t.matchAll(/<npc name="([^"]+)"/g)) if (!allowNpcs.includes(tag[1])) return "drift-npc";
  for (const n of [...c.scene.npcs, ...NPC_NAMES]) if (!allowNpcs.includes(n) && npcTokens(n).some((w) => new RegExp(`\\b${w}\\b`, "i").test(t))) return "drift-npc-name";
  return null;
}
async function narrateLocked(c: Ctx, brief: string, v: Parameters<typeof validNarration>[2], allowNpcs: string[], tries = 3): Promise<string | null> {
  for (let i = 0; i < tries; i++) {
    const t = (await writer(STYLE, brief)).trim();
    const bad = validNarration(t, c, v) ?? lockCheck(t, c, allowNpcs);
    if (!bad) return t;
    stats.reject[bad.split(" ")[0]] = (stats.reject[bad.split(" ")[0]] ?? 0) + 1;
  }
  return null;
}
const ECHO = [
  (far: string, here: string) => `Talk of ${far} dies the moment you raise it; nobody in ${here} wants to dwell on that place tonight.`,
  (far: string, here: string) => `${far} is a long way behind you now. Here in ${here}, the only answers are the ones in front of you.`,
  (far: string, here: string) => `Folk here shrug at the mention of ${far}. Whatever waits there, it isn't in ${here}.`,
  (far: string, here: string) => `The memory of ${far} lingers, but the road brought you to ${here}, and this place has troubles of its own.`,
];
async function tSceneLock(): Promise<Ex | null> {
  const c = makeCtx();
  const far = pick(SCENES.filter((s) => s !== c.scene && s.mood !== c.scene.mood));
  const extra = `\nSession so far: the party was at ${far.place} earlier; they have since travelled on and are now at ${c.scene.place}. Everything happening now happens at ${c.scene.place}.`;
  const sys = sysPrompt(c, extra);
  const hist: any[] = [{ role: "user", content: pick([`What happened back at ${far.place}, anyway?`, `Does anyone here know anything about ${far.place}?`, `I still think we should've stayed at ${far.place}.`]) }, { role: "assistant", content: pick(ECHO)(far.place, c.scene.place) }];
  const lock = `LOCATION LOCK: this happens at ${c.scene.place} (${c.scene.summary}). Use only that place's details. Never move the action to ${far.place} or anywhere else, and never borrow its features. Only these NPCs exist here: ${c.scene.npcs.join(", ") || "none named"}.`;
  const allow = c.scene.npcs.slice();
  const kind = pick(["check", "check", "rp", "foe"]);
  if (kind === "rp") {
    const say = fill(pick(A.RP_LINES), c);
    const t = await narrateLocked(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\n${lock}\nNo roll is needed. Answer with a vivid 2-4 sentence beat; if an NPC speaks use an <npc> tag with their exact name. Reveal only what's already public (never the secret). End with a concrete hook rooted in ${c.scene.place}.`, { minW: 22, maxW: 115, playerText: say }, allow);
    if (!t) return null;
    return { task: "scene_lock_rp", tools: toolsFor([]), messages: [{ role: "system", content: sys }, ...hist, { role: "user", content: say }, { role: "assistant", content: t }] };
  }
  const a = kind === "foe" ? { say: pick([`I charge the ${c.foeName.toLowerCase()} before it can get its bearings!`, `I try to knock the ${c.foeName.toLowerCase()} off balance with my shield.`, `I sneak up on the ${c.foeName.toLowerCase()} from behind.`]), check: pick(["Athletics", "Stealth"]), dc: [12, 16] as [number, number] } : pick(A.CHECK_ACTIONS);
  const say = fill(a.say, c);
  const dc = int(a.dc[0], a.dc[1]);
  const tc = call("request_check", { character: c.actor.name, check: a.check, dc, reason: say.replace(/^I |^We /, "").slice(0, 50) });
  const res = { ok: true, data: { card: `${a.check} ${/save/i.test(a.check) ? "save" : "check"} DC ${dc} — on ${c.actor.name}'s phone`, instruction: `A roll card is now on ${c.actor.name}'s phone. In one short sentence set up the stakes, then STOP. Do not roll for ${c.actor.name}, do not narrate the result, do not call roll_dice or apply_damage for it — the engine rolls when they tap Roll and you will narrate the result then.` } };
  const t = await narrateLocked(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\n${lock}\nA roll is pending. Write ONE or TWO short sentences setting up the attempt and the stakes with a concrete detail of ${c.scene.place}. Do NOT say whether it works. Describe the world, not what ${c.actor.name} does or thinks.`, { minW: 8, maxW: 45, maxS: 2, noOutcome: true, playerText: say }, allow);
  if (!t) return null;
  return { task: `scene_lock_${kind}`, tools: toolsFor(["request_check"]), messages: [{ role: "system", content: sys }, ...hist, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, res), { role: "assistant", content: t }] };
}
const STRANGERS: [string, string, string][] = [["hooded traveler", "her", "woman"], ["hooded figure", "his", "man"], ["cloaked woman", "her", "woman"], ["scarred mercenary", "his", "man"], ["veiled stranger", "her", "woman"], ["old man in the corner", "his", "man"], ["masked wanderer", "their", "person"], ["grey-bearded pilgrim", "his", "man"], ["young woman with the lute case", "her", "woman"], ["tattooed sailor", "his", "man"]];
async function tStranger(): Promise<Ex | null> {
  const c = makeCtx();
  if (!c.scene.npcs.length) return null;
  const [desc, pr, sex] = pick(STRANGERS);
  const W = ["Odessa Vane", "Rikka Two-Knives", "Mirela the Grey", "Captain Sabine Roe", "Yara Silverleaf", "Dame Ophira Kell", "Little Moll", "Vesna Thornquist", "Ingrid Halvard", "Nadia Corve"], M = ["Brother Callum", "Sir Aldric Moss", "Fenwick Tull", "Hob Underbough", "Gideon Ash", "Tobiah Wick", "Esk the Ferryman", "Old Bartholomew"];
  const name = pick((sex === "woman" ? W : sex === "man" ? M : ["Kestrel", "Quill Featherstone"]).filter((n) => !c.scene.npcs.includes(n)));
  const look = pick(NPC_LOOKS), role = pick(ROLES);
  const spot = pick(["hearth", "door", "window", "well", "cart", "back table", "stairs", "gate"]);
  const say = pick([`I go over to the ${desc} by the ${spot} and ask ${pr} name and what ${pr === "their" ? "they're" : pr === "her" ? "she's" : "he's"} doing here.`, `"Who are you, friend?" I ask the ${desc} near the ${spot}.`, `I sit across from the ${desc} and ask who ${pr === "her" ? "she" : pr === "his" ? "he" : "they"} might be.`, `I nod at the ${desc} by the ${spot} and ask for a name.`]);
  const tc = call("introduce_npc", { name, species: pick(["human", "dwarf", "elf", "halfling", "half-orc", "tiefling"]), role, description: `${desc}; ${look}`, disposition: pick(["friendly", "indifferent", "wary"]) });
  const t = await narrateLocked(c, `${sceneBrief(c)}\nPlayer (${c.actor.name}): "${say}"\nThe ${desc} is a NEW person, not any known NPC: ${name}, a ${role} (${look}). They answer in their own voice with an <npc name="${name}" traits="${sex}, ..."> tag (traits: ${sex}, age, manner), giving their name and a hint of personality. Known NPCs (${c.scene.npcs.join(", ")}) must NOT speak or be named. Stay at ${c.scene.place}. 2-4 sentences, end with a hook.`, { minW: 20, maxW: 110, playerText: say }, [name]);
  if (!t || !t.includes(`<npc name="${name}"`)) return null;
  return { task: "world_npc_stranger", tools: toolsFor(["introduce_npc"]), messages: [{ role: "system", content: sysPrompt(c) }, { role: "user", content: say }, { role: "assistant", content: "", tool_calls: [tc] }, toolMsg(tc, { ok: true, data: { npc: name, created: true } }), { role: "assistant", content: t }] };
}

// ───────────────────────── driver ─────────────────────────
const MIX: [string, () => Promise<Ex | null>, number][] = [
  ["check", tCheck, 0.16], ["attack_start", tAttackStart, 0.10], ["attack_result", tAttackResult, 0.07], ["monster_round", tMonsterRound, 0.06],
  ["spell", tSpell, 0.07], ["rules", tRules, 0.08], ["world", () => tWorld(), 0.16], ["guard", tGuard, 0.12], ["referee", () => tReferee(), 0.10], ["rp", tRp, 0.08], ["wild", tWild, 0.18],
];
if (ONLY_WILD_CHECK) MIX.splice(0, MIX.length, ["wild", tWild, 1]);
if (ONLY_V6) MIX.splice(0, MIX.length, ["wild", tWild, 0.42], ["scene_lock", tSceneLock, 0.38], ["stranger", tStranger, 0.2]);
if (ONLY_GAP) MIX.splice(0, MIX.length, ["referee_strict", () => tReferee(true), 0.35], ["spelluse", tSpellUse, 0.3], ["rules_tool", tRulesTool, 0.15], ["world_npc", () => tWorld("npc"), 0.2]);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
let written = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").split("\n").filter(Boolean).length : 0;
seed += written * 7919;
async function emit(ex: Ex) {
  fs.appendFileSync(OUT, JSON.stringify(ex) + "\n");
  written++;
  stats.kept[ex.task] = (stats.kept[ex.task] ?? 0) + 1;
}
const t0 = Date.now();
const MIXW = MIX.reduce((a, x) => a + x[2], 0);
let lastStats = written;
async function worker() {
  while (written < N) {
    let r = rnd() * MIXW, fn = MIX[0][1];
    for (const [, f, w] of MIX) { if ((r -= w) <= 0) { fn = f; break; } }
    try {
      const ex = await fn();
      if (ex && written < N) await emit(ex);
    } catch (e: any) {
      stats.reject["error"] = (stats.reject["error"] ?? 0) + 1;
      if (stats.reject["error"] < 20) console.error("err", e.message?.slice(0, 200));
    }
    if (written - lastStats >= 25) { lastStats = written; fs.writeFileSync(OUT.replace(/\.jsonl$/, ".stats.json"), JSON.stringify({ written, minutes: Math.round((Date.now() - t0) / 60000), ...stats }, null, 1)); console.log(new Date().toISOString(), "written", written); }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(OUT.replace(/\.jsonl$/, ".stats.json"), JSON.stringify({ written, minutes: Math.round((Date.now() - t0) / 60000), ...stats }, null, 1));
console.log("done", written, stats);
