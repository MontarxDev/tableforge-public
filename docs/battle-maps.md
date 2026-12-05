# Battle maps — grid, tokens, fog of war, area templates

A 5-ft-square tactical map that every screen shares:

| Screen | What it shows |
|---|---|
| **Table screen** (`view=table`) | Map fills the stage, with narration as a caption below it. It frames all visible tokens plus the revealed area and re-frames when things change. The active token is highlighted and the view pans to it if it is offscreen. Always uses the **public** view (`?public=1`), so it never leaks DM secrets, even when the DM's browser is driving the TV. |
| **Phone** (Map tab) | Pinch-zoom / drag / wheel. **Follows your token** by default (◉ Following): the view re-centres whenever your token moves, at a readable 40 px per square (or framing you with nearby foes, never below 26 px). Dragging, pinching or ⤢ Fit hands control back to you; tap ◉ Me to follow again. The choice is remembered per device. On your turn you can drag your token; the server checks the move. Also has a ruler and area templates (from the spellbook "Template" button too). |
| **Full view (DM)** | The map panel sits above chat, with an expand toggle. Tools: move · ruler · area · reveal · hide · paint · token. The map editor sits under it. |

## Map sources

1. **Procedural generator + set dressing.** Biomes: `dungeon`, `cave`, `forest`, `tavern`, `road`, `city`, `plain`. Generators are seeded and deterministic (`packages/shared/src/battlemap.ts`). Dungeons get rooms, corridors and doors. Caves use cellular automata with water. Forests have canopy/undergrowth clearings and streams. The tavern is a timber hall with a back kitchen. Roads wind through woods, cities are walled houses on cobbled streets, and plains get groves and ponds.
   - **Set dressing** (`packages/shared/src/battlemap-dress.ts`) then furnishes the grid:
     - Every room gets a kind: crypt, library, barracks, throne, shrine, storage, guard, prison or lair, plus tavern hall/kitchen and city homes.
     - Rooms get the props that kind implies: sarcophagi and candelabra, bookshelves with a desk and rug, cots and weapon racks, a throne on a carpet between pillars, an altar with statues, barrels and crates. The tavern gets a bar counter, bottle shelves, stools, hearth, round and long tables, and rugs.
     - Every room gets wall torches, cobwebs and debris on rubble squares. Outdoors get trees per `T` square, undergrowth, reeds, logs, boulders, camps and wagons.
     - The result is stored on the map as `decor: [{k, x, y, r?, w?, h?, z?}]` (fractional square coordinates, rotation in degrees, layer 0 floor / 1 furniture / 2 canopy) and `style: {floor, wall, ambient}`.
   - **Rules and art agree.** Solid props (tables, bar, shelves, statues, wagons…) turn the squares under them into `o` obstacles. A prop that would cut any part of the map off from the party is skipped, and the start squares stay clear. Fog, line of sight and movement still run purely on the logical grid. Players only receive decor on squares they've explored.
   - **Scene-driven.** `generateBattleMap({ biome, seed, scene })` reads a narrated description (`parseScene`). Examples: "candle-lit crypt beneath the chapel, bones everywhere" → crypt + shrine rooms, bones. "snowy pine forest at night" → snow ground, pines, night light. "caravan camp on the road" → campfire, tent, wagon. The AI DM tools pass a `scene`, or infer one from the narration around the tool call. The DM editor has an optional "Describe it" field.
