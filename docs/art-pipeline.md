# Art pipeline

High-resolution default art for Tableforge (D&D 5e SRD).

## Layout

```
data/art/
  prompts.json          # all generation jobs + shared style
  generation-state.json # resume / failure log (safe to commit or ignore)
  portraits/            # {species}-{class}.webp  (9×12 = 108)
  monsters/             # {slug}.webp + _type-{creatureType}.webp fallbacks
  textures/             # parchment tile, leather panel, edges
  themes/               # cosmic / space / candle ambient backdrops
  scenes/               # 20 curated 16:9 scene backdrops (offline scene art), 2048×1152
  moments/              # 7 cinematic moment card images, 1536×864
  npcs/                 # 16 generic NPC busts (offline NPC portraits), 768×1024
```

## Runtime resolution

| Need | Rule |
| ---- | ---- |
| Character portrait | `sheet.portraitUrl` (upload) **wins**; else `/api/art/portraits/{species}-{class}.webp` |
| Enemy in combat | `combatant.artUrl` (DM upload) **wins**; else monster slug art; else `_type-{creatureType}` |
| NPC portrait | DM upload **wins**; else painted bust (`/api/npc-art/:campaignId/:file`, runtime); else closest generic bust `/api/art/npcs/{slug}.webp` or species×class portrait |
| Theme backdrop | CSS `--tf-bg-image` from theme tokens → `/api/art/...` |

Host serves packaged files at `GET /api/art/:kind/:file` and custom uploads at `/api/uploads/:file`.

DM endpoints:

- `POST /api/art/upload` — general encounter/NPC/handout art → upload URL
- `POST /api/combat/:id/combatants/:combatantId/art` — attach art to a foe

## Quality bar

Painted fantasy, bust framing for portraits, cohesive lighting. Review samples with `Read` on WebP files after generation; regenerate bad IDs with `--ids` / `--force`.


Portrait keys use SRD **species** slugs (same as `raceSlug` from the character builder). Monster art filenames match official catalog slugs (5.1 + 5.2.1). Named 5.2.1 variants (goblin-warrior/boss/minion, hobgoblin-warrior/captain, bugbear-warrior/stalker, kobold-warrior, gnoll-warrior, azer-sentinel, centaur-trooper, merfolk-skirmisher, minotaur-of-baphomet, half-dragon, succubus, incubus) have **distinct art** (`variantOf` jobs); resolution prefers the exact slug file, then the base art via `MONSTER_ART_ALIASES` in `packages/shared/src/art.ts` (pure renames like giant-venomous-snake share art).

## Job kinds and flags

`--only portraits | monsters | variants | textures | scenes | moments | npcs`. A second run can keep its own bookkeeping with `TF_ART_STATE=/path/state.json` (e.g. scenes while monsters finish). Living scene art generated at runtime is documented in `docs/scene-art-and-cinematics.md`. Runtime NPC busts and the generic set are documented in `docs/npcs-journal-recap.md`.

## Item art

`data/art/items/<key>.webp` is served at `/api/art/items/<key>.webp`. `itemArtUrl(slug, {category, name})` in `packages/shared/src/item-art.ts` resolves an item to its own picture, then an alias (SRD 5.1 slugs, +1/+2/+3 variants, gem/art value tiers), then a category fallback (`cat-weapon`, `cat-potion`, `cat-wondrous`, ...). That way every item in the inventory, shop or loot card shows an image.

- Painted set: `node scripts/generate-art.mjs --only items` (Grok Imagine; needs an API key, so run it only when the owner approves).
- Emblem set, offline: `node scripts/generate-item-icons.mjs` fills every key that has no painted picture, using game-icons.net silhouettes (CC BY 3.0). Credits are in docs/ART_CREDITS.md.
