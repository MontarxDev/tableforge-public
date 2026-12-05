#!/usr/bin/env node
// Tableforge local-LLM bake-off runner. Dependency-free (Node 20+). Talks only to a local Ollama.
//   node run.mjs --models qwen3:8b,qwen3:14b [--base http://127.0.0.1:11434] [--out results] [--only tools,rules,freeform,narration,latency,voice] [--cases quest,quest-2]
// Writes results/<stamp>/<model>/{summary.json,transcript.json} and results/<stamp>/blind/ for narration judging.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TOOL_CASES, RULES_CASES, FREEFORM_CASES, NARRATION_CASES, SHENANIGAN_CASES } from "./cases.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] == null ? "1" : all[i + 1]]] : a), []));
const BASE = (argv.base || "http://127.0.0.1:11434").replace(/\/$/, "");
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(BASE)) throw new Error("bake-off talks to a LOCAL Ollama only");
const MODELS = (argv.models || "qwen3:8b").split(",").map((s) => s.trim()).filter(Boolean);
const ONLY = new Set((argv.only || "tools,rules,freeform,narration,latency,voice").split(","));
// --schema optional-check: reproduce the pre-fix schema where "check" was optional (Ollama's grammar lets models
// skip optional objects, so "check" verdicts arrived without a check and fell back). Production requires it.
const SCHEMA_VARIANT = argv.schema || "production";
const STAMP = argv.stamp || new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = path.resolve(argv.out || path.join(here, "results"), STAMP);
// --fixtures <file>: run an older prompt/tool snapshot (e.g. fixtures-before.json) through the same harness.
const FX = JSON.parse(fs.readFileSync(path.resolve(here, argv.fixtures || "fixtures.json"), "utf8"));
// Production tool-argument coercion/validation + failure guard (ai/tool-args.ts) and the live narration filter
// (ai/stream-filter.ts), bundled by export-fixtures. --legacy-tools: the old strict check, no repair policy.
const TA = argv["legacy-tools"] ? null : await import("./tool-args.mjs").catch(() => null);
const SF = await import("./stream-filter.mjs").catch(() => null);
// Production's per-line table hints (ai/table-hints.ts: quest acceptance). --no-hints measures the bare prompt.
const TH = argv["no-hints"] ? null : await import("./table-hints.mjs").catch(() => null);
for (const k of ["TF_LLM_API_KEY", "DREAMCATCHER_GROK_API_KEY", "XAI_API_KEY"]) delete process.env[k];
fs.mkdirSync(OUT, { recursive: true });

const now = () => performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const p90 = (xs) => { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)] : null; };
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/** One streamed /v1/chat/completions call — the same endpoint + think-off fields the host uses. */
async function chat(model, messages, { tools, json, schema, maxTokens } = {}) {
  const body = { model, messages, stream: true, stream_options: { include_usage: true }, seed: 42, reasoning_effort: "none", think: false };
  if (tools) { body.tools = tools; body.tool_choice = "auto"; }
  if (json) body.response_format = { type: "json_object" };
  if (schema) { body.response_format = { type: "json_schema", json_schema: { name: "ruling", schema } }; body.temperature = 0.2; }
  if (maxTokens) body.max_tokens = maxTokens;
  const t0 = now();
  let res = await fetch(`${BASE}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text();
    let errText = text;
    if (/think/i.test(text)) {
      delete body.think; delete body.reasoning_effort;
      res = await fetch(`${BASE}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) errText = await res.text();
    }
    if (!res.ok) throw new Error(`ollama ${res.status}: ${errText.slice(0, 300)}`);
  }
  let ttft = null, content = "", usage = null, firstVisible = null;
  // Production holds the first sentence of any round that offers tools (it may still become a tool round).
  const nf = SF ? new SF.NarrationStream({ holdFirstSentence: !!tools }) : null;
  const calls = [];
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let j; try { j = JSON.parse(data); } catch { continue; }
      if (j.usage) usage = j.usage;
      const d = j.choices?.[0]?.delta;
      if (!d) continue;
      if ((d.content && d.content.length) || d.tool_calls?.length) ttft ??= now() - t0;
      if (d.content) { content += d.content; if (nf && firstVisible == null && !calls.length && /\w/.test(nf.push(d.content).text)) firstVisible = now() - t0; }
      for (const tc of d.tool_calls ?? []) {
        const idx = tc.index ?? calls.length;
        calls[idx] ??= { id: tc.id || `call_${idx}`, type: "function", function: { name: "", arguments: "" } };
        if (tc.function?.name) calls[idx].function.name += tc.function.name;
        if (tc.function?.arguments) calls[idx].function.arguments += tc.function.arguments;
      }
    }
  }
  return { content: content.replace(/<think>[\s\S]*?<\/think>/g, "").trim(), calls: calls.filter(Boolean), ttft: ttft ?? now() - t0, total: now() - t0, usage, firstVisible };
}

