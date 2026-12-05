# Phase 2 — Perfect DM continuity (2026-10-06)

Tickets 2.1 and 2.2 (canon ledger, scene travel).
Audit findings **B9, B10, B11** in [audit-2026-10-06.md](./audit-2026-10-06.md).
Invariant kept: **the LLM narrates, the engine adjudicates** — every ledger fact comes from an
engine event, and every scene move goes through the engine's `enterScene`.

## 2.1 Canon ledger + honest recaps (B11)

**Root cause of the "hazy 25 gp".** Phase 1's secret scrub built its needles from the adventure's
NPC records *including their public names*, so `scrubSecretLeaks` deleted every narrated sentence
that named Marta Hobb, Old Wendel or Reeve Dunstan Coll — Marta's offer never reached the log, and
the next turn (and the recap) had nothing to remember. Needles now drop anything that appears in
public adventure text (title, pitch, scene titles/read-aloud, handouts, NPC names/roles/looks)
unless it's a curated spoiler phrase; NPC needles come from `secret` only. Candlethieves now
scrubs exactly "candle priest", "cold lady", "cracked crystal".

**Ledger** — `canon_ledger` table (`packages/host/src/services/canon.ts`, types + pure helpers in
`packages/shared/src/canon.ts`). One row per fact, keyed per campaign (`reward:25-gp`,
`npc:marta-hobb`, `combat:<id>`, `location`, `visited:<place>`, `secret:<id>`, …). Written only by
engine observers (an `observeEvents` hook on the event log + the combat recorder):

| Fact | Source event |
|---|---|
| Reward promised | `assistant_message` the table heard (offer phrasing + coin amount, NPC speaker from voice segments; prices excluded), handout bodies |
| Reward paid | `loot_found` / `loot_split` naming the amount → status `paid` |
| NPC met / state | codex `npc` events, `introduce_npc` / `update_npc` tool results (disposition, "revealed as") |
| Fight outcome | `recordCombat` state: foes, slain, fled, PCs down, who was still standing, where |
| Quest / item / place | codex events, `adventure_scene`, `scene_travel` (current location + visited list) |
| Discovered secret | `adventure_reveal` tool result (newly revealed ids only) |

Rules: DM edits stick (engine updates keep the DM's wording but still move status), DM deletions
never come back, visibility only widens, private/whispered facts are `dm` visibility, codex
entries hidden later turn their facts DM-only. AI-turn **undo** reverts ledger rows too
(`registerLoggedTable`).

**Every DM turn** gets a compact `CANON LEDGER` block (≤1600 chars, grouped, capped per kind,
locked secrets scrubbed) telling the model: *if something isn't recorded here, the characters
aren't sure — say so in character instead of inventing an outcome, a reward or a name.*

**DM UI** — Journal → **Canon ledger** (DM only): view, add, edit (text/status), hide/show
(DM-only vs table), strike. Routes (DM only, players 403): `GET/POST /api/campaigns/:id/canon`,
`PATCH/DELETE /api/campaigns/:id/canon/:entryId`.

**Recaps** (`generateRecap`):
- Offline / no model: a deterministic **ledger recap** (`source: "ledger"`) — first narration, the
  recorded facts in story order, last narration. Table-visible facts only.
- With the model: the prompt carries the ledger and must include every promised reward and fight
  outcome. The result is **audited** (`auditRecapBeats`): a beat is dropped if it trips the secret
  scrub, claims foes fled/were killed without a recorded combat outcome, mentions a coin amount no
  one offered, or names someone/something absent from the log/ledger/party. Missing reward and
  fight facts are added back. Fewer than 3 beats left → ledger recap. The audit
  (`{dropped, added, ledgerEntries}`) is stored on the recap and shown in the DM's recap editor
  ("Honesty check").

## 2.2 Scene travel + pending-ruling hold (B9 / B10)

**Travel** (`detectTravel` in shared, `afterDmTurnTravel` in `services/scene-travel.ts`): after
every DM turn (not in combat, not when `adventure_scene` already ran) the engine scores the
current scene's exits (and, with a penalty, other scenes) from the player's words, the narrator's
own sentences (NPC dialogue in quotes / `<npc>` tags is ignored), arrival phrasing and tool
signals. High confidence → the engine calls `enterScene` itself (`scene_travel` event, map,
backdrop, mood, handouts). Low confidence → a DM-only `dm_scene_suggest` and an Adventure-panel
chip **"Move to <scene>? [Move] [Stay]"** (`travelSuggestion` in adventure state; Move posts the
scene with `narrate:false`, Stay = `POST /api/campaigns/:id/adventure/travel/dismiss`). When a
player tries to leave, the DM turn's cue lists the exits so the model calls `adventure_scene`.

**Pending-ruling hold** — while any roll is pending in the active session:
- the `adventure_scene` AI tool refuses (`held:true`) and tells the model to wait;
- the DM's scene button returns **409** with the hold (the panel shows a ⏳ banner and asks
  before sending `force:true`);
