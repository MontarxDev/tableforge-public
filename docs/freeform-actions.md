# Freeform actions: the referee, the reactive world, smarter enemies

Players can try **anything**. A stunt like "I climb the rain barrel onto the stable roof and pee on the goblins to distract them" becomes a **structured ruling** that the server enforces. The player sees a ruling card, taps **Roll**, and the server rolls (the 3D dice play on every screen). The success, failure or failure-by-5 branch changes the world, and the AI DM narrates the result.

Code map:

| Piece | Where |
|---|---|
| Ruling types, JSON schema, validator, DC table, outcomes, classifier, keyword fallback, prompt | `packages/shared/src/referee.ts` |
| World model: props (SRD object AC/HP), surfaces, fire, stimuli, hazards, player redaction | `packages/shared/src/world.ts` |
| Elevation line of sight and 3D distance | `packages/shared/src/battlemap.ts` (`hasLineOfSight3d`, `distance3dFt`, `obstacleHeightFt`) |
| Enemy minds: goals, morale, memory, stimulus reactions, tactical planner | `packages/shared/src/minds.ts` |
| Pipeline: SRD grounding, model call, repair, fallback, storage, rolling | `packages/host/src/services/referee.ts` |
| Applying effects, fire/hazard ticks, perception, enemy reactions | `packages/host/src/services/world.ts` |
| Routes and chat integration | `packages/host/src/routes/chat.ts` |

## 1. Pipeline

```
player message ──► refereeWorthy(text)?  ── no ──► normal DM turn
                         │ yes
                         ▼
   SRD grounding (auto): D20 Tests / Ability Checks / DC table + topical passages
   (Climbing, Falling, Breaking Objects, Burning, Hiding, Influence, Improvised Weapons,
    Search / Passive Perception, Help, Swimming, Carrying) + world context (props nearby
    with cover/height/flammable/AC/HP, climbable surfaces + Climb DC, fire, creatures with
    passive Perception and what they're doing)
                         ▼
   model call #1: response_format = json_schema(RULING_JSON_SCHEMA), temperature 0.2
                         ▼
   validateRuling: coerces aliases/case, "Dexterity (Acrobatics)", difficulty words → DC,
   clamps DC 5–30, in combat minutes → action, failBy5 defaults to failure, ≤8 effects/list,
   refusals are errors
                         ▼ errors?
   model call #2 (repair): "That ruling can't be used: <errors>. Corrected JSON only."
                         ▼ still bad / model down
   fallbackRuling(action): ordered keyword rules (never a refusal)
                         ▼
   store (table `rulings`) + `ruling` event ──► feasible/impossible: resolved at once
                         ▼                        (effects applied, status "applied")
   AI DM turn with a private cue: "set up the attempt, do NOT roll"
                         ▼
   player taps Roll ──► POST /api/rulings/:id/roll ──► server rollD20(sheet modifier, mode)
   ──► `roll` event (3D dice) ──► outcome (meet-or-beat; ≤ DC−5 = fail_by_5)
   ──► branch effects → reactive world ──► `ruling_resolved` ──► AI DM narrates
```

* **What counts as an action:** `classifyFreeform` returns `ooc` for `(ooc) …`, `((…))` and `//`, `question` for rules questions, and `speech` for pure dialogue. None of those get a ruling, so OOC stays OOC. `refereeWorthy` also leaves out everyday actions ("I walk to the bar", "I open the door") and plain attacks or straightforward casting ("I attack the goblin", "I cast Fire Bolt at the goblin"); the combat and spell tools handle those. Stunts, tricks, risks, social moves and creative cantrip use all go to the referee.
* **Small local models:** the call uses constrained JSON, then a validator with repairs, one repair round, and finally a fallback. If a model's ruling has no world effects, the keyword fallback's effects are borrowed (`meta.effectsFrom = "fallback"`).
* **Silly actions are never refused.** Refusal text fails validation, and the fallback always rules. An impossible verdict needs an in-world reason, and the DM is told to narrate the failed attempt "without lecturing" and suggest what might work.

## 2. The ruling (schema)

