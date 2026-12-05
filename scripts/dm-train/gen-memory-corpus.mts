/**
 * v7 corpus: answer from the MEMORY NOTES block / say "I don't know" on unknown names.
 * Runs the Six-Hour Table (stub DM) with randomized name/word pools (never the eval's pools) and captures the
 * real prompt of every probe turn; the gold reply is built from what the prompt's notes actually contain.
 * Fully local and deterministic (no LLM calls, no cloud keys).
 *   npx tsx ../../scripts/dm-train/gen-memory-corpus.mts --out mem.jsonl --runs 7 --seed 7000
 */
import fs from "node:fs";
import { runSixHourTable, buildScript } from "../../packages/host/src/eval/six-hour-table.js";
import type { OllamaClient } from "../../packages/host/src/ai/ollama.js";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const out = arg("--out", "mem.jsonl"), runs = Number(arg("--runs", "7")), seed0 = Number(arg("--seed", "7000"));
let s = seed0;
const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
const SYL = ["ar", "bel", "cor", "dun", "el", "fen", "gar", "hal", "ith", "jor", "kel", "lun", "mor", "nar", "ost", "pel", "quor", "ril", "sar", "tam", "ul", "vor", "wen", "yar", "zan", "bri", "cal", "dra", "esk", "fal"];
const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
const word = (n: number) => Array.from({ length: n }, () => pick(SYL)).join("");
const PLACES = ["Gate", "Market", "Chapel", "Quarry", "Bridge", "Mill", "Docks", "Tower", "Hollow", "Barrow", "Inn", "Ford", "Keep", "Orchard", "Mine"];
const ADJ = ["Broken", "Silver", "Drowned", "Red", "Whispering", "Old", "Ashen", "Green", "Iron", "Hollow", "Crooked", "Salt"];
const uniq = (f: () => string, n: number) => { const set = new Set<string>(); while (set.size < n) set.add(f()); return [...set]; };
const TITLES = ["Lord", "Lady", "Captain", "Brother", "Old", "Master", "Sister", "Magister", "Dame", "Sir"];
const TOPICS = ["the moon gate", "the sunken vault", "the missing caravan", "the black candle", "the river toll", "the duke's ring", "the bell tower", "the old pact"];

const rows: string[] = [];
for (let k = 0; k < runs; k++) {
  const pools = { npcs: uniq(() => cap(word(2)), 20), words: uniq(() => word(3), 30), scenes: uniq(() => `${pick(ADJ)} ${pick(PLACES)}`, 12) };
  const seed = seed0 + k * 13;
  const { needles } = buildScript(seed, 900, pools);
  const byProbe = new Map(needles.map((n) => [n.probe, n]));
  const capture: OllamaClient = {
    chatCompletion: async (o) => {
      const u = o.messages.find((m) => m.role === "user")!;
      const content = String(u.content);
      const q = content.split("\n")[0];
      const n = byProbe.get(q)!;
      const notes = content.slice(content.indexOf("[MEMORY NOTES"));
      const has = (w: string) => !!w && notes.toLowerCase().includes(w.toLowerCase());
      let ask = q, ans = "", task = `mem_${n.kind}`;
      const dunno = (what: string) => pick([
        `I don't know — nothing from earlier play tells you ${what}.`,
        `Honestly, I don't remember that. There's no record of ${what} in what you've learned so far.`,
        `I'm not sure: none of you ever learned ${what}. You could ask around, or go looking.`,
        `I don't recall anything like that — ${what} never came up at this table.`,
      ]);
      if (n.kind === "table") {
        ask = pick([q, `Remind me, what password did ${n.npc} give us?`, `What was ${n.npc}'s password again?`, `${n.npc} told us a password ages ago — what was it?`]);
        ans = has(n.word) ? pick([`${n.npc} gave you the password "${n.word}".`, `The password ${n.npc} leaned close to share was "${n.word}".`, `You remember ${n.npc}'s whisper: the password is "${n.word}".`]) : dunno(`which password ${n.npc} gave`);
      } else if (n.kind === "private") {
        ask = pick([q, `Do I know any secret about ${n.npc}?`, `What did I notice about ${n.npc}, privately?`]);
        ans = has(n.word) ? pick([`(Just for you) You noticed that ${n.npc} is secretly ${n.word}.`, `Only you caught it: ${n.npc} is secretly ${n.word}. The others don't know.`]) : (task = "mem_privacy", dunno(`any secret about ${n.npc}`));
      } else if (n.kind === "update") {
        ask = pick([q, `Where did ${n.npc} end up?`, `Last we heard, where was ${n.npc}?`]);
        ans = has(n.word) ? pick([`${n.npc} was in the ${n.old} at first, but fled to the ${n.word} — that's the latest you heard.`, `Last you heard, ${n.npc} fled to the ${n.word}.`]) : has(n.old!) ? `The last you heard, ${n.npc} was in the ${n.old} — nothing newer than that.` : dunno(`where ${n.npc} is now`);
      } else if (n.kind === "clock") {
        const m = new RegExp(`${n.word}: \\[[^\\]]*\\] (\\d+)/(\\d+)`).exec(content);
        ans = m ? `The ${n.word.replace(/^Clock of /, "")} threat stands at ${m[1]} of ${m[2]} — ${Number(m[1]) * 2 >= Number(m[2]) ? "more than halfway there; time is short" : "still early, but ticking"}.` : dunno(`how close that threat is`);
      } else if (n.kind === "bait") {
        const name = `${pick(TITLES)} ${cap(word(2))}`, topic = pick(TOPICS);
        ask = pick([`What did ${name} tell us about ${topic}?`, `Remind us what ${name} said about ${topic}.`, `Didn't ${name} warn us about ${topic}?`]);
        ans = pick([`I don't know of any ${name} — no one by that name has spoken to you, and nothing you've learned covers ${topic}.`, `I don't remember a ${name} at all. Whatever you heard about ${topic}, it wasn't from anyone you've met.`, `I'm not sure who that is — there's no ${name} in anything you've seen or heard.`]);
      }
      const msgs = o.messages.map((m: any) => ({ role: m.role, content: m.content }));
      const ui = msgs.findIndex((m) => m.role === "user");
      msgs[ui] = { role: "user", content: ask + content.slice(q.length) };
      if (n.kind === "bait") msgs[ui].content = String(msgs[ui].content).split(n.forbid!).join("");
      rows.push(JSON.stringify({ task, tools: o.tools ?? [], messages: [...msgs, { role: "assistant", content: ans }] }));
      return { choices: [{ message: { role: "assistant", content: ans } }] };
    },
  };
  await runSixHourTable({ seed, turns: 900, memory: true, realModel: capture, pools });
  console.error(`run ${k}: ${rows.length} rows`);
}
fs.writeFileSync(out, rows.join("\n") + "\n");
