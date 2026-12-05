# Phone player screen, table screen, rule help, realtime

Multi-device play. Each player keeps their sheet on their phone, a TV or laptop shows the shared table, and every screen updates live.

## Screens (`?view=player|table|full|dm`)

| Screen | For | What's on it |
| --- | --- | --- |
| **Player screen** (`PlayerScreen.tsx`) | Phones (default when the viewport is ≤760px or the device is touch-only) | Header with name, AC shield, HP bar (tap it for quick **Damage / Heal** with +1/+2/+5/+10 buttons), condition chips and concentration. Bottom nav: **Story** (compact chat, I'm stuck, new-player tips), **Sheet** (pick Normal/Advantage/Disadvantage, then tap an ability check, save, skill or Initiative to roll; also proficiency and passive Perception), **Spells** (the existing Spellbook), **Bag** (inventory), **Dice** (d4–d100, count, modifier, d20 Advantage/Disadvantage, recent table rolls). |
| **Table screen** (`TableScreen.tsx`) | A TV or laptop everyone can see | Latest narration in large type, a public table log, initiative with the active turn, party cards, and a **QR join card**. It uses `GET /campaigns/:id/table-state`, which returns public fields only (name, class/level, portrait, conditions, *healthy/bloodied/down*, concentration). No inventory, gold, spellbooks, exact HP, whispers or DM docs. |
| **Full table** (`full`, alias `dm`) | DM / desktop / **iPad** | The previous all-in-one layout, plus the join card, live indicator, view switcher, I'm stuck and the new-player toggle. Tablets (~768–1366, touch) default here so a DM can run from an iPad. |

The view is kept in the URL (`/?c=<campaignId>&view=…`), so a reload goes back to the same table. On a phone, the **⋯** menu switches screens. Phones default to **player**; tablets and desktops default to **full**. `view=dm` is an alias for `full`.

### Install as an app (PWA)

Players can **Add to Home Screen** / **Install** Tableforge from the host URL (LAN or tunnel). See **[mobile-app.md](./mobile-app.md)** for iPhone, Android, and iPad DM steps. The service worker caches the app shell only — live `/api` and SSE are never cached.

## Joining from a phone

- The DM's full view and the table screen show a QR code and a short link `http://<lan-ip>:<port>/j/<CODE>`.
- The QR is drawn locally as SVG (`qrcode-generator`, MIT). No external service is used.
- When the host page is open on `localhost`, the link uses the host's LAN IPv4 from `GET /api/lan-info`.
- `POST /campaigns/:id/join-code/current` (DM only) reuses the newest code while it has 2h+ left.
- `/j/CODE` opens `JoinPage`:
  1. Shows the table name (`GET /api/join-preview/:code`, public).
  2. Register or log in.
  3. `POST /api/join`.
  4. Opens the Player screen.
- All devices share one live session: `POST /campaigns/:id/sessions/current`. It returns the newest active session (or creates one) and `isDm`.

## Realtime (SSE)

- `GET /api/campaigns/:id/stream?token=…` is a Server-Sent Events stream. `EventSource` can't send headers, so the auth token goes in the query string.
- Members only. There's a 20s ping and the client reconnects with backoff; on reconnect it re-syncs the transcript.
- Messages:
  - `event`: every session log event (chat, `roll`, `spell_cast`, `rest`, `hp_change`, …) as it's appended (hooked in `appendEvent`). `dm_*` events go only to the DM; whispers also go to their recipient.
  - `character`: a sheet changed (any successful write under `/api/characters/:id/*`, character creation, or an AI DM turn).
  - `combat`: initiative state, captured from combat route responses.
  - `stream`: live AI DM narration while the turn is running (see below).
- The bus is in-process (`services/realtime.ts`), since one host serves one table.
- Client side: `useTableStream` (`src/realtime.ts`). Optimistic chat is de-duplicated against the stream.

### Live narration (typed out)

The AI DM's reply types out on the phone, the desktop chat and the table screen while the model is still writing.
Tool calls still resolve on the server first; only narration streams.

- The host asks the model with `stream: true` (`chatCompletionStream`, `ai/ollama.ts`). Every delta goes through
  `NarrationStream` (`ai/stream-filter.ts`) before anything leaves the server:
  - `<think>` blocks are dropped, whether they're closed or still open. So is anything before a stray `</think>`.
  - A round that opens like reasoning ("Okay, the user wants…", "Let me…", "I'll call…") is held back for the
    whole round. So is one whose first sentence mentions functions, JSON, "the user" or a snake_case tool name.
    If a later sentence turns meta, the text freezes before that sentence.
  - The text is cut at tool-call markup (`<tool_call>`, `[TOOL_CALLS]`, a leading `{`). Complete tags such as
    `<npc …>` are removed, and a half-written tag is cut.
  - A just-started sentence is held for about 14 characters, so the first word of a meta sentence never shows.
  - In any round that offers functions (it may still turn into a tool round), nothing shows until the first
    sentence is complete or about 120 characters have arrived (`holdFirstSentence`). A short preface like "The
    door swings open and" followed by a tool call never reaches the screen.
- `stream` frames are `{sessionId, streamId, phase: delta|reset|status|done, text, lead, audience}`, throttled to about
  20 per second. Each one carries the full visible text so far. When a round turns out to be a tool round, a `reset`
  clears the bubble. The final `assistant_message` has the same `streamId`, and it replaces the live bubble in place.
  The rules check may rewrite that final text.
- **Privacy:** `audience` is `table` (AI narration is public), `dm`, or `{userIds}` (a whisper). The per-viewer
  filter (`messageForViewer`) gives players only `table` streams and streams addressed to their own user id. The
  DM gets every stream. Tests: `tests/narration-stream.test.ts`.
- **Voice:** `lead` is the first complete narrator sentence before any `<npc>` line. It's only released once more
  text follows it. The narrator (Piper, or browser speech as the fallback) starts speaking it right away. When the
  final reply lands, the sentence it already spoke is dropped from the first segment. If the reply was rewritten,
  the narrator speaks it from the top instead.
- **No dead air:** while the DM works, a `status` frame names what it's doing: "The DM is thinking…" when the
  turn starts, "Consulting the rules…" while the referee rules on a stunt or the model looks up the SRD, "The DM is
  rolling…" for dice, damage, conditions and spells, plus "Setting the scene…", "Checking the ledger…" (shops,
  loot) and "Updating the journal…" (quests, NPCs, deeds). The labels never include arguments, so a hidden
  monster lookup gives nothing away (`toolStatus`, `ai/table-hints.ts`). The phone and desktop chat show it as a DM
  bubble with dots. The table screen shows it as a pill over the last narration. The first narration text replaces
  it, and `done` clears it. Status frames use the same audience as the narration. New log lines go above the live
  bubble, so it always stays last.

