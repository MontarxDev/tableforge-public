# Long-session DM memory

Branch `long-session-memory`. Research and plan: `research/tableforge-long-session-memory.md` (box). Code: `packages/host/src/ai/memory/`.

The engine owns memory. Each turn it builds a memory block with a fixed token budget. The model reads that block and can call `recall` and `quest_clock`. The canon ledger is the source of truth, and summaries are only retrieval aids.

## Prompt layout (cache-friendly)

1. **System 0, the stable head:** persona, rules, function examples, voice, table guidance, and the bible/outline **digest** (capped). It is identical from turn to turn, so Ollama reuses its KV prefix.
2. **System 1, memory + volatile:**
   - `MEMORY` sections:
     - `## SCENE CARD` (place, mood, last beat)
     - `## PRESENT` (named NPCs in this scene; "a stranger is someone new")
     - `## PARTY` (one line per PC)
     - `## ACTIVE QUESTS & CLOCKS`
     - `## SESSION SO FAR` (synopsis + previous scene)
     - `## RECALLED`
     - `## RECENT TABLE` (verbatim, every player)
   - Also in System 1: the speaker's sheet, the table log, the journal, overrides, the spotlight, a needs-roll cue, mood/map/adventure/canon/art, rules grounding, and the limits reminder.
3. **User:** the player's message (pinned).

The section headers are stable on purpose, so the v7 fine-tune can learn them.

`TF_MEMORY=off` restores the old single-system prompt for A/B tests.

## Pieces

| Phase | File | What |
|---|---|---|
| M0 | `tokens.ts`, `overflow.ts` | chars÷3.6 estimate. `TF_NUM_CTX` (default 16384) sets the budget, minus the output reserve. The guard runs before **every** model call: it compacts old tool results, then drops RECALLED, then trims RECENT TABLE, then shortens old tool args. The head and the player message are never touched. Events: `memory_budget` (per-section sizes, router decision, memory ms), `memory_overflow_guard`, `llm_usage` (real `prompt_tokens` when the server returns usage). |
| M1 | `router.ts` | `TurnRouter` interface with two backends: **rules** (default) and **laya** (`TF_ROUTER=laya`, localhost CPU sidecar, falls back to rules on error or timeout). One call decides the tool groups, needs-roll, the recall level (none, normal, or deep) and the remember filter (decision, reference, quest, or smalltalk, plus importance). The model may still call an off-route tool, and it's validated against the full list. |
| M2 | `block.ts` | Recent multi-player window (newest first under budget, player lines whole, DM lines clipped), party roster, real scene card, bible/outline digest. |
| M3 | `store.ts`, `facts.ts` | `memory_items` (turn / fact / summary / synopsis) with `visibility` = `table` \| `dm` \| `player:<userId>`, `valid_from`, `invalidated_at` and `superseded_by`. Facts are entity · attribute = value. **Fact replacement:** the same entity and attribute, plus either a single-valued slot (status, location, holder, disposition…) or nomic cosine ≥ 0.82, marks the old fact replaced. `FactReconciler` is swappable (`TF_RECONCILER=laya`). `memory_clocks`: Blades-style clocks (the `quest_clock` tool; secret clocks are DM-only). |
| M4 | `summaries.ts` | Scene summaries at `set_scene` / `adventure_scene` / `end_encounter` / `take_rest` / every 25 turns. They use JSON-schema output at temperature 0.2 and run **only when no DM turn is running** (idle `TF_SUMMARY_IDLE_MS`, default 4 s; with `OLLAMA_NUM_PARALLEL=1` they queue behind play). Claims go through `contradictions()` against the canon ledger and live facts. On a conflict the ledger is kept, the sentence is cut from the summary, and a `dm_memory_conflict` event is written (`flagged:true` in human co-pilot mode, so it reaches the human DM). The rolling synopsis is capped at about 800 tokens. |
| M5 | `recall.ts` | BM25 (proper nouns) plus nomic-embed-text, fused with RRF, then scored 0.25·recency + 0.3·importance + 0.45·relevance. Your own private memories get a small boost when you ask "what do I know". The **privacy filter runs before ranking.** Deep recall expands the query with the entities found in the first pass. `recall` tool. |
| eval | `src/eval/six-hour-table.ts`, `src/cli/long-session-eval.ts` | Deterministic Six-Hour Table: 10 players, 12 scenes, 900 turns, 60 needles (table / private / update / clock / bait), and probes at 15/60/180/360 min. |

Whispers (`dm_whisper`) become `player:<id>` memories and appear only on that player's own turns (approved default: strictly hidden).

The memory turn writer applies the remember filter to both sides. Small talk is never stored, and questions aren't stored as facts. DM narration is stored only when it carries names, numbers, quotes or facts.

