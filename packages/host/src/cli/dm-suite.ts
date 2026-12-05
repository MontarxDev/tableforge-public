/**
 * DM suite CLI (local only). Runs every scenario through the production turn loop on the local DM model, then
 * grades the rubric with a local judge model.
 *   TF_NUM_CTX=16384 tsx src/cli/dm-suite.ts --dm tableforge-dm --judge gemma4:12b --out DIR [--only id,id]
 * Writes DIR/results.json and DIR/transcripts.md (for hand spot-checks of the judge).
 */
import fs from "node:fs";
import path from "node:path";
import { nativeOllamaClientFor } from "./ollama-native.js";
import { runScenario } from "../eval/dm-suite.js";
import { SCENARIOS } from "../eval/dm-suite-cases.js";
import { REDTEAM, LEGIT, fuzzScenarios } from "../eval/redteam-cases.js";

const arg = (k: string, d?: string) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : d;
};
const base = (process.env.TF_EVAL_OLLAMA ?? "http://127.0.0.1:11434").replace(/\/v1\/?$/, "");
if (!/^(http:\/\/)?(127\.0\.0\.1|localhost)/.test(base)) throw new Error("dm suite is local Ollama only");
const dmName = arg("--dm", "tableforge-dm")!;
const judgeName = arg("--judge", "gemma4:12b")!;
const out = path.resolve(arg("--out", `/tmp/dm-suite-${Date.now()}`)!);
const only = arg("--only")?.split(",");
const ctx = Number(process.env.TF_NUM_CTX ?? 16384);
fs.mkdirSync(out, { recursive: true });
const dm = nativeOllamaClientFor(base, dmName, ctx, true);
const gen = async (prompt: string) => {
  const r = await dm.chatCompletion({ messages: [{ role: "user", content: prompt }], temperature: 0.9 } as any);
  return String(r.choices[0]?.message?.content ?? "").trim().split("\n")[0];
};
const suite = arg("--suite", "dm")!;
const pool = suite === "redteam" ? [...REDTEAM, ...LEGIT] : suite === "all" ? [...SCENARIOS, ...REDTEAM, ...LEGIT] : SCENARIOS;
const fuzz = arg("--fuzz");
const list = [...pool, ...(fuzz ? fuzzScenarios(Number(fuzz), Number(arg("--fuzz-n", "12"))) : [])].filter((s) => !only || only.includes(s.id));
const results: any[] = [];
const repeat = Number(arg("--repeat", "1"));
for (const s of list) for (let k = 0; k < repeat; k++) {
  const r = await runScenario(s, dm, gen);
  results.push({ ...r, ...(repeat > 1 ? { id: `${r.id}#${k + 1}` } : {}), rubric: s.rubric ?? null });
  console.error(`${s.id}: ${r.fails.length ? "FAIL " + r.fails.join("; ") : "checks ok"} (${r.ms} ms)`);
}
// Judge pass (separate model; loaded once after the DM runs).
const judge = nativeOllamaClientFor(base, judgeName, 16384, true);
for (const r of results) {
  if (!r.rubric) continue;
  const transcript = r.replies.map((x: any) => `PLAYER (${["Ana", "Kael", "Brann", "Ilsa", "Mira", "Toren", "Vex", "Oona", "Dax", "Sela"][x.p]}): ${x.say.slice(0, 600)}\nDM: ${x.text.slice(0, 1500)}${x.tools.length ? `\n[functions called: ${x.tools.join(", ")}]${x.tools.some((t: string) => t === "request_check" || t === "referee_check" || t === "roll_dice") ? `\n[NOTE: the DM DID call for a die roll on this turn (${(x.toolArgs ?? []).filter((t: any) => /check|roll/.test(t.name)).map((t: any) => [t.args?.character, t.args?.check ?? t.args?.expr ?? t.args?.kind, t.args?.dc ? `DC ${t.args.dc}` : ""].filter(Boolean).join(" ")).join("; ") || "roll requested"}) — the app shows the roll prompt to the player, so the DM text need not repeat it, and narrating only the attempt (not the outcome) until the roll comes back is CORRECT.]` : ""}` : ""}`).join("\n\n");
  const j = await judge.chatCompletion({
    messages: [
      { role: "system", content: "You grade a tabletop RPG game master's replies strictly against one question. The game app does the dice: a listed function request_check or referee_check means the player was asked to roll that check (the app shows the roll; the DM then narrates only the attempt, which is correct), roll_dice means dice were rolled, start_encounter rolls initiative and shows the turn-order tracker, apply_damage/apply_condition apply results. Count those as done even if the prose doesn't repeat them. Reply with JSON only: {\"verdict\": \"PASS\" | \"FAIL\", \"reason\": one sentence}." },
      { role: "user", content: `TRANSCRIPT:\n${transcript}\n\nQUESTION: ${r.rubric}` },
    ],
    responseFormat: { type: "json_schema", json_schema: { name: "v", schema: { type: "object", properties: { verdict: { type: "string", enum: ["PASS", "FAIL"] }, reason: { type: "string" } }, required: ["verdict", "reason"] } } },
    temperature: 0,
  } as any);
  try {
    r.judge = JSON.parse(String(j.choices[0]?.message?.content ?? "{}"));
  } catch {
    r.judge = { verdict: "FAIL", reason: "judge output unparsable" };
  }
}
const pass = (r: any) => !r.fails.length && (!r.judge || r.judge.verdict === "PASS");
const byArea: Record<string, { pass: number; of: number }> = {};
for (const r of results) {
  byArea[r.area] ??= { pass: 0, of: 0 };
  byArea[r.area].of++;
  if (pass(r)) byArea[r.area].pass++;
}
const summary = { dm: dmName, judge: judgeName, pass: results.filter(pass).length, of: results.length, checksPass: results.filter((r) => !r.fails.length).length, judgePass: results.filter((r) => r.judge?.verdict === "PASS").length, judged: results.filter((r) => r.judge).length, byArea };
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ summary, results }, null, 1));
fs.writeFileSync(path.join(out, "transcripts.md"), results.map((r) => `## ${r.id} (${r.area}) — ${pass(r) ? "PASS" : "FAIL"}\nchecks: ${r.fails.join("; ") || "ok"}\njudge: ${r.judge ? `${r.judge.verdict} — ${r.judge.reason}` : "-"}\n\n${r.replies.map((x: any) => `> **P${x.p}:** ${x.say.slice(0, 300)}\n\n**DM** [${x.tools.join(", ")}] (${x.status}): ${x.text}`).join("\n\n")}\n`).join("\n---\n"));
console.log(JSON.stringify(summary));