## Rolls and HP

- `POST /sessions/:id/roll`: `{ kind: check|save|skill|initiative|dice, ability?, skill?, expr?, mode?, characterId? }`.
  - Modifiers come from the sheet on the server: ability mod, plus proficiency for proficient skills/saves. Save proficiencies fall back to the class's saving throws.
  - Advantage/Disadvantage rolls 2d20 and keeps the higher/lower.
  - Each roll logs a `roll` event, which everyone sees and the AI DM gets in its "since your last reply" table log.
- `POST /characters/:id/hp-adjust`: `{ amount, kind: damage|heal, sessionId }` logs `hp_change`.

## Rule help (new players)

- **Tap any rule term, condition, spell or item** in chat or on the sheet to open the official SRD text. It opens as a bottom sheet on phones and a floating card on desktop. On desktop, hovering shows a one-line plain-language preview.
- `GET /api/catalogs/:id/term?kind=rule|condition|spell|item&key=…`:
  - Rules: an exact Rules Glossary match first (SRD 5.2.1), otherwise rules search (SRD 5.1).
  - Conditions, spells and items: the catalog entity.
  - Every answer includes a citation.
- **Glossary auto-linking** (`packages/shared/src/glossary.ts`) links DM narration using:
  - about 45 curated rule terms (Advantage, Saving Throw, Opportunity Attack, Concentration, Help/Dodge/Hide…)
  - every condition, spell and item in the campaign catalog.
  - Noise control: the longest phrase wins; each term is linked once per message; short aliases (AC, DC, HP) must match case; single-word spell or item names (Light, Shield, Rope) are linked only when Capitalized and not at the start of a sentence.
- **New player tips** (a toggle, stored in localStorage): the first time a rule term or condition appears, a short explanation is shown under that message. Seen terms are remembered.
- The `short` blurbs are our own wording. The sheet always shows the SRD text with its citation.

## I'm stuck

`POST /sessions/:id/suggest` asks the AI DM for 3 suggested actions and returns them as chips. Tapping a chip **fills the input**; nothing is sent or logged.

The prompt includes:
- the character summary
- the spells it can cast right now (slots checked)
- the SRD text of its active conditions
- the combat state
- the recent transcript

Suggestions that name a spell the character can't cast right now are dropped. If the model is offline or returns too few, the list is filled from a rules-based fallback (Search/Influence/Study out of combat; attack or cantrip, Help or Dodge in combat; a death save at 0 HP).

## Bug fix

The sticky dice strip overlapped the top of the chat on phones. Below 760px it now stays in normal flow, and its result box wraps (`table-modes.css`).

## Known gaps

- The realtime bus is in-memory and single-process. Events that happen while a phone is offline are re-synced from the session log on reconnect, but a multi-host setup would need a shared broker.
- The SSE token sits in the query string, so it can end up in proxy logs on a shared network.
- Combat state is in memory (as before). The table screen shows initiative only after combat starts or changes while the host is running.
- The table screen is read-only: no DM controls, map, or scene art yet.
- Narration that doesn't fit scrolls inside the panel instead of auto-scrolling.
- Temporary HP, death-save tracking and the Hit Point Dice spend flow aren't on the phone sheet yet. Skills come from the sheet, with no expertise or jack-of-all-trades.
- New-player tips cover rule terms and conditions, not spells or items.
- I'm stuck checks spell names; other rules claims depend on the model (the condition text and instructions reduce mistakes).
- The join flow needs the phone on the same network as the host (or the remote-access setup in `docs/remote-access.md`).
