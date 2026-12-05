# Saved bake-off runs (Omarchy, RTX 5070 Ti 12 GB, Ollama 0.35.1, 16k context, local only)

* `final/` — the published run (production prompts + schema). Table in `docs/llm-eval.md`.
* `final-optional-check/` — same run before the referee schema fix (`check` optional): referee JSON mostly fell back.
* `variant-reqcheck/` — freeform-only A/B that proved the fix (`check` required) for qwen3:8b and qwen3:14b.

Rebuild a table: `node scripts/llm-eval/report.mjs scripts/llm-eval/runs/final [narration-scores.json]`.

Round 4 (tool reliability + streaming, see docs/llm-eval.md → Round 4):
* `r4-before/`, `r4-before-extra/` — old prompts (c7e13d3 fixtures) through the new harness (coercion + repair).
* `r4/` — first prompt pass (+ rules + 16k latency). `r4b/` — few-shot that reused eval scenes (overfit, not used).
* `r4c/` (+ blind narration scores), `r4c-extra/`, `r4c-rep/` (determinism check) — de-overfit prompts.
* `r4d/` — final: de-overfit prompts + text tool-call rescue, all four models.

Round 5 (quest hint + follow-up, first-sentence hold; docs/llm-eval.md → Round 5):
* `r5/` — first pass (soft hint wording). `r5d/` — full tool + narration suite, qwen3:8b + gemma4:12b.
* `r5d-nohint/` — the two quest cases with `--no-hints`. `r5f-quest/` — quest cases after the empty-reply fix.
