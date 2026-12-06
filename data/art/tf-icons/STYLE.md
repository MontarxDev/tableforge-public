# Tableforge Hotbar Icon Style Guide

Study of a tactical CRPG action, spell, and class-feature hotbar icons, written so we can generate **original** Tableforge icons in the same visual language.

**Legal / usage:** The files under `study-refs/` are © a third-party studio Studios, downloaded from tactical.wiki for study only. Do not ship them, embed them in Tableforge, redistribute them, or use them as image-generator init/reference images. Do not copy a third-party studio compositions, logos, or UI chrome. This document describes *principles*. The four test prompts at the end specify original subjects.

Rejected earlier directions (do not repeat):

1. Detailed painted scenes in gold frames — those are "full pics," not icons.
2. Flat ivory glyphs on a solid-color tile — too simple, and they collapse together when small.

---

## 1. What a tactical-mode skill icon actually is

A **single glowing graphic symbol** on a dark field. Not a miniature painting, not a UI button, not a flat vector logo.

The symbol is built from **thick luminous outlines** with a **dark or hollow interior**, a **soft colored bloom** around the strokes, and a **bold, unique silhouette**. Edges are slightly jagged and hand-painted, not perfectly clean Bezier lines. One idea per tile. The subject fills about 70–80% of the square and is readable at 64px and even 48px because color and shape do the work, not fine detail.

Three official sizes of the same artwork (tactical-mode / tactical.wiki naming):

| Role | Size | Background | Notes |
|---|---|---|---|
| Tooltip | 380×380 | Transparent | Soft **bottom fade** so it sits on the tooltip parchment. Study this size for brushwork. |
| Controller | 144×144 | Transparent | Same art, **no** bottom fade. Best for seeing the symbol cleanly. |
| KBM hotbar | 64×64 | **Opaque dark square** | Same art composited onto a near-black / dark brown-grey tile. This is what the player sees on the bar. |

### Frame and resource color are UI, not art

- There is **no gold frame, bezel, or rounded-rect border baked into the icon art**.
- Corners of the 144/380 art are transparent (or filled only by a soft dark haze).
- The game draws the metallic slot frame, selection highlight, and **resource pips** (action / bonus action / reaction) around the tile.
- Icon color does **not** encode resource cost. Dash (action) and Jump (bonus) are both ivory. Cost is a UI overlay.

**Tableforge should do the same:** generate the symbol (transparent, and a hotbar composite on a dark tile). Draw frames and resource pips in the UI.

---

## 2. Rendering rules

Follow these when writing prompts or reviewing outputs.

**Stroke construction**

- The shape is an **outlined symbol**, not a filled silhouette and not a line-art sticker.
- Strokes are thick enough to survive a shrink to 48px (think chunky, not hairline).
- Interior is dark, shadowed, or empty, so the glow reads as energy or carved light. Weapon icons may have a darker tinted fill (e.g. a deep ember-red blade) rather than a pure hole.
- The stroke itself is the light source: a **bright rim** along the inner or upper edge, a mid-color body, and a **soft outer glow** of the same hue.
- Edges are slightly crusty, uneven, and painterly. A little noise and spark-fleck is good. Clean geometric logos and flat cel-shading are not.

**Light and atmosphere**

- No global studio key light. The symbol glows.
- Sparse particles (tiny sparks or motes) are fine; do not fill the tile with debris.
- Common physical actions sit in a **soft dark brown or cool-black haze / vignette** around the strokes (semi-transparent smoke, not a hard rectangle).
- Spells usually float on true transparency (or a pure black field) with a **colored** bloom, not a brown haze.

**Framing**

- Square canvas. Subject centered or slightly dynamic (a diagonal slash, a runner leaning forward).
- Crop tight: the symbol should nearly touch the safe margin, not sit as a tiny badge in the middle.
- Camera is graphic and flat-to-3/4, not a cinematic scene, not a ground-plane diorama, not a character portrait.
- Angle is often a mild diagonal for energy (weapons, bolts, dashes). Emblem spells (crosses, shields, marks) are more face-on.

**Detail level**

