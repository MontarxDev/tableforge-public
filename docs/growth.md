# Character growth: level-up, XP, milestones

## Table settings (DM → Party → Growth)

These are stored per campaign in `campaign_settings` (`packages/shared/src/table-settings.ts`):

- `advancement`: `milestone` (the DM grants levels) or `xp` (levels follow the SRD Character Advancement table).
- `startingLevel`: new characters are built at level 1 and level up in the wizard.
- `abilityMethods`: which of standard array, point buy (27 points), and rolled 4d6-drop-lowest the builder offers. Rolls are made by the server and stored per player (`ability_rolls`), so they can't be rerolled by refreshing.
- `sellRate`: what merchants pay for gear. See `docs/economy.md`.

## Level-up wizard (phones + desktop)

The engine lives in `packages/shared/src/progression.ts` and the server in `services/progression.ts` + `routes/progression.ts`. The wizard steps through:

1. Class: the current class, or a new class with checked multiclass prerequisites.
2. Hit points: a server-side roll or the fixed average.
3. Subclass, at the class's subclass level.
4. Ability Score Improvement or a feat, with prerequisites checked. Epic Boon at 19.
5. Fighting style, Expertise (including Scholar and Deft Explorer), and other class choices.
6. New spells. This uses the spellbook rules (known/prepared) and multiclass spell-slot math.

`POST /characters/:id/level-up/complete` revalidates every choice on the server. A level-up is announced to the table with a cinematic card and an event.

## XP and milestones

- DM routes: `POST /campaigns/:id/xp` (award or split XP, which may cross a level and offer the wizard) and `POST /characters/:id/level-up/grant` (milestone).
- AI DM tools: `award_xp` and `grant_level` (`ai/table-tools.ts`).

## Builder additions

- Point buy and rolled abilities.
- Origin sub-choices: Magic Initiate list and spells, Skilled, Versatile, species skills.
- Rogue level-1 Expertise.
- Builder sheets are rebuilt by the server from the choices. Client numbers are never trusted.

## Tests

- `packages/shared/tests/progression.test.ts` covers the engine.
- `packages/host/tests/progression.test.ts` covers the routes: level-up, XP, grant, settings and ability rolls.
