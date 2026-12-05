# Rules review, 29 November 2026

SRD 5.2.1 combat, attack, and spell resolution. Line numbers are the current source. The bench is `pnpm bench:rules` (`packages/host/tests/rules-bench.test.ts`).

## What the review changed

| rule | file:line | issue | severity | test name | status |
|---|---|---|---|---|---|
| Resistance, vulnerability, and immunity | packages/host/src/services/simultaneous.ts:582 and packages/host/src/services/world.ts:214 | Damage was subtracted raw. A type the target resists is halved (round down), a vulnerability is doubled, and an immunity deals 0. | high | Fire Bolt against a fire-resistant beetle is halved; Fire Bolt against a fire-vulnerable shrub is doubled; Poison Spray deals nothing to a creature immune to poison; piercing resistance halves a dagger | fixed |
| Cover | packages/host/src/services/simultaneous.ts:563 and packages/host/src/services/tactics.ts:129 | Half cover is +2 AC and three-quarters cover is +5 AC. Total cover cannot be hit. | high | half cover adds 2 to AC and turns a grazing hit into a miss; total cover makes the attack miss | fixed |
| Saving throws for player characters | packages/host/src/services/simultaneous.ts:968 | A simultaneous spell save against a PC used a bonus of 0. It now uses the ability modifier plus proficiency when the sheet lists that save. | high | a PC Dexterity save includes the ability modifier | fixed |
| Minimum damage | packages/host/src/services/simultaneous.ts:572 | A weapon hit used to deal at least 1, and the unarmed fallback rolled `1d1`, which the dice roller rejects. Damage is at least 0. An unarmed strike is 1 + Strength modifier. | medium | an unarmed strike with a negative Strength modifier deals 0 | fixed |
| Concentration | packages/host/src/services/simultaneous.ts:600 and packages/host/src/services/world.ts:233 | Damage to a concentrating PC did not call for a Constitution save. The DC is 10 or half the damage taken, whichever is higher. A failed save ends concentration. Immunity or zero damage does not. | high | Bless starts concentration and damage can break it; a successful Constitution save keeps concentration | fixed |
| Unconscious and a melee hit | packages/host/src/services/simultaneous.ts:795 | A hit from within 5 feet against an unconscious creature is a critical hit, so the damage dice are doubled and the modifier is not. | medium | a melee hit on an unconscious creature within 5 feet is a critical | fixed |
| Spells that simply deal damage | packages/host/src/services/simultaneous.ts:978 | A spell with a damage expression and no attack or save used to say it "takes hold" and deal nothing. It now deals the damage. | medium | one bench case per such spell, classic and simultaneous | fixed |
| Acid Arrow on a miss | packages/host/src/services/simultaneous.ts:795 | A miss dealt no damage. The spell splashes half the initial damage, rounded down. | medium | Acid Arrow splashes half the initial damage on a miss | fixed |
| Eldritch Blast beams | packages/shared/src/spellbook.ts:565, used at packages/host/src/services/simultaneous.ts:958 and :1415 | The cantrip made one attack at every level. It now makes 1, 2, 3, or 4 attacks at levels 1, 5, 11, and 17, each rolling its own attack and 1d10. | medium | Eldritch Blast makes one attack per beam at level 17 | fixed |
| Healing | packages/host/src/services/simultaneous.ts:946 | Healing was applied only to a player character, and a leftover `+mod` was dropped. Any target can be healed, and the spellcasting modifier is included. | medium | Cure Wounds heals 2d8 plus the spellcasting modifier | fixed |
| Critical hits and finesse | packages/shared/src/weapons.ts weaponAttack and packages/host/src/services/simultaneous.ts rollWeaponDamage | Already doubled dice and not the modifier, and finesse already used Dexterity when it is higher. The bench now locks both, plus a ranged attack, advantage, disadvantage, and a ranged attack in melee. | — | a natural 20 doubles the dagger's dice and not the modifier; melee dagger uses Dexterity because it is finesse; a light crossbow at range uses Dexterity; a light crossbow in melee has Disadvantage; advantage keeps the higher d20; disadvantage at long range keeps the lower d20 and can miss | fixed (already correct, now tested) |
| Shield | packages/host/src/services/simultaneous.ts resolveReaction and packages/host/src/services/reactions.ts applyReaction | The reaction adds 5 AC for the triggering attack and spends a 1st-level slot. The classic prompt also refunds the damage when the new AC turns the hit into a miss. | — | Shield adds 5 AC and turns the bandit's hit into a miss; the same bandit roll hits when Shield is not taken | fixed |

