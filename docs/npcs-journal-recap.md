# NPCs, Journal/Codex and "Previously on…" recaps

The campaign remembers who the party met, where they went, what they fought and what they are
trying to do. All of it is per campaign, stored in SQLite (`codex_entries`, `journal_notes`,
`session_recaps`, `codex_settings`, created on demand), and filtered per viewer on the host:
**DM secrets never leave the host for a player request or the shared SSE stream.**

Code: `packages/shared/src/codex.ts` (types, player view, portrait picker, recap template),
`packages/host/src/services/codex.ts`, `packages/host/src/routes/codex.ts`,
`packages/host/src/ai/codex-tools.ts`, `packages/client/src/components/journal/`.

## NPC portrait cards

- **AI DM tools**: `introduce_npc` (name, species, role, public description, location met,
  disposition, `important`, DM-only `secret`, `hidden`) and `update_npc` (attitude, whereabouts,
  public notes, more secrets). The prompt tells the DM to call `introduce_npc` in the same reply
  that first names an NPC, and the campaign's NPC digest (names, attitude, location, secrets for
  the DM only) is added to the system prompt so names stay consistent.
- **Record**: name, species, role, summary, location met, a five-step disposition track
  (Hostile / Unfriendly / Indifferent / Friendly / Allied), public notes, DM-only secret notes,
  hidden flag, portrait. Re-sent notes and secrets that only differ in case or punctuation are
  not appended twice.
- **Portrait**: an offline preset is shown right away, then (cloud) a painterly bust is painted
  in the background with `grok-imagine-image-2.0` in the same style as PC portraits (3:4, served
  as 768×1024 WebP from `/api/npc-art/:campaignId/:file`, campaign members only; see *Media
  access*). Budget: 8 per session by default
  (`TF_NPC_MAX_PER_SESSION`, or DM `PUT /api/campaigns/:id/codex-settings
  {maxNpcPortraitsPerSession}`); failed paints are refunded.
- **Offline / over budget**: `pickNpcPortrait` picks the closest of the **16 committed generic NPC
  busts** (`data/art/npcs/`: commoner man/woman, noble lord/lady, merchant, guard, guard captain,
  priest, priestess, innkeeper, tavern keeper, blacksmith, scholar, sailor, street rogue, hermit)
  by role, species and apparent gender, or the matching species×class adventurer portrait (a
  dwarf guard looks like a dwarf, a human never gets the halfling merchant).
- **DM art**: upload custom art (`POST /api/campaigns/:id/codex/:entryId/art`, wins) or repaint
  (`…/art/regenerate`, 409 offline, 429 over budget) from the journal entry.
- **Name card**: an important NPC (`important:true`, or omitted importance plus a secret agenda)
  gets a lighter `npc-intro` cinematic card ("A new face": bust, name, role · place) on the table
  screen, full view and phones. It shows **immediately** with the preset face (no waiting on the
  painting). The moment carries `entryId`; when the painting lands, the card (if still up), the
  journal cards/detail, the faces beside dialogue, the table "Met" row and history thumbnails
  all crossfade to it (`FadeImg`: the old image stays until the new one has loaded; instant under
  reduced motion).
- **Speakers without `introduce_npc`**: after each DM turn, every tagged speaker
  (`<npc name="…">`, also the `<_npc>` typo) that isn't a PC, an active combatant or a known
  NPC/alias gets a lightweight record (`npc.auto: true`, voice traits as summary, preset face, no
  painting, no card). A later `introduce_npc` with that name promotes it (fills the fields, paints,
  and shows the name card if important). `introduce_npc` refuses PC names (full or first name).
- **Aliases, rename, merge**: `npc.aliases` (max 8). Lookups (tools, tags, dialogue faces) match
  the name, npc id or any alias. `update_npc {name:"Scarred Man", new_name:"Garrick Vane"}` renames
  the record and keeps the old name as an alias (logged as a public "revealed as" journal event).
  If the new name already exists, the two are merged. `merge_npc {name, into}` merges a duplicate:
  names become aliases, notes/secrets are combined, players' private notes move. Placeholder-looking
  names ("Scarred Man", "the Hooded Figure") are flagged in the DM digest with a reminder to
  rename. DM UI: an "Also known as" field in the editor, renaming via Title (409 if it collides),
  and a "Merge into…" picker on the NPC page (`POST /api/campaigns/:id/codex/:entryId/merge
  {intoId}`). Auto-recorded NPCs show an "Overheard · auto-recorded" tag to the DM.
- **Faces beside dialogue**: narration paragraphs containing a known NPC's line show that NPC's
  face on the table screen and in chat bubbles. Attribution uses the voice system's NPC segments
  (`<npc name="…">` tags, `speakersFromSegments`) when present, else a heuristic (name in the
  paragraph, carrying over to the next "he growls" paragraph).
- **Voices**: codex NPC ids use the voice system's `npcIdFor`, so the DM can pick an NPC's voice
  from their journal entry (same voice book as the Voices panel).

## Journal / Codex

Sections: **Quests** (active / completed / failed, objectives with check-off), **People**,
**Places** (with scene-art thumbnails, visit counts), **Bestiary**, **Items**, **Clues & lore**.

