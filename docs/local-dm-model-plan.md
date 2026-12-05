# Local DM model plan (QLoRA) — open licenses only

**Date:** 2026-10-05  
**Status:** Plan only — **no training run** in this change  
**Goal:** Improve Omarchy-local DM narration quality without shipping closed/commercial book text or non-open weights.

## Principles

1. **Open licenses only** for base models, adapters, and training data.
2. **Mechanics stay in Tableforge code** — fine-tunes teach *voice and pacing*, not dice/HP invention.
3. **Catalog lock remains** — training must not inject PHB/DMG/MM or other commercial TTRPG prose.
4. Cloud xAI path (box) is orthogonal; this plan is for **Omarchy local** quality.

## Recommended path: QLoRA on an open chat base

| Piece | Choice | License notes |
| ----- | ------ | ------------- |
| Base | Qwen3-8B Instruct (or Apache-2.0 / similarly open successor already used via Ollama) | Prefer Apache-2.0 / Tongyi Qianwen license as published for the checkpoint you pull |
| Method | **QLoRA** (4-bit base + LoRA adapters) | Adapter-only publish reduces redistribute risk |
| Train hardware | Omarchy RTX 5070 Ti 12GB | Target rank 8–16, seq ≤ 4k initially |
| Serve | Merge or load adapter in Ollama / llama.cpp | Keep OpenAI-compat `/v1` so host code unchanged |

Do **not** start from closed bases (e.g. proprietary weights without redistribution rights).

## Data (open / self-authored only)

Allowed sources:

- **Self-authored** session transcripts and beat cards (user/table owned).
- **CC-BY / CC0 / OGL/ORC/SRD-cleared** examples you already ship in catalogs (short ruling snippets only — not wholesale book dumps).
- Synthetic dialogues generated under a license that permits training, then human-edited.

Blocked:

- Scans or copies of PHB, DMG, MM, Adventurers League modules, or other commercial books.
- Scraped closed web fiction with unclear license.
- Other products' proprietary system text.

Suggested mix per example:

1. System prompt fragment (Tableforge immersive DM voice).
2. Short scene + player line.
3. Assistant reply that ends with a player ask; optional tool-call turns labeled as such.

Format: ShareGPT / OpenAI messages JSONL. Keep tool turns aligned with host tool schemas (`roll_dice`, etc.) so the model learns *when* to call tools, not fake numeric outcomes in prose.

## Training sketch (not executed here)

```text
1. Collect 200–2000 curated turns (quality > quantity).
2. Dedupe; strip PII; license audit.
3. QLoRA: lr ~1e-4, rank 8–16, alpha 16–32, dropout 0.05, 1–3 epochs.
4. Eval: blind A/B vs stock qwen3:8b on (a) beat length, (b) no meta-AI leaks,
   (c) tool call rate on combat prompts, (d) catalog fidelity (no foreign edition lore).
5. Export adapter; document base commit + hash; optional Ollama Modelfile.
```

Stop criteria: if eval shows invented HP/dice or edition bleed, fix data — do not “train harder” on bad labels.

## Integration with Tableforge

- Host already talks OpenAI-compat; swap `TF_LLM_MODEL` / Ollama tag only.
- Keep `think: false` / `reasoning_effort: none` for Qwen3-class local models.
- Cloud (`TF_LLM_*` → `api.x.ai`) remains the box default for agents; Omarchy stays local unless the operator opts in.

## Out of scope (this document)

- Running the fine-tune.
- Publishing weights to a public registry (needs a separate license + eval gate).
- Changing combat/dice engines.

## Next actions when approved to train

1. Freeze a data manifest with SPDX / provenance per file.
2. One QLoRA trial on Omarchy; write eval notes under `docs/research/`.
3. If win: ship Modelfile + adapter hash in runbook; bump RESUME.