2. **Painted renderer** (`packages/client/src/components/battlemap/paint.ts`). It renders one cached high-res base image per map, at up to 96 px per square on desktop and 72 on phones, capped at 16 / 9 megapixels. The logical grid is untouched. Layers, in order:
   1. Ground texture, with a second variant and grime blended through low-frequency noise, plus large soft tonal patches so tiling never reads.
   2. Road, undergrowth and water through noise-perturbed, blurred soft masks. Water gets a wet bank, a deep core and a shoreline highlight.
   3. Walls with thickness. Wide ambient occlusion and a cast shadow fall onto the floor. The wall top is stone masonry, raw rock (organic edges in caves) or timber beams with posts. A dark floor line and a lit bevel mark the edge, and deep rock fades to black.
   4. Door sprites with jambs (open doors are drawn swung).
   5. Props, with drop shadows that stay down-right whatever the rotation; canopies are drawn last.
   6. Lighting. Ambient darkness (dark / indoor / night / dusk) is cut by light pools around torches, braziers, hearths, campfires and glowing fungi, masked by line of sight so light stops at walls, with a warm (or cyan/violet) additive glow.

   The grid is drawn per frame, subtly, and only over walkable squares. Hand-painted `o` / `T` squares (or older maps without decor) get an automatic barrel/crate/boulder or tree. Repainting terrain under a prop hides it.
   - **Asset library.** 19 seamless 1024-px textures (`public/battlemap/tex/`) and 58 top-down props with transparent backgrounds (`public/battlemap/props/`), about 6 MB of WebP in total, listed in `public/battlemap/assets.json`. All were painted by **xAI grok-imagine-image-2.0** via `scripts/battlemap/generate-assets.mjs`; prompts are in `scripts/battlemap/assets.mjs`. Props are painted on white, cut out locally with **rembg** (`isnet-general-use`, `scripts/battlemap/cutout.py`, set `TF_REMBG_PYTHON`), trimmed and orientation-fixed. The bar counter, wall sconces, **pine trees** and **stalagmites** are drawn procedurally (`procedural-props.ts`: pines are tiered branches with needle strokes lit from the light direction, a dark skirt and self-shadow; stalagmites are irregular rock cones with flowstone, speckle, drip rings and a long cast shadow). The older 13-tile set in `public/battlemap/tiles/` is still used for terrain overlays on image maps.
   - **Everything is offline at runtime.** The assets ship with the client, so Omarchy needs no network or API key. Regenerating assets is the only step that calls the image API.
   - `/maplab?biome=tavern&seed=7&scene=…&cols=&rows=&ui=0` previews any generated map without login or server (used for the screenshots and visual QA).
3. **Image maps.** The DM uploads a battlemap image (`Upload battlemap…`) or uses the current **scene art**. Calibration sliders set grid size (px per square) and offset X/Y so the grid lines up with the image, and columns/rows can be resized. Walls can still be painted on top for movement and line of sight.
   - **Fog on image maps is enforced on the server.** Uploads are stored in `<uploads>/private/`, which the public `/api/uploads/:file` route can't reach. Players never get the raw picture. Instead they get a server-side composite (sharp): every unexplored grid square is cut out to transparent, with its colour zeroed. It is served from a signed URL, `/api/map-img/:sig?src=…&m=<map>&v=fog-<hash>`. The URL changes whenever the fog changes, and tampering with `v=` breaks the signature. The DM gets `v=raw`. With fog off, players get the raw picture too.
   - If the image can't be masked (unknown source, sharp missing), players get no image, never the raw one.
4. **Simple DM editor (offline/free).** `Blank (draw)` starts an empty floor. Paint lets you choose floor / wall / door / difficult terrain / water / void and drag across squares. Token adds PCs, monsters (SRD lookup gives size, speed and art) or NPCs.
   - **Undo / redo** (↶ ↷ in the toolbar, or Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y) covers paint strokes, fog reveal/hide rectangles, and token placement or removal, up to 50 steps per map.
   - Undo sends the inverse edit (repaint the previous terrain, re-hide or re-reveal exactly the squares that changed, delete or re-add the token). Player moves made in between are never rolled back.
5. **Legacy `/mapgen` route.** The type errors are fixed. It stays as the ASCII generator used by older flows.

## Tokens

- The art is a circular portrait, filled in server-side whenever a map is read (`enrichTokens`), so every screen (table, full view, phone, `/maplab`) gets the same picture:
  1. **PC**: the uploaded portrait, else the species × class default (`resolvePortraitUrl`).
  2. **NPC**: the NPC's journal portrait (codex), else a matching preset bust (`pickNpcPortrait`: role, species, sex).
  3. **Monster**: SRD monster art, else the creature-type fallback.
  4. Letters only when there is truly no art.
  Portraits are cropped as a face-centred headshot (square of 68 % of the short side around the face point); monster art uses a top-biased cover crop.
