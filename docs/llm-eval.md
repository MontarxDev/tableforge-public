# Local model bake-off (Omarchy)

**Machine:** Omarchy, RTX 5070 Ti 12 GB, 30 GB RAM, user-local Ollama 0.35.1, `OLLAMA_CONTEXT_LENGTH=16384`.
**Date:** 2026-10-06. Local only: zero cloud calls (`TF_LLM_API_KEY`, `DREAMCATCHER_GROK_API_KEY`, `XAI_API_KEY` unset).
Narration judged blind by a person (no cloud judge), scored *before* the label key was opened
(`scripts/llm-eval/runs/final/narration-notes.md`).

## Result

* **Default (Smart preset): `gemma4:12b`.** It's the most fun and the only model that reliably drives the game's
  mechanics: blind narration 4.0/5, rules 15/15, and every referee ruling came back valid. Since round 4 it calls
  the right tool in **13 of 14** cases with 100 % of calls accepted. Narration now streams, so players see the
  **first word after 1.8 s (median)**. The full turn still takes 6.7 s median (13 s p90 for multi-tool fights). It
  uses ~9.4 GB of VRAM, and piper + whisper still fit alongside it.
* **Fast preset: `qwen3:8b`.** 3.0 s median turns and 2.7–3.0/5 narration. Round 4 lifted it from 3/14 to
  **9/14** tool hits; the first word shows after 1.0 s. Use it when speed matters more than the game handling
  every mechanic itself.
* **Fallback: `qwen3:8b`** (`TF_LLM_MODEL`). If a preset's model is missing or fails, the turn retries once on it.
* Set per campaign in Session zero → *AI speed*. Server defaults: `TF_LLM_MODEL_SMART=gemma4:12b`,
  `TF_LLM_MODEL_FAST=qwen3:8b`. Both env vars override the defaults.
* All pulled models were kept because disk isn't tight (861 GB free).

## Table (`scripts/llm-eval/runs/final`)

| Model | Size · on GPU | Tool hit | Tool-call valid | Rules (grounded) | Referee JSON · sense | Narration (blind /5) | Typical turn median · p90 | 16k ctx first token · full | tok/s | VRAM used | RAM free | Voice alongside |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemma3:12b | 7.5 GB · 100% | 0/14 | — (0/0) | 15/15 | 10/10 · 77% | — | — · — | — · — | 35.5 | 9730 MiB | 14242 MiB | yes (TTS 2.7s, STT 0.5s, turn 3.9s) |
| gemma4:12b | 1.3 GB · 100% | 12/14 | 79% (23/29) | 15/15 | 10/10 · 73% | 4 | 8.1s · 14.8s | 11.4s · 11.4s | 45.3 | 9366 MiB | 14873 MiB | yes (TTS 2.5s, STT 0.4s, turn 5.6s) |
| mistral-nemo:12b | 8.9 GB · 100% | 0/14 | — (0/0) | 12/15 | 10/10 · 61% | 1.3 | 2.1s · 6.4s | 10.8s · 11.1s | 40.4 | 9268 MiB | 16177 MiB | yes (TTS 2.1s, STT 0.4s, turn 6.1s) |
| qwen3:14b | 11.3 GB · 91% | 6/14 | 90% (9/10) | 15/15 | 10/10 · 80% | 2.8 | 5.5s · 8.8s | 16.3s · 22.8s | 28.3 | 10898 MiB | 16879 MiB | yes (TTS 2.5s, STT 0.4s, turn 5.5s) |
| qwen3:30b-a3b | 19.0 GB · 54% | 7/14 | 100% (13/13) | 15/15 | 10/10 · 79% | 2 | 34s · 83.6s | 18.8s · 28.5s | 53.4 | 10798 MiB | 18553 MiB | yes (TTS 2.6s, STT 0.8s, turn 74.5s) |
| qwen3:8b | 7.0 GB · 100% | 3/14 | 100% (3/3) | 14/15 | 10/10 · 68% | 3 | 2.7s · 3.5s | 7.8s · 10s | 54.3 | 7416 MiB | 17959 MiB | yes (TTS 2.3s, STT 0.4s, turn 2.7s) |
| qwen3.5:9b | 5.7 GB · 100% | 4/14 | 75% (3/4) | 14/15 | 10/10 · 81% | 1.8 | 4.5s · 8.3s | 7.8s · 8.2s | 52.4 | 6922 MiB | 18741 MiB | yes (TTS 1.8s, STT 0.4s, turn 6.2s) |