- One primary silhouette. At most one supporting motif (a starburst inside a cross, script around a cross, sparks around a blade, a speed ribbon behind a runner).
- No faces with readable features, no full environments, no typography (unless the spell *is* about spoken words, and even then treat letterforms as abstract runes, never legible English or watermarks).
- No logos, no game UI, no watermark, no drop shadow that looks like a sticker.

**Small-size readability (non-negotiable)**

Icons will be shown at about **40–48px** in Tableforge, 64px at most on a comfortable bar. They stay distinct because of:

1. A unique **silhouette** (cross vs spiral vs bolt vs runner vs palms vs sword vs fist).
2. A unique **color family** (ivory actions, ember attacks, teal heals, gold radiant, magenta curses, etc.).
3. Thick strokes that do not evaporate when downscaled.
4. Hollow interiors, so two orange icons (Fire Bolt vs Fireball, sword vs fist) do not become the same blob.

Always judge a candidate by a 48px downscale on a dark hotbar, not just the pretty 1024px render.

**What this style is not**

- Not a painted scene or "fantasy trading-card" illustration.
- Not a flat glyph on a solid-color rounded square.
- Not a photoreal object, 3D inventory item, or potion-bottle still life (that is tactical-mode's *item* icon language, a different set).
- Not neon tube signage, not a phone-app line icon, not a Material symbol.

---

## 3. Two families

### A. Common physical actions

Dash, Disengage, Hide, Jump, Help, Shove, Throw, Dip, and similar.

- Stroke color: **bone / ivory / pale grey-white** (`#E4DCD0`–`#C8C4BE`), sometimes a slight cool blue tint (Shove, Jump, Dip).
- Atmosphere: warm dark brown or cool near-black haze, low bloom.
- Feel: angular chalk-and-ink body language, almost like a white woodcut, not magical energy.
- Subjects: **gestures, poses, and props** — a running boot or figure, a crouch, a leap over a gap, two pushing hands, a hand releasing a stone, a blade dipping into liquid, opposing chevrons for withdrawal.
- Anatomy is stylized and geometric, not realistic.

### B. Spells and magical / burst class features

- The **entire stroke and glow** is the school or damage color (see the table below). High saturation.
- Stronger bloom, occasional sparks.
- Subjects are **emblems of the effect**: a fire spiral, a snowflake and ray, a lightning zigzag, a teal cross, a gold shield, a cursed heart, a misty boot, an acid splat.
- Related spells share a color family and a root motif, then differ by a secondary graphic (e.g. a clean healing cross with a starburst vs. a healing cross wrapped in script for a *word* of healing). That is how they stay related and still tell apart at 48px.

Weapon attacks sit between the two: the same outlined-symbol language, but in **ember orange-gold**, with a slightly more filled interior (sword, bow, dagger, fist).

Class features follow the family that matches their fiction: Second Wind and Lay on Hands read as healing (teal, hands, plus marks). Rage and Action Surge are dense, hot gold-orange emblems. Bardic Inspiration is a gold instrument. Wild Shape is a cool animal silhouette. Divine Smite is a gold blade in a radiant burst.

---

## 4. Color / school table

Use these as the stroke + glow hue. Background stays dark (transparent art, or a near-black / dark brown-grey hotbar tile). Do not tint the whole tile a solid school color.

| Category | Stroke / glow | Approx. hex | Typical motifs (invent new ones; do not copy a third-party studio's exact shapes) |
|---|---|---|---|
| Common actions | Bone ivory | `#E4DCD0` | Poses, hands, boots, simple props |
| Weapon / unarmed attacks | Ember orange-gold | `#FFB347` / rim `#FFE08A` / fill `#6B1C10` | Blades, bows, fists, impact slashes |
| Fire | Hot orange-yellow | `#FF9A2E` / `#FFD060` | Flames, tongues, embers — not a campfire scene |
| Cold | Ice cyan | `#3EC8F0` / `#A8EFFF` | Crystals, snowflakes, icy rays, shards |
| Lightning | Electric blue | `#5AA8FF` / `#D0E8FF` | Zigzag bolts, forks |
| Thunder | Pale white-gold or white-violet | `#F0E6C8` / `#C8B4F0` | Shock rings, cracked air, sound burst |
| Acid | Chartreuse | `#D8F04A` / `#F6FF8A` | Splashes, droplets, spattered bursts |
| Poison | Venom green | `#7ACB3A` / `#C4F06A` | Drips, flasks, fangs, miasma |
| Force / eldritch missiles | Crimson / hot red | `#FF3A3A` / `#FF8A8A` | Darts, bolts, jagged blasts |
| Radiant / divine / many abjurations | Gold / holy yellow | `#FFD24A` / `#FFF0A0` | Crosses, auras, shields, smites, vestments |
| Healing | Teal / aqua | `#3EF0E0` / `#A8FFF6` | Crosses, plus marks, bandaged or healing hands |
| Necromancy / curses / hunter's marks | Magenta / violet | `#E050F0` / `#F0A0FF` | Marks, skulls, cracked hearts, sigils |
| Enchantment / charm / some abjures | Rose / pink | `#FF7AA8` / `#FFC0D8` | Stars, bindings, cancel arcs, charms |
| Illusion | Ghostly pale blue-grey | `#A8C8D8` / `#D8EEF6` | Faint figures, shimmers, afterimages |
| Conjuration / teleport / mist | Mist cyan | `#7ED8F0` / `#D0F4FF` | Paths, gates, misty steps, summons (simple emblems) |
| Shadow / darkness | Deep blue-teal on black | `#1A6A8A` / `#3AA0C8` | Dark spirals, occluding curls (thick black cores) |
| Psychic | Orchid / mauve | `#C878F0` / `#E8C0FF` | Mind bursts, concentric rings, eyes (abstract) |
| Nature / transmutation (earthy) | Leaf green or amber, by fiction | `#6CB84A` or `#E0B44A` | Leaves, beasts, shifting forms |
| Martial burst (Rage, Action Surge) | Intense gold-orange, denser fill | `#FF8A1A` / `#FFD070` | Bodies, hearts, sparks — hotter and busier than a basic action |
| Bardic / inspiration | Warm gold | `#F0B43A` / `#FFE08A` | Instruments, notes, sunburst (no typography) |
| Wild / primal forms | Cool grey-blue or beast color | `#8AA8B8` | Animal silhouettes, claws, pelts as emblems |

**UI resource colors** (drawn by the app, not the icon):

- Action — green pip
- Bonus action — amber / orange pip
- Reaction — blue pip
- Spell slot / channel / ki / etc. — existing Tableforge resource chips

---

## 5. What must not be copied

a third-party studio-specific and off-limits (non-exhaustive — if a generate looks "exactly like the tactical-mode one," throw it out):

- Exact compositions: the running boot with three speed ticks (Dash); the two side-view pushing palms (Shove); the hand-and-pin Help pose; the particular diagonal longsword; the hollow triple fire spiral (Fireball); the teal cross with an eight-point starburst (Cure Wounds); the three red chevrons in a crescent (Magic Missile); the spiked cracked heart (Action Surge); the cracked magenta heart (Hex); the gold pattée Bless cross; and so on.
- Any a third-party studio, Wizards, or D&D official logo, wordmark, or ampersand.
- Baked gold hotbar frames, rarity borders, or controller button prompts.
- Legible game UI text.

Invent a new silhouette in the same *language*. Same stroke treatment and color family, different shape.

---

## 6. Production recipe

1. Generate **1024×1024** (or 512×512) square art, transparent background preferred; pure `#000000` is acceptable if the model cannot do alpha.
2. Symbol only. No frame, no typography, no watermark.
3. Downscale with a high-quality filter (Lanczos) and inspect at **64px and 48px** on a dark bar.
4. Export:
   - `name.icon.png` — transparent symbol, for tooltips and compositing. Optional soft bottom fade for tooltip-only use.
   - `name.hotbar.png` — symbol composited onto a **64×64** (or 48×48) opaque tile, very dark warm grey-brown (~`#1C1816` to `#2A2422`) with a slight vignette, not a flat primary color and not a gold frame.
5. The app draws the slot frame and resource pip.

If a result looks like a painting, a sticker, or a flat app icon, regenerate. If two icons in the same color family cannot be told apart at 48px, change the silhouette, not the decoration.

---

## 7. Reusable prompt template

Fill the bracketed fields. Keep the constraints block verbatim.

```
Square video-game skill icon, 1024x1024, single symbol centered on a transparent background (or pure black if transparency is not available).

Style: stylized glowing skill glyph, not a scene and not a flat logo. Thick luminous painted outlines with a dark hollow (or deeply shaded) interior. Soft colored bloom around the strokes. Slightly jagged, hand-painted energy edges, a little grain and a few tiny sparks. High-contrast graphic silhouette, no fine filigree. The symbol fills 70-80% of the canvas. Must remain clearly readable when shrunk to 48 pixels.

Subject: [ONE clear emblem or gesture — describe an ORIGINAL composition, not a famous game's icon].

Color: [family from the table], strokes and glow in [hex], dark interior [hex], no other hue family.

Lighting: the strokes are the light source; bright rim on the inner edge; colored outer glow; no studio softbox, no ground plane, no background scenery.

Constraints: original artwork, not a copy or close imitation of any existing video game or tabletop icon. No frame, no bezel, no border, no UI chrome, no typography, no letters, no watermark, no logo, no drop-shadow sticker look, no photoreal item render, no painted landscape, no character portrait, no solid-color rounded tile behind the symbol.
```

For common actions, add: `Bone-ivory strokes, subtle warm dark brown atmospheric haze around the figure, restrained glow (not magical neon).`

For spells, add: `Saturated [school] energy, stronger bloom, the whole symbol is [color], floating on a black / transparent field.`

---

## 8. Icon inventory for Tableforge

Tableforge is a local 5e (2014) app. Every use a player can put on a hotbar needs an icon. tactical-mode is a reference for *style* and coverage, not a 1:1 ability list (tactical-mode has no Dodge action, treats Jump and Shove differently, etc.).

### 8.1 Basic actions, movement, and attacks (unique icons — required)

**Actions (PHB combat / adventuring)**

- Attack (main-hand / generic melee) — also used as the default weapon attack
- Cast a Spell (optional generic; usually the spell's own icon is used)
- Dash
- Disengage
- Dodge *(5e has this; make one even though tactical-mode does not)*
- Help
- Hide
- Ready
- Search
- Use an Object / Interact
- Improvised melee attack
- Grapple
- Escape a grapple
- Shove *(special melee attack in 5e; still needs its own icon)*
- Throw
- Unarmed strike
- Ranged attack (generic)
- Off-hand / two-weapon melee attack
- Off-hand ranged attack
- Opportunity attack (reaction)

**Movement and common extras**

- Jump
- Stand from prone / Drop prone (optional, can share a motif)
- Climb, Swim, Crawl (optional; school-of-thought is one "traverse" icon plus labels, or three simple variants)
- Stabilize (a dying ally)
- Dodge is listed above
- Use a consumable / Drink a potion (generic bottle emblem — item icons may later override)
- Dip / apply a surface to a weapon *(only if Tableforge keeps this tactical-RPG-like action)*
- Short Rest, Long Rest (may live in UI rather than the combat hotbar, but still need icons)
- Delayed / Hold turn, if exposed

### 8.2 Common class features (unique icons — required for PHB-facing features)

Give each **player-facing hotbar ability** its own icon. Passives can share a smaller "feature" treatment or a dedicated sheet icon.

- **Barbarian:** Rage (and elemental/totem rage variants as recolors), Reckless Attack, Danger Sense (if shown), Frenzy, Brutal Critical (if shown), Relentless Rage (if shown)
- **Bard:** Bardic Inspiration, Cutting Words, Combat Inspiration, Countercharm, Song of Rest
- **Cleric:** Channel Divinity (generic + one per domain use: Turn Undead, Preserve Life, Destructive Wrath, etc.), Divine Intervention
- **Druid:** Wild Shape (generic + one icon per form or a form silhouette system), Combat Wild Shape / Wild Shape: Combat, Wild Shape charges
- **Fighter:** Action Surge, Second Wind, Indomitable, Battle Master maneuvers (one icon each, or a superiority-die badge plus unique silhouettes for the common eight), Eldritch Knight / Champion only as needed
- **Monk:** Flurry of Blows, Patient Defense, Step of the Wind (Dash and Disengage variants), Deflect Missiles, Slow Fall, Stunning Strike, Step of the Wind, Empty Body, Quivering Palm, dedicated Ki-spend icons as needed
- **Paladin:** Divine Sense, Lay on Hands (and higher-heal variants may share art), Divine Smite, Channel Divinity (per oath), Cleansing Touch, aura toggles if they are actions
- **Ranger:** Hunter's Mark is a spell (see spells). Colossus Slayer and similar may be passives. Primeval Awareness if shown
- **Rogue:** Sneak Attack (melee and ranged can share or split), Cunning Action (may reuse Dash/Disengage/Hide with a cunning badge, or unique marks), Uncanny Dodge, Evasion (if shown)
- **Sorcerer:** Font of Magic / Convert Sorcery Points, and **one icon per Metamagic** (Careful, Distant, Empowered, Extended, Heightened, Quickened, Subtle, Twinned)
- **Warlock:** Eldritch Blast (spell), Hex (spell), Pact features that are actions (Pact of the Blade summon, Chain familiar commands), invocation actives (e.g. Devil's Sight is passive; Armor of Agathys is a spell)
- **Wizard:** Arcane Recovery, Portent (Divination), Arcane Ward (Abjuration) if shown, other school actives as needed

Add subclass actives as they land in Tableforge rather than inventing a huge unused set up front.

### 8.3 Spells — scalable plan for 658

Do **not** try to hand-craft 658 fully unique paintings in one pass. Use three tiers.

**Tier A — unique icons (do these first).** Every cantrip, every frequently used SRD/PHB spell, and every spell already special-cased in Tableforge previews. Rough target: **~150–200** icons. Minimum set:

- All SRD cantrips (Fire Bolt, Ray of Frost, Acid Splash, Sacred Flame, Eldritch Blast, Chill Touch, Mage Hand, Prestidigitation, Guidance, Thaumaturgy, Light, Minor Illusion, Shocking Grasp, Produce Flame, Shillelagh, Thorn Whip, Vicious Mockery, Spare the Dying, Resistance, Blade Ward, True Strike, Friends, Poison Spray, Fire Bolt, etc.)
- Core 1st level: Magic Missile, Cure Wounds, Healing Word, Shield, Mage Armor, Bless, Hex, Hunter's Mark, Shield of Faith, Guiding Bolt, Inflict Wounds, Thunderwave, Burning Hands, Chromatic Orb, Fog Cloud, Grease, Sleep, Fairy Fire, Ice Knife, Armor of Agathys, Hellish Rebuke, Witch Bolt, Wrathful Smite, Compelled Duel, Divine Favor, Heroism, Command, Charm Person, Disguise Self, Expeditious Retreat, Feather Fall, Jump (spell), Longstrider, Detect Magic, Identify, Protection from Evil and Good, Sanctuary, Bane, Guiding variants already listed
- Signature 2nd–5th: Misty Step, Invisibility, Mirror Image, Scorching Ray, Hold Person, Spiritual Weapon, Aid, Prayer of Healing, Silence, Pass Without Trace, Spike Growth, Moonbeam, Flaming Sphere, Web, Darkness, Shatter, Knock, Blur, Counterspell, Fireball, Lightning Bolt, Spirit Guardians, Revivify, Mass Healing Word, Hypnotic Pattern, Hunger of Hadar, Fear, Slow, Haste, Fly, Counterspell, Dispel Magic, Animate Dead, Fireball, etc., up through frequently prepared 5ths (Mass Cure Wounds, Greater Restoration, Hold Monster, Cone of Cold, Wall of Force, …)
- Concentration and ritual marks are UI badges, not separate icons.

**Tier B — school-variant uniques (~200–300 more).** For the remaining PHB/common spells: start from the school's color and a small motif kit, then change the *silhouette* so two evocation blasts are not the same swirl. Example kits:

- Evocation: bolt, burst, cone, wall, rain
- Abjuration: ward, shield, circle, break, reflect
- Conjuration: gate, mist, summon-mark, snare, step
- Enchantment: charm-spiral, bind, crown, daze
- Illusion: afterimage, veil, duplicate, pattern
- Necromancy: skull, drain, pale hand, grave-seal
- Divination: eye, star, omen-mark, search-ray
- Transmutation: morph, enlarge, stone, haste-wing

**Tier C — long tail (the rest of 658).** A **school emblem** plus one of a short list of approved silhouette templates (bolt, burst, cone, wall, figure, hand, beast, blade, drop, ring). Recolor by damage type when the spell has one (a necrotic "bolt" vs a fire "bolt"). Name and tooltip carry the identity; the icon still has to be *category-correct* and not a duplicate of a Tier A neighbor.

Implementation tip: store `school`, `damageType`, and `shapeHint` on each spell and pick a variant deterministically so the set stays consistent as new spells are added.

### 8.4 Suggested build order

1. Style lock: the four test icons in §10 (Attack, Dash, Shove, Help), reviewed at 48px.
2. The rest of the §8.1 basic action set, including Dodge.
3. PHB class hotbar features in §8.2.
4. Tier A spells (cantrips + everyday prepared list).
5. Tier B, then Tier C templates for the remainder.

---

## 9. Review checklist

A candidate icon is ready only if:

- [ ] It is a glowing outlined symbol, not a scene and not a flat glyph on a colored tile
- [ ] No baked frame, logo, or text
- [ ] Color matches the table for its category
- [ ] Silhouette is unique among already-made icons in the same color family
- [ ] Clear at 64px and 48px on a dark bar
- [ ] Composition is original (not a trace of a a third-party studio or official D&D icon)
- [ ] Transparent master exists; hotbar composite is a dark tile, not a gold bezel

---

## 10. Four ready-to-use test prompts

Use these first to lock the style. They are written to be **original compositions** in the tactical-mode skill-icon language, not reproductions of a third-party studio's tiles.

### Attack (main hand)

```
Square video-game skill icon, 1024x1024, single symbol centered on a transparent background (or pure black if transparency is not available).

Style: stylized glowing skill glyph, not a scene and not a flat logo. Thick luminous painted outlines with a dark, ember-red shaded interior. Soft orange bloom around the strokes. Slightly jagged, hand-painted energy edges, a little grain and a few tiny sparks at the tip. High-contrast graphic silhouette, no fine filigree. The symbol fills 70-80% of the canvas. Must remain clearly readable when shrunk to 48 pixels.

Subject: a short arming sword chopping downward, blade running from upper-right to lower-left, a small curved slash arc sitting just behind the blade like a single motion cut. Simple straight crossguard, unadorned pommel. Not a long slender rapier, not a double-helix blade, not a crest or coat of arms.

Color: weapon-attack ember family, strokes and glow in #FFB347 with a bright rim of #FFE08A, dark interior #6B1C10, orange outer glow #FF6A1A, no other hue family.

Lighting: the strokes are the light source; bright rim on the inner edge of the blade; colored outer glow; no studio softbox, no ground plane, no background scenery.

Constraints: original artwork, not a copy or close imitation of any existing video game or tabletop icon. No frame, no bezel, no border, no UI chrome, no typography, no letters, no watermark, no logo, no drop-shadow sticker look, no photoreal item render, no painted landscape, no character portrait, no solid-color rounded tile behind the symbol.
```

### Dash

```
Square video-game skill icon, 1024x1024, single symbol centered on a transparent background (or pure black if transparency is not available).

Style: stylized glowing skill glyph, not a scene and not a flat logo. Thick luminous painted outlines with a dark hollow interior. Soft, restrained bloom around the strokes. Slightly jagged, hand-painted edges, a little grain. High-contrast graphic silhouette, no fine filigree. The symbol fills 70-80% of the canvas. Must remain clearly readable when shrunk to 48 pixels. Bone-ivory strokes, subtle warm dark brown atmospheric haze around the figure, restrained glow (not magical neon).

Subject: a full stylized human runner in hard angular profile, facing right, body leaning sharply forward, one knee high, one arm pumping. A single long speed ribbon streams off the back and heel, not a cluster of short tick marks, and not a close-up of a boot alone. No face detail. Keep the pose distinct from a vertical leap.

Color: common-action ivory family, strokes and glow in #E4DCD0, dark interior #1A1410, faint warm haze #2A1810, no other hue family.

Lighting: the strokes are the light source; bright rim on the inner edge; very mild outer glow; no studio softbox, no ground plane, no background scenery.

Constraints: original artwork, not a copy or close imitation of any existing video game or tabletop icon. No frame, no bezel, no border, no UI chrome, no typography, no letters, no watermark, no logo, no drop-shadow sticker look, no photoreal item render, no painted landscape, no character portrait, no solid-color rounded tile behind the symbol.
```

### Shove

```
Square video-game skill icon, 1024x1024, single symbol centered on a transparent background (or pure black if transparency is not available).

Style: stylized glowing skill glyph, not a scene and not a flat logo. Thick luminous painted outlines with a dark hollow interior. Soft, restrained cool bloom around the strokes. Slightly jagged, hand-painted edges, a little grain. High-contrast graphic silhouette, no fine filigree. The symbol fills 70-80% of the canvas. Must remain clearly readable when shrunk to 48 pixels. Bone-ivory strokes with a slight cool blue tint, subtle dark blue-black atmospheric haze, restrained glow (not magical neon).

Subject: one large open palm facing the viewer, slightly off-center to the left, fingers together and pushing forward. Two short, sharp impact chevrons burst off the fingertips toward the right, suggesting a shove. Not a pair of side-view hands, not a pointing finger, not a fist.

Color: common-action ivory with a cool tint, strokes and glow in #D8E2EA, dark interior #0A1218, faint cool haze #101820, no other hue family.

Lighting: the strokes are the light source; bright rim on the inner edge of the fingers; very mild outer glow; no studio softbox, no ground plane, no background scenery.

Constraints: original artwork, not a copy or close imitation of any existing video game or tabletop icon. No frame, no bezel, no border, no UI chrome, no typography, no letters, no watermark, no logo, no drop-shadow sticker look, no photoreal item render, no painted landscape, no character portrait, no solid-color rounded tile behind the symbol.
```

### Help

```
Square video-game skill icon, 1024x1024, single symbol centered on a transparent background (or pure black if transparency is not available).

Style: stylized glowing skill glyph, not a scene and not a flat logo. Thick luminous painted outlines with a dark hollow interior. Soft, restrained bloom around the strokes. Slightly jagged, hand-painted edges, a little grain. High-contrast graphic silhouette, no fine filigree. The symbol fills 70-80% of the canvas. Must remain clearly readable when shrunk to 48 pixels. Bone-ivory strokes, subtle warm dark brown atmospheric haze around the hands, restrained glow (not magical neon).

Subject: two stylized hands clasped in the center of the tile, one reaching down from the upper left and one reaching up from the lower right, gripping at the wrists as if pulling someone to their feet. Angular graphic hands, no tools, no pins, no medical cross, no faces, no arms beyond mid-forearm.

Color: common-action ivory family, strokes and glow in #E4DCD0, dark interior #1A120E, faint warm haze #2A1810, no other hue family.

Lighting: the strokes are the light source; bright rim on the inner edge; very mild outer glow; no studio softbox, no ground plane, no background scenery.

Constraints: original artwork, not a copy or close imitation of any existing video game or tabletop icon. No frame, no bezel, no border, no UI chrome, no typography, no letters, no watermark, no logo, no drop-shadow sticker look, no photoreal item render, no painted landscape, no character portrait, no solid-color rounded tile behind the symbol.
```

---

## 11. Reference board (study only)

All under `/workspace/tf-icons/study-refs/`. Do not ship.

- `contact.png` — 50 controller (144px) icons, labeled, dark field
- `contact-48px.png` — the same set at 48px
- `contact-hotbar-64.png` — 32 official 64px KBM hotbar tiles
- `contact-hotbar-64-zoom.png` — those tiles at 4× zoom
- `tooltip-380/` and `hotbar-64/` — higher-res tooltip art and native hotbar tiles
- `README.txt` — copyright reminder