## Deferred items, now fixed

| rule | file:line | issue | severity | test name | status |
|---|---|---|---|---|---|
| Counterspell | packages/host/src/services/counterspell.ts and resolveSpellTargets | The caster makes a Constitution save against the counterspeller's spell save DC (SRD 5.2.1). On a failure the spell dissipates and its slot is not spent. Counterspell itself spends a 3rd-level slot and the reaction. | medium | Counterspell cancels the cast and does not spend the spell's slot; Counterspell lets the spell through when the Constitution save succeeds | fixed |
| Conditions from spells | packages/host/src/services/simultaneous.ts grantEffects and packages/shared/src/combat.ts tickRiders | A failed save applies the named conditions. A repeated save at the end of the turn can end them. Ending concentration clears conditions the spell was maintaining. | medium | Hold Person applies Paralyzed and a later save can end it | fixed |
| Damage on a later turn | packages/shared/src/spell-resolution.ts ongoing and applyTick | Damage the spell schedules for the start or end of a turn is rolled then. Acid Arrow's 2d4 is the end of the target's next turn, and a miss does not schedule it. | low | Acid Arrow deals its later damage at the end of the target's next turn | fixed |
| Nonmagical bludgeoning, piercing, and slashing | packages/shared/src/damage.ts entryMatches | A resistance line that names all three types from nonmagical attacks matches a nonmagical weapon of any of those types. A magical weapon does not. A silvered weapon does not match a line that says the attacks aren't silvered. | low | nonmagical bludgeoning, piercing, and slashing is halved and a magical attack is not | fixed |
| Shield's spell slot | packages/host/src/services/simultaneous.ts resolveReaction and packages/host/src/services/reactions.ts applyReaction | Taking Shield spends a 1st-level slot. | low | Shield adds 5 AC and turns the bandit's hit into a miss | fixed |
| A spell that asks the caster to choose | packages/shared/src/spell-resolution.ts choices and resolveSpellTargets | Conjure Celestial heals or deals radiant damage, chosen per target. The default remains healing. | low | Conjure Celestial can choose searing light | fixed |
| Death saving throws | packages/shared/src/death.ts and rollCombatDeathSave | At 0 HP the turn starts with a death save. 10 or higher is a success. A natural 1 is two failures. A natural 20 restores 1 HP. Three successes stabilize. Three failures kill. Damage at 0 HP is one failure, or two on a critical hit. Damage left over that reaches the maximum hit points kills outright. | medium | death saves stabilize, kill, recover, and count damage at 0 HP | fixed |
| Three-quarters cover | packages/shared/src/world.ts coverAcBonus | Three-quarters cover is +5 AC on its own path. Half cover stays +2. Total cover stays unhittable. | low | three-quarters cover adds 5 to AC | fixed |

## Previously simplified, now the SRD text

| rule | test | status |
|---|---|---|
| Temporary hit points | temporary hit points do not stack, absorb damage, and are not healing | fixed. A new pool replaces the old one only when it is higher. Damage empties temporary hit points first. Healing does not refill them. |
| Bless and Bane | Bless adds 1d4 and Bane subtracts 1d4 | fixed. The die applies to attack rolls and saving throws while the spell lasts. |
| Mage Armor | Mage Armor is 13 + Dex until armor is worn | fixed. Donning armor ends it. |
| Summons | summons place ally tokens and leave when concentration ends | fixed. The token uses the catalog stat block or the numbers in the spell. Concentration ending removes that spell's creatures. |
| Zones | a zone damages a creature in it at the end of its turn, once | fixed. Entering the area uses the same once-per-turn limit. |
| Heat Metal | Heat Metal repeats when the caster spends the bonus action | fixed. One repeat per round. |
| Aid | Aid raises current and maximum hit points, including the upcast | fixed. The increase is on the combatant for the fight. Aid lasts 8 hours, and there is no clock outside combat, so it is not written onto the character sheet. |
| Vampiric Touch | Vampiric Touch heals the caster for half the necrotic damage | fixed. |
| Mass Heal | Mass Heal divides 700 hit points across the chosen creatures | fixed. The pool is split evenly, and no creature is healed above its maximum. |

