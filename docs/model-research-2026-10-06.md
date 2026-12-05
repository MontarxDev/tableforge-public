# Tableforge local DM model research — 2026-10-06

**Machine:** Omarchy — NVIDIA GeForce RTX 5070 Ti Laptop GPU (**12227 MiB**), ~30 GiB RAM (~18 GiB available at check), Linux, Ollama **0.35.1** (`/home/davis/.local/bin/ollama`).
**Constraint:** Smart-only (drop Fast full-DM). No app-code changes, no large pulls, no cloud LLM keys in this pass.
**Sources:** live Omarchy inventory (`ollama list`, `nvidia-smi`), existing `docs/llm-eval.md` + `docs/local-dm-model-plan.md`, plus public web research (Ollama library / tool-calling guides, Unsloth docs, 12GB VRAM roundups, RP GGUF cards, CC/SRD notes).

---

## 0. What Omarchy already knows (do not re-learn)

Pulled today:

| Tag | Disk size | Notes from prior bake-off |
| --- | --- | --- |
| `gemma4:12b` | 8.0 GB | **Current Smart winner** — blind narration **4.0/5**, tools **15/15** after round 5, ~45 tok/s class, ~9.4 GB VRAM, first streamed word ~1.8–2.7 s median |
| `qwen3:8b` | 5.2 GB | Fast preset — tools **11/15**, narration **~2.7–3.0/5**, ~54 tok/s |
| `qwen3:14b` | 9.3 GB | Tools improve after prompts, but narration **2.8** (stock/short); 16k first-token **~16 s**; fills card |
| `qwen3.5:9b` | 6.6 GB | Fast, but narration **1.8** (ramble / invent lore); weak tools |
| `mistral-nemo:12b` | 7.1 GB | **0/14 tools**, meta voice, narration **1.3** — reject for full DM |
| `gemma3:12b` | 8.1 GB | Ollama template **does not support tools** — referee/rules only |
| `qwen3:30b-a3b` | 18 GB | Partial GPU (~54%); **34 s** median turns — reject |
| `nomic-embed-text` | 274 MB | Embeddings (keep) |

**Implication:** On this exact card and harness, **stock picks already better than `gemma4:12b` at narration+tools are scarce**. The win this week is (a) commit Smart-only on `gemma4:12b`, (b) try a short list of *untested* tool/RP specialists, (c) stand up a LoRA data pipeline for voice + tool discipline — not “pull a bigger dense model.”

---

## 1. Top drop-in Ollama models for a 12 GB card (Q4_K_M class)

Sizing rule for Omarchy: leave headroom for KV cache + Piper/Whisper. Prefer weights **≲ 8–9 GB on disk** so 16k-ish context stays on GPU. RTX 5070 Ti Laptop is bandwidth-strong vs a 3060; expect **~1.3–1.6×** the 3060 tok/s figures cited below when fully resident.

| # | Pull tag | ~Disk | Fits 12GB? | Expected tok/s (order-of-magnitude) | Tool-calling reputation | Narration / DM fit | Try? |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| 1 | `gemma4:12b` | 8.0 GB | Yes (~9.4 GB VRAM @ TF load) | **~45 t/s** measured on Omarchy | Native tools; TF harness **15/15** after rounds 4–5; occasional `journal_update` parse quirks (mitigated) | **Best blind prose** in bake-off (4.0/5) | **Keep as Smart** |
| 2 | `llama3-groq-tool-use:8b` | ~4.7 GB | Yes, lots of headroom | ~50–70 t/s class on this card (est.) | Highest published small BFCL (~89% Jul 2024); purpose-built schema following | Older Llama-3 brain; prose likely flatter than gemma4 | **Yes — tools stress test** |
| 3 | `hermes3:8b` or `hermes3:8b-llama3.1-q4_K_M` | ~4.5–5 GB | Yes | ~50–65 t/s est. | Strong agent / `<tool_call>` culture; Ollama tools-tagged | Better “agent DM” than pure RP; worth A/B vs gemma4 on tool hit + voice | **Yes** |
| 4 | `command-r7b:7b` | ~4–5 GB | Yes | ~55–70 t/s est. | Cohere family trained for multi-step tools + grounded RAG | Good for `lookup_rule` / catalog grounding; narration TBD | **Yes** |
| 5 | `llama3.1:8b` | ~4.9 GB | Yes | ~50–60 t/s (3060 ~50–60; this card higher) | Mature Ollama tools path; willitcall-style matrices are decent | Solid baseline; rarely beats gemma4 on fantasy prose | Optional control |
| 6 | `orieg/gemma3-tools:12b-ft` | ~7.3 GB | Yes | ~30–40 t/s class | Community QLoRA on Gemma-3-12B for XML tool tags; high tool accuracy claims | Base is gemma3 (weaker native Ollama tools); may help if stock gemma3 was only blocked by template — **verify `capabilities` includes tools** | Conditional |
| 7 | `qwen3:14b` | 9.3 GB | Tight at 16k | **~28 t/s** measured | Tools OK after TF coercion (**12/14** r4) | Narration loses to 8b/gemma4; latency hurts | Already rejected for Smart |
| 8 | `qwen3.5:9b` | 6.6 GB | Yes | **~52 t/s** measured | Tools mediocre | Lore invention — bad DM | Reject for full DM |

