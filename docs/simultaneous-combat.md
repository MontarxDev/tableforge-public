# Simultaneous planning combat

Tableforge supports two encounter modes (per campaign default, overridable per fight):

| Mode | Behaviour |
|------|-----------|
| **Classic** | Standard initiative turns (default). |
| **Simultaneous** | All PCs (and the monster planner) submit intents in parallel, then the server resolves by initiative in a fast montage. |

**Cap:** at most **10 player characters** in simultaneous mode.

## Planning window

1. DM opens planning (or `start_encounter` auto-opens when campaign `combatMode` is `simultaneous`).
2. Soft timer (default **25s**, DM-configurable `simPlanTimerSec` 10–120).
3. Each player submits an intent: move, attack, cast, item, Ready, Dodge, Help, Hide, Dash, Disengage.
4. **I'm ready** locks the intent; DM can **+15s** or **Force resolve**.
5. Intent lines appear on the shared map (glowing per-character coloured paths + AoE previews + name/action labels), updating live.

## Stealth privacy

- Hide / stealth intents are **hidden from other players** (optional vague “Someone is acting…” blur via `simVagueStealth`).
- Owner and DM always see the full intent.
- Reveal after Perception / magic / resolve via DM `POST .../sim/reveal`.

## Resolve montage

1. Brief **reaction** phase (Shield, opportunity attacks if the table uses them).
2. **Resolve** builds beats ordered by initiative; spell combos fire on spatial overlap (see [spell-combos.md](./spell-combos.md)).
3. DM playback: next beat, fast, pause, skip — tactical-CRPG-like speedable montage.

## API (DM / player)

- `GET /api/combat/:id/sim` — filtered plan
- `POST .../sim/begin` · `PUT .../sim/intent` · `POST .../sim/ready`
- `POST .../sim/extend` · `POST .../sim/force` · `POST .../sim/resolve` · `POST .../sim/playback`
- `GET /api/campaigns/:id/combat-mode` · settings `combatMode` / `simPlanTimerSec` / `simVagueStealth`

SSE event: `simultaneous` (privacy-filtered per viewer).
