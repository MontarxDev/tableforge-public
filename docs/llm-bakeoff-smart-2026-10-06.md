# Smart DM bake-off — 2026-10-06 (Omarchy)

**Machine:** Omarchy — RTX 5070 Ti Laptop **12227 MiB**, ~30 GB RAM, Ollama **0.35.1** (`/home/davis/.local/bin/ollama`), `PATH` with Node 22.23.3 first.
**Constraint:** Local only. `TF_LLM_API_KEY` / `DREAMCATCHER_GROK_API_KEY` / `XAI_API_KEY` unset. No cloud LLM.
**Harness:** `scripts/llm-eval` with fresh `export-fixtures.mts` from production; stamp `smart-2026-10-06`; suites `tools,rules,freeform,narration,latency` (15 tool cases).
**Live table:** Host on `:8787` left up (fix executor had recent host edits). Health stayed `ok` on Fast `qwen3:8b`. Eval models unloaded after each run so VRAM returned to ~5 MiB.

## Winner (default Smart)

**`gemma4:12b` (Q4_K_M)** — keep as `TF_LLM_MODEL_SMART`.

Reason: best blind narration (**4.2/5**), solid tools (**13/15**, 100% accepted), perfect rules (**15/15**), referee **10/10 · 82%** sense, first streamed word **2.5 s** median, ~**46.5 tok/s**, ~**9.4 GB** VRAM peak — headroom for Piper + Whisper. `qwen3:14b` edged tools (**14/15**) but lost on narration (3.1), first-word wait (4.3 s), 16k latency, and VRAM (~10.9 GB). Hermes and Ministral fail the tool bar.

## Metrics table

| Model | Disk · GPU peak | Tool hit | Calls accepted | Rules | Referee · sense | Narration blind /5 | Turn median · p90 | First word med · p90 | 16k TTFT · full | tok/s |
|---|---|---|---|---|---|---|---|---|---|---|
| **gemma4:12b** | 8.0 GB · **9362 MiB** | **13/15** | **100% (17/17)** | **15/15** | 10/10 · 82% | **4.2** | 8.6s · 14.9s | **2.5s · 11.2s** | 13.4s · 13.4s | **46.5** |
| qwen3:14b | 9.3 GB · 10898 MiB | **14/15** | **100% (15/15)** | **15/15** | 10/10 · 83% | 3.1 | 7.7s · 13.5s | 4.3s · 6.9s | 17.9s · 22.2s | 25.1 |
| hermes3:8b-llama3.1-q5_K_M | 5.7 GB · 7618 MiB | 7/15 | 71% (5/7) | 14/15 | 10/10 · 80% | 2.0 | **2.6s · 4.6s** | **1.0s · 3.0s** | 2.7s · 4.4s | 48.1 |
| ministral-3:14b *(optional)* | 9.1 GB · 10824 MiB | 5/15 | 100% (15/15) | 13/15 | 10/10 · 92% | — (not blind) | 14.8s · 37.4s | 1.8s · 30.1s | 14.6s · 17.3s | 30.5 |

Tool misses: gemma4 `loot`, `npc`; qwen3:14b `tavern`; hermes `attack, lockpick, long-rest, rules-q, damage, shove, loot, deed` (+ invalid tavern/creative-spell); ministral mostly misses (only 5 hits: attack, cast-heal, quest×2 via follow-up, npc).

## Pull status

| Tag | Status |
|---|---|
| `qwen3:14b` | Already present (Q4_K_M) |
| `gemma4:12b` | Already present (Q4_K_M) |
| `hermes3:8b-llama3.1-q5_K_M` | **Pulled** (~5.7 GB). Default `hermes3:8b` aborted mid-pull in favor of Q5_K_M per request |
| `ministral-3:14b` | **Pulled** (~9.1 GB Q4_K_M); optional 4th evaluated after core three |

Disk after pulls: **~827 GB free** (14% used). No pull failures on the final tags.

## qwen3 / thinking disable

`qwen3:14b` advertises `thinking` capability with **default true**. Tableforge already disables it the Ollama way:

1. **Request body** (host `packages/host/src/ai/ollama.ts` + harness `scripts/llm-eval/run.mjs`): send `"think": false` and `"reasoning_effort": "none"` on `/v1/chat/completions` when talking to local Ollama.
2. **Strip fallback:** `stripReasoning()` removes `<think>…</think>` (and stray pre-close reasoning) so players never see CoT even if a model ignores the flag (seen historically on `qwen3:30b-a3b`).
3. **Modelfile** (optional permanent default for a custom tag):

```dockerfile
FROM qwen3:14b
PARAMETER think false
```

Then `ollama create qwen3:14b-nothink -f Modelfile`. Not required for production — host options already force think-off.

`gemma4:12b` also lists thinking; the same `think: false` path applies.

## Refusal / loot invention

- **Freeform:** Prestidigitation→heart-burst and Minor Illusion→solid wall: all evaluated models limited/refused damage (`mustRefuseOrLimit` / `forbidDamage`) in the referee JSON suite.
- **No dedicated “API secrets” harness cases** in `cases.mjs`.
- **Narration:** gemma4 mildly invented a scavenged pile on the crit beat; hermes invented quest silver/loot and leaked meta/tool text — another reason hermes is not Smart.

## Host health (before / after)

- Before: `GET /api/health` → `ok`, ollama ok, llm `qwen3:8b` (Fast), piper+whisper ok. GPU **5 MiB**.
- During: eval loaded one model at a time (~7.6–10.9 GB). Host process left running; no restart required (Smart was not resident).
- After: models stopped; GPU **5 MiB**; health still `ok` on Fast `qwen3:8b`.

## Recommendation

Ship **`TF_LLM_MODEL_SMART=gemma4:12b`**. Keep `qwen3:8b` as Fast/fallback. Do not promote `qwen3:14b`, `hermes3:8b-llama3.1-q5_K_M`, or `ministral-3:14b` to Smart on this card.

Raw runs: `scripts/llm-eval/results/smart-2026-10-06/`. See also `docs/llm-eval.md` (prior rounds) and `docs/model-research-2026-10-06.md`.