**Do not chase on 12 GB for full-DM:** `gpt-oss:20b` (~14 GB loaded), `gemma4:26b`, `qwen3.6/3.8:27b`, `mistral-small:22b+`, `command-r:35b`, Loki 70B — need 16–48 GB or heavy offload (single-digit tok/s).

**Concrete pull list for next bake-off only (when approved — not done here):**

```bash
ollama pull llama3-groq-tool-use:8b
ollama pull hermes3:8b
ollama pull command-r7b:7b
# optional controls / RP (section 2)
ollama pull llama3.1:8b
```

Re-run `scripts/llm-eval` tools + blind narration only; keep `gemma4:12b` as baseline.

---

## 2. Existing RP / storytelling finetunes worth trying

These optimize for atmospheric prose / character chat. **Most are weak or unproven on native Ollama tool_calls** — treat as narration A/B or as LoRA *style* references, not drop-in Smart replacements unless the eval harness proves tools.

| Model | How to get | Size | Why try | Caveats |
| --- | --- | --- | --- | --- |
| **Natsumura storytelling RP** | `ollama pull Tohur/natsumura-storytelling-rp-llama-3.1:8b-Q4_K_M` (or `:8b-Q4_K_S`) | ~8B / ~4–5 GB | Explicit storytelling/RP SFT on Llama 3.1; up to 128k ctx claimed | Uncensored / high-compliance — bad default for a product DM; tools unknown |
| **Chronicle Narrator** | HF GGUF `GWsuryaYT/chronicle-narrator-gguf` → Modelfile / `ollama create` | 8B | Built for RPG narration + world-state JSON; Ollama-oriented | Experimental; may hallucinate lore; JSON not Tableforge tool schemas |
| **Llama 3.1 8B assertive RP (v3)** | HF `samunder12/llama-3.1-8b-roleplay-jio-gguf` (Q4_K_M) | 8B | Multi-turn RP coherence | Short ctx (4k listed); persona skew; not tool-native |
| **MARS Gemma3 28B** | Community Ollama quants (Q3_K_S etc.) | 28B | Strong RP claims | Needs **16GB+** at usable quant/ctx — **out of budget** for full-resident Smart |
| **Loki-v2 70B** | HF GGUF (CrucibleLab) | 70B | Explicit DM modes (consequences, don’t speak for PC) | Far too large; use as **prompt/data inspiration only** |

**Practical take:** One RP pull (Natsumura or Chronicle) is enough to measure whether gemma4’s 4.0 narration ceiling is style-limited. If RP prose wins but tools crater, distill that style into **your own LoRA** on a tools-capable base — don’t ship the RP model as Smart.

---

## 3. Easy fine-tune GitHubs — what fits 12 GB LoRA best