Notes on the columns:
* **Tool hit**: the model called an expected tool across 14 table situations (attack, heal spell, lockpick, tavern,
  long rest, rules question, damage, shove, quest, loot, shop, NPC, public deed → `record_deed`,
  creative spell → `rule_spell_use`). **Tool-call valid**: the arguments passed the real tool schemas.
* **Rules**: 15 SRD 5.2.1 questions, answered with the production RAG passages; graded correct + cited.
* **Referee**: 10 freeform stunts and creative spells, with the production referee prompt, constrained JSON
  schema and `validateRuling`, run as validate → one repair → fallback. *Sense* is the share of expected properties
  the ruling got right: sensible ability/skill/DC, consequences, no damage from harmless spells, limits, and SRD cites.
* **Typical turn**: wall-clock time for the 14 DM turns, tool rounds included. **16k ctx**: one turn with a
  ~15–16k-token prompt.
* **Voice alongside**: piper TTS + whisper STT running while the model is loaded. The "turn" figure is a DM turn
  taken during speech synthesis.
* gemma4's "1.3 GB" in the size column comes from Ollama's `/api/ps` misreporting this model's `size_vram`. The
  VRAM column (nvidia-smi) shows the real figure: 9.4 GB.

## Round 4: tool reliability + streamed narration (2026-10-06)

Same machine, local Ollama only, same 14 tool cases plus 4 narration scenes (18 DM turns per model).

**What changed in production**
* **Argument coercion + validation** (`packages/host/src/ai/tool-args.ts`, run in `ai/loop.ts` before every tool
  call). It coerces the near-misses local models actually produce: `"smithy"` → `blacksmith` and other enum
  synonyms or casing, `"2"` → `2`, `"['a','b']"` or `"a, b"` → arrays, and an object where a list belongs. It also
  infers a missing `open_shop.type` from the shop's name. Calls are then validated against the tool's JSON schema.
* **One self-repair, then stop.** The first invalid call gets a helpful error: what's wrong, the allowed values, and
  a correct example call. A second identical failure, or a third failure of any kind, switches that tool off for the
  rest of the turn (it is removed from the offered tools) and the model is told to narrate without it.
* **Text tool-call rescue.** A call the model writes out as narration (`apply_damage {"target":…}`, `<tool_call>…`,
  or bare `{"name":…,"arguments":…}`) runs as a real call, and the text never reaches the table. qwen3:8b did this
  once per run.
* **Prompting.** The key tools (`journal_update`, `open_shop`, `introduce_npc`, `record_deed`, `award_loot`,
  `roll_dice`, `start_encounter`, `lookup_rule`, `set_scene`) have "CALL WHEN …" descriptions with an inline
  example, and the system prompt has a compact few-shot block (`FUNCTION_EXAMPLES` in `ai/prompts.ts`). The
  examples use their own situations and placeholder names. The first version reused the eval scenes, and both models
  copied its NPC name ("Sela Morn") into play (run `r4b`: gemma4 14/14, qwen3:8b 10/14, but overfit). That version
  was replaced, so `r4c`/`r4d` are the honest numbers.
* **Streaming.** See `docs/phone-and-table-screens.md` → *Live narration*.

**Before → after** (before = `runs/final`, production at c7e13d3; after = `runs/r4d`, current prompts + arg handling)

| Model | Tool hit | Calls accepted | Typical turn median · p90 | Perceived wait: first streamed word median · p90 |
|---|---|---|---|---|
| gemma4:12b | 12/14 → **13/14** | 79 % (23/29) → **100 % (20/20)** | 8.1 s · 14.8 s → 6.7 s · 13.2 s | whole turn (8.1 s) → **1.8 s · 6.9 s** |
| qwen3:8b | 3/14 → **9/14** | 100 % (3/3) → 100 % (9/9) | 2.7 s · 3.5 s → 3.0 s · 8.5 s | whole turn (2.7 s) → **1.0 s · 6.0 s** |
| qwen3:14b | 6/14 → **12/14** | 90 % (9/10) → 100 % (12/12) | 5.5 s · 8.8 s → 7.1 s · 10.8 s | whole turn (5.5 s) → 3.0 s · 5.7 s |
| qwen3.5:9b | 4/14 → 6/14 | 75 % (3/4) → 89 % (8/9) | 4.5 s · 8.3 s → 4.4 s · 8.0 s | whole turn (4.5 s) → 0.6 s · 3.8 s |