```ts
type Ruling = {
  verdict: "feasible" | "impossible" | "check";
  summary: string;                 // "climb the rain barrel onto the stable roof"
  reason: string;                  // why a roll / why impossible
  check?: { type: "skill" | "ability" | "save"; ability: "str"|"dex"|"con"|"int"|"wis"|"cha";
            skill?: string; dc: number /* 5..30 */; difficulty: string /* "Medium" */ };
  mode: "normal" | "advantage" | "disadvantage";
  modeReason?: string;             // "the rain barrel is a handy step"
  time: { cost: "action"|"bonus_action"|"movement"|"reaction"|"free"|"minutes"; minutes?: number };
  onSuccess: string; onFailure: string; onFailBy5: string;
  effects: { always: WorldEffect[]; success: WorldEffect[]; failure: WorldEffect[]; failBy5: WorldEffect[] };
  source: "model" | "repaired" | "fallback";
};
```

The DC comes from the SRD Typical Difficulty Classes table: Very Easy 5, Easy 10, Medium 15, Hard 20, Very Hard 25, Nearly Impossible 30 (`DC_TABLE`, `dcLabel`). Skills can pair with another ability, following the SRD rule on determining skills (`checkModifier`). Stealth checks default to the watchers' best passive Perception as the DC.

### World effects

```ts
type Target = { token?: string; prop?: string; x?: number; y?: number; self?: boolean;
  beyondFt?: number };  // a thrown diversion: lands ~N ft past the nearest watcher, away from the actor
type WorldEffect =
  | { type: "stimulus"; kind: "noise"|"smell"|"light"|"sight"; loudness?: "faint"|"normal"|"loud"|"very_loud";
      radiusFt?: number; at?: Target; text: string; trickDc?: number }
  | { type: "elevation"; target: Target; heightFt: number; surface?: string }
  | { type: "prop"; prop: string; state: PropState; damage?: number }
  | { type: "ignite"; at: Target }
  | { type: "hazard"; kind: "fire"|"smoke"|"grease"|"difficult"|"water"|"stench"; at: Target; radiusFt?: number; rounds?: number }
  | { type: "damage"; target: Target; dice: string; damageType: string }
  | { type: "condition"; target: Target; condition: string }
  | { type: "move"; target: Target; to: Target }
  | { type: "fall"; target: Target; heightFt: number }       // SRD: 1d6 per 10 ft (max 20d6) + Prone
  | { type: "attitude"; target: Target; attitude: Attitude; text?: string }
  | { type: "note"; text: string };
```

Token targets accept a name ("Goblin 2", "the guard"), a group ("goblins", "enemies"), or `self`. Prop targets accept an id (`p3`, `door-12-4`) or words ("the bar counter"); the nearest match wins. A named prop that isn't on the map, such as a chandelier, is created at the actor. `beyondFt` (5–60) is for diversions ("I toss a pebble past the goblins"): the stimulus lands on the open square past the nearest non-PC creature, and its `sourceTokenId` is empty, so whoever turns to look turns away from the thrower.

## 3. HTTP API

All routes are under `/api` and need `Authorization: Bearer <token>`. Players get `publicRuling` (no effects, model source, meta or applied lines). The DM gets `dmRuling` = public + `dm: { effects, source, meta, applied }`.

