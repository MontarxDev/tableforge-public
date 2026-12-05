import type { Adventure } from "@tableforge/shared";

const tough = { srd521: "tough", srd51: "thug" };

/** (b) Levels 2–3, two to three sessions: wilderness travel and a ruined border keep. */
export const ASHFALL_WATCH: Adventure = {
  id: "the-ashfall-watch",
  title: "The Ashfall Watch",
  tagline: "A dead beacon tower burns again — and every caravan that trusts it disappears.",
  pitch:
    "Emberwatch was a signal keep on the old Ashfall road, its beacon dark for forty years. Now it burns again at night, the old sign for 'road safe, come ahead' — and three caravans that came ahead have vanished in the Greywood. A merchant whose brother was on the last one wants him found. Wolves, bandits, a ruined keep and something in its vault that likes the light. For 3–5 characters of level 2, reaching level 3 midway; 2–3 sessions.",
  levels: [2, 3],
  sessions: "2–3 sessions",
  setting: "The Greywood, a pine forest on the old Ashfall road, and the ruined signal keep of Emberwatch on a crag above it.",
  themeId: "gilded-tome",
  cover: "castle-hall",
  truth:
    "Vessa Corran was a sergeant of the old road watch, cashiered for a crime she didn't commit. Bitter and broke, she gathered deserters and bandits and took over ruined Emberwatch. In the keep's sealed Ember Vault she found a will-o'-wisp bound to the old beacon's ever-burning coal, and it whispered her a plan: light the beacon, lure caravans into the wood, take their goods. Vessa thinks she's using the wisp. It is using her — it feeds on the dying, and has been urging her to stop taking prisoners and start leaving bodies. Tam Varne, the merchant's brother, is alive in the keep's cells, along with two other captives, but the wisp wants them 'given to the dark' at the next new moon (in three days). Vessa keeps a tame dire wolf and two worgs she pays in meat; the Greywood wolves follow the dire wolf.",
  adapting:
    "This is a sandbox: let the party approach Emberwatch however they like — scouting, sneaking at night, negotiating, or bluffing as a caravan. Pip Lattimer (a young bandit at the wreck) is the key to the soft approach: he knows the postern gate and the patrol times. Vessa can be turned: proof that the wisp means to kill the prisoners (Pip overheard it), or a DC 15 Charisma (Persuasion) check after she has seen it, makes her stand down — and she may even help destroy the wisp. Skip or shorten the wolf fight if the party takes another path through the wood. If the party is struggling, let Tam or the other prisoners grab weapons and join in. Level the party to 3 after the wrecked caravan or the courtyard.",
  npcs: [
    {
      id: "odile",
      name: "Odile Varne",
      species: "human",
      role: "merchant and caravan mistress",
      look: "A sharp-eyed woman in a travel-stained green coat, a ledger always under one arm and a crossbow on her hip.",
      attitude: "friendly",
      wants: "Her younger brother Tam back alive, and her goods if possible. Offers 150 gp, plus 10% of whatever cargo is recovered.",
      secret: "She suspected the beacon was a trap and let Tam's caravan go anyway because she needed the profits.",
    },
    {
      id: "tam",
      name: "Tam Varne",
      species: "human",
      role: "young merchant, prisoner",
      look: "A gangly young man with a broken nose, a merchant's signet ring and bruised wrists.",
      attitude: "afraid",
      wants: "Out — and his sister to stop treating him like a child.",
      secret: "He heard the 'voice of light' in the vault promise Vessa that the prisoners will feed it at the new moon.",
      stats: { srd521: "commoner", srd51: "commoner" },
    },
    {
      id: "pip",
      name: "Pip Lattimer",
      species: "halfling",
      role: "young bandit lookout who wants out",
      look: "A freckled halfling in a too-big leather jerkin, a sling and a nervous habit of whistling.",
      attitude: "afraid",
      wants: "To get away from the bandits before 'whatever the captain's talking to' kills them all.",
      secret: "He knows the postern gate on the north wall and that the patrol changes at midnight.",
      stats: { srd521: "bandit", srd51: "bandit" },
    },
    {
      id: "vessa",
      name: "Captain Vessa Corran",
      species: "human",
      role: "bandit captain, former road-watch sergeant",
      look: "A lean, scarred woman in a faded road-watch tabard with the badge cut off, twin blades crossed at her back.",
      attitude: "hostile",
      wants: "Money enough to disappear, and to make the watch that threw her out pay.",
      secret: "She hears the wisp in her dreams and is starting to be afraid of it; she has refused its demand for blood twice.",
      stats: { srd521: "bandit-captain", srd51: "bandit-captain" },
    },
    {
      id: "ember",
      name: "The Ember",
      species: "fey",
      role: "will-o'-wisp bound to the beacon coal",
      look: "A drifting mote of pale fire that flickers between gold and sickly blue.",
      attitude: "hostile",
      wants: "Fear and death, delivered in quantity.",
      secret: "It is bound to the beacon coal: smother the coal in the vault and it cannot leave the room.",
      stats: { srd521: "will-o-wisp", srd51: "will-o-wisp" },
    },
  ],
  maps: [
    { id: "camp", name: "Varne Caravan Camp", biome: "road", seed: 5101, scene: "a caravan camp at the edge of a pine forest at night: wagons, a campfire, crates and barrels", lighting: "night" },
    { id: "greywood", name: "The Greywood", biome: "forest", seed: 5233, cols: 32, rows: 22, scene: "a dense pine forest with a deer trail, boulders and a fallen log", lighting: "daylight" },
    { id: "wreck", name: "The Wrecked Caravan", biome: "road", seed: 5347, scene: "a forest road at dusk with a wrecked caravan: overturned wagons, scattered crates and barrels", lighting: "dusk" },
    { id: "courtyard", name: "Emberwatch Courtyard", biome: "plain", seed: 5461, cols: 30, rows: 22, scene: "a ruined keep courtyard on a crag: broken walls, rubble, tents, a campfire and a beacon brazier", lighting: "night" },
    { id: "keep", name: "Emberwatch Keep", biome: "dungeon", seed: 5573, cols: 30, rows: 22, scene: "halls of a ruined stone keep: a great hall with a long table, barracks, cells, torches and braziers", lighting: "indoor" },
    { id: "vault", name: "The Ember Vault", biome: "cave", seed: 5689, cols: 24, rows: 18, scene: "a sealed vault cut into the rock under a keep: an altar with a glowing coal, crystals, bones", lighting: "underground" },
  ],
  encounters: [
    {
      id: "wolves",
      title: "The Greywood pack",
      foes: [
        { srd521: "dire-wolf", srd51: "dire-wolf", count: 1, name: "Old Scar" },
        { srd521: "wolf", srd51: "wolf", count: 4 },
      ],
      tactics:
        "The pack circles out of the pines, using Pack Tactics on whoever strays from the group. Old Scar wears a studded bandit collar (a clue). The wolves flee when Old Scar drops or three wolves fall. A DC 13 Wisdom (Animal Handling) check or thrown meat keeps the lesser wolves back for a round.",
      optional: true,
    },
    {
      id: "wreck",
      title: "Scavengers at the wreck",
      foes: [
        { srd521: "bandit", srd51: "bandit", count: 4 },
        { ...tough, count: 2, name: "Bandit bruiser" },
      ],
      tactics:
        "Bandits are loading the last of the cargo onto a mule. Pip is among them as lookout — he surrenders immediately. The bruisers fight; the bandits run for the keep if both bruisers fall, which warns Emberwatch unless the party stops them.",
    },
    {
      id: "courtyard",
      level: 3,
      title: "The courtyard watch",
      foes: [
        { srd521: "worg", srd51: "worg", count: 2 },
        { srd521: "bandit", srd51: "bandit", count: 4 },
        { ...tough, count: 2, name: "Gate bruiser" },
      ],
      tactics:
        "Two bandits watch from the broken wall with crossbows; the worgs sleep by the campfire and wake at the first noise. If the alarm is raised, Vessa and her guard (the next encounter) arrive in 3 rounds. Sneaking in through the postern (Pip) bypasses this fight entirely.",
      optional: true,
    },
    {
      id: "hall",
      level: 3,
      title: "Captain Corran's hall",
      foes: [
        { srd521: "bandit-captain", srd51: "bandit-captain", count: 1, name: "Captain Vessa Corran" },
        { ...tough, count: 2, name: "Corran's guard" },
        { srd521: "bandit", srd51: "bandit", count: 2 },
      ],
      tactics:
        "Vessa fights from behind the long table, using Parry and making her guards hold the doorway. She will talk if the party shows they know about the wisp. At half HP she offers terms: the prisoners for her freedom.",
    },
    {
      id: "vault",
      level: 3,
      title: "The Ember Vault",
      foes: [
        { srd521: "will-o-wisp", srd51: "will-o-wisp", count: 1, name: "The Ember" },
        { srd521: "animated-armor", srd51: "animated-armor", count: 2, name: "Watch armor" },
      ],
      tactics:
        "Two suits of old road-watch armor animate to guard the coal. The Ember turns invisible and picks off anyone who drops to 0 HP (Consume Life). Smothering the beacon coal (an action with a cloak, sand or water; DC 12 Strength check while it fights back) binds the Ember to the room and makes it visible.",
      optional: true,
    },
  ],
  handouts: [
    {
      id: "odile-contract",
      title: "Odile Varne's contract",
      body: "I, Odile Varne of Varne & Varne, Carriers, will pay one hundred and fifty gold crowns to the bearers of this paper for the safe return of TAM VARNE, last seen with three wagons on the Ashfall road. A further tenth part of any cargo of ours recovered. Payable at my camp or any Varne office.",
      signature: "O. Varne — witnessed by her seal",
    },
    {
      id: "beacon-orders",
      title: "Orders found on a bandit",
      body: "Light it at full dark, not before. Two long, one short — the old 'road safe' signal. Hold the wagons at the ford till the dogs have them in the trees. Prisoners to the cells, NOT the vault, whatever it says. — V.C.",
    },
  ],
  scenes: [
    {
      id: "camp",
      title: "The Varne camp",
      readAloud:
        "The wagons of the Varne caravan are drawn up in a tight circle where the old Ashfall road meets the Greywood, a campfire burning low in the middle. Drovers sit with crossbows across their knees, watching the trees. Up on the black crag above the forest, a single orange light flickers: the Emberwatch beacon, burning for the first time in forty years. A woman in a green coat follows your gaze. \"Three caravans have seen that light and gone on,\" she says. \"None of them came out the other side. My brother was on the last one.\"",
      dm:
        "Odile Varne hires the party (handout: her contract). She knows: the beacon signal means 'road safe'; Tam's three wagons left four days ago; a drover who ran back swore wolves 'herded' them off the road. The road through the Greywood to Emberwatch takes most of a day. Drovers sell supplies at fair prices. A DC 12 Wisdom (Insight) check notices Odile's guilt. Night camp is a good place to end a session or to roleplay the party's plans.",
      backdrop: "campfire-night",
      backdropText: "a caravan camp around a campfire at night under the stars, wagons drawn up in a circle",
      mood: "rest",
      mapId: "camp",
      npcIds: ["odile"],
      handoutIds: ["odile-contract"],
      clues: ["The Emberwatch beacon is burning the old 'road safe' signal.", "Three caravans vanished after following it; a survivor says wolves herded them."],
      next: [{ scene: "greywood", when: "the party sets out into the Greywood" }],
    },
    {
      id: "greywood",
      title: "Into the Greywood",
      readAloud:
        "By mid-morning the road narrows to a trail of pine needles between trunks as straight and dark as iron bars. The forest is wrong-quiet: no birds, no squirrels, only the creak of branches high above. You find the first sign before noon — a merchant's hat, trampled into the mud, and around it the prints of many wolves. Big ones. Then, from somewhere ahead and somewhere behind at once, a howl goes up.",
      dm:
        "The Greywood pack (encounter). The dire wolf Old Scar wears a studded bandit collar with a brass tag reading 'EMBERWATCH — FEED AT DUSK' — proof the wolves are kept. A DC 13 Wisdom (Survival) check after the fight finds wagon ruts leading off the road toward the wreck site. Players avoiding the trail can skip the fight with a DC 13 group Dexterity (Stealth) check.",
      backdrop: "forest",
      backdropText: "a dense, silent pine forest with a narrow trail and wolf tracks in the mud",
      mood: "forest",
      mapId: "greywood",
      encounterIds: ["wolves"],
      next: [{ scene: "wreck", when: "they follow the wagon ruts" }],
    },
    {
      id: "wreck",
      title: "The wrecked caravan",
      readAloud:
        "The ruts end in a hollow where the road dips to a ford. Three wagons lie on their sides like dead beasts, their canvas slashed, their cargo spilled across the mud. The light is going, golden and then grey. In the middle of the wreckage, a handful of rough figures are loading crates onto a mule, laughing — and a small figure perched on a wagon wheel, keeping watch, sees you, freezes, and stops whistling.",
      dm:
        "Scavengers at the wreck (encounter). Pip Lattimer surrenders at once and will trade everything he knows for his life: the postern gate on the north wall, the patrol change at midnight, the prisoners in the cells, and 'the voice in the vault' that the captain talks to at night. One bandit carries the beacon orders (handout). Tam's signet ring box is in the mud — empty; Tam has the ring. Good place to level the party to 3 and end session one.",
      backdrop: "road",
      backdropText: "a wrecked caravan at a forest ford at dusk, overturned wagons on the road",
      mood: "forest",
      mapId: "wreck",
      npcIds: ["pip"],
      encounterIds: ["wreck"],
      handoutIds: ["beacon-orders"],
      treasure: { coins: { gp: 22, sp: 60 }, items: ["Potion of Healing", "Potion of Climbing"], where: "on the bandits and in an overlooked strongbox under a wagon (DC 12 Investigation)" },
      next: [{ scene: "courtyard", when: "they climb to Emberwatch (front gate or postern)" }],
    },
    {
      id: "courtyard",
      title: "Emberwatch",
      readAloud:
        "Emberwatch crouches on its crag like a broken crown: a curtain wall with gaps like missing teeth, a squat keep, and above it all the beacon tower, where a great iron basket of fire roars against the night sky. Its light falls across a courtyard full of tents, stolen wagons and stacked crates. Two shapes move along the wall with crossbows. By the campfire, something large and grey lifts its head, sniffing the wind.",
      dm:
        "The courtyard watch (encounter, optional). With Pip's help the party can slip through the postern into the keep at midnight (DC 12 group Stealth). Loud fighting brings Vessa in 3 rounds. The beacon tower stair is here: putting out the beacon (an action at the top) will draw everyone out — and enrage the Ember. Stolen cargo fills the courtyard: Odile will want it.",
      backdrop: "castle-hall",
      backdropText: "the ruined courtyard of a fortress keep at night under a roaring beacon fire",
      mood: "dungeon",
      mapId: "courtyard",
      encounterIds: ["courtyard"],
      treasure: { coins: { gp: 30 }, items: ["Healer's Kit"], where: "in the tents" },
      next: [{ scene: "keep", when: "they enter the keep" }],
    },
    {
      id: "keep",
      title: "Captain Corran's hall",
      readAloud:
        "The keep's great hall still has its long oak table, scarred by forty years of rain through a broken roof. Stolen silks hang from the rafters like banners. At the far end, a lean woman in a faded watch tabard sits with her boots on the table, sharpening a blade. She doesn't stand up. \"Varne's hirelings,\" she says. \"You've come a long way to die in my house.\" Somewhere below the floor, very faintly, a light flickers between the flagstones.",
      dm:
        "Captain Corran's hall (encounter). Vessa can be talked down: Tam's or Pip's testimony that the Ember wants the prisoners dead, or a DC 15 Persuasion after she sees it act, makes her yield; she then asks the party to destroy it. The cells hold Tam Varne and two drovers. A DC 15 Perception/Investigation search finds the hidden vault behind a secret door (generated on the map; use search_secrets). The stair to the Ember Vault is behind the hall's hearth.",
      backdrop: "castle-hall",
      backdropText: "the great hall of a ruined keep with a long table and stolen silks hanging from the rafters",
      mood: "boss",
      mapId: "keep",
      npcIds: ["vessa", "tam"],
      encounterIds: ["hall"],
      treasure: { coins: { gp: 180, sp: 200 }, items: ["Cloak of Protection", "Potion of Healing"], where: "Vessa's strongbox and her own back (the cloak)" },
      next: [
        { scene: "vault", when: "they go down to the Ember Vault" },
        { scene: "dawn", when: "they leave with the prisoners" },
      ],
    },
    {
      id: "vault",
      title: "The Ember Vault",
      readAloud:
        "The stair spirals down into rock that grows warmer with every step. At the bottom, a round chamber: old road-watch armor on stands around the walls, and in the centre, on an altar of black iron, a single coal the size of a fist, glowing without smoke. Above it a pale mote of fire bobs, flickering gold, then blue. \"Ah,\" says a voice like a candle guttering. \"Fresh fuel.\" The empty suits of armor turn their helms toward you.",
      dm:
        "The Ember Vault (encounter, optional). Smothering the coal binds the Ember to the room and makes it visible; destroying it ends the beacon forever. The coal, once smothered, is an inert lump of black glass; the vault holds the old watch armory.",
      backdrop: "underdark",
      backdropText: "a deep underground vault in the rock lit by a single glowing coal on an iron altar",
      mood: "cave",
      mapId: "vault",
      encounterIds: ["vault"],
      treasure: { coins: { gp: 60 }, items: ["Javelin of Lightning", "Spell Scroll"], where: "the old watch armory racks (the scroll holds Shield)" },
      next: [{ scene: "dawn", when: "the Ember is destroyed or bound" }],
    },
    {
      id: "dawn",
      title: "Dawn on the Ashfall road",
      readAloud:
        "The sun comes up over the Greywood as you lead the survivors down from the crag, and for the first time in days birds are singing in the pines. Behind you, the beacon tower stands dark. By the time you reach the Varne camp, a drover has spotted you; Odile Varne comes running up the road, coat flapping, and stops dead when she sees her brother — then grabs him in a hug fierce enough to crack ribs.",
      dm:
        "Odile pays 150 gp and 10% of the recovered cargo (about 120 gp more if most of it came back). If Vessa surrendered, the party decides her fate: the road watch would pay 100 gp for her, or she could be let go (she leaves the Ember's coal behind and a promise). Pip asks to tag along. Seeds: the Ember called itself 'one of seven lights'; the road watch would hire the party to check the other old beacons.",
      backdrop: "road",
      backdropText: "the open road at dawn, birds rising over the hills, a caravan camp in the distance",
      mood: "victory",
      treasure: { coins: { gp: 270 }, items: [], where: "Odile's reward and share of the cargo" },
    },
  ],
  endings: [
    "The Ember destroyed and Vessa redeemed: she rejoins the road watch as the party's contact on the Ashfall road.",
    "Vessa killed, the Ember bound but alive: the vault is sealed, but on moonless nights the beacon flickers on its own.",
    "The party takes the cargo and the gold: Odile pays, but the Varnes remember who put coin before her brother.",
  ],
};
