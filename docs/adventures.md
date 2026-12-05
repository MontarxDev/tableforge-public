# Starter adventures

Three original, ready-to-play adventures ship with Tableforge. They use **SRD monsters and items only**, and their plots, places and NPCs are original (no published adventure content). Each one runs in either SRD edition: encounters list the monster slug for each edition, for example goblin (5.1) / goblin-warrior (5.2.1) and thug (5.1) / tough (5.2.1).

| Adventure | Levels | Length | Setting | Finale |
|---|---|---|---|---|
| **The Candlethieves of Brindle Ford** | 1 | 1 session | Village tavern, goblin cave, chapel crypt | Specter and two skeletons (Moderate) |
| **The Ashfall Watch** | 2–3 | 2–3 sessions | Caravan camp, pine forest, wrecked caravan, ruined signal keep, sealed vault | Bandit captain and guards (Moderate); optional will-o'-wisp vault (Moderate) |
| **Masks of Varrow's Bend** | 3–4 | 1 session | River-town murder mystery: bridge, guildhall, alley, sewers, shuttered theatre | Doppelganger, wererat and toughs (High at level 3, Moderate at level 4) |

## What's in each adventure

Content lives in `packages/host/src/adventures/*.ts`. The shapes are defined in `packages/shared/src/adventures.ts`.

- **Pitch and tagline** for the picker.
- **Truth:** the secret behind the plot, for the DM only.
- **Adapting:** how the AI DM should handle players who go off-script. Every adventure has a talk-or-sneak route around most fights.
- **Scenes.** Each scene has:
  - read-aloud boxed text;
  - DM notes;
  - an offline backdrop from `data/art/scenes`;
  - a music mood;
  - a pre-built map;
  - NPCs, encounters, handouts, clues and treasure;
  - links to the next scenes.
- **NPCs:** look, attitude, wants, secret and an SRD stat block. Their tokens get a matching preset portrait (`pickNpcPortrait`).
- **Maps:** the procedural generator with a **fixed seed**, a scene description (rooms, props, ground), a size and a fixed **lighting**. Underground maps start dark, so darkvision and torches matter.
- **Encounters:** sized with the 2024 DMG XP budget for 4 characters (`rateEncounter`). A test enforces that every fight is Low to High at the level the party should be by then, and never trivial at the top of the band.
- **Treasure:** SRD items only. A test resolves every item name in both catalogs.
- **Handouts:** letters and notes delivered through the handout feature. Some arrive when a scene starts; others are given when found (`adventure_handout`).

### Encounter budgets (party of 4, SRD 5.2.1 XP)

| Adventure | Encounter | Level | XP | Rating |
|---|---|---|---|---|
| Candlethieves | Goblin lookouts | 1 | 200 | Low |
| Candlethieves | Grizznak's band | 1 | 200 | Low |
| Candlethieves | Things in the ossuary | 1 | 100 | Low |
| Candlethieves | Sister Ilsabet's vigil | 1 | 300 | Moderate |
| Ashfall Watch | The Greywood pack | 2 | 400 | Low |
| Ashfall Watch | Scavengers at the wreck | 2 | 300 | Low |
| Ashfall Watch | The courtyard watch | 3 | 500 | Low |
| Ashfall Watch | Captain Corran's hall | 3 | 700 | Moderate |
| Ashfall Watch | The Ember Vault | 3 | 850 | Moderate |
| Varrow's Bend | Ambush in Tanner's Alley | 3 | 600 | Low |
| Varrow's Bend | The smugglers' warehouse | 3 | 650 | Moderate |
| Varrow's Bend | The last performance | 3 | 1350 | High |

## Starting one

1. **New campaign → Start an adventure.** Pick a card. The campaign name and theme follow the adventure.
2. **The DM docs are filled in for you.** The adventure writes the outline (plot and scene list), the canon (NPCs, encounters, handouts) and the secrets (the truth and NPC secrets). This works with every DM mode (AI alone, AI with outline, human bible, co-pilot), and the DM can still edit them.
3. **In the table, open the DM panel and tap Adventure → Begin adventure.** You can also just tell the AI DM you're ready. Entering a scene does all of the following, fully offline:
   - generates its fixed-seed map with exploration fog and places the party;
   - places the scene's foes (SRD stat blocks from the campaign's edition) and its NPCs with portraits;
   - sets the curated backdrop and the music mood;
   - hands out the scene's handouts;
   - posts the read-aloud text to the chat.
4. **The DM panel lists every scene.** The next likely scenes are outlined, and **Go** jumps to any scene.

Returning to a scene reuses its map: explored areas and tokens stay as they were, and foes are never placed twice.

## How the AI DM runs it

Every turn of a campaign with an adventure gets a **STARTER ADVENTURE** block in the system prompt (`adventureContextBlock`). It contains:
- the brief, the truth and the adapting guidance;
- the scene list with visited scenes marked;
- the current scene in full: DM notes, NPCs with secrets, each encounter with this edition's monster slugs and tactics, clues, treasure and next scenes;
- the handouts not yet given.

The block tells the model to run the adventure faithfully but follow the players' choices: move or merge scenes rather than railroad.

Two tools are offered only to campaigns with an adventure:

| Tool | Args | Effect |
|---|---|---|
| `adventure_scene` | `scene_id` | Enters the scene (as above) and returns the read-aloud text to narrate. |
| `adventure_handout` | `handout_id` | Gives a handout the party found. |

Fights still go through `start_encounter`, `apply_damage` and so on. Treasure goes through `award_loot`.

## HTTP

| Method | Path | Notes |
|---|---|---|
| GET | `/api/adventures` | Picker summaries (no spoilers). |
| POST | `/api/campaigns` | `adventureId` attaches an adventure. `name`, theme and DM docs default from it. |
| GET | `/api/campaigns/:id/adventure` | Players get the title, pitch and visited scene titles. The DM gets everything (`?public=1` for the players' view). |
| POST | `/api/campaigns/:id/adventure` | DM attaches or replaces an adventure (`restart: true` once begun). |
| POST | `/api/campaigns/:id/adventure/scene` | DM begins (no `sceneId`) or jumps to a scene. `narrate: false` skips the chat post. |

State is stored in the lazily created `campaign_adventures` table: current scene, visited scenes, the map built for each pre-built map, encounters placed and handouts given.

## Adding an adventure

1. Write `packages/host/src/adventures/<id>.ts` exporting an `Adventure`, and add it to `ADVENTURES` in `index.ts`.
2. Run `pnpm --filter @tableforge/host test adventures`. The tests check every link, scene backdrop pick, monster and item slug (both editions), XP budget and map determinism.