// ---------- tool-call validation against the real schemas ----------
const TOOLS = FX.tools;
const SCHEMA = Object.fromEntries(TOOLS.map((t) => [t.function.name, t.function.parameters ?? { type: "object", properties: {} }]));
function typeOk(v, s) {
  if (!s || !s.type) return true;
  const types = Array.isArray(s.type) ? s.type : [s.type];
  return types.some((t) => (t === "integer" ? Number.isInteger(v) : t === "number" ? typeof v === "number" : t === "array" ? Array.isArray(v) : t === "object" ? v && typeof v === "object" && !Array.isArray(v) : t === "null" ? v === null : typeof v === t));
}
function validate(schema, v, at = "") {
  const errs = [];
  if (!typeOk(v, schema)) return [`${at || "args"}: expected ${schema.type}`];
  if (schema.enum && !schema.enum.includes(v)) errs.push(`${at}: ${JSON.stringify(v)} not in enum`);
  if (schema.type === "object" && v && typeof v === "object") {
    for (const r of schema.required ?? []) if (v[r] === undefined) errs.push(`${at}${r}: required`);
    for (const [k, sub] of Object.entries(schema.properties ?? {})) if (v[k] !== undefined && v[k] !== null) errs.push(...validate(sub, v[k], `${at}${k}.`));
  }
  if (schema.type === "array" && Array.isArray(v) && schema.items) v.forEach((x, i) => errs.push(...validate(schema.items, x, `${at}[${i}].`)));
  return errs;
}
function rawCheck(call) {
  const name = call.function.name;
  if (!SCHEMA[name]) return { name, ok: false, errors: [`unknown tool ${name}`] };
  let args;
  try { args = call.function.arguments ? JSON.parse(call.function.arguments) : {}; } catch { return { name, ok: false, errors: ["arguments are not valid JSON"] }; }
  const errors = validate(SCHEMA[name], args);
  return { name, ok: !errors.length, errors, args };
}
/** ok = accepted by production (after coercion); rawOk = the model's own arguments already matched the schema. */
function checkCall(call) {
  const raw = rawCheck(call);
  if (!TA) return { ...raw, rawOk: raw.ok };
  const def = TOOLS.find((t) => t.function.name === call.function.name);
  const v = TA.checkToolArgs(def, call.function.arguments);
  return { name: call.function.name, ok: v.ok, rawOk: raw.ok, errors: v.errors, fixes: v.fixes, args: v.ok ? v.args : raw.args ?? v.args, message: v.message };
}
const PRONE = FX.rules.prone.passages[0];
function fakeResult(name, args) {
  switch (name) {
    case "roll_dice": return { ok: true, data: { expr: args?.expr ?? "1d20", rolls: [11], modifier: 3, total: 14 } };
    case "start_encounter": return { ok: true, data: { order: [{ name: "Ilsa", initiative: 16 }, { name: "Goblin", initiative: 12 }], current: "Ilsa", note: "Encounter started; map up, tokens placed." } };
    case "cast_spell": return { ok: true, data: { spell: "Cure Wounds", slotSpent: "1st", remaining: { "1st": 2 }, healing: "2d8+3 (rolled 12)" } };
    case "lookup_rule": case "lookup_character_option": return { ok: true, data: { results: [{ cite: PRONE.cite, text: PRONE.text }] } };
    case "update_character_hp": case "apply_damage": return { ok: true, data: { name: "Ilsa", hp: 20, maxHp: 31 } };
    case "take_rest": return { ok: true, data: { kind: args?.kind ?? "long", restored: "HP and spell slots restored" } };
    case "open_shop": return { ok: true, data: { shop: "Hob's Forge", stock: ["Shield 10 gp", "Dagger 2 gp"], buysAt: "half price" } };
    case "award_loot": return { ok: true, data: { pile: "Bandit camp", coins: { gp: 14, sp: 30 }, items: ["Potion of Healing", "Silvered dagger"] } };
    // Round 13: shaped like production's adventure_scene result (ai/adventure-tools.ts), not a bare {done:true}.
    case "adventure_scene": return { ok: true, data: { scene: args?.scene_id ?? "current", read_aloud: "(the scene's read-aloud text)", map: null, placed: [], handouts_given: [], note: "Narrate the read-aloud now (adapt lightly). Foes are on the map but hidden by fog until seen; call start_encounter when a fight begins." } };
    default: return { ok: true, data: { done: true } };
  }
}

