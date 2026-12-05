# Phase 3 — Fun (ship-to-friends gate)

Live on Omarchy against local Ollama **Smart `gemma4:12b`** (`tableforge-dm` when it is installed). No cloud LLM keys; `scripts/omarchy-start.sh` unsets them.

## What shipped (backlog 3.1–3.4)

| ID | Success criteria | Landing |
|----|------------------|---------|
| **3.1** Player-rolled checks | Sheet math on the phone; AI never invents PC modifiers | `request_check` tool + DM "Ask for a roll"; RulingCard shows `.rc-math` / engine mode; `roll_dice` refused for PCs; attack cards apply engine damage |
| **3.2** Agency, spotlight, encounter budget | No PC voice from AI; quieter players nudged; fights scaled to party | `AGENCY_RULES` + `scrubPcPuppeting` (final + live stream); spotlight nudge + DM meter; SRD XP easy/medium/hard/deadly in `start_encounter` and adventure scenes; narration-guard scrubs invented roll results / initiative lists; no duplicate roll cards |
| **3.3** Simultaneous combat real | Phones plan/ready; engine resolves HP; round advances | Phone-first `SimCombatPanel`; server driver (planning → resolve beats → montage); ready waits for every living PC; one-off sim round inside a classic fight returns to turns |
| **3.4** Combat VFX | Juice on TV + phone | `fx` SSE → `FxLayer` / `FxTicker`; hit/miss/crit, damage/heal, KO/death, round banner, monster barks (local TTS when voice on); `prefers-reduced-motion` / `data-reduced-motion` calm path |

Also closed from Phase 2 gaps called out for this ship: **canon ledger in campaign export/import**, **held actions persisted** (SQLite, drained on boot).

## Commits (Phase 3 on `main`)

- `f54a656` shared pure modules (check math, agency, spotlight, encounter XP, combat fx/barks)
- `de7ec20` host: player checks, agency, spotlight, encounter scaling
- `36c886a` sim combat engine + driver + fx bus
- `68ee6d4` canon export/import, held actions, classic fx, phase3 host tests
- `904327f` client planner/VFX/barks/roll math/DM ask-roll + spotlight; host ready-gating / move-toward / monster fill
- `0720edc` smoke fixes (scene-token reuse, turn guard, locked settled tools, one-off sim, clearer check texts)
- `cf0515f` narration-guard (invented rolls / initiative) on final + live stream; no duplicate roll cards

## Tests (package counts)

| Package | Tests | Typecheck |
|---------|------:|-----------|
| shared  | 333   | clean |
| host    | 348   | clean |
| client  | 58    | clean |

Host `tests/phase3.test.ts` covers checks, agency/spotlight/scaling, ready-gating, turn-order attack guard, classic monster turns at AI tables, duplicate-card reuse, initiative `roll_dice` refusal.

## Live smoke

Playwright script: `/tmp/tf-playtest/p3-smoke.mjs` (DM full + TV + 3 phones: Tomas / Rhea / Bram). Screenshots: [`docs/shots/phase3/`](./shots/phase3/).

Expected steps: AI skill check on phone → DM ask-for-roll → scaled road encounter → classic attack + fx → one sim planning round from phones → resolve fx → agency audit + spotlight meter.

## Known gaps (not gate blockers)

- **Sim plans are in-memory** — a host restart mid-planning window loses intents (combat + held actions do persist).
- **Round-summary** is the map/TV `fx` "Round N" banner, not a separate persistent card UI.
- Smoke / Playwright occasional `Page.captureScreenshot` protocol errors — script retries then skips; does not fail the gate on a missed shot alone.
- Scripted tutorial adventures stay unscaled (`scripted: true`); only freeplay / non-scripted scene packs use the XP budget.

## Ship-to-friends gate

> Friend night: 2–3 players, one combat (classic + one sim round), players roll own dice, no agency breaks logged.

Smoke run (2026-10-06 19:23–19:28 CT, `gemma4:12b`, DM + TV + 3 phones), result `/tmp/p3-smoke-result.json`:

- AI skill check on Tomas's phone (`WIS +1`), DM ask-for-roll (`WIS +2 · Prof +2 = +4`) — players rolled their own dice.
- Road scene scaled to 3 goblin lookouts = 150 XP, *easy* for 3 level-1 PCs.
- Classic turn: Rhea's shortbow attack card on her phone, `DEX +3 · Prof +2 = +5`, 19 vs AC → hit, fx on DM.
- One sim round planned on all 3 phones (shots 11–14), all locked in, server resolved; fx on DM + TV (15), montage narration (16–19): the melee PCs couldn't close the gap and the goblins fell back, so no HP changed; then the next planning window opened.
- Agency: 8 DM messages, 0 guard scrubs needed, 1 heuristic flag ("Bram staggers back as he feels the sting"). That's a physical reaction to engine damage, not speech or a choice, so it's not a break.
- Spotlight: Tomas 28% / Rhea 55% / Bram 18%; the meter tags the quiet player (shot 20).
- Script errors: 0. Tests: shared 333, host 348, client 58 — all green; `pnpm -r build` (tsc --noEmit + vite) clean.

**Verdict: GATE PASSED (yes)** for friend night. Caveat: the smoke sim round resolved with no damage (out of reach / misses); engine damage in sim beats is covered by host tests rather than this live run.
