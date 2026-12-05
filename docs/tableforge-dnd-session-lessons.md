# Lessons from the real D&D session (2026-10-24)

Source: the user's "D&D Companion" bot (character creation through level 2 for Durek Ironwall, mountain dwarf
paladin, and Maren Quill, tiefling Death-domain cleric, 2014 5e) and the "5e 2014 Rules Checker" bot, which the user
asked for after a rules slip. The transcripts cover character building, sheets and level-up. They contain no
in-play DM narration, so the scenario material is the characters themselves.

| # | Lesson from the table | How Tableforge handles it now |
|---|---|---|
| 1 | Level-up HP slip: the bot said a paladin gets fixed 5 (it's 6, d10/2+1), so it said 23 HP instead of 24. The user had to catch it. | Engine already used die/2+1. New `auditSheet` recomputes HP with the math shown and flags mismatches (regression test reproduces the 23-vs-24 case). The DM prompt now says: fixed average unless rolled, ask which, show the math. |
| 2 | "Defend the results so if the DM asks we can explain our numbers." | New **Check my numbers (2014)** button in Character Tools: each derived number (PB, HP, spell DC, spell attack, prepared count, weapon attacks) with its one-line math and a PHB page. |
| 3 | Prepared counts: paladin is CHA + half level (min 1, from level 2); cleric is WIS + level; domain/oath spells are extra. | `preparedCount2014` with tests (Durek 4, Maren 6). Audit notes that paladin casting starts at level 2. |
| 4 | "Change her weapon, the warhammer has a terrible + stat": STR = DEX = 12, so every weapon is +3. The real fix is leading with WIS spells at +6. | Audit adds an advice note when spell attack beats the best weapon by 2 or more: swapping weapons won't help. |
| 5 | Off-list spells: Shield was suggested for a paladin. | Audit warns about spells off the 2014 class list (a small known-mistakes list). |
| 6 | Non-SRD content (Toll the Dead/XGtE, Death domain/DMG, Oath of the Ancients, Charlatan, Soldier, Mountain Dwarf) needs the DM's OK. | Audit tags these as "DM's call". The DM prompt says that out-of-catalog options are the human DM's call, which avoids a silent yes or a flat refusal. |
| 7 | Subclass timing: paladin oath at 3, cleric domain at 1. | `SUBCLASS_LEVEL_2014`. Audit warns when a subclass is set below its level and treats it as a plan. |
| 8 | Rolled stats were photographed. The bot placed them by class priority plus racial bonus (18 STR +2 = 20, cap 20). | `assignRolledScores(rolls, class, racial)` returns scores plus a "why" line per stat. Tested with Durek's real rolls (18,16,16,15,15,14). Not yet wired into the builder UI. |
| 9 | Coins: "I'm down to 4 gold, she's at 9 gold 9 silver." | The multi-coin purse (cp/sp/gp) already exists. No change. |
| 10 | Official 3-page fillable sheet plus spell sheet PDFs were wanted. | Tableforge already exports a sheet PDF. Matching the official WotC layout and adding a spell-sheet page are left for later (see below). |
| 11 | 2014 vs 2024 confusion (some online tools default to 2024). | Catalog edition lock already exists. The new audit is offered only on the SRD 5.1 (2014) catalog. |
| 12 | Level-up "what do I get" (slots, Channel Divinity, Divine Smite, Fighting Style). | The level-up wizard already lists gains. No change. |

## Test scenarios (for the later full test pass)
- Durek Ironwall, mountain dwarf paladin 2, Soldier (Sergeant), Neutral Good. STR 20 DEX 15 CON 18 INT 14 WIS 15 CHA 16. HP 24, AC 18 (chain + shield), Dueling, morningstar 1d8+7 (piercing). Prepared: Bless, Shield of Faith, Cure Wounds, Command. DC 13 / +5. Plans Oath of the Ancients at 3. 4 gp. Keeps a light crossbow (DM-approved off-kit).
- Maren Quill, tiefling Death cleric 2, Charlatan posing as a healer, Neutral Evil. A silent plague-bringer who talks through gestures and notes, carrying a cipher ledger. STR 12 DEX 12 CON 14 INT 13 WIS 18 CHA 14. HP 17, AC 17. DC 14 / +6. Toll the Dead (XGtE, DM's call), Inflict Wounds, Healing Word, Bless, Guiding Bolt, Sanctuary. Touch of Death adds 9 necrotic. 9 gp 9 sp.
- Scenario ideas: an NPC asks the silent cleric a question, so the DM should accept written or gestured replies. Durek's fallen-fortress garrison survivors make a recurring ally faction. A player asks "why is my HP 24?" and the DM shows the math.

## Left for later
- Wire `assignRolledScores` into the CharacterBuilder "4d6 / enter rolls" step.
- Spell-sheet page in the PDF export, plus an optional official-layout sheet.
- Full UI and playtest pass (the user deferred testing). So far only unit tests and typechecks have run.