- Size comes from SRD size (Large = 2×2, Huge = 3×3, …). Speed comes from the sheet or the SRD stat block.
- The **HP ring** depends on who is looking. Public views see *healthy* (green) / *bloodied* (amber) / *down* (red ×). The DM also sees an exact HP arc and numbers. Exact HP is stripped server-side from player views.
- Hidden tokens are visible only to the DM. Senses and exact HP of monsters/NPCs are stripped from player views.
- Clicking a token as DM opens a **token card**: damage/heal (goes through the combat HP route, so a **killing blow cinematic** fires from the map), hide/show, remove.

## Movement rules

`PATCH /api/battlemaps/:mid/tokens/:tid { x, y, override? }` → server `moveToken()`:

- Players may move only **their own** token (403). During combat they may move only **on their turn** (409).
- The path is found with A* (diagonals cost 5 ft; walls block; no corner-cutting through walls). **Difficult terrain** costs double. The total must fit the token's remaining movement for the turn (400 with a message such as `Needs 40 ft — only 30 ft of movement left`).
- Movement used resets when the turn changes.
- The DM moves anything, ignoring speed. `override: true` lets a DM bypass the check for a player's token.

## Vision and light (SRD)

Every map has an ambient **lighting**: `daylight` (bright), `dusk` and `indoor` (dim), `night` and `underground` (darkness). Generated maps take it from the narrated scene ("a candle-lit crypt" → underground); the DM overrides it in the map editor (**Light**) or the AI with `set_battle_map {lighting}`. Image and blank maps default to daylight.

- **Light sources** (`lightGrid`): decor props (hearth 15/15, brazier 15/15, torch sconce 20/20, campfire 20/20, candelabra 10/10, glowing mushrooms/crystals 0/10 dim, …) and **carried light** on tokens (`token.light`, e.g. torch 20 bright + 20 dim, hooded lantern 30/30, bullseye 60/60, *Light* 20/20, *Daylight* 60/60). Radii come from the edition's SRD item/spell text (`lightFromText`), with presets as fallback. Walls block light (each source is masked by line of sight).
- **Senses** (`token.senses`): darkvision from the PC's species trait or the monster's stat block; blindsight / truesight / tremorsense from stat blocks.
- **Sight** (`sightGrid`), per viewer: bright squares in view are seen normally; dim squares are seen dim; darkness is unseen — except within **darkvision**, where dim counts as bright and darkness is seen as dim **in grayscale**. **Blindsight / truesight** see everything in range. The renderer draws a grayscale layer for darkvision, a dim tint for dim light and a warm glow around carried light.
- **Who sees what**: each player sees only through their own character(s); `fog.shared` (map editor: **Shared party vision**) shows the party union instead. The **table screen** (`?public=1`) always shows the party union. The DM sees everything, plus sense rings for the selected token (darkvision violet, blindsight cyan, truesight gold).
- **Preview as player**: the DM's map panel has a **Preview as** picker (DM view · Table screen · each player). It loads `GET /api/campaigns/:id/battlemap?as=<userId>` — byte-for-byte the payload that player's device gets — and shows it read-only under a purple banner. `as` is ignored for non-DMs.
- **Carried-light privacy**: players never get an unseen creature's `light`. The server sends `fog.glow`, a warmth grid already cut to the squares the viewer can see, so a torch-bearer behind a wall lights nothing on a player's screen and its position can't be read from the payload. Lit squares inside the party's view still glow.
- **Rules hints**: the token card shows the light level the creature stands in ("Dim light: lightly obscured — disadvantage on Wisdom (Perception) checks that rely on sight"; "Darkness: heavily obscured — effectively Blinded"). The AI DM gets `lightingNotes()` every turn: ambient light, each creature's light level, carried light, darkvision, and whether the party can see it.
- **Magical darkness** (SRD *Darkness*: "Darkvision can't see through it, and nonmagical light can't illuminate it"). Any template with `spellSlug: "darkness"` (or `effect: "darkness"`, DM only — a lair or a cursed shrine) is magical darkness. `darknessMask()` marks its squares; `lightGrid` and the carried-light glow are zeroed there; `sightGrid` won't let normal sight or darkvision into those squares or through them (a sight line that crosses the sphere stops), so a creature inside is invisible to players and can't see out. Blindsight and truesight still perceive within range. The renderer draws the sphere as an inky void; the token card says "Magical darkness: heavily obscured — darkvision can't see through it". The AI DM's notes list the darkness and who stands in it.
  - **cast_spell** places the area for you: `cast_spell {spell: "Darkness", at: {token: "Goblin"} | {x, y}}`; *Darkness* without `at` centres on the caster. Concentration areas remember their caster (`casterId`) and disappear when concentration ends — dropped, a new concentration spell, or a Long Rest. They survive the end of combat; other spell areas are cleared then.
