# Tableforge art credits

## Generated assets (Grok Imagine)

Default portraits, monster art (incl. 5.2.1 variants), theme textures, curated scene backdrops, cinematic moment cards and 16 generic NPC busts under `data/art/` were generated with the xAI **Grok Imagine** image API for Tableforge.

| Field | Value |
| ----- | ----- |
| Model | `grok-imagine-image-2.0` |
| Resolution | `1k` portraits, monsters & moment cards; `2k` textures, theme backdrops & scene backdrops |
| Quality | `medium` |
| Pipeline | `scripts/generate-art.mjs` + `data/art/prompts.json` |
| Output | Optimized WebP (`sharp`) — portraits ~1024×1365, NPC busts 768×1024, monsters 1024×1024, scenes 2048×1152, moments 1536×864 |

These images are original generations produced for this project. Do not scrape third-party copyrighted art into the tree.

## Battle-map library (`packages/client/public/battlemap/tex/`, `props/`)

- 19 seamless ground/wall/water textures and 58 top-down props, painted with `grok-imagine-image-2.0` (prompts: `scripts/battlemap/assets.mjs`, generator: `scripts/battlemap/generate-assets.mjs`).
- Prop backgrounds were removed locally with [rembg](https://github.com/danielgatis/rembg) (MIT) using the `isnet-general-use` model (Apache-2.0), with no cloud service. Raw paintings stay in `scripts/battlemap/raw/` (gitignored).
- Bar counters and wall sconces are drawn procedurally in `paint.ts`; pine trees and stalagmites in `procedural-props.ts` (code-drawn, no external art, no AI).

## Regeneration

```bash
# Requires TF_LLM_API_KEY or DREAMCATCHER_GROK_API_KEY (never logged)
pnpm generate-art                 # skip existing
pnpm generate-art --force         # regenerate all
pnpm generate-art --only portraits
pnpm generate-art --only scenes    # also: monsters | variants | moments | textures | npcs
pnpm generate-art --ids portrait:elf:wizard,monster:goblin
```

Resumable via `data/art/generation-state.json`. Rate-limit aware with retries.

## Size / LFS

Full set is 108 portraits + 395 monster images (379 SRD jobs incl. 14 creature-type fallbacks, + 16 variants) + 6 textures/themes + 20 scenes + 7 moments (~100 MB). If clone size becomes painful, track `data/art/**/*.webp` with Git LFS:

```bash
git lfs track "data/art/**/*.webp"
```

## Public-domain / CC0 note

No third-party stock textures were required for the parchment/theme pack (generated). If a CC0 parchment is substituted later, record source URL + license here.


Portrait keys use SRD **species** slugs (same as `raceSlug` from the character builder). Monster art filenames match official catalog slugs; 5.1↔5.2.1 variants share art via `MONSTER_ART_ALIASES` in `packages/shared/src/art.ts`.

## Item illustrations (`data/art/items/`)

Two sets share one parchment look (512×512 WebP, keys from `ITEM_ART` in `packages/shared/src/item-art.ts`):

1. **Painted items (153)**: weapons, armor, potions, adventuring gear, tools, foci, packs and several magic items, generated with **Grok Imagine** (`grok-imagine-image-2.0`) through `scripts/generate-art.mjs --only items` with the `ITEM_ART_STYLE` prompt. These are original generations for Tableforge.
2. **Emblem icons (83)**: coins, gems, art objects, category fallbacks and the remaining magic items. They are rendered procedurally by `scripts/generate-item-icons.mjs` (no AI, no network): a silhouette is embossed as metal, glass or gem on generated parchment, with an aura for magic items. The silhouettes come from **[game-icons.net](https://game-icons.net)** and are licensed **CC BY 3.0** (https://creativecommons.org/licenses/by/3.0/). Authors: Lorc, Delapouite, Skoll, Willdabeast, Caro Asercion and Lucasms. The source SVGs are vendored in `data/art/icon-sources/` (`<author>__<icon>.svg`). The output images are adaptations: recoloured and composited with lighting and background.

```bash
node scripts/generate-item-icons.mjs              # only keys without a picture
node scripts/generate-item-icons.mjs --force all  # re-render every emblem icon
```

A painted image can later replace any emblem icon by writing the same `<key>.webp` (and removing the key from `ICONS` in the script).

## UI fonts (SIL Open Font License 1.1)

Self-hosted under `packages/client/public/fonts/`, each with its `OFL.txt`. No fonts are loaded from the network.

| Family | Role | Source |
| ----- | ----- | ----- |
| Cinzel | Display (names, headings, buttons) | [The Cinzel Project Authors](https://github.com/NDISCOVER/Cinzel) |
| Alegreya | Prose (narration, tooltips, descriptions) | [Huerta Tipográfica](https://github.com/huertatipografica/Alegreya) |
| Alegreya Sans | UI and numbers | [Huerta Tipográfica](https://github.com/huertatipografica/Alegreya-Sans) |
| Alegreya SC | Small-cap section labels | [Huerta Tipográfica](https://github.com/huertatipografica/Alegreya) |
| Source Sans 3, Cormorant Garamond, Caveat | Retired; no longer loaded. Files may remain under public/fonts until a later cleanup. | previously vendored |
| JetBrains Mono | Join codes only | already vendored |

The first four families were taken from the `@fontsource/*` packages (OFL-1.1), latin subset only.

## UI chrome icons (game-icons.net, CC BY 3.0)

The Gilded Tome `<Icon>` set uses silhouettes from [game-icons.net](https://game-icons.net), licensed [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Authors: **Lorc**, **Delapouite**, and **Caro Asercion** (potion). Source SVGs are vendored in `data/art/icon-sources/` as `<author>__<name>.svg`, and a background-stripped copy for CSS masks lives in `packages/client/public/icons/`.

Close and ruler marks in `/icons/close.svg` and `/icons/ruler.svg` are original Tableforge drawings (not from game-icons or a third-party studio).

## Original hotbar icons

Action and class-feature icons under `packages/client/public/icons/generated/` are original Tableforge art, drawn in a a tactical CRPG *language* (glowing painted outlines on dark grounds) but not copied from a third-party studio's assets. The locked style, the exact prompt for every icon, and the master manifest live in `data/art/tf-icons/` so the set can be remade if a file is ever lost — do not regenerate the approved Attack, Dash, Shove, or Help anchors unless the owner asks.