- auto-travel is deferred to a chip;
- other players' chat is **held** (202 `{held:true, waitingOn}`, `action_held` in the log) and
  replayed in order once the roll resolves or is cancelled (`action_released`); the roller's own
  travel attempts are held too. The DM can `force`.
- The roll's narration cue names the scene the check was asked in ("It happens at The Bent Nail").

## Verify (2026-10-06)

- Tests: shared **306**, host **331**, client **58** (= **695**); `tsc --noEmit` clean in shared,
  host, client. New suites: `shared/src/canon.test.ts` (18), `host/tests/canon-continuity.test.ts`
  (11), plus public-names-aren't-spoilers in `adventure-secrets.test.ts`.
- Live smoke on the local Smart model (gemma4:12b via Ollama, no cloud keys), Candlethieves,
  DM + 2 players, two runs (`/tmp/p2/smoke.mjs`):
  1. Tomas asks Marta about Wendel → she offers "25 gold crowns" → ledger `reward/promised`
     "Marta Hobb promised 25 gp — “…I'll give you 25 gold crowns.”" (plus NPC, place, notice).
  2. DM tracker fight vs 2 goblin warriors, both to 0 HP, end → ledger `combat/ended`
     "…Goblin Warrior 1, Goblin Warrior 2 were slain; ended with every foe down."
  3. Tomas leaps for the chandelier → referee check pending (DC 15). The DM's scene button →
     **409** "A roll is still pending — Tomas (…)". Rhea: "let's leave the tavern and head up the
     road" → **202 held**. Scene stays `tavern`. Tomas rolls (success) → Rhea's held action replays;
     the model calls `adventure_scene road` → scene `road`, ledger location "The party is at The
     road up Chapel Hill (came from The Bent Nail)".
  4. `sessions/next` → recap (LLM, audited): Bent Nail + Marta's 25 gold crowns; "you slay both …
     every foe down"; pockets searched, reward still stands; chandelier leap (it succeeded); the
     road to Chapel Hill (details from its read-aloud). No Cold Lady / candle priest / cracked
     crystal, no invented flight, audit dropped 0.
  Run 1 surfaced two fixes now in: Title Case beat titles ("Goblin Ambush") and plurals were
  flagged as invented names (3 good beats dropped), and Marta's dialogue ("if you head up Chapel
  Hill…") raised a travel chip. Narrator-only matching + body-only name checks fixed both.

## Gaps

- The canon ledger is not yet in the campaign bundle export/import.
- Held actions live in host memory (a host restart drops the queue; the player re-sends).
- Promise extraction is phrase-based (offer verbs + coin amounts); non-coin rewards ("free rooms")
  are only kept in the quote, not as their own fact.
- The recap name check exempts sentence-initial single words (a model could open a sentence with an
  invented name); titles only flag possessives.
- Travel detection is heuristic; it errs toward asking the DM (chip) rather than moving.
- NPC-secret text scrubbing now relies on curated spoiler phrases (public names are no longer
  needles); the prompt-side locked-secret gating from Phase 1 is unchanged.