- Maintained automatically: `set_scene` records places (fuzzy reuse, so "The Rusty Flagon" and
  "Rusty Flagon Tavern" are one place and keep one painting); combat records creatures; public
  rare loot records items; `journal_update` (AI) adds or updates quests, clues, items and creature
  lore.
- **Progressive bestiary**: name and art when first fought (knowledge 2 adds size/type);
  AC/HP/CR/speed/senses and what the party learned unlock after defeating one (knowledge 3). The DM
  always sees the full block.
- **DM controls**: edit any field, hide or reveal an entry or a single objective, upload art,
  repaint a portrait, remove, add an entry by hand.
- **Players**: personal notes per entry and a general notebook (owner-only).
- **Where**: phone bottom nav **Journal** tab, a journal panel in the DM/player full view, and on
  the table screen a side card with the active quest and recently met faces (when not in combat).

Player responses come from `playerCodexView`, which drops hidden entries, secrets and hidden
objectives and trims creature stats to the party's knowledge. SSE carries only ids
(`{type:"codex", entryId, kind, action}`), so clients refetch through the filtered route.

## Session recap

- `POST /api/campaigns/:id/sessions/next` (DM; the **New session** button in the journal) closes
  the active session, opens a new one and builds the recap in the background. Opening a session
  after earlier ones (`sessions/current`) also triggers it. The DM can regenerate any time
  (**Recap** button, `POST /api/sessions/:id/recap`).
- **Cloud**: the LLM turns the event log of the last session or two into 4–8 short beats as JSON
  and picks an art id per beat from the known scenes, NPC portraits and creatures.
- **Only what the table saw**: the log is filtered to public kinds (narration, player lines,
  journal events, moments, spells, rests, combat outcomes). Whispers, DM notes, private or
  `dmOnly` payloads and entries hidden since (journal lines and art) are dropped. Combat
  outcomes are logged from the tracker (`combat_outcome`: *X was slain*, *X fell unconscious*,
  *X fled*, *the fight ended with … still standing*) and passed as `[Outcome: …]` lines that
  override the narration: the recap never kills or frees anyone the combat state didn't.
- **DM review**: new recaps are **drafts** (`codex-settings {recapReview:false}` turns this off).
  Players get nothing (`GET` returns null; the SSE carries `{recap:null, draft:true}`). The DM
  sees an editor in the journal (title, each beat's title/text, remove a beat) and presses
  **Play on table** (`PUT /api/sessions/:id/recap`, then `POST …/recap/play`). Play publishes it
  and starts the cinematic on every table screen. Published recaps can still be edited
  (re-broadcast with `edited:true`, no replay).
  **Offline**: a **ledger recap** built from the engine's canon ledger (rewards, fights, NPCs,
  discoveries, places) plus the first/last narration; the old event template is the fallback when
  the ledger is empty. Persisted per session (`GET /api/sessions/:id/recap`).
- **Honesty (Phase 2)**: the model's prompt carries the canon ledger, and its beats are audited:
  beats that leak an undiscovered secret, invent a rout/kill, a coin amount or a name are dropped;
  missing promised rewards and fight outcomes are added back; <3 beats left → ledger recap. The
  audit is stored on the recap (`audit`) and shown to the DM in the editor. See
  [phase2-continuity-notes.md](./phase2-continuity-notes.md).
- **Table screen**: a cinematic "Previously on…" sequence (title card, then beats with Ken Burns
  scene art; portrait art is framed as a bust over a blurred backdrop). It auto-plays once per
  device, with ‹ › / arrow keys, Skip, and a reduced-motion fade. **Phones**: a collapsible summary
  card at the top of Story.
- **Read aloud**: the recap text is exposed (`data-recap-text`, `recapPlainText`). The button
  dispatches a cancellable `tf:narrate` window event `{text, source:"recap"}` for the voice system and
  falls back to the browser's speech synthesis when nothing handles it. When a TTS provider is
  live (Piper / xAI), the table page handles the event and reads the recap in the narrator voice.

## History (moments)

Every cinematic moment (name cards, crits, killing blows, level-ups…) is appended to the session
event log as a `moment` event. A reload or a late joiner sees them as small cards (thumbnail +
title + line) in the Story feed and the History tab, with the NPC's current face. They never
replay as overlays.

## Media access

Painted NPC busts (`/api/npc-art/…`) and scene paintings (`/api/scenes/…`) are served only to
members of that campaign: 401 without credentials, 403 for non-members, `Cache-Control: private`.
`<img>` can't send a bearer header, so the client calls `POST /api/media-session` (bearer) on
opening a table. That sets `tf_media`, an HttpOnly, SameSite=Lax cookie scoped to `/api`: a
12-hour HMAC token derived from the session secret with a separate purpose key, so it can't be
used as an API credential. It is refreshed every few hours and when the tab becomes visible.
Bearer headers still work for scripts. The committed preset art (`/api/art/…`) stays public.

## Realtime messages

`codex` (entry changed), `recap` (`{recap, play?, edited?}` published; `{recap:null, draft:true}`
for the DM to fetch; `pending` while generating), `session` (DM started a new session; clients
switch), and `moment` with `kind:"npc-intro"` and `entryId`.
