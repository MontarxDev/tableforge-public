# Spellbook

Phone-first spell picking and casting for caster characters. On a phone, a floating
**Spellbook** button opens a full-screen sheet; on desktop it's the **Spellbook** tab in the
player sheet. The DM opens any player's book (read-only) from the party panel.

## Where things live

| Layer | File | Role |
| --- | --- | --- |
| Rules engine (pure) | `packages/shared/src/spellbook.ts` | profile, limits, grants, validation, casting, rests, mechanics parsing, suggested picks |
| Host service | `packages/host/src/services/spellbook.ts` | loads SRD spells for the campaign edition, validates, persists `sheet.spellbook`, logs events |
| Routes | `packages/host/src/routes/spellbook.ts` | see API below |
| AI DM | `ai/tools.ts` (`cast_spell`), `ai/character-summary.ts` (`recentTableLog`, spell line), `ai/prompts.ts` (table log section) |
| UI | `packages/client/src/components/spellbook/*` | `SpellbookPanel`, `SpellPicker`, `SpellCard`, `SpellbookSheet`/`SpellbookFab`, `spellbook.css` |
| Builder | `CharacterBuilder.tsx` | uses `SpellPicker` at level 1 and sends `spellbook` with the create request |

State is stored on the sheet as `sheet.spellbook` (`SpellbookState`: cantrips, known, prepared,
favorites, slotsUsed, pactUsed, concentration, freeUsed, picks, options). `sheet.spells` is kept
in sync so older views still work.

## API

- `GET  /api/characters/:id/spellbook` returns `{ state, profile, edition, canEdit }`. The owner, the DM, and campaign members can read it.
- `PUT  /api/characters/:id/spellbook` takes a partial state (and optionally `subclassSlug`). The server validates it against SRD data and returns 400 with the reasons if it fails.
- `POST /api/characters/:id/spellbook/cast` takes `{ slug, slotLevel?, ritual?, free?, sessionId? }`. It spends the slot, sets concentration and logs a `spell_cast` event.
- `POST /api/characters/:id/spellbook/concentration/end`
- `POST /api/characters/:id/rest` takes `{ kind: "short" | "long" }`. A long rest restores all slots and HP; a short rest restores warlock pact slots. Both log a `rest` event.
- `POST /api/characters` accepts `spellbook` and validates it. An invalid book rolls back the create.

Casts and rests appear in table chat as log lines. The AI DM gets a "since your last reply"
table log and can use the `cast_spell` tool itself.

## Rule coverage

- **2024 (SRD 5.2.1):** every class prepares from its class list using the class table's prepared count. Wizards add spells to a spellbook (6 at level 1, +2 per level) and prepare from it. Cantrip counts follow the class tables. Ritual casting: wizards cast from the book, others need the spell prepared.
- **2014 (SRD 5.1):** bard, sorcerer, warlock and ranger *know* spells (fixed counts). Cleric, druid and paladin *prepare* ability mod + level (paladin uses half level). Wizards use spellbook + prepared. Ritual policy follows each class.
- **Slots:** full, half (paladin/ranger) and warlock pact magic (slots back on a short rest, all at pact level). Slots above the max level are locked, and spells too high for your level are highlighted with the level they unlock at.
- **Grants (always prepared, don't count):** subclass spells (Life, Devotion, Draconic, Fiend, Land with a land choice); 2014 Fiend expanded list; species spells (drow, high/wood elf, gnomes, tiefling legacies) with once-per-long-rest free casts; Magic Initiate pools taken from the background (2024).
- **Casting:** cantrips scale with level, upcasting picks the slot level, attack bonus and save DC come from the sheet, concentration replaces the previous spell, and rituals don't use a slot.
- **Suggested picks:** 2024 uses the SRD's recommended starting spells; 2014 uses a curated set.

## Known gaps

- When you can swap spells (level-up vs long rest) is shown as a note, not enforced.
- No multiclassing. There's no level-up wizard flow; the book uses the sheet's current level.
- You can't copy extra wizard spells from scrolls (the book is capped at 6 + 2/level).
- Missing features: Magical Secrets / Magical Discoveries, warlock invocations / Book of Ancient Secrets, Arcane / Natural Recovery.
- "One spell with a slot per turn" isn't enforced.
- Species spells use the class casting ability.
- Damage and save info are parsed from the spell text, so unusual spells may show no damage chip.
