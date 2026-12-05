# Phase 4 — Beautiful (2026-10-07)

Built on Omarchy against the live host (:8787) and Vite (:5173). Nothing here touches the LLM; the DM is still Smart `gemma4:12b`.

## What shipped (backlog 4.1–4.3)

| ID | Audit item | Landing |
|----|------------|---------|
| **4.1** Phone polish | Name/class truncated | On narrow phones the header gives the name the whole left column, with up to 2 lines for the name and 2 for class/campaign. AC/HP sit under the X card and menu (`phone.css`). |
| | Shop banner pinned on every tab, no dismiss | Each shop chip has a ✕ (`data-testid="shop-dismiss"`). Dismissals are remembered per campaign on that device, and the shop stays in the Bag. |
| | No combat cue on Story | `StoryCombatStrip` shows the round, whose turn it is (glows on **Your turn!**), the initiative order with downed combatants struck through, and a Map jump. The sim planner still takes that slot during planning. |
| | Token labels "Goblin W…" | `fitLabel` tries short forms that keep the distinguishing number ("Goblin 2", "Gobl 2") before using an ellipsis. Plates are allowed a little wider (1.35× token). |
| | First paragraph indent | Phone story paragraphs have `text-indent: 0`. |
| | Turn bar under nav (B13) | Already fixed in Phase 0 (shot 11 shows "Your turn — End turn" above the nav). |
| **4.2** DM desktop / iPad | Map a ~140 px strip | Map-first column. The map panel gets flex 2.1 (2.8 in combat) with a 300/360 px floor, and chat sits below. Measured: **desktop 718×392 px** map at 1440×900; **iPad 616×737 px** at 1024×1366. |
| | Scene art twice | When a battle map is up, the chat column drops the big scene backdrop (the Scene panel keeps it). |
| | No initiative above the fold | In combat, the tracker moves to the **top of the sidebar** (`sidebar-combat`, y≈175 px on desktop). |
| | Dense tool rows / tooltip overlap | The map editor (fog, light, generate, upload) starts tucked behind **Map tools** whenever a map exists. The in-map tool row stays. |
| | iPad join URL wraps mid-code | The join code, short link and portable token stay on one line, with an ellipsis if needed. |
| **4.3** Home / login / guest / ambience | Returning user lands on "New campaign" | The home page opens with illustrated **Continue** cards (`GET /api/home`): art from the latest recap, else the current scene, else the adventure cover; adventure · scene · party · "last played …"; a player-visible recap snippet; DM/Player badge. **1 tap** opens the table. Players never get DM prep. |
| | Plain login | Hero login: tavern art with a slow drift (off under reduced motion), kicker, tagline, and a "joining a friend? no account needed" hint. Two columns on desktop. |
| | "Your own story" grey placeholder | Uses illustrated card art now. |
| | Every couch player needs email + password | **Guest join by name + code**: `POST /api/join/guest {code, displayName}` validates the live join code *first*, then creates a no-email guest seat and returns a normal session token. The phone `/j/CODE` page leads with "Your name at the table → Join as guest", and "I have an account" keeps register/login. Rate-limited through the remote guard (register + join limiters). |
| | Synth-only ambience | **Real CC0 recordings and composed loops** from OpenGameArt: dungeon drips/wind, wood fire (rest), recorded rain over our thunder bed (storm), plus tavern, explore, dark, battle and boss music. All local files, licenses and authors credited in `docs/AUDIO_CREDITS.md`. |

## Tests

| Package | Tests |
|---------|------:|
| shared | 333 |
| host | 351 (+3 `tests/phase4.test.ts`: guest join, guest fails closed, home cards) |
| client | 59 (+1 token label short forms; battle-map panel test updated for the tucked editor) |

`pnpm -r build` (tsc --noEmit host/shared + vite client) clean.

## Screenshots — `docs/shots/phase4/`

01 login hero desktop · 02 login hero phone · 03 phone guest join · 04 guest seated · 05 home Continue desktop · 06 home Continue phone · 07 DM desktop map-first in combat · 08 iPad DM map-first · 09 phone Story combat strip + shop chip + two-line name · 10 shop chip dismissed · 11 phone map labels / end-turn bar · 12 guest at the table.

Script: `/tmp/tf-playtest/p4-shots.mjs` (result `/tmp/p4-shots-result.json`, 0 page errors).

## Gate — side-by-side vs audit §6 "What's wrong"

| Screen | Item | Status |
|---|---|---|
| Phone | names truncated · shop banner no dismiss · first-paragraph indent · turn bar under nav · no combat cue on Story · token labels truncated | all addressed |
| DM desktop | map strip · scene art twice · chat clipped · no initiative above fold · dense tool rows | all addressed (chat gets its own flex share under the map) |
| DM iPad | join URL wraps · tooltip overlaps · map tiny · long scroll | addressed (map 737 px tall; tools tucked; long scroll is shorter but the sidebar still scrolls) |
| Lobby | no Continue / art / recap · grey "own story" card | addressed |
| Login | plain form · couch friction | addressed (hero + guest join) |
| Table/TV | SRD headline (fixed Phase 1) · letterbox · tiny tokens · no hit/miss moments (Phase 3 fx) | TV letterbox/token size not reworked in this phase (out of the 4.1–4.3 list) |

**Verdict: GATE PASSED (yes)** for the DM/phone/lobby/login items the gate names.

## Known gaps

- TV map still letterboxes non-16:9 maps, and tokens are small at couch distance.
- Guest seats are separate users. If a guest later registers, nothing merges the guest seat into the new account yet.
- Ambience slots without a good CC0 recording yet (tavern crowd, forest, cave, city, combat, boss beds) still use the project's synthesized CC0 beds.