* **Perceived wait** is measured with the production stream filter (bundled `stream-filter.mjs`): the time from
  sending the player's line until the first narration word that stays on screen. It includes the tool rounds that
  come first, and it doesn't count text that is later reset or held back as reasoning. Before streaming, players
  waited for the whole turn. The p90 is a turn with several tool rounds before any narration (e.g. gemma4's attack:
  start_encounter, roll_dice, lookup_monster, apply_damage, then 14.6 s to the first word).
* Turns got slightly longer for qwen3:8b/14b because they now actually call tools (each one is an extra round).
* **Where the gain comes from** (`runs/r4-before`: the old prompts with the new argument handling): gemma4 11/14
  with 100 % accepted, so argument handling alone fixed its invalid `open_shop`/`set_scene`/`record_deed` calls
  (the raw arguments were still only 90 % valid). qwen3:8b stayed at 3/14, so its gain is the prompt work.
* **Repair loop at work:** in `r4-before-extra`, qwen3:14b called `rule_spell_use` for a lockpick twice with the
  same missing field. The second call switched the tool off and the turn narrated normally.
* **Still missed by everyone (fixed in round 5):** quest acceptance → `journal_update` ("Fine, Marta — we'll find who's stealing the
  chapel candles. What's it pay?"): every model answers the pay question in character instead. qwen3:8b also skips
  the tavern scene art, the NPC introduction, the deed and the creative spell.
* **Narration** (`runs/r4c`, judged blind before opening the key, notes in `r4c/narration-notes.md`): gemma4 4.0,
  qwen3:8b 2.7. That's unchanged for gemma4 and in the same range for qwen3:8b (3.0 before), so the few-shot block
  didn't hurt narration.
* Rules (14/15 and 15/15) and referee prompts are independent of the DM prompt and unchanged (`runs/r4` re-ran
  rules: qwen3:8b 14/15, gemma4 15/15).
* Runs are deterministic at `seed 42`: `r4c-rep` reproduced `r4c` exactly.
* Saved runs: `r4-before`, `r4-before-extra`, `r4` (first prompt pass, + rules + 16k latency), `r4b` (overfit
  examples, not used), `r4c` (+ blind narration), `r4c-extra`, `r4c-rep`, `r4d` (final, with text-call rescue).

## Round 5: quest hint, no dead air, no flashing prefaces (Omarchy, local Ollama only)

What changed (production code, mirrored in the harness):

* **Quest-acceptance hint** (`ai/table-hints.ts`). A player line that sounds like taking a job ("count us in", "we'll
  find…", "deal", plus a job word like find/track/escort/reward/pay; not "we'll attack…") gets a table-app note
  appended, like the rules hint: *the party just took on a job. First call journal_update with kind "quest"…*
* **Quest follow-up.** If no `journal_update` lands in the turn, the narration goes out first. Then one quiet
  constrained-JSON request (`response_format` json_schema, no tool calling) fills in title, summary, giver and
  objectives, and the quest is logged.
* **Why JSON:** gemma4 *does* call `journal_update` after the hint, but its native call syntax often comes out
  with a broken key quote (`…,"title:"The Missing Flock"}`). Ollama's gemma4 parser then drops the whole call, and
  the reply arrives **empty** (`ollama-serve.log`: `gemma4 tool call parsing failed`, 14 of 15 failures were
  `journal_update`). So an empty reply after the quest hint is retried without `journal_update` and without the
  hint text, and the follow-up logs the quest.
* **Empty replies** in general get one nudge. A second empty reply falls through to a narration-only request, so a
  blank message never reaches the table. Text calls are now rescued case-insensitively (qwen3:8b wrote
  `Journal_update {…}`).
* **First-sentence hold:** in any round that offers functions, nothing streams until the first sentence is complete
  (or about 120 characters). See `docs/phone-and-table-screens.md`, plus the tool-round status lines.

**Quest cases** (`quest`, `quest-2`; `--cases quest,quest-2`):

| | qwen3:8b | gemma4:12b |
|---|---|---|
| no hint (`r5d-nohint`, `--no-hints`) | 0/2 | 0/2 |
| hint + follow-up + empty-reply handling (`r5f-quest`) | **2/2** (in-turn calls) | **2/2** (1 in-turn, 1 by the follow-up) |

An earlier softer wording ("this sounds like… If so, call…") got 2–3 of 4 across both models. Runs at `seed 42`
were *not* repeatable once two clients shared Ollama, so every number here comes from a run that had the GPU to
itself.

**Full tool + narration suite** (`r5d`, 15 cases now; compare `r4d` at 14 cases):

| Model | Tool hit | Calls accepted | Turn median · p90 | First streamed word median · p90 |
|---|---|---|---|---|
| gemma4:12b | 13/14 → **15/15** | 100 % (20/20) | 6.7 s · 13.2 s → 7.2 s · 15.4 s | 1.8 s · 6.9 s → 2.7 s · 8.0 s |
| qwen3:8b | 9/14 → **11/15** | 100 % (11/11) | 3.0 s · 8.5 s → 3.2 s · 8.6 s | 1.0 s · 6.0 s → 1.5 s · 6.4 s |

* The first streamed word now comes about 0.5–0.9 s later. That's the price of holding the first sentence in
  rounds that might turn into tool rounds. In return, short prefaces never flash, and the table shows "The DM is
  thinking…" / "The DM is rolling…" from the moment the line is sent, so there is no dead air.
* `r5d` predates the "drop the hint on an empty retry" refinement. Its gemma4 `quest` case has an empty narration
  in the harness, and `r5f-quest` is the fixed re-run of the two quest cases. qwen3:8b still skips the tavern scene
  art, the NPC introduction, the deed and the creative spell.
* Narration lengths/latency are unchanged (narration rounds offer no tools, so the hold doesn't apply).

## Why the others lost

* **qwen3:14b**: no better narration than 8b (2.8, short and stock) and only 6/14 tool hits, at twice the latency.
  It runs 91 % on the GPU at 16k (11.3 GB), and the 16k first token takes 16 s.
* **qwen3:30b-a3b**: 19 GB, so only 54 % fits on the GPU. Turns take 34 s median, 84 s at p90. It also ignores
  `think:false` and prints its whole chain of thought before the reply. The host now strips that
  (`stripReasoning`), but the model is still far too slow.
* **qwen3.5:9b**: fast enough (4.5 s), but its narration rambles and invents lore (1.8). It got 4/14 tool hits and
  broke NPC tags.
* **mistral-nemo:12b**: never called a tool (0/14), leaked `[TOOL_CALLS]` text into the story, and wrote in a meta
  voice ("Great! Now…"). Narration 1.3, rules 12/15.
* **gemma3:12b**: Ollama's gemma3 template has no tool support (`does not support tools`), so it can't be the DM.
  Rules and referee JSON were fine, so it could still be a referee-only or recap model.

## Finding: the referee schema fix (shipped)

The first final run had every model failing the referee: only 1–2 of 10 rulings were valid, and the rest fell back
to the heuristic ruling. Ollama's constrained decoding lets a model skip *optional* objects, and `check` was
optional, so "check" verdicts arrived without a check. Making `check` required (the validator ignores it unless the
verdict is "check") fixed it for every model: **10/10 valid on the first try**, referee sense 68–81 %, and qwen3:8b
referee latency dropped from 7.3 s to 3.7 s because no repair round is needed.
Evidence: `runs/final-optional-check` (before) vs `runs/variant-reqcheck` and `runs/final` (after).
`--schema optional-check` reproduces the old behaviour.

## Re-running

```bash
# box: refresh fixtures from the production prompts/tools/schema (also bundles the real validator)
cd packages/host && npx tsx ../../scripts/llm-eval/export-fixtures.mts
# Omarchy (keys unset): copy scripts/llm-eval/{run.mjs,cases.mjs,fixtures*.json,referee-validate.mjs,tool-args.mjs,stream-filter.mjs,table-hints.mjs}, then
node run.mjs --models qwen3:8b,gemma4:12b --stamp <name>   # [--only tools,rules,freeform,narration,latency,voice]
# before/after: the same harness on an older prompt snapshot (git show <rev>:scripts/llm-eval/fixtures.json)
node run.mjs --models qwen3:8b --stamp <name>-before --fixtures fixtures-before.json --only tools,narration
# --legacy-tools: the old strict check (no coercion / repair / rescue)
# judge results/<name>/blind/samples.md blind → narration-scores.json, then open blind-key.json
node report.mjs results/<name>
```

Staggered runs into the same stamp rebuild one blind pack over all models (labels reshuffle, so judge after the last run).

## Gaps / next

* Quest acceptance → `journal_update` is still missed by all four models. A deterministic nudge (detect "we'll
  take the job" and add a table-app hint, the way rules grounding does) would probably fix it.
* gemma4's multi-tool fight turns still take 13–18 s in total. Streaming hides the narration part, but the tool
  rounds before the first word (up to ~15 s in the attack case) are still dead air. A "the DM is rolling…" status
  from the tool events, or running lookups in parallel, would help.
* If a model writes a few words of story and then calls a tool in the same round, those words show briefly and are
  then reset (documented in the streaming notes).