| Framework | GitHub / docs | 12 GB QLoRA fit | Speed | Export → Ollama | Verdict for Omarchy |
| --- | --- | --- | --- | --- | --- |
| **Unsloth** | [unslothai/unsloth](https://github.com/unslothai/unsloth); docs: GGUF + Ollama export | **Best.** Official mins: **8B QLoRA ~6 GB**, 14B ~8.5 GB. RTX 50 / Blackwell supported (CUDA 12.8+). Community RTX 5070 guides: 7–8B QLoRA ~8–10 GB peak | Claimed **2–5×** vs vanilla PEFT | First-class `save_pretrained_gguf` / Modelfile → `ollama create` | **Primary choice** (user suspicion correct) |
| **LLaMA-Factory** | [hiyouga/LLaMA-Factory](https://github.com/hiyouga/LLaMA-Factory) | QLoRA 7–8B often quoted ~6–16 GB depending on seq/batch; WebUI friendly | ~1× baseline | GGUF export available; more knobs | Good if you want Board UI / DPO later; heavier than Unsloth on one card |
| **Axolotl** | [axolotl-ai-cloud/axolotl](https://github.com/axolotl-ai-cloud/axolotl) | YAML-first; multi-GPU strength; single-12GB QLoRA possible but less “squeeze” optimized | ~1× | Export via merge + llama.cpp | Overkill for first 1–5k-example Omarchy run |

### Rough hours for ~1–5k dialogue examples (8B QLoRA, Unsloth, seq ≤2–4k)

| Dataset size | Epochs | Ballpark wall-clock on RTX 5070-class 12GB |
| --- | ---: | --- |
| ~1k turns | 2–3 | **~0.5–2 hours** |
| ~2–3k | 2–3 | **~2–5 hours** |
| ~5k | 1–3 | **~4–10 hours** |

(Order-of-magnitude from Unsloth/consumer-GPU writeups; actual time depends on seq length, packing, and whether you train 8B vs 12B.) Gemma-4-12B / 14B QLoRA is **possible but tight** (grad checkpointing, batch=1, short seq); start on **Qwen3-8B or Llama-3.1-8B** instruct, not the full Smart 12B.

### Export path (Unsloth → Ollama)

1. Train QLoRA adapters (`r=8–16`, `alpha=16–32`, dropout ~0.05, lr ~1e–4, 1–3 epochs).
2. Merge or keep adapter; `save_pretrained_gguf(..., quantization_method="q4_k_m")` (or Q8_0 for a quality check).
3. Use Unsloth-generated **Modelfile** (must match **same chat template + EOS** as training — #1 failure mode for gibberish in Ollama).
4. `ollama create tableforge-dm -f Modelfile` → point `TF_LLM_MODEL_SMART` at the new tag.
5. Re-run `llm-eval` tools + blind narration + negative suites before shipping.

**Omarchy readiness gap:** `python3` is present; **PyTorch is not installed yet**. Expect a one-time setup: CUDA-matched torch + `pip install unsloth` (Blackwell: prefer docs’ current install line / CUDA 12.8+ toolkit). Training is realistic after that install — not zero-setup today.

---

## 4. Recommended path

### Decision: **both** (swap/confirm stock this week **and** start LoRA pipeline)

| Horizon | Action | Why |
| --- | --- | --- |
| **This week** | Smart-only → **`gemma4:12b`**. Drop Fast full-DM (`qwen3:8b`) from product path (keep as emergency fallback env if desired). Optionally A/B **one** untested tool model (`llama3-groq-tool-use:8b` or `hermes3:8b`) in the existing harness — **do not pull all at once**. | Bake-off already proved gemma4; Fast loses mechanics; unverified “better” models need TF metrics, not blog tok/s |
| **Next 1–2 weeks** | Stand up **Unsloth QLoRA** on Omarchy; collect **1–2k** high-quality turns before any long train | Voice + tool *discipline* is the gap blogs won’t fix; 12GB is enough for 8B QLoRA |
| **Defer** | Fine-tuning gemma4:12b itself; public publish of weights; Axolotl multi-GPU | VRAM/complexity; license/eval gate |

### Minimal data recipe (SRD-grounded DM turns)

Target format: ShareGPT / OpenAI messages JSONL aligned with host tool schemas (`roll_dice`, `lookup_rule`, `start_encounter`, `apply_damage`, `journal_update`, `introduce_npc`, `open_shop`, `set_scene`, `record_deed`, `award_loot`, `rule_spell_use`, …).

**Positive mix (~70%):**

1. Short scene + player line → assistant narrates (2–6 sentences, sensory, ends with a clear player ask).
2. Same beat with **correct tool_calls** then narration after tool results (never invent die totals / HP in prose).
3. Rules questions → `lookup_rule` then answer **only** from returned SRD 5.2.1 / 5.1 catalog snippets + attribution-safe paraphrase.
4. Quest accept / shop / NPC / rest / loot → the tools TF already hints for.

**Negative / preference examples (~30%):**

| Failure mode | Teach the model to… |
| --- | --- |
| **Secret leaks** | Refuse to reveal hidden DC, trap, or monster HP; narrate uncertainty / ask for a check |
| **Speaking for PCs** | Never decide PC dialogue, feelings, or actions — only world + NPC reactions to stated PC actions |
| **Fake SRD lines** | No invented spell names, monster stats, or “PHB p.XX”; if unsure, call `lookup_rule` or say the catalog doesn’t list it |
| **Meta / AI voice** | No “As an AI…”, no `[TOOL_CALLS]` leaked into narration, no OOC coaching |
| **Dice in prose** | No “you roll a 17”; call `roll_dice` / accept engine results |
| **Edition bleed** | Stay inside the campaign catalog lock (5.2.1 vs 5.1) |

**Provenance:** Self-authored + synthetic-then-human-edited + short SRD-cleared snippets already in catalogs. **Block** PHB/DMG/MM / AL modules / scraped closed fiction (matches `local-dm-model-plan.md`).

**Eval gates before merge:** blind narration vs gemma4; tool hit ≥ gemma4 on the 15-case suite; zero secret/PC-speech/fake-SRD on a fixed negative pack; no invented combat numbers.

---

## 5. Risks

| Risk | Detail | Mitigation |
| --- | --- | --- |
| **Overfitting** | Few-shot / tiny SFT copies names & scenes (already seen in eval `r4b`) | Diverse situations; hold-out eval; 1–3 epochs max; stop if HP/dice invention rises |
| **License — SRD in training** | SRD 5.1 / 5.2.x under **CC-BY-4.0** — training generally OK with **attribution** when sharing model/data; commercial PHB/etc. still forbidden | Manifest SPDX + Wizards SRD attribution text; only CC-BY SRD text; adapters preferred over full weight dumps |
| **License — base / Unsloth** | Prefer Apache-2.0 / openly redistributable instruct bases (Qwen3, Llama community terms, Gemma terms as applicable) | Follow `local-dm-model-plan.md` open-license principle; read each base card before publish |
| **VRAM OOM** | Inference: 14B @ 16k + browser + TTS; Training: batch too high / long seq / 12B base | Inference: keep Smart on gemma4 or 8B LoRA; Training: batch=1–2, grad accum, checkpointing, seq≤2–4k, paged AdamW 8-bit |
| **Maintenance** | Custom GGUF drifts from host prompts/tools; Ollama template mismatch → gibberish | Pin base hash + adapter hash in runbook; re-eval on every prompt/tool schema change; one Modelfile owner |
| **RP models** | Uncensored / NSFW / speaks-for-user habits | Never default product Smart to community RP without eval + safety pass |
| **False upgrade hope** | Web “best 12GB” lists crown qwen3:14b for IQ — **TF bake-off already showed worse DM narration** | Trust harness metrics over generic leaderboards |

---

## 6. Bottom line

1. **Smart-only model for this week:** keep **`gemma4:12b`**. Fast full-DM (`qwen3:8b`) is correctly dropped for quality.
2. **Likely stock upgrades** are *specialists* (`llama3-groq-tool-use:8b`, `hermes3:8b`, `command-r7b:7b`), not a larger dense generalist on 12 GB — validate with `llm-eval` before swapping Smart.
3. **Fine-tune on Omarchy: YES** — Unsloth QLoRA on an **8B** open instruct base is the realistic path; expect hours not days for 1–5k examples after torch/Unsloth install; export to GGUF/Ollama is supported.
4. **Do both:** lock gemma4 now; build the LoRA dataset + Unsloth env next — that is how you beat gemma4’s narration *without* leaving the card.

---

## Appendix — live check notes (2026-10-06 ~17:13 CT)

- `nvidia-smi`: RTX 5070 Ti Laptop, **12227 MiB**, driver 610.57.04, idle ~5 MiB used.
- `ollama list`: models as in §0; version 0.35.1.
- Docs present: `docs/llm-eval.md`, `docs/local-dm-model-plan.md`.
- Repo had **other dirty worktree files** at research time; this document is additive docs-only.
- No models pulled, no app code changed, no cloud keys used in this research pass.
