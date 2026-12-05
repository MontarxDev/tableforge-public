#!/usr/bin/env node
// Build the markdown results table from a run: node report.mjs results/<stamp> [narration-scores.json]
// narration-scores.json = { "A": 3.8, "B": 4.2, ... } judged blind from blind/samples.md, decoded with blind-key.json.
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2];
if (!dir) throw new Error("usage: node report.mjs results/<stamp> [narration-scores.json]");
const scoresFile = process.argv[3] ?? path.join(dir, "narration-scores.json");
const key = fs.existsSync(path.join(dir, "blind-key.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "blind-key.json"), "utf8")) : {};
const blind = fs.existsSync(scoresFile) ? JSON.parse(fs.readFileSync(scoresFile, "utf8")) : {};
const narr = Object.fromEntries(Object.entries(blind).map(([label, s]) => [key[label], s]));
const rows = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "summary.json"))).map((d) => JSON.parse(fs.readFileSync(path.join(dir, d, "summary.json"), "utf8")));
const f = (x, suf = "") => (x == null ? "—" : `${x}${suf}`);
const lines = [
  "| Model | Size · on GPU | Tool hit | Tool-call valid | Rules (grounded) | Referee JSON · sense | Narration (blind /5) | Typical turn median · p90 | 16k ctx first token · full | tok/s | VRAM used | RAM free | Voice alongside |",
  "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
];
for (const r of rows.sort((a, b) => a.model.localeCompare(b.model))) {
  if (r.error) { lines.push(`| ${r.model} | failed: ${r.error.slice(0, 60)} |||||||||||| `); continue; }
  const v = r.voice;
  lines.push(`| ${r.model} | ${f(r.mem.sizeMiB && (r.mem.sizeMiB / 1024).toFixed(1), " GB")} · ${f(r.mem.gpuPct, "%")} | ${r.tools.hit}/${r.tools.of} | ${f(r.tools.validPct, "%")} (${r.tools.valid}/${r.tools.calls}) | ${r.rules.correct}/${r.rules.of} | ${r.freeform.valid}/${r.freeform.of} · ${f(r.freeform.sensePct, "%")} | ${f(narr[r.model])} | ${f(r.turn.medianS, "s")} · ${f(r.turn.p90S, "s")} | ${f(r.latency16k?.ttftS, "s")} · ${f(r.latency16k?.totalS, "s")} | ${f(r.latency16k?.tokPerS)} | ${f(r.mem.gpuPeak?.used ?? r.mem.gpuAfter?.used, " MiB")} | ${f(r.voice?.memAvail ?? r.mem.memAvailAfter, " MiB")} | ${v ? (v.ok ? `yes (TTS ${v.piper}s, STT ${v.whisper}s, turn ${v.concurrentTurnS}s)` : `no: ${v.note}`) : "—"} |`);
}
console.log(lines.join("\n"));

// Tool reliability + perceived latency (round 4: production arg coercion/repair, streamed narration).
if (rows.some((r) => r.tools?.rawValid != null)) {
  const t = [
    "",
    "| Model | Tool hit (valid call) | Calls accepted · model's raw args valid | Tools switched off · text calls rescued | Turn median · p90 | First token | First streamed word median · p90 |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const r of rows.sort((a, b) => a.model.localeCompare(b.model))) {
    if (r.error) continue;
    t.push(`| ${r.model} | ${r.tools.hit}/${r.tools.of} (${f(r.tools.hitValid)}) | ${f(r.tools.validPct, "%")} (${r.tools.valid}/${r.tools.calls}) · ${f(r.tools.rawValidPct, "%")} | ${f(r.tools.blockedCases)} · ${f(r.tools.rescued)} | ${f(r.turn.medianS, "s")} · ${f(r.turn.p90S, "s")} | ${f(r.turn.firstTokenMedianS, "s")} | ${f(r.turn.firstWordMedianS, "s")} · ${f(r.turn.firstWordP90S, "s")} |`);
  }
  console.log(t.join("\n"));
}