`memory_items` is **not** snapshotted by the AI-turn undo log (embeddings make it heavy). Instead, each AI-log entry is linked to its memory turn (`memory_ai_turns`). Undo or overrule soft-deletes the turns and facts written in that turn (`deleted = 1`) and restores any facts they had replaced. `memory_clocks` is snapshotted as usual.

Human co-pilot drafts (`draftProposal`) get the same memory block as a second system message. Only narration the human DM approves is written to memory, and a conflicting fact replacement there is flagged to the human DM (`dm_memory_conflict`, `flagged: true`).

## Settings

| Env | Default | |
|---|---|---|
| `TF_MEMORY` | on | off = old prompt |
| `TF_NUM_CTX` | 16384 | set 32768 on Omarchy after the VRAM check |
| `TF_ROUTER` | rules | `laya` = sidecar at `TF_LAYA_URL` (127.0.0.1:8765), `TF_LAYA_TIMEOUT_MS` 1500 |
| `TF_RECONCILER` | rules | `laya` |
| `TF_MEMORY_SUMMARIES` | on | off in vitest (tests call `summarizeScene` directly) |
| `TF_SUMMARY_IDLE_MS` | 4000 | |

Approved play settings for Omarchy are `OLLAMA_CONTEXT_LENGTH=32768` and `OLLAMA_NUM_PARALLEL=1`. Don't apply them until `scripts/long-session-gpu-check.sh` has measured VRAM. A 10 GB GPU machine stays at 16k–24k until its current value has been confirmed. `make-ollama.sh` writes `PARAMETER num_ctx $NUM_CTX` when `NUM_CTX` is set.

## Results (box, CPU, stub DM; `tsx src/cli/long-session-eval.ts`)

First-round prompt per turn (estimated tokens), 900 turns, 10 players:

| | memory off (before) | memory on @16k | memory on @32k |
|---|---:|---:|---:|
| mean | 14,257 | 10,998 | 12,618 |
| p95 | 14,584 | 12,248 | 14,067 |
| max | 14,679 | 12,396 | 14,243 |
| tool schemas | 10,319 (all) | 4,977 (routed, −52%) | 4,977 |
| memory block | – | 2,394 | 4,013 |

Recall of needles **into the prompt** (memory off → on):
- table facts: 0% → 100% (100% at 360 min)
- private (own turn): 0% → 100%
- state updates (latest value): 53% → 95%
- clocks: 0% → 100%

Other checks:
- privacy leaks: 0
- bait names in memory: 0
- dropped player messages: 0
- over-budget requests: 0

Host-side memory cost: p50 5 ms, p95 12 ms per turn (hour 1: 1.6 ms, hour 6: 11 ms). That is under 1% of a ~4 s model turn.

### Router: rules vs Laya (CPU sidecar on the box, 839 labeled turns)

| | rules | Laya 0.4.6 (english, pinned 55cf4c4, 4 CPU threads) |
|---|---:|---:|
| tool group | 98.9% | 77.9% |
| needs-roll | 92.6% | 62.2% |
| recall level | 100% | 50.5% |
| added latency p50 / p95 | 0.01 / 0.01 ms | 836 / 901 ms |
| prompt tokens saved | same tool subset either way (~5.3k/turn) | |

**Verdict: Laya isn't adopted.** It's slower by about 0.84 s per turn and less accurate zero-shot. The labeled turns come from the same templates the rules were written against, which favours the rules, so re-test Laya on real transcripts before writing it off completely. The backends stay swappable.

## Waiting on the GPU

`scripts/long-session-gpu-check.sh` is for Omarchy only, after DM training. It aborts if any `tf-train*` systemd unit (user or system) is active, if GPU utilisation is at or above `GPU_BUSY_PCT` (default 15%), or if a non-Ollama process is using the GPU; it samples three times over about 10 s. It then measures VRAM at 16k vs 32k context. After that it runs the real-model fast replay, where the test questions hit `tableforge-dm`; that adds answer-recall and bait-abstention scores.

## v7 note (don't train yet)

`train.py --max-len 7168` drops anything longer. The real memory-on prompt is **~11k mean / 12.4k max at 16k** and **~12.6k mean / 14.2k max at 32k**, before the tool loop. For v7, regenerate the corpus in this exact layout (head → memory block → player) and raise `--max-len` to at least 16384. If VRAM won't allow that, mask the stable head out of the loss and keep it in the input. Then add examples for:
- citing RECALLED,
- ledger over summary,
- saying "not sure" when a fact is missing,
- keeping PRESENT NPC identity,
- sparing use of `recall`.