- Players set their own carried light from the token card (**Light** select); the DM can set any token's light, custom radii and senses.

Legacy maps with a party light radius (`lightFt > 0`) keep working: PCs without their own light carry that radius.

## Secret doors

`m.secrets [{x, y, dc, found}]` — the square is a door (`+`) for the DM and rules, but players get a wall (`#`) until it is found. Generated dungeons get a **hidden vault** (chest, bones, cobwebs) behind a DC 15 secret door. Found by:
- the AI tool `search_secrets {name, check_total}` (Wisdom (Perception) / Intelligence (Investigation) total vs DC, within 15 ft of the searcher),
- `POST /battlemaps/:mid/secrets {action: add|remove|reveal|hide|search}` (DM), or the paint tool's **Secret door** button,
- opening it (moving through it as DM).
Vault props, treasure and rooms stay hidden until a PC actually sees them.

## Fog of war

**Exploration fog is on by default on every new map** (mode `los`). Two modes, chosen per map:

- **DM reveal.** The DM uses the reveal/hide brush, `Reveal all` or `Hide all`, or the AI tool `reveal_area`.
- **Line of sight + light.** Each PC sees what its SRD vision allows (light, darkvision, blindsight; see above) and is not blocked by walls, closed doors or trees.
  - **Visible** squares are what the party sees *right now*. Each response computes them as `fog.visible`; they are never stored.
  - **Explored** squares are everything seen so far (`fog.revealed`). Explored squares that are out of sight are drawn dimmed: remembered terrain, no creatures.
  - Monsters and NPCs only appear for players while they are in a currently visible square. Party tokens always show.

Players get a filtered map (`viewForPlayer`):
- Terrain in unexplored squares is blanked.
- Tokens outside current sight are removed.
- Exact monster HP is stripped.
- "In the area" lists only name creatures the player can see.

The table screen shows the same public view. The DM sees unexplored areas as a translucent overlay and out-of-sight areas lightly dimmed.

## Area templates

Shapes: sphere, cylinder, cone (as wide as it is long, per SRD), line (5 ft wide by default), cube, **emanation**. For an emanation, tap a creature: the area extends N ft from the edge of its space in every direction, not including the space itself, and moves with the creature (`tokenId`). Example: Spirit Guardians, 15 ft. `spellArea()` reads sizes from SRD spell text, e.g. *Fireball* → 20-ft sphere, *Burning Hands* → 15-ft cone, *Lightning Bolt* → 100×5 line, *Thunderwave* → 15-ft cube. Squares are affected when the template covers their center. Tokens inside get a dashed ring, and the server returns `affected` names, which show as a toast ("In the area: …").

`POST /api/battlemaps/:mid/templates { shape, sizeFt, widthFt?, origin, target?, spell? }` · `DELETE …/templates/:tid` · `DELETE …/templates` (clear).

## Ruler

Drag with the ruler tool. It shows 5e distance (5/5 diagonals, the same metric as movement) on all screens.

## Combat integration

- Starting a fight or adding monsters in the **combat panel** places tokens: foes near the far side, PCs near the party start. Removing or defeating a combatant updates its token (a defeated token gets a red ×).
- HP and conditions from combat sync to tokens. The active combatant's token is highlighted, and both the TV and the phone auto-center on it.
- If a map is created or activated mid-fight, existing combatants get tokens right away.

