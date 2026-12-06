# Audit fixes (2026-10-06)

Fixes for the highest-severity findings in [audit-2026-10-06.md](./audit-2026-10-06.md).

| ID | Fix |
|----|-----|
| **B1** | `routes/access.ts`: `/api/combat/:id/sim/(intent\|ready\|reaction)` writes are **member** (routes still enforce ownership). Start/force/resolve/playback/extend/reveal/fill-monsters stay DM-only. Host tests cover a **player** token on intent/ready. |
| **B2** | `services/simultaneous.ts` `advanceBeat` now resolves the current beat: attack roll vs AC (+ Shield), damage to tracker/sheet/token, speed-capped movement (Dash = 2×), then advances. When the montage finishes, combat **round** increments. |
| **B3** | `rules/grounding.ts`: unknown fiction words alone no longer make a story question an explicit rules query. Only soft “how does X work / what happens if” shapes treat unknowns as rules. |
| **B4** | `shared/referee.ts` `PLAIN_COMBAT_RE`: named weapon swings (“Tomas swings his longsword at…”) skip the referee and go to combat tools. |
| **B7** | AI `move_token` caps destination with `stepToward` to remaining speed in a fight (no more 60–70 ft overrides). |
| **B8** | `lookupMonster` uses `entityBySlug` (same as `start_encounter`: `goblin` → Goblin Warrior, not Boss). |
| **B12** | Art library + host image-settings `anyDm` treats `role IN ('dm','owner')`. |
| **B13** | Phone CSS lifts `.bm-turn` above `--ps-nav-h` / safe-area on the map tab. |
| **B25** | Ollama chat requests send `keep_alive: "30m"` (override with `TF_OLLAMA_KEEP_ALIVE`). |
| **economy** | Host `economy.test.ts` expects whole-gp flooring of legacy `gold` (`cpToGp`). |

## Phase 1 follow-through (Perfect DM core)

| ID | Fix |
|----|-----|
| **0.4 / B18** | Handouts fail closed on unknown recipient fields. |
| **0.5 / B23** | Tutorial 404 polled once per campaign. |
| **1.1** | Fiction never gets meta SRD disclaimer; strip if model invents one. |
| **1.2 / B5–B7** | Server-owned monster montage (`autoMonsterTurn` + one narrate); Dash on `move_token`. |
| **1.3 / B11 leaks** | `knownSecrets` + `adventure_reveal` + `scrubSecretLeaks` (Cold Lady / candle priest). |
| **1.5** | Smart-only DM preset in UI/settings; Fast demoted. |

## Phase 2 — continuity ([notes](./phase2-continuity-notes.md))

| ID | Fix |
|----|-----|
| **2.1 / B11** | Engine-kept **canon ledger** (rewards promised/paid, NPCs, fight outcomes, quests, discovered secrets, items, location) injected into every DM turn; DM view/edit/delete; recaps built from ledger + log and audited (no invented outcomes, coin, names or secrets). Root cause of the lost 25 gp: Phase 1 secret needles included public NPC names → fixed. |
| **2.2 / B9** | Travel detection after each DM turn: engine moves the scene on high confidence, DM gets a one-tap "Move to …?" chip otherwise. |
| **2.2 / B10** | Pending roll holds scene changes (AI tool, DM button 409/force, auto-travel) and queues other players' actions until it resolves/cancels. |

Still deferred: encounter builder, character import, store signing, cloudflared, home redesign, co-pilot.

## Verify

- shared 288 / client 58 / host 320 tests green; typechecks clean. See [phase1-perfect-dm-notes.md](./phase1-perfect-dm-notes.md).


## Phase 3 — Fun (2026-10-07)

Shipped 3.1–3.4: player-rolled checks with sheet math, agency guard + spotlight + SRD XP encounter scaling, real simultaneous combat from phones, combat VFX/barks. Also closed the Phase 2 gaps: canon ledger now included in export/import, and held actions persist across restarts. Ship-to-friends gate: **passed**. See `phase3-fun-notes.md`.

## Phase 4 — Beautiful (2026-10-07)

Phone polish (two-line names, dismissible shop chips, Story combat strip, smarter token labels), map-first DM desktop/iPad (map ~2× taller, initiative tops the sidebar, no duplicate scene art, tools tucked), home Continue cards, hero login, guest join by name + code, real CC0 ambience/music. Gate: **passed**. See `phase4-beautiful-notes.md`.

## Phase 5 — Utility (2026-10-07)

Character import (Tableforge/online sheet JSON, pregens), sheet + recap PDFs, equip → AC with shield, condition expiry, XP-budget encounter builder, homebrew editor, notes → scene cards, human-DM co-pilot propose/edit/approve/veto. Gate: **passed**. See `phase5-utility-notes.md`.