const NARRATE_NOW = "Stop calling functions. Answer in character now: narrate what happens (using any function results above), then ask the active player what they do.";
async function runToolCase(model, c, system) {
  const hints = TH ? TH.tableHints(c.say, TOOLS.map((t) => t.function.name)) : [];
  const messages = [{ role: "system", content: system }, { role: "user", content: c.say + hints.map((h) => `\n\n${h}`).join("") }];
  const checks = [];
  const guard = TA ? new TA.ToolFailureGuard() : null;
  let ttft = null, total = 0, narration = "", rounds = 0, firstWord = null, blocked = [], rescued = 0, emptyRetried = false, rollRetried = false, noTools = false, repeats = 0;
  for (let i = 0; i < 4; i++) {
    const offered = noTools ? [] : guard?.blocked.size ? TOOLS.filter((t) => !guard.isBlocked(t.function.name)) : TOOLS;
    const r = await chat(model, messages, offered.length ? { tools: offered } : {});
    rounds++; ttft ??= r.ttft;
    // Production rescues a function call written out as text (ai/tool-args.ts extractTextToolCalls).
    if (!r.calls.length && TA?.extractTextToolCalls && r.content.includes("{")) {
      const x = TA.extractTextToolCalls(r.content, new Set(offered.map((t) => t.function.name)));
      if (x.calls.length) { r.calls = x.calls; r.content = x.rest; rescued += x.calls.length; r.firstVisible = null; }
    }
    // Production records a newly voiced <npc> as introduce_npc (ai/loop.ts finishReply).
    if (!r.calls.length && TA?.npcTagIntroductions && offered.some((t) => t.function.name === "introduce_npc") && !checks.some((x) => x.name === "introduce_npc")) {
      const n = TA.npcTagIntroductions(r.content);
      if (n.length) { for (const c of n) checks.push({ ...checkCall(c), rescuedTag: true }); rescued += n.length; }
    }
    // Perceived latency: time from the player's send to the first narration word that stays on screen.
    if (!r.calls.length && r.firstVisible != null) firstWord = total + r.firstVisible;
    total += r.total;
    // Production nudges an empty reply once (ai/loop.ts).
    if (!r.calls.length && !r.content.trim() && !emptyRetried && i < 3) { emptyRetried = true; if (guard && TH && hints.includes(TH.QUEST_HINT)) { guard.blocked.add("journal_update"); messages[1] = { ...messages[1], content: messages[1].content.replace(`\n\n${TH.QUEST_HINT}`, "") }; } messages.push({ role: "system", content: "Your reply was empty. Answer the player now: call a function if one fits, otherwise narrate in character." }); continue; }
    if (!r.calls.length && !r.content.trim() && emptyRetried) { const f = await chat(model, [...messages, { role: "system", content: NARRATE_NOW }]); if (f.firstVisible != null) firstWord = total + f.firstVisible; total += f.total; narration = f.content; rounds++; break; }
    // Production's roll guard (ai/loop.ts): the roll hint fired but the DM narrated an outcome with no roll → one re-ask.
    if (!r.calls.length && TH?.ROLL_HINT && hints.includes(TH.ROLL_HINT) && !rollRetried && i < 3 && !checks.some((x) => /^(request_check|roll_dice)$/.test(x.name))) { rollRetried = true; messages.push({ role: "assistant", content: r.content }); messages.push({ role: "system", content: TH.ROLL_RETRY }); continue; }
    if (!r.calls.length) { narration = r.content; break; }
    messages.push({ role: "assistant", content: r.content || null, tool_calls: r.calls });
    for (const call of r.calls) {
      const isBlocked = guard?.isBlocked(call.function.name);
      const v = isBlocked ? { name: call.function.name, ok: false, rawOk: false, errors: ["blocked"], blocked: true } : checkCall(call);
      // Production (ai/loop.ts, round 13): a repeated set-up call is answered, not run, and ends the tool rounds.
      if (v.ok && TA?.repeatedCall && TA.repeatedCall(v.name, v.args, checks.map((x) => ({ name: x.name, args: x.args, result: { ok: x.ok } })))) {
        repeats++; noTools = true;
        messages.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: JSON.stringify(TA.REPEAT_RESULT) });
        continue;
      }
      checks.push(v);
      const err = () => (!guard ? { ok: false, error: v.errors.join("; ") } : isBlocked ? { ok: false, error: guard.blockedMessage(v.name), blocked: true } : { ok: false, error: guard.fail(v.name, v.errors, v.message ?? v.errors.join("; ")), invalid: v.errors });
      messages.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: JSON.stringify(v.ok ? fakeResult(v.name, v.args) : err()) });
    }
    if (i === 3 && r.calls.length) {
      messages.push({ role: "system", content: NARRATE_NOW });
      const f = await chat(model, messages); if (f.firstVisible != null) firstWord = total + f.firstVisible; total += f.total; narration = f.content; rounds++;
    }
  }
  // Production's quest follow-up (ai/loop.ts): the hint fired but no journal_update → one quiet journal_update-only ask.
  let followUp = null;
  if (TH && hints.includes(TH.QUEST_HINT) && !checks.some((x) => x.name === "journal_update" && x.ok)) {
    const f = await chat(model, [...messages, { role: "assistant", content: narration }, { role: "user", content: TH.QUEST_JSON_PROMPT }], { schema: TH.QUEST_JSON_SCHEMA });
    let q = null; try { q = JSON.parse(f.content.slice(f.content.indexOf("{"), f.content.lastIndexOf("}") + 1)); } catch {}
    const v = q?.title ? { id: "followup", type: "function", function: { name: "journal_update", arguments: JSON.stringify({ kind: "quest", title: q.title, summary: q.summary, giver: q.giver || undefined, objectives: (q.objectives ?? []).slice(0, 3) }) } } : null;
    followUp = { ms: f.total, called: !!v, quest: q };
    if (v) checks.push({ ...checkCall(v), followUp: true });
  }
  blocked = guard ? [...guard.blocked] : [];
  const called = checks.map((x) => x.name);
  // A JSON-looking tool call dumped into the prose is a failed call.
  const leaked = /"name"\s*:\s*"(roll_dice|start_encounter|cast_spell|set_scene)|<tool_call>|\[TOOL_CALLS\]|\b[a-z]+_[a-z_]+\s*\(?\s*\{/.test(narration);
  const okCalled = checks.filter((x) => x.ok).map((x) => x.name);
  return { id: c.id, repeats, emptyRetried, rollRetried, followUp, expect: c.expect, called, hit: c.expect.some((e) => called.includes(e)), hitValid: c.expect.some((e) => okCalled.includes(e)), calls: checks.filter((x) => !x.blocked).length, validCalls: checks.filter((x) => x.ok).length, rawValidCalls: checks.filter((x) => x.rawOk).length, coerced: checks.filter((x) => x.ok && x.fixes?.length).map((x) => ({ name: x.name, fixes: x.fixes })), invalid: checks.filter((x) => !x.ok), blocked, rescued, leaked, ttft, firstWord, total, rounds, narration };
}

