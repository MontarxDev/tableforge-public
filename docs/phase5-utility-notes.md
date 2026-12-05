# Phase 5 — Utility (2026-10-07)

Commits: `1d424be` (shared), `5d294f5` (host), `7f75505` (client), plus this notes commit.

## Shipped (backlog 5.1–5.3)
- **Character import:** Tableforge JSON round-trip export/import, tutorial pregens, online character-sheet JSON (class/species/stats/HP/inventory; unknown items return warnings). Online-sheet URL scraping is not supported—paste/upload the JSON.
- **PDF:** character sheet PDF (`/api/characters/:id/sheet.pdf`) and session recap PDF (`/api/sessions/:id/recap.pdf`), generated locally.
- **Equip → AC:** light/medium(max +2)/heavy armor, shield +2, unarmored defense (barbarian/monk); a second body armor unequips the first.
- **Condition expiry:** prone clears on Stand (half movement) and combat-only conditions clear at combat end.
- **Encounter builder:** SRD XP budget preview/rating, suggest within a difficulty band, start a fight from the builder.
- **Homebrew:** validated monster/item/spell editor; homebrew monsters usable in the builder.
- **Notes → scene cards:** markdown headings become cards with read-aloud text and an encounter detected from the notes; start a fight from a card.
- **Human-DM co-pilot (`dmMode: human_copilot`):** player messages produce an AI draft (narration + proposed check/damage). Nothing posts or changes HP until the DM approves; DM can edit before approving, or veto (commits nothing). Proposals are DM-only (403 for players).

## Checks
- Tests: shared 343, client 59, host 355 — all green. `tsc --noEmit` clean in host/client/shared.
- One host test (`battlemap` set_battle_map) flaked once under the full parallel run and passed on 3 reruns.

## Live smoke (gemma4:12b, local Ollama)
Pregen 201 (Brannoc Ashford); Online-sheet import 201 (Thokk, AC 13); encounter start 201; player chat → co-pilot proposal pending with narration + damage, 0 assistant messages before approval; approve → 1 message; sheet PDF 200 `%PDF-` (3 KB); recap PDF 200.

## Gate
Import 2 chars, play, export PDF; co-pilot one scene: **passed**.

## Gaps
- Gemma proposed damage (14) without an attack roll in co-pilot mode; the human DM reviews it, but a future pass should have co-pilot propose an attack check first.
- No screenshot of the co-pilot queue (shots 01–09 cover import, tools, AC, phone sheet, builder, homebrew, scene cards, fight from card).
- Online-sheet import is JSON-only; no PDF-sheet import.