Witch Bolt is not one of the 339 spells in SRD 5.2.1, so there is no 5.2.1 text to resolve. The bonus-action repeat Heat Metal uses is the same shape a later-turn Witch Bolt would take.

## Coverage

SRD 5.2.1 has **339** spells in `data/catalogs/dnd.srd521.ccby.v1/entities/spell.json`. All **339** resolve through `pnpm bench:rules`, once in classic mode and once in a simultaneous round.

| group | spells |
|---|---:|
| attack | 21 |
| missile | 1 |
| save-damage | 64 |
| auto-damage | 12 |
| save-condition | 66 |
| healing | 12 |
| choice | 1 |
| buff | 61 |
| summon | 10 |
| zone | 24 |
| utility | 67 |

A spell with no attack, save, damage, or healing is a narrated effect: the slot is spent, the components are named, and concentration starts when the spell requires it. Combat spells with an attack, a save, damage, or healing use the shared resolver.

Weapon cases in the same bench, each its own test: melee finesse, ranged, ranged in melee (disadvantage), critical hit, unconscious melee critical, advantage, disadvantage at long range, half cover, three-quarters cover, total cover, piercing resistance, nonmagical bludgeoning/piercing/slashing resistance, unarmed damage of 0, Shield (including the spell slot), the same attack without Shield, and one classic monster turn.