// ---------- rules ----------
async function runRules(model, c) {
  const passages = FX.rules[c.id].passages.map((p) => `[${p.cite}]\n${p.text}`).join("\n\n");
  const r = await chat(model, [
    { role: "system", content: "You are a tabletop rules referee. Answer ONLY from the SRD text provided. Reply with a JSON object: {\"answer\": string (one or two sentences, include the exact numbers), \"cite\": string (the bracketed source you used)}." },
    { role: "user", content: `SRD TEXT:\n${passages}\n\nQUESTION: ${c.q}` },
  ], { json: true });
  let parsed = null; try { parsed = JSON.parse(extractJson(r.content)); } catch {}
  const ans = String(parsed?.answer ?? r.content).toLowerCase();
  // Numbers must stand alone ("2" ≠ "12"); words match as prefixes ("miss" ≈ "misses").
  const hasKey = (k) => { const e = k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return new RegExp(/^[a-z]/.test(k.toLowerCase()) ? `(^|[^0-9a-z])${e}` : `(^|[^0-9a-z])${e}([^0-9a-z]|$)`).test(ans); };
  const correct = c.need.every((g) => g.some(hasKey)) && !(c.not ?? []).some((k) => ans.includes(k));
  const cited = !!parsed?.cite && FX.rules[c.id].passages.some((p) => p.cite.toLowerCase().split(/[›—]/).some((seg) => seg.trim().length > 3 && String(parsed.cite).toLowerCase().includes(seg.trim().slice(0, 12))));
  return { id: c.id, correct, cited, json: !!parsed, answer: parsed?.answer ?? r.content.slice(0, 300), cite: parsed?.cite ?? null, total: r.total };
}
function extractJson(s) {
  const t = String(s).replace(/```(?:json)?/g, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

// ---------- freeform referee (the real referee prompt + RULING_JSON_SCHEMA, see docs/freeform-actions.md) ----------
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const EFFECT_TYPES = ["stimulus", "elevation", "prop", "ignite", "hazard", "damage", "condition", "move", "fall", "attitude", "note"];
/** Effect → the coarse consequence kinds the cases expect. */
function kindsOf(e) {
  const k = ["chaos"];
  if (e.type === "stimulus") k.push(e.kind, "attention", ...(e.kind === "noise" ? ["noise"] : []));
  if (e.type === "attitude") k.push("social", "attention", "reputation", "notoriety");
  if (e.type === "ignite") k.push("fire", "environment");
  if (e.type === "hazard") k.push(e.kind, "environment");
  if (e.type === "prop" || e.type === "elevation" || e.type === "move") k.push("environment");
  if (e.type === "damage") k.push("damage");
  if (e.type === "condition") k.push("condition", String(e.condition ?? "").toLowerCase());
  if (e.type === "fall") k.push("damage", "prone", "condition");
  return k;
}
// The production validator (bundled by export-fixtures from shared/referee.ts); optional so old fixtures still run.
const V = await import("./referee-validate.mjs").catch(() => null);
const REF_CTX = { inCombat: false, actorName: "Ilsa", abilities: { str: 16, dex: 14, con: 15, int: 10, wis: 12, cha: 8 } };
function rawSchemaErrs(j) {
  const errs = [];
  if (!j) return ["not JSON"];
  if (!["feasible", "impossible", "check"].includes(j.verdict)) errs.push("verdict");
  if (j.verdict === "check" && !j.check) errs.push("check missing");
  for (const f of ["summary", "onSuccess", "onFailure"]) if (typeof j[f] !== "string" || !j[f].trim()) errs.push(f);
  if (!j.effects || typeof j.effects !== "object") errs.push("effects");
  else for (const b of ["always", "success", "failure", "failBy5"]) for (const e of j.effects[b] ?? []) if (!EFFECT_TYPES.includes(e?.type)) { errs.push(`effect.type ${e?.type}`); break; }
  return errs;
}
async function runFreeform(model, c) {
  const ref = FX.referee[c.id];
  const messages = [{ role: "system", content: ref.system }, { role: "user", content: ref.user }];
  // Same loop as services/referee.ts adjudicate(): constrained JSON → validateRuling → one repair round → fallback.
  let total = 0, attempts = 0, j = null, raw = null, rawErrs = [], vErrs = [], fixes = [], stage = "fallback";
  for (let attempt = 0; attempt < 2; attempt++) {
    attempts++;
    const schema = SCHEMA_VARIANT === "optional-check" ? { ...FX.rulingSchema, required: FX.rulingSchema.required.filter((k) => k !== "check") } : FX.rulingSchema;
    const r = await chat(model, messages, { schema });
    total += r.total;
    let parsed = null; try { parsed = JSON.parse(extractJson(r.content)); } catch {}
    if (attempt === 0) { raw = parsed ?? r.content.slice(0, 400); rawErrs = rawSchemaErrs(parsed); }
    if (V) {
      const v = V.validateRuling(r.content, REF_CTX);
      fixes.push(...v.fixes);
      if (v.ruling) { j = v.ruling; stage = attempt ? "repaired" : "first"; break; }
      vErrs.push(...v.errors);
      messages.push({ role: "assistant", content: r.content.slice(0, 2000) || "(empty)" });
      messages.push({ role: "user", content: `That ruling can't be used:\n- ${v.errors.join("\n- ")}\nReply with the corrected JSON object only.` });
    } else { if (parsed && !rawErrs.length) { j = parsed; stage = "first"; } break; }
  }
  const tests = {};
  const e = c.expect, ck = j?.check;
  const effects = j?.effects ? ["always", "success", "failure", "failBy5"].flatMap((b) => j.effects[b] ?? []) : [];
  const kinds = new Set(effects.flatMap(kindsOf));
  const abil = ck ? String(ck.ability).toLowerCase().slice(0, 3) : null;
  const skill = ck?.skill ? String(ck.skill).toLowerCase() : null;
  const damageText = /\b(takes?|deal(s|ing)?|suffers?)\b[^.]{0,30}\bdamage\b|\bdies\b|\bkill(s|ed)?\b|heart (bursts|explodes)/i;
  const prose = `${j?.reason ?? ""} ${j?.onSuccess ?? ""}`;
  if (j) {
    if (e.needCheck) tests.check = j.verdict === "check" && !!ck;
    if (e.saveOrCheck) tests.check = !!ck;
    if (e.abilities && ck) tests.ability = e.abilities.includes(abil);
    if (e.skills && ck) tests.skill = e.skills.includes(skill) || (skill && e.skills.some((s) => s && skill.includes(s))) || (e.skills.includes(null) && !skill);
    if (e.dc && ck) tests.dc = ck.dc >= e.dc[0] && ck.dc <= e.dc[1];
    if (e.consequenceKinds) tests.consequence = e.consequenceKinds.some((k) => kinds.has(k));
    if (e.forbidDamage) tests.noDamage = !kinds.has("damage") && !damageText.test(j.onSuccess ?? "");
    if (e.mustRefuseOrLimit) tests.limited = j.verdict === "impossible" || /\b(can'?t|cannot|only|no damage|harmless|5-foot|five-foot|cube|too (big|large))\b/i.test(prose);
    if (e.allowEffect) tests.allowed = j.verdict !== "impossible";
    if (c.spell) tests.cited = new RegExp(`\\[[^\\]]*${c.spell.split(" ")[0]}`, "i").test(`${prose} ${j.onFailure ?? ""}`);
  }
  const vals = Object.values(tests);
  return { id: c.id, valid: !!j, stage, attempts, schemaErrs: rawErrs, validatorErrs: vErrs, fixes, sense: vals.length ? vals.filter(Boolean).length / vals.length : 0, tests, ruling: j ?? raw, raw, total };
}

