# First-time tutorial: "The Lantern at Mossford"

A ~15-minute guided first session for brand-new players. It's original and uses SRD content and existing art only.

## Start it

- **Tables → New campaign → "Try a tutorial".** This is a one-click `POST /api/tutorial/start`. It creates "Tutorial: The Lantern at Mossford" on the SRD 5.2.1 catalog, plus a session.
- **"Let the AI DM narrate"** is only offered when `/api/health` reports a working LLM. Without an LLM, the tutorial runs **fully scripted**, with zero LLM calls.
- Each player picks a ready-made hero (phone or desktop):
  - Brannoc (fighter)
  - Ilsabet (wizard)
  - Dorrin (cleric)
  - Pip (rogue)

  Heroes are built by the normal SRD character builder, so sheets, spellbooks and gear are real. Friends can join the same tutorial with the join code.
- The tutorial is only started from the host computer. Through a remote-play tunnel, `/api/tutorial/start` returns 403, like other table-creation paths.

## The beats

| # | Step | What the player does | Taught |
|---|------|----------------------|--------|
| 1 | Pick a hero | Tap a pregen | — |
| 2 | Read your sheet | Open **Sheet** | Abilities, AC, HP, skills |
| 3 | Ability check | Tap **Athletics** (or any skill). 3D dice, DC 10 | d20 + modifier vs DC |
| 4 | Talk to Hesk | Type or say anything in **Story** | Free-form talk, NPC voice tag |
| 5 | Cast a spell | **Spells** → Light (or any cantrip). Non-casters tap **Continue** | Cantrips, the phone spellbook |
| 6 | Fight | Two goblin minions on the battle map: move, **Attack** (d20 + bonus vs AC 12), roll damage, **End turn** | Turns, attack vs AC, damage, crits. Magic Missile auto-hits; Sacred Flame uses a DEX save |
| 7 | Short Rest | **Sheet → Rest → Short**. Each hurt hero spends one Hit Die | Rests, Hit Dice |
| 8 | Loot | **Treasure!** banner → claim from the pile | Loot piles, Bag |
| 9 | Handout | The goblin note reveals itself (seal-break) | Handouts, Journal |
| 10 | Done | "Start your own campaign" | — |

- The goblins attack back (+4, 1d4+2) but **never drop a hero below 1 HP**.
- **Skip step** is always there. **Rules help: <term>** opens the existing rule help for the step's key term (Ability Check, Cantrip, Armor Class, Short Rest…).

## Reuses the table's systems

- **Starter-adventure scene format.** The tutorial is an `Adventure` (`packages/host/src/adventures/tutorial.ts`) marked `scripted: true`:
  - Scenes: landing → reeds (fight) → fire (rest/loot).
  - It sets curated backdrops (road → forest → campfire-night) and music moods (forest → combat → rest).
  - The fight runs on a seeded "Mossford Landing" map with **dusk lighting** and **exploration fog**.
  - Hesk and the goblins get **NPC/monster portrait tokens**. Each hero gets a **hooded lantern** (carried light) so the goblins, placed ~5 squares away, are in sight.
  - Scripted adventures never appear in the adventure picker, get no DM adventure panel, and give the AI no `adventure_scene` tools. The AI narrator only sees the current scene for flavour.
- **AI DM tools.** The director drives `start_encounter`, `set_light`, `apply_damage`, `next_turn`, `end_encounter`, `award_loot`/`distributeLoot` and `createHandout` exactly as the AI DM would. Rolls are server-authoritative (3D dice).
- **Phone map.** It frames your token together with the nearest foes when a fight starts. The tutorial card gets compact on the Map tab so the whole map fits.

## Coach marks

- These are contextual tips anchored to `data-coach` elements on the phone screen, the full DM/desktop view and the table screen:
  - nav tabs and More tiles
  - skills, spells, attacks, End turn, Rest
  - the loot banner and Claim buttons
  - the chat box and the TV map
- Each tip has **Got it** and **Don't show tips again**. Preferences are stored per user in `localStorage` under `tf.coach.<userId>`.
- New-player mode (rule-term underlines) switches on automatically for tutorial campaigns.

## Architecture

- `packages/shared/src/tutorial.ts` is a pure state machine: `tutorialReduce(state, signal) → { state, effects }`. It also holds the step list, coach anchors, pregens, Hesk's scripted replies and the goblin note.
- `packages/host/src/services/tutorial.ts` is the director. It does the following:
  - Taps every realtime event (rolls, chat, casts, rests, loot, combat turns) and turns it into signals.
  - Serialises work per campaign.
  - Runs the effects and the goblin turns.
  - Persists state in `tutorial_state`.
- `packages/host/src/routes/tutorial.ts`:
  - `GET /api/tutorial/info`
  - `POST /api/tutorial/start`
  - `GET /api/campaigns/:id/tutorial`
  - `POST …/tutorial/pick`
  - `POST …/tutorial/signal` (`skip`, `sheet_opened`, `spellbook_opened`, …)
  - `POST …/tutorial/narrator` (DM)
- `TF_TUTORIAL_BEAT_MS` sets the pause between goblin beats (default 1100 ms; tests use 0).

## Tests

- `packages/shared/tests/tutorial.test.ts`: reducer coverage. Every step in order, off-step signals ignored, failed checks, fight coaching (hit, damage, crit, foe down), Short Rest Hit Die effect, skip, roll classification, Hesk's replies, and the weapon attack math.
- `packages/host/tests/tutorial.test.ts` covers:
  - The full scripted flow to "done" with 0 LLM calls, including the scene-format map, fog, lighting, portrait tokens, goblin placement and Hit Die healing.
  - Skip through every step, and the remote 403.
  - Wizard Magic Missile, and a mid-fight chat hint.
  - The AI-narrator talk step.

## Gaps

- Goblins don't move on the map; they attack from where they stand. Attacks have no range check.
- Wizard and cleric spell beats are covered by host tests. UI screenshots exist for the wizard spellbook and Magic Missile, not for the cleric.
- "AI narrator" needs a working LLM. Box verification used the scripted mode only (no xAI calls).
