import { TUTORIAL_FOE, TUTORIAL_ID, TUTORIAL_NOTE, TUTORIAL_NPC, TUTORIAL_SCENE, TUTORIAL_TITLE, type Adventure } from "@tableforge/shared";

/**
 * The first-time tutorial, written in the starter-adventure scene format so it reuses the same
 * machinery: a seeded battle map with dusk lighting + exploration fog, NPC/monster portrait tokens,
 * curated backdrops and music moods. It is `scripted`: the tutorial director (services/tutorial.ts)
 * enters the scenes itself, so it never shows in the adventure picker and the AI gets no scene tools.
 */
export const TUTORIAL_ADVENTURE: Adventure = {
  id: TUTORIAL_ID,
  title: TUTORIAL_TITLE,
  tagline: "A dark ferry lantern, a nervous ferryman and two goblins in the reeds: your first 15 minutes of play.",
  pitch: "A guided first session for brand-new players: read your sheet, roll a check, talk to an NPC, cast a spell, win a tiny fight, rest, split the loot and read a clue.",
  levels: [1, 1],
  sessions: "15 minutes",
  setting: "The Mossford ferry landing on a quiet river, at dusk.",
  themeId: "gilded-tome",
  cover: "road",
  scripted: true,
  truth: "Two goblins sent by their 'Big Boss' are stealing lamp oil along the river for a bonfire at the Old Mill. They snuffed the ferry lantern so nobody would see them work.",
  adapting: "Keep it gentle and short. Tableforge runs every beat; answer questions in a line or two and point back to the current step.",
  npcs: [
    {
      id: "hesk",
      name: TUTORIAL_NPC,
      species: "human",
      role: "old ferry keeper",
      look: "A weathered old man in an oilskin coat, a coil of rope over one shoulder and a dead lantern in his hand.",
      attitude: "friendly",
      wants: "His ferry lantern lit again before full dark, and the goblins gone.",
      secret: "He has kept the Mossford lantern burning for forty years and is ashamed to need help.",
    },
  ],
  maps: [{ id: "landing", name: "Mossford Landing", biome: "road", seed: 1207, cols: 26, rows: 16, scene: TUTORIAL_SCENE, lighting: "dusk" }],
  encounters: [
    {
      id: "reed-goblins",
      title: "Goblins in the reeds",
      foes: [{ srd521: TUTORIAL_FOE.monster, srd51: "goblin", count: TUTORIAL_FOE.count, name: TUTORIAL_FOE.name }],
      tactics: "They dart in with daggers, never knock a hero below 1 HP (tutorial), and fall quickly.",
    },
  ],
  handouts: [{ id: "goblin-note", ...TUTORIAL_NOTE }],
  scenes: [
    {
      id: "landing",
      title: "The dark lantern",
      readAloud: "Dusk settles over the Mossford ferry landing. The great lantern on its post, lit every night for forty years, is dark. Old Hesk Tamwick paces the jetty, wringing his hands.",
      dm: "Sheet, ability check (Athletics or Investigation, DC 10) to free the jammed lantern hatch, then talk to Hesk.",
      backdrop: "road",
      backdropText: "a riverside ferry landing at dusk, a dark lantern post on a wooden jetty",
      mood: "forest",
      npcIds: ["hesk"],
      next: [{ scene: "reeds", when: "a hero casts a spell (or carries on) and the reeds rustle" }],
    },
    {
      id: "reeds",
      title: "Goblins in the reeds",
      readAloud: "Two goblins burst from the reeds, daggers flashing, lamp-oil flasks clinking at their belts.",
      dm: "A tiny fight on the landing map: movement, attack roll vs AC, damage, a spell.",
      backdrop: "forest",
      backdropText: "tall reeds by a dusky river, goblins creeping",
      mood: "combat",
      mapId: "landing",
      npcIds: ["hesk"],
      encounterIds: ["reed-goblins"],
      next: [{ scene: "fire", when: "the goblins are down" }],
    },
    {
      id: "fire",
      title: "Catch your breath",
      readAloud: "Hesk builds a small fire behind the cart. Time to rest, search the goblins and read what they were carrying.",
      dm: "Short rest (spend a Hit Die), a loot pile to claim, then the goblin note handout.",
      backdrop: "campfire-night",
      backdropText: "a small campfire by a river at night, an old ferryman warming his hands",
      mood: "rest",
      npcIds: ["hesk"],
      treasure: { coins: { sp: 14, cp: 23 }, items: ["potion-of-healing", "oil"], where: "the goblins' pouches" },
    },
  ],
  endings: ["The lantern burns again and the goblin note points to the Old Mill: the start of the players' own campaign."],
};