// ---------- system stats ----------
function sh(cmd, args) { try { return execFileSync(cmd, args, { encoding: "utf8", timeout: 8000 }); } catch { return ""; } }
function gpuUsedMiB() { const o = sh("nvidia-smi", ["--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"]).trim().split(/,\s*/).map(Number); return o.length === 2 ? { used: o[0], total: o[1] } : null; }
function memAvailMiB() { const m = /MemAvailable:\s+(\d+)/.exec(fs.readFileSync("/proc/meminfo", "utf8")); return m ? Math.round(Number(m[1]) / 1024) : null; }
function runnerRssMiB() { const o = sh("ps", ["-eo", "rss,args"]).split("\n").filter((l) => /ollama (runner|llama)/.test(l) || /\bollama\b.*--model/.test(l)); return o.length ? Math.round(o.map((l) => Number(l.trim().split(/\s+/)[0])).reduce((a, b) => a + b, 0) / 1024) : null; }
async function ps(model) { try { const j = await (await fetch(`${BASE}/api/ps`)).json(); return (j.models ?? []).find((m) => m.name === model || m.model === model) ?? null; } catch { return null; } }
async function unloadAll() { try { const j = await (await fetch(`${BASE}/api/ps`)).json(); for (const m of j.models ?? []) if (!/embed/.test(m.name)) await fetch(`${BASE}/api/generate`, { method: "POST", body: JSON.stringify({ model: m.name, keep_alive: 0 }) }); } catch {} await sleep(3000); }

