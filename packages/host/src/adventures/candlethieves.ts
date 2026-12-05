import type { Adventure } from "@tableforge/shared";

/** (a) Level 1, one session: a village tavern, a goblin cave and the crypt beneath a ruined chapel. */
export const CANDLETHIEVES: Adventure = {
  id: "candlethieves-of-brindle-ford",
  title: "The Candlethieves of Brindle Ford",
  tagline: "Somebody is stealing every light in the village — and something under Chapel Hill is glad of the dark.",
  pitch:
    "For a week, every candle, lamp and jar of oil in Brindle Ford has gone missing in the night. Now old Wendel the chapel-keeper has vanished too, last seen climbing Chapel Hill with a lantern. The innkeeper of the Bent Nail is offering 25 gold to anyone who will bring him home. An introductory adventure for 3–5 level 1 characters, about 3–4 hours.",
  levels: [1, 1],
  sessions: "1 session (3–4 hours)",
  setting: "Brindle Ford, a sleepy river-crossing village; Chapel Hill and the old chapel crypt above it.",
  themeId: "gilded-tome",
  cover: "crypt",
  truth:
    "Sixty years ago Sister Ilsabet Rook kept a reliquary lamp burning in the chapel crypt to hold a cold, hungry spirit in its stone. The lamp's crystal cracked in last month's frost and the spirit — what remains of Ilsabet herself, twisted by long vigil into a specter — woke. It drinks warmth and light. A small goblin band led by Grizznak moved into the cave beneath the hill, met the specter's chill, and decided the dark itself was hunting them: so they steal every light they can find and keep a ring of candles burning in their cave. Wendel went up to relight the reliquary, was caught by the goblins, and is now their prisoner: Grizznak wants the 'candle priest' to make the cold thing go away. If nobody acts, the goblins keep raiding, the specter grows bolder, and within a fortnight it walks into the village on a moonless night.",
  adapting:
    "Players may parley with Grizznak (he is scared, not cruel; a successful DC 12 Charisma (Persuasion) or (Intimidation) check, or a gift of light, gets Wendel released and the goblins' help against the crypt). They may skip the cave entirely by finding the crypt's chapel stair (Wendel's note mentions it). If they fight everything, that's fine too — the goblins flee at half strength. Let clever ideas work: lighting the reliquary lamp with the Light cantrip or a Continual Flame weakens the specter (it has disadvantage on attacks while the lamp burns). Never force the order of scenes; the crypt is the climax wherever they enter it.",
  npcs: [
    {
      id: "marta",
      name: "Marta Hobb",
      species: "halfling",
      role: "innkeeper of the Bent Nail",
      look: "A round-cheeked halfling woman in a flour-dusted apron, sleeves rolled, keys on a ring at her belt.",
      attitude: "friendly",
      wants: "Wendel home safe and her lamps back; she offers 25 gp and free rooms.",
      secret: "She lent Wendel her best brass lantern and blames herself for letting him go alone.",
    },
    {
      id: "dunstan",
      name: "Reeve Dunstan Coll",
      species: "human",
      role: "village reeve",
      look: "A tall, stooped man with ink-stained fingers and a chain of office he keeps polishing.",
      attitude: "neutral",
      wants: "No panic in the village, and no one blaming the reeve.",
      secret: "He found goblin tracks on the chapel road three days ago and said nothing, hoping they'd move on.",
    },
    {
      id: "wendel",
      name: "Old Wendel",
      species: "human",
      role: "chapel-keeper",
      look: "A wiry old man with a white beard, a patched grey robe and a wooden holy symbol of a candle flame.",
      attitude: "afraid",
      wants: "To relight Sister Ilsabet's reliquary lamp before 'she wakes all the way'.",
      secret: "He knows the reliquary lamp needs a new crystal: any clear gem or glass lens will do, and the crypt vault holds one.",
      stats: { srd521: "commoner", srd51: "commoner" },
    },
    {
      id: "grizznak",
      name: "Grizznak",
      species: "goblin",
      role: "goblin band leader",
      look: "A goblin with a dented copper pot for a helmet and three candle stubs tied to it, all lit.",
      attitude: "afraid",
      wants: "Light, lots of it, and for 'the Cold Lady' to leave his band alone.",
      secret: "Two of his goblins already went into the crypt and came back pale and shaking; one didn't come back at all.",
      stats: { srd521: "goblin-warrior", srd51: "goblin" },
    },
    {
      id: "ilsabet",
      name: "Sister Ilsabet",
      species: "human",
      role: "the specter in the crypt",
      look: "A tall, faceless shape of grey mist in the outline of a nun's robes, frost spreading where it drifts.",
      attitude: "hostile",
      wants: "Warmth. Light. The living.",
      secret: "A sliver of her old self remains: speaking her name and promising to relight the lamp makes her hesitate for one round.",
      stats: { srd521: "specter", srd51: "specter" },
    },
  ],
  maps: [
    { id: "bent-nail", name: "The Bent Nail", biome: "tavern", seed: 1171, scene: "a cozy village tavern at night, hearth, long tables, bar", lighting: "indoor" },
    { id: "chapel-road", name: "Chapel Hill Road", biome: "road", seed: 2207, scene: "a forest road climbing a hill at dusk, boulders and bushes, an overturned cart", lighting: "dusk" },
    { id: "goblin-cave", name: "Grizznak's Cave", biome: "cave", seed: 3319, cols: 28, rows: 20, scene: "a goblin lair cave ringed with stolen candles, a campfire, crates and sacks of loot", lighting: "underground" },
    { id: "chapel-crypt", name: "The Chapel Crypt", biome: "dungeon", seed: 4421, cols: 30, rows: 22, scene: "a crypt under a ruined chapel: sarcophagi, an altar, bones and cobwebs, a shrine", lighting: "underground" },
  ],
  encounters: [
    {
      id: "lookouts",
      title: "Goblin lookouts",
      foes: [{ srd521: "goblin-warrior", srd51: "goblin", count: 4, name: "Goblin lookout" }],
      tactics:
        "Two goblins hide behind the boulders with shortbows; two lie under the overturned cart and rush whoever comes close. They want lanterns, not blood: a lantern thrown to them buys a round of confusion. They flee to the cave when two are down.",
      optional: true,
    },
    {
      id: "cave",
      title: "Grizznak's band",
      foes: [{ srd521: "goblin-warrior", srd51: "goblin", count: 4, name: "Goblin" }],
      tactics:
        "Grizznak (one of the four, 10 HP) shouts for parley the moment anyone mentions the Cold Lady or offers light. If fighting starts, goblins knock over candles to plunge the cave into darkness — they have darkvision and the party may not. Grizznak surrenders when he is alone.",
      optional: true,
    },
    {
      id: "rats",
      title: "Things in the ossuary",
      foes: [
        { srd521: "swarm-of-rats", srd51: "swarm-of-rats", count: 1 },
        { srd521: "giant-rat", srd51: "giant-rat", count: 2 },
      ],
      tactics: "The rats boil out of a broken sarcophagus when someone disturbs it. Fire or a loud noise scatters them.",
      optional: true,
    },
    {
      id: "ilsabet",
      title: "Sister Ilsabet's vigil",
      foes: [
        { srd521: "specter", srd51: "specter", count: 1, name: "Sister Ilsabet" },
        { srd521: "skeleton", srd51: "skeleton", count: 2, name: "Crypt guardian" },
      ],
      tactics:
        "The skeletons rise from the alcoves first; Ilsabet drifts through the wall a round later, going for whoever carries the brightest light. Relighting the reliquary lamp on the altar (an action, with a new crystal or the Light cantrip) gives her disadvantage on attacks; speaking her name makes her hesitate one round. She fades when the lamp burns and her HP is halved, or when destroyed.",
    },
  ],
  handouts: [
    {
      id: "notice",
      title: "Notice on the Bent Nail's door",
      body: "REWARD — 25 gold crowns to any honest soul who brings OLD WENDEL the chapel-keeper home safe from Chapel Hill. Also wanted: whoever is thieving our candles. Ask within for Marta Hobb.",
      signature: "M. Hobb, the Bent Nail",
    },
    {
      id: "wendel-note",
      title: "A note in Wendel's cottage",
      body: "The crystal is cracked. She is waking. If I do not come back, the chapel stair behind the altar screen goes straight down to her — do not go without a light, and do not let it go out. Say her name. Sister Ilsabet Rook. She was kind, once.",
      signature: "W.",
    },
  ],
  scenes: [
    {
      id: "tavern",
      title: "The Bent Nail",
      readAloud:
        "Rain drums on the shutters of the Bent Nail, Brindle Ford's only inn. Tonight the common room is lit by a single fire and a few greasy rushlights — every candle in the place is gone. Villagers huddle close to the hearth, muttering. Behind the bar, a halfling woman in a flour-dusted apron is nailing a notice to a post. She looks up as the door opens, takes in your weapons and your packs, and lets out a long breath. \"Oh, thank every saint,\" she says. \"Adventurers. Sit. I'll pour. Please — listen.\"",
      dm:
        "Marta Hobb explains: candles and lamp oil stolen nightly for a week; Old Wendel climbed Chapel Hill two nights ago with her brass lantern and never came back. She offers 25 gp and free rooms. Reeve Dunstan Coll, at the corner table, downplays it — a DC 12 Wisdom (Insight) check catches him hiding something; pressed, he admits goblin tracks on the chapel road. Villagers can say the old chapel crypt has 'breathed cold' since the frost. Wendel's cottage (on the way) holds his note (handout 'A note in Wendel's cottage': give it when they search it). The road to Chapel Hill takes an hour.",
      backdrop: "tavern",
      backdropText: "the common room of the Bent Nail tavern, rain on the shutters, a lone hearth fire",
      mood: "tavern",
      mapId: "bent-nail",
      npcIds: ["marta", "dunstan"],
      handoutIds: ["notice"],
      clues: ["Candles and lamp oil have been stolen nightly for a week.", "Old Wendel climbed Chapel Hill two nights ago and never returned.", "Reeve Coll saw goblin tracks on the chapel road."],
      next: [
        { scene: "road", when: "the party sets out for Chapel Hill" },
      ],
    },
    {
      id: "road",
      title: "The road up Chapel Hill",
      readAloud:
        "The rain eases as you climb. Dusk settles grey and blue over the trees, and the chapel's broken bell tower appears against the sky at the top of the hill. Halfway up, the road is blocked by an overturned handcart — Marta's lamp-oil cart, by the smell of it, its barrels smashed and empty. Something glints in the bushes beside the boulders. Then you hear it: a high, nervous giggle, and the creak of a bowstring.",
      dm:
        "Goblin lookouts ambush the party (encounter 'Goblin lookouts'). Clever players can bargain with a lantern or scare them off. A captured goblin babbles about 'the Cold Lady' in the crypt and says the boss Grizznak has 'the candle priest' in the cave under the hill. Tracks lead to two places: a cave mouth on the hill's flank (goblin cave) and the chapel itself (an altar screen hides a stair down into the crypt — Wendel's note mentions it).",
      backdrop: "road",
      backdropText: "a muddy road climbing a wooded hill at dusk toward a ruined chapel bell tower",
      mood: "forest",
      mapId: "chapel-road",
      encounterIds: ["lookouts"],
      treasure: { coins: { sp: 14 }, items: [], where: "in the goblins' pouches" },
      next: [
        { scene: "cave", when: "they follow the goblin tracks to the cave" },
        { scene: "crypt", when: "they go into the chapel and down the altar stair" },
      ],
    },
    {
      id: "cave",
      title: "Grizznak's cave",
      readAloud:
        "The cave mouth glows. Inside, dozens of stolen candles — tallow stubs, beeswax tapers, a silver candelabrum — burn on every ledge and rock, so many that the air is thick with smoke and the walls sweat. Goblins hunch around a campfire, clutching lit candles like holy relics. Tied to a stalagmite in the middle of it all sits an old man in a grey robe, very tired and very annoyed. A goblin in a copper-pot helmet with three candles on it leaps up and points a rusty blade at you. \"NO!\" he squeaks. \"No putting out! You bring dark, you die!\"",
      dm:
        "Grizznak's band (encounter 'Grizznak's band'). Grizznak is terrified of the specter: offering light, promising to deal with the Cold Lady, or a DC 12 Charisma check turns this into a parley — he frees Wendel and lends a goblin guide (Snik) to the crypt. In a fight the goblins knock candles over: the cave falls into darkness for anyone without darkvision. Wendel, freed, tells the truth about Sister Ilsabet and the cracked crystal, and asks to come along (he's a commoner; protect him). The goblins' hoard holds Marta's brass lantern and the village's candles.",
      backdrop: "cave",
      backdropText: "a smoky cave lit by dozens of stolen candles on every ledge",
      mood: "cave",
      mapId: "goblin-cave",
      npcIds: ["grizznak", "wendel"],
      encounterIds: ["cave"],
      treasure: { coins: { gp: 9, sp: 30 }, items: ["Lantern, Hooded", "Potion of Healing"], where: "the goblins' loot pile by the campfire" },
      clues: ["Sister Ilsabet's reliquary lamp held a spirit in the crypt; its crystal cracked in the frost.", "Any clear gem or lens can replace the crystal — Wendel thinks the crypt vault holds one."],
      next: [{ scene: "crypt", when: "they head down into the crypt (through the cave's back tunnel or the chapel stair)" }],
    },
    {
      id: "crypt",
      title: "The chapel crypt",
      readAloud:
        "The stair ends in a low vault where your breath turns to mist. Stone sarcophagi line the walls, their lids carved with sleeping faces worn smooth by time. Frost feathers the stone in strange, spreading patterns — all leading deeper in, toward a far chamber where something on an altar gives off no light at all. It is very, very quiet. Then, somewhere ahead, a woman's voice hums a hymn, slightly off-key, and stops.",
      dm:
        "Explore under exploration fog: the map is underground and dark, so light matters (anyone without darkvision needs a torch). A broken sarcophagus hides rats (encounter 'Things in the ossuary'). The crypt has a hidden vault behind a secret door (Wisdom (Perception) or Intelligence (Investigation) DC 15; use search_secrets): it holds Sister Ilsabet's offering chest with a clear crystal lens for the lamp, plus treasure. The altar chamber is the climax: go to the scene 'Sister Ilsabet's vigil' when they approach the altar or disturb the reliquary.",
      backdrop: "crypt",
      backdropText: "an ancient crypt of stone sarcophagi under a ruined chapel, frost on the stone, cobwebs and drifting dust",
      mood: "dungeon",
      mapId: "chapel-crypt",
      encounterIds: ["rats"],
      handoutIds: [],
      treasure: { coins: { gp: 40 }, items: ["Spell Scroll", "Potion of Healing"], where: "the offering chest in the hidden vault (the scroll holds Cure Wounds), with a clear crystal lens" },
      next: [{ scene: "vigil", when: "they approach the altar or touch the reliquary lamp" }],
    },
    {
      id: "vigil",
      title: "Sister Ilsabet's vigil",
      readAloud:
        "On the altar stands a tarnished silver lamp, its crystal heart split clean through. As your light falls on it, the frost on the walls cracks like ice on a pond. Two of the alcoves grind open and bony figures step out, empty eye sockets turning toward your flames. Behind you, the temperature plunges. A tall shape of grey mist in the outline of a nun's robes glides out of the wall, faceless — and reaches, hungrily, for your light.",
      dm:
        "Encounter 'Sister Ilsabet's vigil' — start_encounter now. The reliquary lamp: an action to set a new crystal (the lens from the vault, any clear gem, or a Light cantrip cast on the lamp) and relight it; while it burns the specter has disadvantage on attacks. Saying 'Sister Ilsabet' aloud makes her hesitate one round (once). When the lamp burns and she is below half HP, she whispers 'thank you' and dissolves; otherwise she must be destroyed. Afterward the crypt warms, the frost melts, and the skeletons crumble.",
      backdrop: "crypt",
      backdropText: "a crypt altar chamber with a tarnished silver reliquary lamp, cold ghostlight and frost",
      mood: "boss",
      mapId: "chapel-crypt",
      encounterIds: ["ilsabet"],
      next: [{ scene: "home", when: "the specter is laid to rest or destroyed" }],
    },
    {
      id: "home",
      title: "Lights in Brindle Ford",
      readAloud:
        "By the time you come down Chapel Hill, the sky has cleared and the stars are out. The Bent Nail's windows are bright — properly bright, every one of them, because someone has carried the village's candles home ahead of you. Marta Hobb runs out into the road with her apron still on, sees Wendel, and bursts into tears. Behind her, the whole village is spilling out of the inn, holding up their lights.",
      dm:
        "Wrap up: Marta pays 25 gp (and free rooms for life); Reeve Coll, embarrassed, adds 10 gp from the village chest. If the goblins were spared, Grizznak sends a 'gift' of one stolen candle back each night for a week. Award the session's XP (or level the party to 2). Seeds: the crystal lens was etched with a maker's mark from a city to the south; Wendel mentions other reliquary lamps along the old pilgrim road.",
      backdrop: "tavern",
      backdropText: "a village tavern at night with every window bright, villagers holding candles in the road",
      mood: "victory",
      treasure: { coins: { gp: 35 }, items: [], where: "Marta's reward and the reeve's purse" },
    },
  ],
  endings: [
    "Ilsabet laid to rest: the chapel becomes a place of pilgrimage; Wendel names the party honorary keepers.",
    "Ilsabet destroyed but the lamp still broken: the crypt stays cold, and on frosty nights the hymn can still be heard.",
    "Goblins spared: Grizznak's band becomes the village's odd, candle-obsessed watchmen on Chapel Hill.",
  ],
};