## AI DM tools

| Tool | Args | Effect |
|---|---|---|
| `set_battle_map` | `scene?`, `biome?`, `name?`, `size?`, `fog?` | Generates and activates a map dressed for the scene (biome inferred from the scene / narration / audio mood when omitted) and places the party. The result lists room kinds and notable features so the DM can narrate them. |
| `place_tokens` | `tokens[{name, monster?, kind?, x?, y?, hidden?}]`, `near?` | Adds creatures; SRD lookup gives size, speed and art. |
| `move_token` | `name`, `x?`/`y?` or `toward` | Moves a DM-controlled creature (to a square or next to another token). |
| `reveal_area` | `x,y,radius_ft` / `room` / `all` | Lifts fog. |
| `set_light` | `name`, `source` | Gives a creature a light (torch, lantern, *Light*, none…). |
| `search_secrets` | `name`, `check_total` | Rolls against hidden doors near that creature; found doors appear for players. |
| `adventure_scene` / `adventure_handout` | `scene_id` / `handout_id` | Starter adventures only — see [adventures.md](adventures.md). |
| `start_encounter` | `monsters[{monster, count?, name?}]`, `biome?`, `scene?` | Starts combat (initiative), creates a scene-dressed map if none is active, and auto-places the monster tokens. |

## HTTP endpoints (all under `/api`, auth required)

| Method | Path | Notes |
|---|---|---|
| GET | `/campaigns/:id/battlemap[?public=1]` | Active map. Filtered for players or with `public=1`. |
| GET | `/map-img/:sig?src&m&v` | Signed image (no auth header, so `<img>` can load it). `v=raw` for the DM; `v=fog-<hash>` is the masked render for players. |
| GET | `/campaigns/:id/battlemaps` | List (DM). |
| POST | `/campaigns/:id/battlemaps` | `{ biome, name?, seed?, cols?, rows?, blank?, imageUrl?, fog? }` |
| POST | `/campaigns/:id/battlemaps/upload` | Raw image body. Returns `{ url, previewUrl }`: a private URL plus a signed preview the DM can load. |
| POST | `/battlemaps/:mid/activate` · `/deactivate` | `deactivate` puts the map away. |
| PATCH / DELETE | `/battlemaps/:mid` | Name, fog mode, `lighting`, `fog.shared`, grid calibration, size. |
| POST | `/battlemaps/:mid/secrets` | `{ action: add \| remove \| reveal \| hide \| search, cells?, dc?, name?, total? }` (DM) |
| GET | `/battlemaps/:mid/light-sources` | Light presets with this edition's SRD radii. |
| POST | `/battlemaps/:mid/paint` | `{ cells:[{x,y}], terrain }` |
| POST | `/battlemaps/:mid/fog` | `{ action: reveal \| hide \| reveal-all \| hide-all, cells? }` |
| POST / PATCH / DELETE | `/battlemaps/:mid/tokens[/:tid]` | Add / move-or-edit / remove. |
| POST / DELETE | `/battlemaps/:mid/templates[/:tid]` | AoE templates. |

Realtime: every change broadcasts `battlemap` `{ campaignId, mapId, version, reason }`, and clients refetch their own filtered view.

## Privacy (what players can't see)

See [privacy.md](privacy.md). In short: hidden tokens, tokens out of sight, unexplored terrain and image pixels, exact monster HP, room ids and the generator seed never reach a player's device.

## Known gaps

- Scene-art image maps reuse the scene picture, which every player already sees as the backdrop. Fog still masks it on the map.
- Optional AI full-map image generation is not wired up (the procedural renderer is the default everywhere). An AI-painted map can still be used as an image map.
- The painted base takes about 1–2 s to render in software-only headless Chrome; GPU-backed browsers are faster. It re-renders when terrain or decor changes, not when fog or tokens move.
- Pinch-zoom was verified with hand-written pointer logic and unit tests, not automated multi-touch.