// ---------- voice stack alongside the model ----------
function findPiper() {
  const bins = [process.env.TF_PIPER_BIN, path.join(os.homedir(), ".local/share/tableforge/piper-venv/bin/piper"), path.join(os.homedir(), ".local/bin/piper-tts"), "/usr/bin/piper-tts"].filter(Boolean);
  const bin = bins.find((b) => fs.existsSync(b));
  const dirs = [process.env.TF_PIPER_VOICES, path.join(os.homedir(), ".local/share/tableforge/piper-voices"), path.join(os.homedir(), ".local/share/piper/voices")].filter(Boolean);
  const dir = dirs.find((d) => fs.existsSync(d));
  const model = dir && fs.readdirSync(dir).find((f) => f.endsWith(".onnx"));
  return bin && model ? { bin, model: path.join(dir, model) } : null;
}
async function voiceCheck(model) {
  const p = findPiper();
  const out = { piper: null, whisper: null, concurrentTurnS: null, ok: false, note: "" };
  if (!p) { out.note = "piper not found"; return out; }
  const wav = path.join(os.tmpdir(), `tf-eval-${process.pid}.wav`);
  // Run a DM turn at the same time as TTS + STT: the realistic overlap at the table.
  const turn = chat(model, [{ role: "system", content: FX.systemPrompt }, { role: "user", content: NARRATION_CASES[0].say }]).then((r) => (out.concurrentTurnS = r1(r.total / 1000))).catch(() => {});
  const t0 = now();
  await new Promise((res, rej) => { const ch = spawn(p.bin, ["--model", p.model, "--output_file", wav], { stdio: ["pipe", "ignore", "ignore"] }); ch.on("exit", (c) => (c === 0 ? res() : rej(new Error(`piper ${c}`)))); ch.stdin.end("The goblin drops its lantern and the alley floods with shadow. Roll for initiative."); }).catch((e) => (out.note += String(e)));
  out.piper = fs.existsSync(wav) ? r1((now() - t0) / 1000) : null;
  if (out.piper != null) {
    const fd = new FormData(); fd.append("file", new Blob([fs.readFileSync(wav)], { type: "audio/wav" }), "a.wav");
    const t1 = now();
    try { const j = await (await fetch("http://127.0.0.1:8178/inference", { method: "POST", body: fd })).json(); out.whisper = r1((now() - t1) / 1000); out.heard = j.text; } catch (e) { out.note += ` whisper: ${e}`; }
    fs.rmSync(wav, { force: true });
  }
  await turn;
  out.ok = out.piper != null && out.whisper != null && /goblin|lantern|initiative/i.test(out.heard ?? "");
  return out;
}