| spell | level | status | group |
|---|---:|---|---|
| Acid Splash | 0 | implemented and tested | save-damage |
| Chill Touch | 0 | implemented and tested | attack |
| Dancing Lights | 0 | implemented and tested | utility |
| Druidcraft | 0 | implemented and tested | zone |
| Eldritch Blast | 0 | implemented and tested | attack |
| Elementalism | 0 | implemented and tested | zone |
| Fire Bolt | 0 | implemented and tested | attack |
| Guidance | 0 | implemented and tested | buff |
| Light | 0 | implemented and tested | buff |
| Mage Hand | 0 | implemented and tested | utility |
| Mending | 0 | implemented and tested | buff |
| Message | 0 | implemented and tested | utility |
| Minor Illusion | 0 | implemented and tested | zone |
| Poison Spray | 0 | implemented and tested | attack |
| Prestidigitation | 0 | implemented and tested | utility |
| Produce Flame | 0 | implemented and tested | attack |
| Ray of Frost | 0 | implemented and tested | attack |
| Resistance | 0 | implemented and tested | buff |
| Sacred Flame | 0 | implemented and tested | save-damage |
| Shillelagh | 0 | implemented and tested | utility |
| Shocking Grasp | 0 | implemented and tested | attack |
| Sorcerous Burst | 0 | implemented and tested | attack |
| Spare the Dying | 0 | implemented and tested | utility |
| Starry Wisp | 0 | implemented and tested | attack |
| Thaumaturgy | 0 | implemented and tested | buff |
| True Strike | 0 | implemented and tested | utility |
| Vicious Mockery | 0 | implemented and tested | save-damage |
| Alarm | 1 | implemented and tested | zone |
| Animal Friendship | 1 | implemented and tested | save-condition |
| Bane | 1 | implemented and tested | save-condition |
| Bless | 1 | implemented and tested | buff |
| Burning Hands | 1 | implemented and tested | save-damage |
| Charm Person | 1 | implemented and tested | save-condition |
| Chromatic Orb | 1 | implemented and tested | attack |
| Color Spray | 1 | implemented and tested | save-condition |
| Command | 1 | implemented and tested | save-condition |
| Comprehend Languages | 1 | implemented and tested | utility |
| Create or Destroy Water | 1 | implemented and tested | zone |
| Cure Wounds | 1 | implemented and tested | healing |
| Detect Evil and Good | 1 | implemented and tested | utility |
| Detect Magic | 1 | implemented and tested | utility |
| Detect Poison and Disease | 1 | implemented and tested | utility |
| Disguise Self | 1 | implemented and tested | utility |
| Dissonant Whispers | 1 | implemented and tested | save-damage |
| Divine Favor | 1 | implemented and tested | auto-damage |
| Divine Smite | 1 | implemented and tested | auto-damage |
| Ensnaring Strike | 1 | implemented and tested | save-damage |
| Entangle | 1 | implemented and tested | save-condition |
| Expeditious Retreat | 1 | implemented and tested | utility |
| Faerie Fire | 1 | implemented and tested | save-condition |
| False Life | 1 | implemented and tested | buff |
| Feather Fall | 1 | implemented and tested | utility |
| Find Familiar | 1 | implemented and tested | summon |
| Floating Disk | 1 | implemented and tested | utility |
| Fog Cloud | 1 | implemented and tested | zone |
| Goodberry | 1 | implemented and tested | utility |
| Grease | 1 | implemented and tested | save-condition |
| Guiding Bolt | 1 | implemented and tested | attack |
| Healing Word | 1 | implemented and tested | healing |
| Hellish Rebuke | 1 | implemented and tested | save-damage |
| Heroism | 1 | implemented and tested | buff |
| Hex | 1 | implemented and tested | auto-damage |
| Hideous Laughter | 1 | implemented and tested | save-condition |
| Hunter's Mark | 1 | implemented and tested | auto-damage |
| Ice Knife | 1 | implemented and tested | attack |
| Identify | 1 | implemented and tested | buff |
| Illusory Script | 1 | implemented and tested | utility |
| Inflict Wounds | 1 | implemented and tested | save-damage |
| Jump | 1 | implemented and tested | buff |
| Longstrider | 1 | implemented and tested | buff |
| Mage Armor | 1 | implemented and tested | buff |
| Magic Missile | 1 | implemented and tested | missile |
| Protection from Evil and Good | 1 | implemented and tested | buff |
| Purify Food and Drink | 1 | implemented and tested | zone |
| Ray of Sickness | 1 | implemented and tested | attack |
| Sanctuary | 1 | implemented and tested | save-condition |
| Searing Smite | 1 | implemented and tested | save-damage |
| Shield | 1 | implemented and tested | buff |
| Shield of Faith | 1 | implemented and tested | buff |
| Silent Image | 1 | implemented and tested | zone |
| Sleep | 1 | implemented and tested | save-condition |
| Speak with Animals | 1 | implemented and tested | utility |
| Thunderwave | 1 | implemented and tested | save-damage |
| Unseen Servant | 1 | implemented and tested | summon |
| Acid Arrow | 2 | implemented and tested | attack |
| Aid | 2 | implemented and tested | healing |
| Alter Self | 2 | implemented and tested | utility |
| Animal Messenger | 2 | implemented and tested | save-condition |
| Arcane Lock | 2 | implemented and tested | buff |
| Arcanist's Magic Aura | 2 | implemented and tested | buff |
| Augury | 2 | implemented and tested | utility |
| Barkskin | 2 | implemented and tested | buff |
| Blindness/Deafness | 2 | implemented and tested | save-condition |
| Blur | 2 | implemented and tested | utility |
| Calm Emotions | 2 | implemented and tested | save-condition |
| Continual Flame | 2 | implemented and tested | buff |
| Darkness | 2 | implemented and tested | zone |
| Darkvision | 2 | implemented and tested | buff |
| Detect Thoughts | 2 | implemented and tested | save-condition |
| Dragon's Breath | 2 | implemented and tested | save-damage |
| Enhance Ability | 2 | implemented and tested | buff |
| Enlarge/Reduce | 2 | implemented and tested | save-condition |
| Enthrall | 2 | implemented and tested | save-condition |
| Find Steed | 2 | implemented and tested | buff |
| Find Traps | 2 | implemented and tested | utility |
| Flame Blade | 2 | implemented and tested | attack |
| Flaming Sphere | 2 | implemented and tested | zone |
| Gentle Repose | 2 | implemented and tested | buff |
| Gust of Wind | 2 | implemented and tested | save-condition |
| Heat Metal | 2 | implemented and tested | save-damage |
| Hold Person | 2 | implemented and tested | save-condition |
| Invisibility | 2 | implemented and tested | buff |
| Knock | 2 | implemented and tested | utility |
| Lesser Restoration | 2 | implemented and tested | buff |
| Levitate | 2 | implemented and tested | save-condition |
| Locate Animals or Plants | 2 | implemented and tested | utility |
| Locate Object | 2 | implemented and tested | utility |
| Magic Mouth | 2 | implemented and tested | utility |
| Magic Weapon | 2 | implemented and tested | buff |
| Mind Spike | 2 | implemented and tested | save-damage |
| Mirror Image | 2 | implemented and tested | buff |
| Misty Step | 2 | implemented and tested | utility |
| Moonbeam | 2 | implemented and tested | save-damage |
| Pass without Trace | 2 | implemented and tested | buff |
| Phantasmal Force | 2 | implemented and tested | save-damage |
| Prayer of Healing | 2 | implemented and tested | healing |
| Protection from Poison | 2 | implemented and tested | buff |
| Ray of Enfeeblement | 2 | implemented and tested | save-condition |
| Rope Trick | 2 | implemented and tested | buff |
| Scorching Ray | 2 | implemented and tested | attack |
| See Invisibility | 2 | implemented and tested | buff |
| Shatter | 2 | implemented and tested | save-damage |
| Shining Smite | 2 | implemented and tested | auto-damage |
| Silence | 2 | implemented and tested | buff |
| Spider Climb | 2 | implemented and tested | buff |
| Spike Growth | 2 | implemented and tested | auto-damage |
| Spiritual Weapon | 2 | implemented and tested | attack |
| Suggestion | 2 | implemented and tested | save-condition |
| Warding Bond | 2 | implemented and tested | buff |
| Web | 2 | implemented and tested | save-damage |
| Zone of Truth | 2 | implemented and tested | save-condition |
| Animate Dead | 3 | implemented and tested | summon |
| Beacon of Hope | 3 | implemented and tested | save-condition |
| Bestow Curse | 3 | implemented and tested | save-damage |
| Blink | 3 | implemented and tested | utility |
| Call Lightning | 3 | implemented and tested | save-damage |
| Clairvoyance | 3 | implemented and tested | utility |
| Conjure Animals | 3 | implemented and tested | save-damage |
| Counterspell | 3 | implemented and tested | save-condition |
| Create Food and Water | 3 | implemented and tested | utility |
| Daylight | 3 | implemented and tested | zone |
| Dispel Magic | 3 | implemented and tested | utility |
| Fear | 3 | implemented and tested | save-condition |
| Fireball | 3 | implemented and tested | save-damage |
| Fly | 3 | implemented and tested | buff |
| Gaseous Form | 3 | implemented and tested | save-condition |
| Glyph of Warding | 3 | implemented and tested | save-condition |
| Haste | 3 | implemented and tested | save-condition |
| Hypnotic Pattern | 3 | implemented and tested | save-condition |
| Lightning Bolt | 3 | implemented and tested | save-damage |
| Magic Circle | 3 | implemented and tested | save-condition |
| Major Image | 3 | implemented and tested | zone |
| Mass Healing Word | 3 | implemented and tested | healing |
| Meld into Stone | 3 | implemented and tested | auto-damage |
| Nondetection | 3 | implemented and tested | buff |
| Phantom Steed | 3 | implemented and tested | utility |
| Plant Growth | 3 | implemented and tested | zone |
| Protection from Energy | 3 | implemented and tested | buff |
| Remove Curse | 3 | implemented and tested | utility |
| Revivify | 3 | implemented and tested | buff |
| Sending | 3 | implemented and tested | utility |
| Sleet Storm | 3 | implemented and tested | save-condition |
| Slow | 3 | implemented and tested | save-condition |
| Speak with Dead | 3 | implemented and tested | utility |
| Speak with Plants | 3 | implemented and tested | zone |
| Spirit Guardians | 3 | implemented and tested | save-damage |
| Stinking Cloud | 3 | implemented and tested | save-condition |
| Tiny Hut | 3 | implemented and tested | zone |
| Tongues | 3 | implemented and tested | buff |
| Vampiric Touch | 3 | implemented and tested | attack |
| Water Breathing | 3 | implemented and tested | utility |
| Water Walk | 3 | implemented and tested | utility |
| Wind Wall | 3 | implemented and tested | save-damage |
| Arcane Eye | 4 | implemented and tested | utility |
| Aura of Life | 4 | implemented and tested | zone |
| Banishment | 4 | implemented and tested | save-condition |
| Black Tentacles | 4 | implemented and tested | save-damage |
| Blight | 4 | implemented and tested | save-damage |
| Charm Monster | 4 | implemented and tested | save-condition |
| Compulsion | 4 | implemented and tested | save-condition |
| Confusion | 4 | implemented and tested | save-condition |
| Conjure Minor Elementals | 4 | implemented and tested | summon |
| Conjure Woodland Beings | 4 | implemented and tested | save-damage |
| Control Water | 4 | implemented and tested | save-damage |
| Death Ward | 4 | implemented and tested | buff |
| Dimension Door | 4 | implemented and tested | auto-damage |
| Divination | 4 | implemented and tested | utility |
| Dominate Beast | 4 | implemented and tested | save-condition |
| Fabricate | 4 | implemented and tested | zone |
| Faithful Hound | 4 | implemented and tested | save-damage |
| Fire Shield | 4 | implemented and tested | auto-damage |
| Freedom of Movement | 4 | implemented and tested | buff |
| Giant Insect | 4 | implemented and tested | summon |
| Greater Invisibility | 4 | implemented and tested | buff |
| Guardian of Faith | 4 | implemented and tested | save-condition |
| Hallucinatory Terrain | 4 | implemented and tested | zone |
| Ice Storm | 4 | implemented and tested | save-damage |
| Locate Creature | 4 | implemented and tested | utility |
| Phantasmal Killer | 4 | implemented and tested | save-damage |
| Polymorph | 4 | implemented and tested | save-condition |
| Private Sanctum | 4 | implemented and tested | zone |
| Resilient Sphere | 4 | implemented and tested | save-condition |
| Secret Chest | 4 | implemented and tested | utility |
| Stone Shape | 4 | implemented and tested | buff |
| Stoneskin | 4 | implemented and tested | buff |
| Vitriolic Sphere | 4 | implemented and tested | save-damage |
| Wall of Fire | 4 | implemented and tested | save-damage |
| Animate Objects | 5 | implemented and tested | summon |
| Antilife Shell | 5 | implemented and tested | zone |
| Arcane Hand | 5 | implemented and tested | attack |
| Awaken | 5 | implemented and tested | buff |
| Cloudkill | 5 | implemented and tested | save-damage |
| Commune | 5 | implemented and tested | utility |
| Commune with Nature | 5 | implemented and tested | utility |
| Cone of Cold | 5 | implemented and tested | save-damage |
| Conjure Elemental | 5 | implemented and tested | save-damage |
| Contact Other Plane | 5 | implemented and tested | save-damage |
| Contagion | 5 | implemented and tested | save-damage |
| Creation | 5 | implemented and tested | zone |
| Dispel Evil and Good | 5 | implemented and tested | save-condition |
| Dominate Person | 5 | implemented and tested | save-condition |
| Dream | 5 | implemented and tested | save-damage |
| Flame Strike | 5 | implemented and tested | save-damage |
| Geas | 5 | implemented and tested | save-damage |
| Greater Restoration | 5 | implemented and tested | buff |
| Hallow | 5 | implemented and tested | buff |
| Hold Monster | 5 | implemented and tested | save-condition |
| Insect Plague | 5 | implemented and tested | save-damage |
| Legend Lore | 5 | implemented and tested | utility |
| Mass Cure Wounds | 5 | implemented and tested | healing |
| Mislead | 5 | implemented and tested | buff |
| Modify Memory | 5 | implemented and tested | save-condition |
| Passwall | 5 | implemented and tested | utility |
| Planar Binding | 5 | implemented and tested | save-condition |
| Raise Dead | 5 | implemented and tested | utility |
| Reincarnate | 5 | implemented and tested | buff |
| Scrying | 5 | implemented and tested | save-condition |
| Seeming | 5 | implemented and tested | save-condition |
| Summon Dragon | 5 | implemented and tested | summon |
| Telekinesis | 5 | implemented and tested | save-condition |
| Telepathic Bond | 5 | implemented and tested | utility |
| Teleportation Circle | 5 | implemented and tested | utility |
| Tree Stride | 5 | implemented and tested | buff |
| Wall of Force | 5 | implemented and tested | utility |
| Wall of Stone | 5 | implemented and tested | save-condition |
| Blade Barrier | 6 | implemented and tested | save-damage |
| Chain Lightning | 6 | implemented and tested | save-damage |
| Circle of Death | 6 | implemented and tested | save-damage |
| Conjure Fey | 6 | implemented and tested | attack |
| Contingency | 6 | implemented and tested | utility |
| Create Undead | 6 | implemented and tested | summon |
| Disintegrate | 6 | implemented and tested | save-damage |
| Eyebite | 6 | implemented and tested | save-condition |
| Find the Path | 6 | implemented and tested | utility |
| Flesh to Stone | 6 | implemented and tested | save-condition |
| Forbiddance | 6 | implemented and tested | utility |
| Freezing Sphere | 6 | implemented and tested | save-damage |
| Globe of Invulnerability | 6 | implemented and tested | zone |
| Guards and Wards | 6 | implemented and tested | utility |
| Harm | 6 | implemented and tested | save-damage |
| Heal | 6 | implemented and tested | healing |
| Heroes' Feast | 6 | implemented and tested | buff |
| Instant Summons | 6 | implemented and tested | buff |
| Irresistible Dance | 6 | implemented and tested | save-condition |
| Magic Jar | 6 | implemented and tested | save-condition |
| Mass Suggestion | 6 | implemented and tested | save-condition |
| Move Earth | 6 | implemented and tested | utility |
| Planar Ally | 6 | implemented and tested | utility |
| Programmed Illusion | 6 | implemented and tested | zone |
| Sunbeam | 6 | implemented and tested | save-damage |
| Transport via Plants | 6 | implemented and tested | utility |
| True Seeing | 6 | implemented and tested | buff |
| Wall of Ice | 6 | implemented and tested | save-damage |
| Wall of Thorns | 6 | implemented and tested | save-damage |
| Wind Walk | 6 | implemented and tested | buff |
| Word of Recall | 6 | implemented and tested | utility |
| Arcane Sword | 7 | implemented and tested | attack |
| Conjure Celestial | 7 | implemented and tested | choice |
| Delayed Blast Fireball | 7 | implemented and tested | save-condition |
| Divine Word | 7 | implemented and tested | save-condition |
| Etherealness | 7 | implemented and tested | utility |
| Finger of Death | 7 | implemented and tested | save-damage |
| Fire Storm | 7 | implemented and tested | save-damage |
| Forcecage | 7 | implemented and tested | save-condition |
| Magnificent Mansion | 7 | implemented and tested | summon |
| Mirage Arcane | 7 | implemented and tested | utility |
| Plane Shift | 7 | implemented and tested | utility |
| Prismatic Spray | 7 | implemented and tested | save-damage |
| Project Image | 7 | implemented and tested | utility |
| Regenerate | 7 | implemented and tested | healing |
| Resurrection | 7 | implemented and tested | healing |
| Reverse Gravity | 7 | implemented and tested | save-condition |
| Sequester | 7 | implemented and tested | buff |
| Simulacrum | 7 | implemented and tested | utility |
| Symbol | 7 | implemented and tested | save-damage |
| Teleport | 7 | implemented and tested | auto-damage |
| Animal Shapes | 8 | implemented and tested | buff |
| Antimagic Field | 8 | implemented and tested | zone |
| Antipathy/Sympathy | 8 | implemented and tested | save-condition |
| Befuddlement | 8 | implemented and tested | save-damage |
| Clone | 8 | implemented and tested | buff |
| Control Weather | 8 | implemented and tested | utility |
| Demiplane | 8 | implemented and tested | utility |
| Dominate Monster | 8 | implemented and tested | save-condition |
| Earthquake | 8 | implemented and tested | save-damage |
| Glibness | 8 | implemented and tested | utility |
| Holy Aura | 8 | implemented and tested | save-condition |
| Incendiary Cloud | 8 | implemented and tested | save-damage |
| Maze | 8 | implemented and tested | utility |
| Mind Blank | 8 | implemented and tested | buff |
| Power Word Stun | 8 | implemented and tested | save-condition |
| Sunburst | 8 | implemented and tested | save-damage |
| Tsunami | 8 | implemented and tested | save-damage |
| Astral Projection | 9 | implemented and tested | buff |
| Foresight | 9 | implemented and tested | buff |
| Gate | 9 | implemented and tested | summon |
| Imprisonment | 9 | implemented and tested | save-condition |
| Mass Heal | 9 | implemented and tested | healing |
| Meteor Swarm | 9 | implemented and tested | save-damage |
| Power Word Heal | 9 | implemented and tested | healing |
| Power Word Kill | 9 | implemented and tested | auto-damage |
| Prismatic Wall | 9 | implemented and tested | save-damage |
| Shapechange | 9 | implemented and tested | buff |
| Storm of Vengeance | 9 | implemented and tested | save-damage |
| Time Stop | 9 | implemented and tested | utility |
| True Polymorph | 9 | implemented and tested | save-condition |
| True Resurrection | 9 | implemented and tested | healing |
| Weird | 9 | implemented and tested | save-damage |
| Wish | 9 | implemented and tested | auto-damage |
