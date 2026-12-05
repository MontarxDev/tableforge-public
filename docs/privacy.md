# Player privacy: what stays with the DM

Tableforge treats every player's phone and the shared table screen as untrusted displays. Anything the DM knows but the players shouldn't is filtered **on the host**, before it is sent. Hiding it in the UI is not enough.

## Role checks

`packages/host/src/routes/access.ts` is a single policy middleware on `/api/*`. It resolves the campaign from the URL (campaign, session, combat, character or legacy map id) and checks the caller's role.

| Who | Routes |
|---|---|
| **DM only** | Prep secrets (`/campaigns/:id/secrets`), prep scenes (`/campaigns/:id/scenes`), campaign memory, exports, roll overrides, veto-last, legacy `/maps` routes, starting combat (`POST /sessions/:id/combat`) and **every** combat mutation (`POST /combat/:id/*`) |
| **Members only** | Everything else under a campaign, session, combat or character id. Outsiders get 403 |

Battle-map, scene, audio and spellbook routes keep their own per-route DM checks.

## Redaction

| Data | Players get | Where |
|---|---|---|
| Combat (`/table-state`, `GET /combat/:id`, SSE `combat`) | Foes: `hpState` = healthy / bloodied / down (no `hp`, `maxHp`). PCs keep exact HP, which is table knowledge | `publicCombat()` (shared) |
| `/table-state?public=1` | The players' view even on the DM's login (shared TV) | `routes/table.ts` |
| Event log (`GET /sessions/:id/events`, `GET /sessions/:id`, SSE `event`) | `dm_*` events dropped (whispers only to their recipient). AI tool results other than rolls, rules/spell/item lookups, conditions, scene changes and PC HP are reduced to `{ name, args: {}, result: { ok, redacted: true } }`. That covers monster stat blocks, hidden token placement, encounter rosters and coordinates under fog | `eventForViewer()` (shared) |
| "I'm stuck" suggestions | The suggestion model sees only the player-visible log and public combat | `routes/table.ts` |
| Battle map | No hidden or out-of-sight tokens, blank unexplored terrain, no exact monster HP, no rooms or seed, a fog-masked image | `viewForPlayer()`, `services/map-image.ts` |
| Template "In the area" | Only creatures the player can currently see | `routes/battlemap.ts` |
| Handouts | Only handouts for them, for everyone, or shown on the table; private ones are announced with recipient-only `dm_handout` events; images via per-handout signed URLs | `services/handouts.ts`, `eventForViewer()` |
| Shops / loot | DM-only: closed shops, haggle DC, loot previews. Players act only for their own character | `routes/economy.ts` |
| Backups / campaign files | DM-only: backup list, restore, `.tfcampaign` export (it contains DM docs and secrets). Exports never include user accounts or password hashes. Replacing a campaign by import is allowed for its DM only | `routes/backups.ts` |

The SSE stream applies `messageForViewer()` per subscriber, so a DM and a player connected to the same campaign receive different payloads for the same event.

## Tests

- `packages/host/tests/privacy.test.ts` covers combat HP across all three channels, players blocked from combat writes, outsider access, the event log and session bundle, DM-only endpoints, and image-map masking (pixel checks on the served image, an unreachable raw upload, a tampered signature).
- `packages/shared/tests/privacy.test.ts` covers redaction helpers, explored vs. visible fog, and emanations.

## Known limits

- Party members can read each other's full character sheets (inventory included). That is a table-trust choice, not a DM secret.
- Legacy image maps created before this change may point at public `/api/uploads/…` files. Re-upload them to make them private.
