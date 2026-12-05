#!/usr/bin/env node
// Live rules-grounding check against a running Tableforge host (any LLM: Ollama or cloud).
// Usage: node scripts/rules-check.mjs [baseUrl=http://127.0.0.1:8787] [--out report.json]
// Creates a throwaway user + one campaign per edition, asks the standard rules questions and
// checks that every answer cites the SRD and states the official numbers.
const base = (process.argv.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const outIdx = process.argv.indexOf("--out");
const outFile = outIdx > 0 ? process.argv[outIdx + 1] : null;

const QUESTIONS = [
  { q: "Quick rules question: how does grappling work?", expect: { "dnd.srd521.ccby.v1": /unarmed strike|escape|8\s*\+|8 plus/i, "dnd.srd51.ccby.v1": /athletics/i } },
  { q: "If I run past the orc without stopping, does it get an opportunity attack?", expect: { any: /reach/i } },
  { q: "Does my concentration break if the goblin hits me?", expect: { any: /(dc|difficulty class)\s*(of\s*)?10|half the damage/i } },
  { q: "The archer ducks behind a low stone wall. What cover does that give him?", expect: { any: /\+2/ } },
  { q: "How long does Bless last, and what does it add?", expect: { any: /1 minute|one minute/i, also: /d4/i } },
  { q: "What does the Frightened condition do?", expect: { any: /disadvantage/i } },
  { q: "How does flanking work?", expect: { any: /(couldn'?t|could not|can'?t|cannot|didn'?t|did not) find|not (?:a rule )?in the srd|srd (doesn'?t|does not)|no matching rule/i } },
];

async function api(path, opts = {}, token) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

const health = await api("/api/health");
console.log(`Host ${base} · LLM ${health.llm?.provider ?? "?"} ${health.llm?.model ?? ""}`);
const reg = await api("/api/auth/register", { method: "POST", body: JSON.stringify({ email: `rules-${Date.now()}@check.local`, password: "password123", displayName: "Rules Check" }) });
const token = reg.token;
const report = { base, llm: health.llm, at: new Date().toISOString(), results: [] };
let pass = 0;
let total = 0;
for (const catalogId of ["dnd.srd521.ccby.v1", "dnd.srd51.ccby.v1"]) {
  const camp = await api("/api/campaigns", { method: "POST", body: JSON.stringify({ name: `Rules check ${catalogId}`, catalogId, dmMode: "ai_alone" }) }, token);
  const campaign = camp.campaign ?? camp;
  const ses = await api(`/api/campaigns/${campaign.id}/sessions`, { method: "POST", body: "{}" }, token);
  const session = ses.session ?? ses;
  for (const item of QUESTIONS) {
    total++;
    const t0 = Date.now();
    let out;
    try {
      out = await api(`/api/sessions/${session.id}/chat`, { method: "POST", body: JSON.stringify({ message: item.q }) }, token);
    } catch (e) {
      report.results.push({ catalogId, q: item.q, error: String(e.message ?? e) });
      console.log(`✗ [${catalogId}] ${item.q}\n   ERROR ${e.message}`);
      continue;
    }
    const text = out.assistantText ?? "";
    const re = item.expect[catalogId] ?? item.expect.any;
    const cited = /\[[^\]]*SRD[^\]]*\]/.test(text);
    const notFoundQ = /flanking/.test(item.q);
    const matches = re.test(text) && (!item.expect.also || item.expect.also.test(text));
    const ok = matches && (cited || notFoundQ);
    if (ok) pass++;
    const ms = Date.now() - t0;
    report.results.push({ catalogId, q: item.q, ok, cited, matches, ms, text, sources: (out.sources ?? []).map((s) => s.cite), rules: out.rules, tools: (out.toolTraces ?? []).map((t) => t.name) });
    console.log(`${ok ? "✓" : "✗"} [${catalogId}] ${item.q}  (${(ms / 1000).toFixed(1)}s${out.rules?.reprompted ? ", re-prompted" : ""}${out.rules?.citationAdded ? ", citation added" : ""})`);
    console.log(`   ${text.replace(/\s+/g, " ").slice(0, 420)}`);
    console.log(`   sources: ${(out.sources ?? []).map((s) => s.cite).join(" | ") || "—"}`);
  }
}
report.pass = pass;
report.total = total;
console.log(`\n${pass}/${total} answers cited the SRD and matched the official text.`);
if (outFile) {
  const fs = await import("node:fs");
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(`Report: ${outFile}`);
}
process.exit(pass === total ? 0 : 1);
