# Phase 1 — Perfect DM core (2026-10-06)

Shipped on `main` after criticals at `f1ef643`.

## Phase 0 leftovers
- **0.4 Handouts fail closed:** unknown recipient fields (`toUserIds`, `recipientUserIds`, …) without `characterIds` / `everyone:true` → 400 error (no silent broadcast).
- **0.5 Tutorial polling:** non-tutorial campaigns fetch `/tutorial` once; a 404 never retries. RESUME test counts refreshed below.

## Phase 1
- **1.1 SRD gate:** fiction probes stay non-explicit (B3 hardened + extra probes). Non-rules replies strip a stapled “I couldn't find that in the SRD…” prefix if a model invents one.
- **1.2 Server combat loop:** `move_token` speed clamp + optional `dash:true` (action spent, 2× budget). `lookupMonster` already matches `start_encounter` (B8). End-turn on AI tables **synchronously** resolves consecutive monster turns via `autoMonsterTurn` (attack vs AC, damage, `next_turn`), then one narration beat (montage) — no more initiative hangs on a goblin.
- **1.3 Secrets gating:** adventure truth / NPC secrets are engine-gated (`knownSecrets`). Prompt lists LOCKED labels only until `adventure_reveal`; `scrubSecretLeaks` strips “Cold Lady” / “candle priest” etc. from player-visible narration.
- **1.4 keep-alive + montage:** `keep_alive: "30m"` unchanged; monster round is one mechanical pass + one narrate beat.
- **1.5 Smart-only UI:** Session zero shows Smart only; `normalizeTableSettings` forces `aiPreset: "smart"`; DM turns always `withPreset(..., "smart")`. Fast remains available for explicit NPC-helper calls only.

## Verify
- shared **288** / client **58** / host **320** tests green; typechecks clean.
- Host `:8787` + Vite `:5173` healthy after restart.

## Gaps / next
- Phase 2 canon ledger + scene travel (B9–B11 memory inventing across sessions beyond secret scrub).
- Player-rolled checks UI (Phase 3); encounter scaling (B24).
- Bake-off may replace Smart model name — product rule stays Smart-only.
