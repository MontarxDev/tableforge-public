# Living scene art & cinematic moments

## Living scene art

When the AI DM narrates a new location (or a major moment changes the view) it calls the
`set_scene` tool with a short place **title**, a purely visual **description**, an optional
one-word **mood** and a stable **location** key. The human DM can do the same from the
**Scene art** panel in the full table view.

| | Cloud (image API configured) | Offline (Omarchy without a key) |
|---|---|---|
| Immediate response | Best-matching curated backdrop (never blocks the DM turn) | Best-matching curated backdrop |
| Then | A painterly 16:9 illustration is generated in the background (`grok-imagine-image-2.0`, 2k → 1920×1080 WebP) and **crossfades** in over SSE | Nothing more — stays on the backdrop |
| Returning to a place | Reuses that place's art (custom upload first, then latest generated) | Reuses any uploaded art for the place, else backdrop |
| Budget | `maxImagesPerSession` (default 6, DM setting); over budget → backdrop | n/a |

- **Custom art wins**: a DM upload (`POST /api/campaigns/:id/scene/upload`) becomes the place's art and is never replaced by generated art for that place.
- **Regenerate**: DM can paint a fresh version (`POST …/scene/regenerate`, counts against the budget). The current picture stays up until the new one is ready.
- **Safety**: every prompt is prefixed with the house style + "no real people, no recognizable copyrighted characters, no text"; the tool description and system prompt tell the DM the same.
- **Cache**: `data/uploads/scenes/<campaignId>/` (`index.json` + images), served at `/api/scenes/<campaignId>/<file>`.
- **Curated backdrops** (20, committed in `data/art/scenes/`): tavern, forest, road, dungeon-corridor, cave, crypt, castle-hall, city-street, market, mountain-pass, swamp, desert, snowfield, coast-ship, temple, wizard-tower, campfire-night, battlefield, underdark, feywild-glade. Picked by keywords in the description, then mood tags (`pickScenePreset` in `packages/shared/src/scenes.ts`).

Where it shows:

- **Table screen** (`?view=table`): full-bleed backdrop behind everything, slow Ken Burns pan, 1.6 s crossfade, narration on a vellum card; scene title chip top-right ("painting the scene…" while generating).
- **Full view**: cinematic banner above the chat with caption; DM Scene art panel (set / regenerate / upload / curated backdrop / auto-paint toggle / max per session).
- **Phone** Story tab: 16:7 thumbnail with the scene title.
- `prefers-reduced-motion`: no pan, short fade.

### Configuration

| Env | Meaning |
|---|---|
| `TF_IMAGE_API_KEY` | Explicit image key (any provider with an OpenAI-style `/images/generations`) |
| `TF_LLM_API_KEY` / `DREAMCATCHER_GROK_API_KEY` | Used for images when the LLM provider is xAI (`TF_LLM_BASE_URL=https://api.x.ai/v1`) |
| `TF_IMAGE_BASE_URL` | Default `https://api.x.ai/v1` |
| `TF_IMAGE_MODEL` | Default `grok-imagine-image-2.0` |
| `TF_SCENE_ART` | `off` → always curated backdrops; `on` → use the LLM key for images even if the LLM is not xAI |
| `TF_SCENE_MAX_PER_SESSION` | Default budget for new campaigns (DM can change per campaign) |

The host logs `Scene art: cloud (<model>)` or `Scene art: offline curated backdrops` at startup (never the key).

### API

- `GET /api/campaigns/:id/scene[?sessionId=]` — current scene, recent places, settings, budget, presets, `imageGen`
- `POST /api/campaigns/:id/scene` (DM) — `{ title, description, mood?, location?, presetSlug?, sessionId? }`
- `POST /api/campaigns/:id/scene/regenerate` (DM) · `POST …/scene/upload` (DM, multipart `file`) · `PUT …/scene/settings` (DM) · `DELETE …/scene` (DM)
- SSE `scene` frames: `{ scene, pending }`

## Cinematic moments

Short (2.8 s) dramatic overlay cards — art + title + one line — pushed over the existing SSE
stream as `moment` frames. Skippable (click/tap, Esc, Enter, Space), announced via
`aria-live`, fade-only under `prefers-reduced-motion`. Shown on the **table screen** and
**full view** for everyone, and on the **affected player's phone**.

| Trigger | Server source | Art |
|---|---|---|
| Critical hit / natural 20 | `POST /sessions/:id/roll` (d20) and the AI `roll_dice` tool (1d20 for the acting PC) | crit art + PC portrait inset |
| Natural 1 | same | fumble art + portrait inset |
| Killing blow | combat snapshot diff (foe HP > 0 → 0) | the foe's monster/custom art (desaturated) |
| PC drops to 0 HP | `updateCharacterHp` (any path: phone, DM, AI tool) and combat diff | fallen-hero art + portrait inset |
| Level up | `POST /characters/:id/level-up` (DM; +1 level, average hit die + CON) | level-up art + portrait inset |
| Rare loot | public `inventory give` of a rare / very rare / legendary / artifact item (secret DM gifts never broadcast) | rare-loot art + portrait inset |
| Boss reveal | a combatant with `isBoss` (or ≥ 100 HP) enters combat (start or `POST /combat/:id/combatants`) | the boss's monster art |

Duplicate triggers within 4 s collapse. Moment card art lives in `data/art/moments/`.