| Method & path | Who | What |
|---|---|---|
| `POST /sessions/:id/chat` `{message}` | member | Normal chat. If the message is referee-worthy, the response carries `ruling` (public view) and the DM's reply sets up the attempt. |
| `POST /sessions/:id/rulings` `{action, characterId?}` | member (DM may act for any character) | Ask the referee directly, without DM narration. Returns `{ruling}` (201). **This is the hook for creative spell rulings.** |
| `GET /sessions/:id/rulings` | member | `{pending, recent}`. Each view also carries `bonus` (the server-computed d20 modifier from the sheet while a check is pending, for the card's "d20+5" and odds) and `cites` (public SRD passage citations). |
| `GET /rulings/:id` | member | `{ruling}` |
| `POST /rulings/:id/roll[?wait=1]` `{mode?, override?}` | acting player or DM (`mode`, `override` are DM-only) | Server roll, branch effects, narration (awaited with `wait=1`). `{ruling, roll, narration}`. 409 if not pending, or (in a fight) if the actor has no action / bonus action / reaction left: `{error, economy, ruling}` unless the DM sends `override: true`. Also resolves a pending no-roll ruling. |
| `POST /combat/:id/economy` `{combatantId, slot, op, note?}` | DM | Action-economy override: `slot` is `action` / `bonus` / `reaction`; `op` `spend` marks it used, `restore` gives it back, `grant` adds an extra one this turn (Action Surge, Haste). Returns the combat state. |
| `PATCH /rulings/:id` `{dc?, mode?, modeReason?}` | DM | Override the call before the roll. Re-announces `ruling`. |
| `POST /rulings/:id/cancel` | acting player or DM | Withdraw or veto a pending ruling. |
| `POST /campaigns/:id/combat/auto-turn[?all=1]` | DM | The tactical planner plays the current monster's turn without the LLM (morale, move, attack roll vs AC, damage, next turn); `all=1` keeps going until a PC is up. The end-turn route falls back to this automatically when the AI DM is unreachable. |

A new attempt by the same player cancels their unrolled ruling (`ruling_cancelled`, reason `replaced`).

### Throwing a creature

`shared/src/throw.ts` (`constrainThrow`) pins any "throw / hurl / fling <creature> at|into <target>" ruling to the map before the card is posted (`host/src/services/throw-ruling.ts`):

* **Who gets thrown.** The named creature in your grip: it has to be next to you, and one marked grappled wins. "him" / "it" also work.
* **Who it hits.** The target the player chose. An exact name ("Goblin 3") wins, then the most name words ("the goblin archer" means the archer, not any goblin). "Another one" or "its friend" means the nearest other creature of the same sort that's in range. Creatures the player can't see can't be picked, and the card doesn't name them back.
* **Range.** This is a house rule, since the SRD has none, and the card states it. A Tiny or Small creature flies 5 ft × your Strength modifier (at least 5 ft). A Medium one goes half that, and Large or bigger can't be thrown. Out of range, or not in your grip, makes the ruling impossible, and the card says why.
* **Effects.** On a success: the thrown creature lands beside the target, both take 1d4 bludgeoning, and both are knocked prone. The model's generic `"goblin"` targets are rewritten to the thrown token, never "the nearest goblin". Throwing at a thing (a wall, the fire) keeps the model's own effects.

### Action economy (combat)

SRD: on your turn one action and one bonus action, plus your movement; one reaction per round, regained at the start of your turn. `shared/src/combat.ts` tracks it on each combatant (`used: {action, bonus, reaction, extra, notes}`); `advanceTurn` clears the new active combatant's slate. A ruling's `time.cost` picks the slot (`slotForCost`; `free`, `movement` and `minutes` aren't gated), and every view of a pending ruling carries `economy: {slot, ok, reason?}` while a fight runs.

* Slot available: the card works as usual and the slot is spent when the ruling resolves (with the summary as the tracker note). Feasible rulings resolve and spend at once.
* Slot gone, or an action / bonus action off your turn: the ruling stays pending, even a feasible one, and a creative spell isn't cast, so no spell slot is spent. The card says why. The player's Roll is disabled ("Waiting on the DM"). The DM's button reads **Allow anyway**, which sends `override: true`, spends the slot ("(DM allowed)" on the tracker), and casts a held-back spell at that point.
* The combat tracker shows A / B / R pips per combatant and the active combatant's movement left (from the battle-map token). The DM can tap a pip to spend it or give it back, and **+** grants an extra action. Players see the same pips, read-only. The monster planner's auto turn marks its action (attack, Disengage, Dash).

### Events

| Kind | Players see | DM sees |
|---|---|---|
| `ruling` | public ruling (card) | + `dm` (effects per branch, model attempts and repairs, SRD cites) |
| `roll` | the roll (3D dice), with `rulingId`, `dc`, `outcome` | same |
| `ruling_resolved` | outcome, total, DC, outcome text | + `dm.applied` (world changes, enemy reactions marked secret) |
| `ruling_cancelled` | yes | yes |
| `dm_world` | never | every world change and enemy reaction (rolls included) |
| `dm_perceived` | only the `toUserIds` recipients: what *their* character sensed and from which direction | all |

Privacy convention: any event payload may carry a `dm` field, and `eventForViewer` strips it for players (`packages/shared/src/privacy.ts`).

### Client

* `components/referee/RulingCard.tsx` — `RulingDock` sits right above the chat composer (desktop) and above the composer / floating over the Map tab (phone). The acting player sees the full card: summary, the uncertainty, check + DC + difficulty, `d20+N` with the odds, Advantage/Disadvantage and why, what success / failure / fail-by-5 mean, the time cost, topical SRD cites, and one big **Roll** button. Other players see a one-line "Bram attempts … — waiting for the roll". The DM gets −/+ DC, Dis/Straight/Adv, Roll-for-them, Cancel and the per-branch world effects. After the roll the card becomes the result (total vs DC, outcome text) once the 3D dice land. `rulingBus` is fed every `ruling*` event by `TablePage` (and pinged on combat updates, so a card's "action left?" stays current). On phones the card floats only over the Map tab; on other tabs it is parked and the Story button shows a badge (`usePendingRulings`). Each card can fold to a one-line chip, and the DM's view of a player's card starts folded, so it never covers the DM's controls.
* `components/battlemap/world-layer.ts` — draws `worldView`: rooftops with height, hazards (smoke billows, stench, grease, water), broken / toppled / burnt props, animated fire, ripples for fresh stimuli, elevation tabs on tokens ("▲ 10 ft"), and for the DM only each enemy's intent (? investigating / distracted / suspicious, ! alerted, » fleeing, ⚐ surrendered) with a dashed line to where it's heading. When zoomed in, the chip spells out the state. The word comes from the shared `ALERT_LABEL`, and every reaction line in the DM log leads with the same word ("Goblin 1 is distracted: it turns toward the sound…"), so the map and the log always agree. The DM's token card adds goal, alert, morale and tricks seen through; everyone's adds the height and the fall dice.

### AI DM tools

`ai/world-tools.ts`: `set_elevation`, `create_stimulus`, `change_prop_state`, `spawn_hazard`, `ignite`, `advance_world` (tick fire / hazards / investigators), `plan_monster_turn` (the planner's move + reasons for the DM to roll and narrate). `next_turn` also ticks the world on a new round and returns the next monster's plan.

## 4. Reactive world

The world lives on the active battle map as `map.world` (`WorldState`). It is created lazily from the painted decor and the door tiles.

* **Props** (`PROP_SPECS`): material gives AC (SRD Breaking Objects: cloth/paper/rope 11, glass/crystal/ice 13, wood/bone 15, stone 17, iron/steel 19). Size gives HP (fragile/resilient: Tiny 2/5, Small 3/10, Medium 4/18, Large 5/27). Props are also flammable, movable (with a lift DC), give cover (half / three-quarters), and have a height plus an optional Climb DC. Doors can lock and be forced (DC 15). State changes update the map: a broken door becomes an open tile, a smashed table frees its squares, a toppled table becomes three-quarters cover, a moved crate slides one square.
* **Elevation:** tokens carry `elevationFt` and `surface`. Climbing adds a surface record (height and Climb DC). Typical DCs: tree 10, rough wall 15, smooth 20, slick 25 (`CLIMB_DC`). Outdoors, someone up high sees over one-storey walls and hedges (`hasLineOfSight3d`), and `sightGrid` uses that for raised viewers. Reach and range use `distance3dFt`, so a goblin with 5-ft reach can't stab someone 15 ft up a roof; the planner knows this. Falling deals 1d6 per 10 ft (max 20d6) and leaves the creature Prone.
* **Fire:** `ignite` sets a square burning. Each round (`tickWorld`, run when initiative wraps or on demand), every burning square has a seeded chance to catch each orthogonal flammable neighbour: straw, cloth or paper props 80%, wood 55%, trees 45%, plank floor 30%. A square burns as long as its fuel lasts, then is burnt out. Burning props take 1d4 a round and are destroyed at 0 HP. Creatures in flames take 1d4 Fire (SRD Burning). Smoke drifts around older fires. Burning squares shed light (10 ft bright / 10 ft dim), and nearby skittish creatures make morale checks.
* **Stimuli:** `STIMULUS_FT` gives noise radii of 15/60/150/300 ft (faint → very loud; Thunderwave's 300 ft is the SRD anchor), smell 10–120 ft, and light or sight 30–300 ft. A creature perceives a stimulus if it is in range and its passive Perception meets the loudness DC (faint 15, normal 10, loud 5, very loud 0). Each wall or closed door in the way halves a noise's reach. Walls block smells. Lights and sights need line of sight, including from height. Keen Hearing or Smell traits give −5 to the DC, and so does being within half the stimulus's reach (a pebble clattering 20 ft away is hard to miss).
* **Player view** (`worldForPlayer`): props and surfaces appear only in explored squares, with live state only while in sight. Fire and hazards appear only where the viewer sees right now; a stench only if they're standing in it. Stimuli appear only if one of the viewer's characters perceived them, and the source location only when that spot is in sight (otherwise just a direction). Players never get minds, DCs, object HP, lock state (a locked door looks closed) or the log. The DM gets everything (`worldViewForDm`).

### Fire needs fuel

`shared/src/world.ts`: a square burns only if something on it does. That means a flammable prop (straw, cloth, wood...), dry undergrowth (`,`), a tree, a wooden door, spilled oil or grease (2 rounds, SRD Oil, and it's used up), or a floor that is wood or straw. Wood floors are style `wood` / `planks` / `timber`, or a tavern with no style; straw floors are `straw` / `hay` / `thatch` / `rushes`. Stone, cave, cobbles, earth, sand, snow and short grass don't burn. Fire jumps onto straw floors fast (0.7 a round) and onto planks slowly (0.3). `ignite` on a bare square returns false, and the DM log says "Nothing catches at (x,y)". A fire *hazard* (magical or alchemical) is forced: it flares for a round even on stone, then dies without spreading. The referee prompt says the same.

## 5. Smarter enemies (minds)

* **Mind** (`mindFor(token, statBlock)`): goal (guard / patrol / ambush / flee_to / hunt), alert state, morale (fearless undead, constructs and oozes 100; leaders 70; skittish goblinoids and bandits 45; others 60), Int, Wisdom modifier, Insight bonus, and a memory of the party's tricks.
* **Stimulus reactions** (`reactToStimulus`, out of combat):
  * A trick (`trickDc`) gets an Insight check, with advantage if the creature has fallen for that kind of trick before. Once it has seen through a trick, it sees through it automatically.
  * Guards investigate noises; a loud noise with friends nearby raises the alarm. Anything follows a food smell (taking the bait) and recoils from a stench. Ambushers hold still.
  * Movement goes toward the stimulus at the creature's speed, and continues each `tickWorld` until it gives up.
* **Morale** (`moraleTriggers` + `moraleCheck`): bloodied −15, ally down −10, leader down −25, half the group down −15, outnumbered −10, frightening magic −15, fire −10. Under 35 the creature makes a Wisdom save (DC 10, or 15 under 20). On a failure it breaks: it flees, surrenders if cornered and Int ≥ 6, or offers parley once if Int ≥ 8.
* **Tactical planner** (`planTurn`, deterministic and seeded, no LLM):
  * Broken morale means flee (Disengage) or surrender.
  * Otherwise it picks a focus-fire target: wounded foes first, then whoever hurt it, casters concentrating on a spell, and reachable foes.
  * Melee creatures pick a square in reach, preferring flanking (an ally on the far side), squares next to fewer foes, and keeping 10-ft reach.
  * Ranged creatures keep their distance, use cover between themselves and the target, and avoid melee.
  * Unreachable elevated targets make melee creatures take cover. Targets out of range get a Dash.
  * The plan's move is applied to the map. Its `text` and reasons go to the AI DM, which rolls the attack and narrates.

## 6. Extending (creative spells and other rulings)

* **Call the referee:** `POST /api/sessions/:id/rulings {action}`, or server-side `adjudicate({ollama, registry}, input)` → `{ruling, meta}`, then `newStoredRuling` → `saveRuling` → `appendEvent("ruling", rulingEventPayload(r))`. Resolve with `resolveStoredRuling(db, registry, r, {userId, apply})`.
* **Add SRD context:** add a `{re, ids}` entry to `TOPICAL` in `services/referee.ts`. The chunk ids are the rules index ids, e.g. `rules-definitions-burning-hazard`.
* **Add a keyword fallback:** add a `Rule` to `RULES` in `shared/referee.ts`; order matters.
* **New effect type:** extend `WorldEffect` + `validateEffect` (shared) and the `switch` in `applyWorldEffects` (host).
* **DM overrides:** `PATCH /rulings/:id` and `POST /rulings/:id/cancel` are the primitives for veto and undo. Applied world changes are logged in `map.world.log` and the `dm_world` events.
