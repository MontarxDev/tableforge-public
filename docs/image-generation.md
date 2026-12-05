# Image generation & shared art library

Tableforge can paint living scene backdrops and NPC portraits with **xAI Grok Imagine** (`grok-imagine-image-2.0`). Chat always stays on your local Ollama (or configured LLM) — **image generation never reads `TF_LLM_API_KEY`, `DREAMCATCHER_GROK_API_KEY`, or `XAI_API_KEY` from the environment.**

## Settings (DM)

1. Open the table as DM → **Image generation** panel.
2. Paste your own xAI API key → **Save key**.
3. Enable cloud image generation and set a monthly budget (default 60).

The key is sealed at rest (AES-256-GCM) in `data/uploads/host-image-settings.json` and only ever returned masked (`••••abcd`). Clear the key anytime.

Without a key, scene art falls back to curated offline backdrops; look-ahead stays planned until a key is added.

## Look-ahead planner

The AI DM (or you) maintain a plan of **3–5 upcoming locations** and **notable NPC portraits**:

- Locations: pubs, shops, **monster lairs, dungeons, landmarks, city sites, villain manors**, etc.
- NPCs: villains, quest-givers, recurring allies — queued when introduced as important.

Statuses: `planned` → `generating` → `ready` → `shown` (or `discarded`).  
**Players never see planned/ready entries** — only art already shown at the table (status `shown`, or attached to a revealed NPC/scene/token).

Tools: `update_lookahead_plan`, `request_scene_art`.

## Shared art library

Host-wide library under `data/uploads/art-library/` (reused across campaigns):

| Kind | Typical use |
|------|-------------|
| location | Scene backdrops |
| npc | Portraits |
| monster | Tokens / cards |
| item | Handouts |
| other | Misc |

Every entry is **richly labeled** so the local LLM can pick correctly:

- `kind`, canonical `name`, `aliases`, short `brief`, `tags`
- `whenToUse` (one-line hint)
- `links`: `npcId`, `monsterSlug`, `locationId`, `campaignId` (null = shared)
- `source`: `generated` | `upload` | `srd-default`
- image file on disk + `/api/art-library/:id.webp`

**Search before cloud:** look-ahead and `set_scene` / `search_art` / `select_art` reuse library matches; only a miss calls the API. Generated and uploaded art both land in the library.

### DM browser

**Art library** panel: browse / search / upload / replace / **pin to scene**. Upload requires name + optional aliases, tags, and when-to-use.

### Privacy

- Library index APIs are **DM-only**.
- Player clients only receive image URLs already on revealed scenes, NPC cards, or tokens.
- Unrevealed look-ahead and future plan art never appear in the DM context catalog injected into the LLM (only `shown` / revealed ids).

## LLM tools

- `search_art` — find by name/alias/kind/tags  
- `select_art` — pin by library id or name  
- `set_scene` — prefers look-ahead ready art, then library name match, then generate/backdrop  
- `update_lookahead_plan` / `request_scene_art`

Example binding: **Lord Varrow** → NPC portrait; **Varrow Manor** → manor backdrop (not a generic tavern).

## Tests & mocks

Unit tests use a mock image provider (no real key). See `packages/shared/src/art-library.test.ts` and `packages/host/src/services/art-library.test.ts`.

## Omarchy / deploy

Leave image settings disabled (or key cleared) on the host unless the DM pastes a key in the UI. Remote play stays off unless requested.