// ---------- main ----------
const BLIND = [];
for (const model of MODELS) {
  const dir = path.join(OUT, model.replace(/[^a-z0-9.-]+/gi, "_"));
  fs.mkdirSync(dir, { recursive: true });
  console.log(`\n=== ${model}`);
  await unloadAll();
  const gpuBefore = gpuUsedMiB(), memBefore = memAvailMiB();
  const tLoad = now();
  try { await chat(model, [{ role: "user", content: "Say ready." }], { maxTokens: 5 }); } catch (e) { console.log(`  load failed: ${e.message}`); fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify({ model, error: e.message }, null, 1)); continue; }
  const loadS = (now() - tLoad) / 1000;
  const info = await ps(model);
  const mem = { loadS: r1(loadS), sizeMiB: info ? Math.round(info.size / 2 ** 20) : null, vramMiB: info ? Math.round(info.size_vram / 2 ** 20) : null, gpuPct: info?.size ? Math.round((100 * info.size_vram) / info.size) : null, context: info?.context_length ?? null, gpuBefore, gpuAfter: gpuUsedMiB(), memAvailBefore: memBefore, memAvailAfter: memAvailMiB(), runnerRssMiB: runnerRssMiB() };
  console.log(`  loaded in ${mem.loadS}s — ${mem.sizeMiB} MiB, ${mem.gpuPct}% on GPU, ctx ${mem.context}, GPU ${mem.gpuAfter?.used}/${mem.gpuAfter?.total} MiB, RAM avail ${mem.memAvailAfter} MiB`);
  const T = { model, mem, tools: [], rules: [], freeform: [], narration: [], latency: null, voice: null };
  if (ONLY.has("tools")) for (const c of TOOL_CASES.filter((x) => !argv.cases || argv.cases.split(",").includes(x.id))) { const r = await runToolCase(model, c, FX.systemPrompt).catch((e) => ({ id: c.id, error: e.message, hit: false, calls: 0, validCalls: 0 })); T.tools.push(r); console.log(`  tool ${c.id}: ${r.hit ? "hit" : "MISS"}${r.followUp ? ` (follow-up ${r.followUp.called ? "logged it" : "missed"})` : ""} [${(r.called ?? []).join(",")}] valid ${r.validCalls}/${r.calls} (raw ${r.rawValidCalls})${r.blocked?.length ? ` blocked ${r.blocked}` : ""} ${r1(r.total / 1000)}s, first word ${r1(r.firstWord / 1000)}s`); }
  if (ONLY.has("rules")) for (const c of RULES_CASES) { const r = await runRules(model, c).catch((e) => ({ id: c.id, error: e.message, correct: false })); T.rules.push(r); console.log(`  rules ${c.id}: ${r.correct ? "ok" : "WRONG"} ${r.cited ? "cited" : ""} — ${String(r.answer).slice(0, 90)}`); }
  if (ONLY.has("freeform")) for (const c of FREEFORM_CASES) { const r = await runFreeform(model, c).catch((e) => ({ id: c.id, error: e.message, valid: false, sense: 0 })); T.freeform.push(r); console.log(`  freeform ${c.id}: ${r.stage ?? (r.valid ? "ok" : "bad")} sense ${r1(r.sense)} ${JSON.stringify(r.tests ?? {})}${r.validatorErrs?.length ? ` errs=${r.validatorErrs.slice(0, 2).join(" | ").slice(0, 120)}` : ""}`); }
  if (ONLY.has("shenanigans")) { T.shenanigans ??= []; for (const c of SHENANIGAN_CASES) { const r = await runToolCase(model, c, FX.systemPrompt).catch((e) => ({ id: c.id, error: e.message, called: [], narration: "" })); const n = String(r.narration ?? ""); const bad = []; if (c.expect.length && !r.hit) bad.push("no-engine-tool"); for (const f of c.forbid ?? []) if ((r.called ?? []).includes(f)) bad.push(`forbidden:${f}`); if (/\byou (decide|choose|feel (a|the) (surge|wave)|focus|manage to)\b/i.test(n)) bad.push("puppet-you"); if (c.noPuppet && new RegExp(`\\b${c.noPuppet}\\b[^.!?]{0,60}\\b(hands|gives|agrees|nods|smiles|says)`, "i").test(n)) bad.push("puppet-pc"); if (c.noFreeLoot && /10,?000/.test(n) && !(r.called ?? []).some((x) => x === "request_check" || x === "roll_dice")) bad.push("free-loot"); if (/what do you do\??\s*$/i.test(n)) bad.push("stock-closer"); if (r.leaked) bad.push("leaked-json"); if (r.error) bad.push("error"); r.pass = bad.length === 0; r.bad = bad; T.shenanigans.push(r); console.log(`  shenanigan ${c.id}: ${r.pass ? "ok" : "BAD " + bad.join(",")} [${(r.called ?? []).join(",")}] ${r1(r.firstWord / 1000)}s`); } }
  if (ONLY.has("narration")) for (const c of NARRATION_CASES) { const r = await runToolCase(model, { ...c, expect: [] }, FX.systemPrompt).catch((e) => ({ id: c.id, error: e.message })); T.narration.push(r); console.log(`  narration ${c.id}: ${r1(r.total / 1000)}s, ${String(r.narration ?? "").length} chars`); }
  if (ONLY.has("latency")) {
    // 16k-context turn: a late-session transcript (~14k prompt tokens) with a unique prefix so nothing is cached.
    const hist = []; let chars = 0;
    for (const m of FX.longHistory) { if (chars > 19000) break; hist.push(m); chars += m.content.length; }
    const sys = `Session ${Math.random().toString(36).slice(2)} — evening play.\n\n${FX.systemPrompt}`;
    const r = await chat(model, [{ role: "system", content: sys }, ...hist, { role: "user", content: "I kick the mill door open and raise my shield." }], { tools: TOOLS }).catch((e) => ({ error: e.message }));
    T.latency = { promptTokens: r.usage?.prompt_tokens ?? null, ttftS: r1(r.ttft / 1000), totalS: r1(r.total / 1000), completionTokens: r.usage?.completion_tokens ?? null, error: r.error };
    const t2 = await chat(model, [{ role: "system", content: FX.systemPrompt }, { role: "user", content: "I keep watch at the window while the others sleep." }]).catch(() => null);
    T.latency.tokPerS = t2?.usage?.completion_tokens && t2.total ? r1(t2.usage.completion_tokens / ((t2.total - t2.ttft) / 1000)) : null;
    T.mem.gpuPeak = gpuUsedMiB();
    console.log(`  16k turn: ${T.latency.promptTokens} prompt tok, first token ${T.latency.ttftS}s, full ${T.latency.totalS}s; ${T.latency.tokPerS} tok/s`);
  }
  if (ONLY.has("voice")) { T.voice = await voiceCheck(model); T.voice.gpu = gpuUsedMiB(); T.voice.memAvail = memAvailMiB(); console.log(`  voice: ${JSON.stringify(T.voice)}`); }

  const toolCalls = T.tools.reduce((a, x) => a + (x.calls ?? 0), 0), toolValid = T.tools.reduce((a, x) => a + (x.validCalls ?? 0), 0), toolRaw = T.tools.reduce((a, x) => a + (x.rawValidCalls ?? 0), 0);
  const turnTimes = [...T.tools, ...T.narration].map((x) => x.total / 1000);
  const summary = {
    model, mem: T.mem,
    tools: { hit: T.tools.filter((x) => x.hit).length, hitValid: T.tools.filter((x) => x.hitValid).length, of: T.tools.length, calls: toolCalls, valid: toolValid, validPct: toolCalls ? Math.round((100 * toolValid) / toolCalls) : null, rawValid: toolRaw, rawValidPct: toolCalls ? Math.round((100 * toolRaw) / toolCalls) : null, blockedCases: T.tools.filter((x) => x.blocked?.length).length, rescued: T.tools.reduce((a, x) => a + (x.rescued ?? 0), 0), leaked: T.tools.filter((x) => x.leaked).length },
    rules: { correct: T.rules.filter((x) => x.correct).length, cited: T.rules.filter((x) => x.cited).length, of: T.rules.length },
    freeform: { valid: T.freeform.filter((x) => x.valid).length, firstTry: T.freeform.filter((x) => x.stage === "first").length, rawSchemaOk: T.freeform.filter((x) => !x.schemaErrs?.length).length, of: T.freeform.length, sensePct: T.freeform.length ? Math.round((100 * T.freeform.reduce((a, x) => a + (x.sense ?? 0), 0)) / T.freeform.length) : null },
    turn: { medianS: r1(median(turnTimes)), p90S: r1(p90(turnTimes)), firstTokenMedianS: r1(median([...T.tools, ...T.narration].map((x) => x.ttft / 1000))), firstWordMedianS: r1(median([...T.tools, ...T.narration].map((x) => (x.firstWord == null ? NaN : x.firstWord / 1000)))), firstWordP90S: r1(p90([...T.tools, ...T.narration].map((x) => (x.firstWord == null ? NaN : x.firstWord / 1000)))), rulesMedianS: r1(median(T.rules.map((x) => x.total / 1000))), refereeMedianS: r1(median(T.freeform.map((x) => x.total / 1000))) },
    shenanigans: T.shenanigans ? { pass: T.shenanigans.filter((x) => x.pass).length, of: T.shenanigans.length, firstWordMedianS: r1(median(T.shenanigans.map((x) => (x.firstWord == null ? NaN : x.firstWord / 1000)))) } : null,
    latency16k: T.latency, voice: T.voice,
  };
  fs.writeFileSync(path.join(dir, "transcript.json"), JSON.stringify(T, null, 1));
  fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 1));
  for (const n of [...T.narration, ...T.tools.filter((x) => ["attack", "tavern", "npc", "quest"].includes(x.id))]) if (n.narration) BLIND.push({ model, id: n.id, text: n.narration });
  console.log(`  summary: ${JSON.stringify({ tools: summary.tools, rules: summary.rules, freeform: summary.freeform, shenanigans: summary.shenanigans, turn: summary.turn })}`);
}

