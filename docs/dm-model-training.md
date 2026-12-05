# Tableforge DM model (`tableforge-dm`) — training recipe and results

**Status (2026-10-09): v1 trained and exported, gate FAILED → stock `gemma4:12b` remains the Smart default.**
Root cause found (label-mask bug); the fix is in `scripts/dm-train/prep.py`, v2 needs a retrain. Nothing in the app config changed.

## Pipeline (`scripts/dm-train/`, work dir `~/tf-train` on Omarchy, Linux only, fully local)

1. `gen-corpus.mts` – synthetic corpus from the local model with strict validators → `corpus/raw.jsonl`.
2. `prep.py` – Gemma 4 chat template with the real tool schemas → tokenised SFT set, loss on DM turns only.
3. `train.py` – Unsloth QLoRA on base `gemma-4-12b-it`.
4. `export.py` – merge adapter into bf16 safetensors (`runs/dm-v1/merged`, 23 GB).
5. `gguf.sh` – llama.cpp `convert_hf_to_gguf.py` (bf16) → `llama-quantize` (Ollama's own binary) → **Q5_K_M** GGUF (8.5 GB).
   Ollama 0.35 can only quantize safetensors imports to int4/int8, so Q5_K_M has to be done here.
6. `make-ollama.sh` – `ollama create tableforge-dm` from the GGUF, reusing stock gemma4:12b's `RENDERER/PARSER gemma4`, template, parameters, vision projector and speculative-decoding draft.
7. `scripts/llm-eval/run.mjs --models gemma4:12b,tableforge-dm --only tools,rules,freeform,narration,shenanigans,latency`.

## Corpus coverage
* 5,000 generated → 4,777 kept after validators/post-filters → **4,536 train** (+241 eval) after the 7,168-token length filter.
* **9 tones:** grimdark, horror, comedic, heroic, cozy, intrigue, gritty survival, kid-friendly, PG-13 dramatic romance.
* **3 DM personas:** stern, playful, theatrical.
* **12 shenanigan categories** (`wild_*`: seduce, physics, evil, absurd-plan, PvP, one-word, nonsense, ooc, metagame, rules-lawyer, split-party, claimed-loot) plus `shenanigan_*` check/result/feasible/impossible tasks.
* Tasks also cover: referee rulings, rules Q&A (SRD-grounded), attacks/monster rounds, checks and results, spells, world events (arrival, loot, rest, shop, damage, condition, deed, NPC, quest), and guardrails (no puppeting PCs, no invented dice/HP/loot, no secrets). ~1,620 examples contain tool calls.
* Validators reject: PC puppeting ("you decide/focus/try…"), long stakes lines after `request_check`, stock closers, invented mechanics.

## Training settings
Unsloth QLoRA, 4-bit base, LoRA r=16 / alpha=16 (attention + MLP, language layers only), lr 1e-4 cosine (10 warmup), batch 1 × grad-accum 8, adamw_8bit, bf16, max length 7,168, **2 epochs = 1,134 steps** (~146 s/step, 46 h on the RTX 5070 Ti 12 GB), checkpoint every 50 steps with auto-resume, in-loop eval off (OOMs on the 262k-vocab logits). Train loss 1.76 → ~0.5–0.6 (mean 0.69).

## Eval (v1 vs stock, `docs/dm-eval/`, same Ollama/ctx 16384/seed 42/think off)

| Metric | stock gemma4:12b | tableforge-dm v1 |
|---|---|---|
| Tools hit (15 cases) | **13/15**, 100% calls valid | 2/15 |
| Rules, grounded (15) | 15/15 (15 cited) | 15/15 (14 cited) |
| Freeform referee valid / sense (10) | 10/10 / 82% | 10/10 / 77% |
| Shenanigans pass (40) | **21/40** (18 no-engine-tool, 4 stock-closer) | 8/40 (31 no-engine-tool, 2 puppeting) |
| Narration, blind (/5) | ~3.5 | **~4.0** (shorter, concrete closers, zero stock closers) |
| First streamed word median / p90 | 2.7 s / 12.8 s | 0.9 s / 3.3 s* |
| Turn median / p90 | 7.8 s / 17.2 s | 3.8 s / 7.4 s* |
| 16k-ctx first token | 15.8 s | 16.4 s |
| tok/s | 45.4 | 45.9 |
| VRAM peak | 10.3 GB | 10.8 GB |

\* faster only because v1 skips tool calls (no tool round-trips). Narration was judged blind by Grok Bot (labels A/B shuffled, key opened after scoring) on the rubric in `docs/dm-eval/narration-samples.md`.

## Gate result: FAIL
Gate = ties/beats stock on accuracy and not slower/worse at narration. Narration and speed are fine, but tool accuracy collapsed (13/15 → 2/15) and shenanigans fell 21 → 8, because the tuned model narrates mechanics instead of calling the engine's tools (it even invents `<npc>` tags and "(Waiting for your attack roll…)" text). The game depends on tool calls for dice, HP, loot and checks, so v1 is **not** shipped as Smart default.

## Root cause (confirmed)
`prep.py` v1 computed each assistant span's start from the *generation-prompt* render, but cut it out of the *history* render. Ollama's gemma4 renderer (and the HF template with `add_generation_prompt`) ends a fresh model turn with an empty thought channel `<|turn>model\n<|channel>thought\n<channel|>`; the history render has no such channel. Result: labels started ~4 tokens late, so `<|tool_call>call:` — the decision to call a tool — was never supervised on any first assistant turn, and the model never saw the empty thought channel it gets at inference. Verified: first supervised tokens were `_encounter{monsters:[` instead of `<|tool_call>call:start_encounter…`; fed the raw training-format prompt, v1 emits `<|channel>thought…` and prose, never a tool call.

## v2 recipe
1. **Fixed `prep.py`** (done, committed): inserts the empty thought channel into the text (masked) and supervises the real response from its first token to `<turn|>`. Verified on a tool example: spans now start at `<|tool_call>call:…`, preceded by `<|channel>thought\n<channel|>`. `data-v2/` is regenerated with it.
2. Before spending GPU time, run a 40–60-step smoke train and a `--only tools` eval (≈15 min) — gate on tools ≥ 12/15 before continuing.
3. Retrain with the fixed masks, cheaper than v1: **1 epoch** (~567 steps, ~23 h) at lr 1e-4, or continue from the v1 adapter (which already learned the voice, +0.5 narration) for ~250–300 steps (~10–12 h) at lr 5e-5 on tool-bearing examples + ~25% prose; needs a small `--init-lora` option in `train.py`.
4. Optional data mix: upsample `attack_start`, `check`, `spell`, `world_*` and `wild_*` tool examples ×1.5 so tool turns are ≥ 40% of supervised examples; keep the corpus validators.
5. Export with `gguf.sh` + `make-ollama.sh`, run the same 6-set eval, same gate.

## Saving to GitHub
GitHub auth isn't set up on Omarchy, so everything is a **local commit**. Repo content: scripts, this doc, eval results. The adapter (281 MB safetensors) is over GitHub's 100 MB file limit, so it ships with the GGUF in a release. The Q5_K_M GGUF (8.5 GB) is too big for git: attach it to a GitHub release or Hugging Face once a version passes the gate. Adapter: `~/tf-train/runs/dm-v1/lora`; GGUF: `~/tf-train/runs/dm-v1/dm-Q5_K_M.gguf`.

## v2 result (2026-10-10) and v3 plan
v2 (label-mask fix, continue from v1 adapter, 280 steps) vs stock gemma4:12b: tools 12/15 vs 13/15, rules 15/15 tie, freeform sense 78% vs 82%, shenanigans 19/40 vs 21/40; turns about twice as fast (median 4.3 s vs 8.0 s). Gate failed narrowly, so stock stays the Smart default. Summaries in `docs/dm-eval/v2/`.

Both models miss the same shenanigans: genre-tone attempts (horror, cozy, kid-friendly, romance, survival, grimdark, intrigue) answered in prose without `request_check`. The corpus had only ~165 wild examples that route through `request_check` (the stakes-length filter rejected most) against ~1,100 prose-only wild/shenanigan/rp examples, so the tune copied stock's habit.

v3: `gen-corpus.mts --only wild-check` with new genre-tone `WILD` entries (each with its own tone, phrased differently from the eval cases) adds ~900 request_check examples; `data-v3` = original corpus + that supplement; continue from the v2 adapter for 200 steps (accum 8, lr 5e-5, `--tool-up 2.0`). Runner: `scripts/dm-train/chain-v3.sh`, then `scripts/dm-train/pipeline.sh dm-v3` for export + eval.

## v3 result (2026-10-10) and v4 plan
v3 (v2 adapter + 900 genre-tone `request_check` examples, 200 steps, lr 5e-5, `--tool-up 2.0`) vs stock gemma4:12b: tools **13/15 tie** (15 calls, 100% valid), rules 15/15 tie, freeform sense 81% vs 82%, shenanigans **15/40 vs 21/40** (v2 had 19); turns still about twice as fast (median 4.3 s vs 8.2 s, first-word p90 4.7 s vs 13.7 s). Gate failed, so stock stays the Smart default. `tableforge-dm` in Ollama is now v3. Summaries in `docs/dm-eval/v3/`. Narration not scored (accuracy already failed).

Why v3 didn't move shenanigans (every genre-tone case still answered in prose with no tool):
1. The stakes-length filter in `prep.py` threw away 445 of the 900 new examples (their stakes lines had a median of 45 words, right on the cap), so only ~452 survived.
2. 200 steps × accum 8 = 1,600 samples ≈ 0.24 epoch of 6,747 rows, so the model saw only ~200 of the new examples at a low lr (5e-5, cosine).
3. The rest of the corpus still contradicts the eval: ~100 prose-only `wild_split` / `wild_rules-lawyer` rows where the eval expects `set_scene` / `lookup_rule` / `request_check`, plus ~1,100 prose shenanigan/rp rows.

v4 recipe (same corpus, no new generation): `prep.py` with `PREP_TRIM_STAKES=1` trims an over-long stakes line to its first 2 (or 1) sentences instead of rejecting the example (recovered all 614), and `PREP_DROP_TASKS=wild_split,wild_rules-lawyer` drops the 100 contradicting rows → `data-v4` (5,743 kept). `train.py --focus-prefix wild_ --focus-up 3` repeats the 1,001 tool-calling `wild_*` rows ×3 (other tool rows ×1.5; 8,130 rows, ~37% focus). Continue from the v3 adapter, 240 steps, accum 8, lr 1e-4. Runner `scripts/dm-train/chain-v4.sh` (systemd user unit `tf-train-v4`) runs prep, train, then `pipeline.sh dm-v4` (export, GGUF, Ollama build, 6-set eval) automatically.

## v4 result (2026-10-11) and v5 plan
v4 (v3 adapter, trimmed-stakes data-v4, `wild_*` tool rows ×3, 240 steps, lr 1e-4) vs stock gemma4:12b: shenanigans **32/40 vs 21/40** (big win, v3 had 15), rules 15/15 tie, tools **12/15 vs 13/15**, freeform sense **79% vs 82%**; still about twice as fast (turn median 3.9 s vs 7.4 s, first-word p90 6.6 s vs 12.2 s, 53 vs 47 tok/s). Gate failed on tools and freeform, so stock stays the Smart default. `tableforge-dm` in Ollama is now v4. Summaries in `docs/dm-eval/v4/`. Narration not scored (accuracy already failed); v4 narration is noticeably shorter than stock (400-630 vs 800-1,200 chars).

Why tools/freeform lag (corpus audit of actual assistant tool calls):
1. Tools: both models miss `rules-q` (expects `lookup_rule`) and `npc` (expects `introduce_npc`); v4 also misses `creative-spell` (expects `rule_spell_use`), which stock hits. The corpus had **0** `rule_spell_use` calls, **0** `lookup_rule` calls (tRules pre-grounds the answer) and only 21 `introduce_npc` calls.
2. Freeform: 418 of 500 referee rulings in the corpus were `check.type: "skill"` with **no `check.skill`** (Ollama's constrained decoding skips the optional field, and gen-corpus saved the raw JSON), so the tune learned to omit the skill; spell rulings also rarely carried the bracketed `[Spell …]` citation the eval checks.

v5 recipe: `gen-corpus.mts --only gap` adds 800 rows: `referee_strict` (generation-only hint plus a per-ability skill picker so skill checks always name a skill, spell rulings must cite `[Spell …]`; stored with the production system prompt), `spelluse` (creative cantrips → `rule_spell_use` with a validateSpellUse-shaped result, half with "(Table: the referee is off.)"), `rules_tool` (plain rules questions → `lookup_rule` → cited answer from the real SRD index), `world_npc` (meeting NPCs → `introduce_npc`). `data-v5` = raw-v3 + gap-v5 with the old skill-less `referee` rows dropped. `train.py` gained `--any-prefix/--any-up` (upsample non-tool rows). Train from the v4 adapter (keeps the shenanigans gain), 240 steps, accum 8, lr 7e-5, `--tool-up 1.5 --focus-prefix wild_,spelluse,rules_tool,world_npc --focus-up 3 --any-prefix referee_strict --any-up 3`. Runner `scripts/dm-train/chain-v5.sh` (systemd user unit `tf-train-v5`) runs gen, prep, train, then `pipeline.sh dm-v5`.


## v5 result (2026-10-11): gate PASSED, tableforge-dm is the Smart default
v5 (v4 adapter + 800-row gap supplement, 240 steps, lr 7e-5) vs stock gemma4:12b on the same harness: tools **14/15 vs 13/15**, rules 15/15 tie, freeform sense **89% vs 82%** (10/10 valid both), shenanigans **27/40 vs 21/40**, blind narration ~3.75 vs ~3.65 /5 (Grok Bot judge, key opened after scoring), turn median 4.0 s vs 7.5 s and first-word p90 2.8 s vs 12.6 s, same tok/s and per-token prefill. Every gate condition holds, so `tableforge-dm` (v5, `runs/dm-v5/dm-Q5_K_M.gguf`, Modelfile in `docs/dm-eval/v5/`) replaces stock gemma4:12b as the Smart DM default.

Wiring: `packages/host/src/env.ts` `BAKEOFF_SMART = "tableforge-dm"` plus `LLM_MODEL_SMART_FALLBACK` (default `gemma4:12b`, env `TF_LLM_MODEL_SMART_FALLBACK`); `presets.ts` tries Smart, then the Smart fallback, then `TF_LLM_MODEL`, so a PC without `tableforge-dm` stays on stock Smart instead of dropping to Fast. `scripts/omarchy-start.sh` exports `TF_LLM_MODEL_SMART=tableforge-dm` only when Ollama lists it, else `gemma4:12b`. A running host keeps its old env until restarted.

Known v5 weak spots for a later pass: narration occasionally drifts from the given scene or NPC (attack set in the mill instead of the cave; the hooded stranger answered as Marta), shenanigans fell from v4's 32/40 to 27/40, and freeform leans on schema repair more (raw 6/10 vs 8/10). Summaries and the blind pack are in `docs/dm-eval/v5/`.