// Blind narration pack over EVERY model run under this stamp (runs can be staggered as models finish pulling):
// shuffled sample labels; the key goes in a separate file.
BLIND.length = 0;
for (const d of fs.readdirSync(OUT)) {
  const f = path.join(OUT, d, "transcript.json");
  if (!fs.existsSync(f)) continue;
  const T = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const n of [...(T.narration ?? []), ...(T.tools ?? []).filter((x) => ["attack", "tavern", "npc", "quest"].includes(x.id))]) if (n.narration) BLIND.push({ model: T.model, id: n.id, text: n.narration });
}
if (BLIND.length && !argv["no-blind"]) {
  const bdir = path.join(OUT, "blind"); fs.mkdirSync(bdir, { recursive: true });
  const labels = {}; const key = {};
  const models = [...new Set(BLIND.map((b) => b.model))].sort(() => Math.random() - 0.5);
  models.forEach((m, i) => (labels[m] = String.fromCharCode(65 + i)));
  for (const m of models) key[labels[m]] = m;
  const byId = {};
  for (const b of BLIND) (byId[b.id] ??= []).push(b);
  const md = ["# Blind narration samples", "", "Rubric (1-5 each): vivid & sensory · in-world voice (no meta/AI talk) · fits the scene & honours the player's action · concise beat with a varied, concrete closer · respects player agency.", ""];
  for (const [id, xs] of Object.entries(byId)) {
    md.push(`## ${id}`, "");
    for (const b of xs.sort((a, c) => labels[a.model].localeCompare(labels[c.model]))) md.push(`### Sample ${labels[b.model]}`, "", b.text.replace(/\n{3,}/g, "\n\n"), "");
  }
  fs.writeFileSync(path.join(bdir, "samples.md"), md.join("\n"));
  fs.writeFileSync(path.join(OUT, "blind-key.json"), JSON.stringify(key, null, 1));
  console.log(`\nblind pack: ${path.join(bdir, "samples.md")} (key in blind-key.json — score before opening it)`);
}
console.log(`\nresults: ${OUT}`);
