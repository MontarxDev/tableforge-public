import type { Adventure } from "@tableforge/shared";

const tough = { srd521: "tough", srd51: "thug" };

/** (c) Levels 3–4, one session: a river-town murder mystery with a shapechanger boss. */
export const MASKS_OF_VARROWS_BEND: Adventure = {
  id: "masks-of-varrows-bend",
  title: "Masks of Varrow's Bend",
  tagline: "The guild clerk who found the missing money is dead. The guildmaster is grieving. The guildmaster is lying.",
  pitch:
    "In the river town of Varrow's Bend, a guild clerk has been found floating under the Heron Bridge with a ledger page sewn into her coat. The watch captain thinks it was murder; the beloved Guildmaster Harlan Vey insists it was an accident. Follow the money through dark alleys and smugglers' sewers to the shuttered Heron Theatre, where nobody is who they seem. A one-session mystery for 3–5 characters of level 3–4.",
  levels: [3, 4],
  sessions: "1 session (4 hours)",
  setting: "Varrow's Bend, a prosperous river town of mills, bridges and warehouses; its Rivermen's Guildhall, sewers and the shuttered Heron Theatre.",
  themeId: "gilded-tome",
  cover: "city-street",
  truth:
    "Three weeks ago a doppelganger calling itself Sallow ambushed Guildmaster Harlan Vey and took his place. It keeps the real Vey drugged and alive in the cellar under the Heron Theatre so it can read his memories each night. Sallow is working with Nell Quill, a wererat who runs the sewer smugglers: together they are quietly signing the guild's warehouses and the town's river toll over to a shell company ('Heron & Daughters') before vanishing with everything at the Harvest Fair in two days. Clerk Edda Marsh noticed the forged transfers, copied a ledger page, and was drowned by Nell's toughs before she could reach the watch. Sallow's tell: it can read surface thoughts, so it always seems to know what people want to hear — but it doesn't know things Vey never thought about lately (the name of his late dog, Bramble; that he is left-handed).",
  adapting:
    "This is an investigation: there is no single right path. Clues are redundant — every key fact can be found in at least two places — so the party can't get stuck. If they accuse 'Vey' early, Sallow plays wounded innocence, then has Nell's toughs ambush them that night. If they go straight to the sewers, they find the smuggled goods and the theatre tunnel. If they're stuck, Edda's sister Cass brings them the playbill. The real Vey can be rescued before the boss fight if the party is clever. Combat-shy groups can expose Sallow in public (the 'Bramble' question in front of witnesses) — then the boss fight happens in the guildhall instead of the theatre.",
  npcs: [
    {
      id: "fenn",
      name: "Captain Isolde Fenn",
      species: "half-orc",
      role: "captain of the town watch",
      look: "A broad-shouldered half-orc woman with a grey braid, a battered breastplate and reading spectacles she's embarrassed by.",
      attitude: "friendly",
      wants: "Edda's killer, and evidence solid enough to move against a guildmaster the whole town loves.",
      secret: "She owes her post to Vey's patronage and is afraid of being wrong.",
      stats: { srd521: "guard-captain", srd51: "veteran" },
    },
    {
      id: "vey",
      name: "Guildmaster Harlan Vey",
      species: "human",
      role: "guildmaster of the Rivermen's Guild (an impostor)",
      look: "A silver-haired, kindly man with a velvet coat, a gold chain of office and very attentive eyes.",
      attitude: "neutral",
      wants: "Two more quiet days.",
      secret: "He is Sallow the doppelganger. He writes with his right hand; the real Vey is left-handed. He doesn't know the name of Vey's late dog (Bramble).",
      stats: { srd521: "doppelganger", srd51: "doppelganger" },
    },
    {
      id: "nell",
      name: "Nell Quill",
      species: "human",
      role: "dockside fence and smuggler boss",
      look: "A small, quick woman with ink-black hair, rings on every finger, and a habit of twitching her nose when she lies.",
      attitude: "hostile",
      wants: "The guild's warehouses, and to never be poor again.",
      secret: "She is a wererat; her smugglers are her 'family' of rats and toughs.",
      stats: { srd521: "wererat", srd51: "wererat" },
    },
    {
      id: "cass",
      name: "Cass Marsh",
      species: "human",
      role: "sister of the murdered clerk, a theatre seamstress",
      look: "A young woman in a mourning shawl with pins stuck in her sleeve and red-rimmed, furious eyes.",
      attitude: "friendly",
      wants: "Justice for Edda.",
      secret: "Edda gave her a playbill for the Heron Theatre the day she died, with a seat number circled. Cass doesn't know why.",
    },
    {
      id: "old-vey",
      name: "Harlan Vey (the real one)",
      species: "human",
      role: "the real guildmaster, a drugged prisoner",
      look: "A gaunt silver-haired man in a filthy shirt, chained to a stage prop throne.",
      attitude: "afraid",
      wants: "Rescue, and to warn the town.",
      secret: "He wrote a letter to Captain Fenn on the back of a costume list and hid it in the prop room.",
      stats: { srd521: "noble", srd51: "noble" },
    },
  ],
  maps: [
    { id: "watch-house", name: "Varrow's Bend — Heron Bridge", biome: "city", seed: 7019, cols: 30, rows: 22, scene: "a river town street by a bridge in daylight: houses, a market square, barrels and crates", lighting: "daylight" },
    { id: "guildhall", name: "The Rivermen's Guildhall", biome: "tavern", seed: 7121, scene: "a merchant guildhall: counting tables, desks with ledgers, a hearth, bookshelves", lighting: "indoor" },
    { id: "alley", name: "Tanner's Alley", biome: "city", seed: 7243, cols: 26, rows: 20, scene: "narrow back alleys of a river town at night, crates and barrels, a well", lighting: "night" },
    { id: "sewers", name: "The Bend Sewers", biome: "dungeon", seed: 7351, cols: 32, rows: 22, scene: "sewer tunnels with a water channel, crates of smuggled goods, rats and bones", lighting: "underground" },
    { id: "theatre", name: "The Heron Theatre", biome: "tavern", seed: 7463, cols: 30, rows: 22, scene: "an old shuttered theatre: a stage, rows of benches, curtains, candelabras and a prop room", lighting: "indoor" },
  ],
  encounters: [
    {
      id: "alley",
      title: "Ambush in Tanner's Alley",
      foes: [
        { ...tough, count: 4, name: "Dockside tough" },
        { srd521: "spy", srd51: "spy", count: 1, name: "Nell's knife" },
      ],
      tactics:
        "Nell's toughs block both ends of the alley; the spy strikes from a doorway, aiming for whoever carries Edda's ledger page. If two toughs fall, the rest flee into the sewers through a grate — a trail the party can follow. A captured tough gives up 'the rat lady' and the sewer warehouse.",
      optional: true,
    },
    {
      id: "sewers",
      title: "The smugglers' warehouse",
      foes: [
        { srd521: "wererat", srd51: "wererat", count: 1, name: "Nell Quill" },
        { srd521: "swarm-of-rats", srd51: "swarm-of-rats", count: 2 },
        { srd521: "giant-rat", srd51: "giant-rat", count: 4 },
      ],
      tactics:
        "Nell fights in hybrid form among the crates, calling her rats; swarms pour from the water channel. When reduced below half HP she flees down the tunnel to the theatre to warn Sallow (she then appears in the boss fight with her current HP). Silvered or magical weapons matter here — warn players who know lore (DC 12 Intelligence (Nature) or (Arcana)).",
      optional: true,
    },
    {
      id: "theatre",
      title: "The last performance",
      foes: [
        { srd521: "doppelganger", srd51: "doppelganger", count: 1, name: "Sallow" },
        { srd521: "wererat", srd51: "wererat", count: 1, name: "Nell Quill" },
        { ...tough, count: 2, name: "Stagehand tough" },
      ],
      tactics:
        "Sallow opens the fight wearing a friendly face (Cass, Captain Fenn or even a party member) and attacks with surprise if it can. It uses Read Thoughts to predict moves and shapeshifts into an ally mid-fight to confuse targeting. If Nell was killed earlier, replace her with two more toughs. Sallow tries to flee through the trapdoor at 15 HP or less.",
    },
  ],
  handouts: [
    {
      id: "ledger",
      title: "Ledger page sewn into Edda's coat",
      body: "Transfers under the Guildmaster's seal, this month:\n• Warehouse 3 (Mill Quay) → Heron & Daughters — 1 gp\n• Warehouse 5 (Bridge Row) → Heron & Daughters — 1 gp\n• River toll, Harvest quarter → Heron & Daughters — 1 gp\nThe seals are right. The signatures slope the wrong way. H.V. has signed left-handed for thirty years. — E.M.",
    },
    {
      id: "playbill",
      title: "A Heron Theatre playbill",
      body: "THE HERON THEATRE presents, for one night only, THE MASKED KING — a tragedy in three acts. Seat 13, Row C circled in ink. On the back, in a hurried hand: 'Closed since spring — so who goes in every night? Cellar door under the stage.'",
      signature: "Edda's handwriting",
    },
    {
      id: "vey-letter",
      title: "Letter on the back of a costume list",
      body: "Isolde — If this reaches you, I am alive beneath the Heron. The thing wearing my face reads my thoughts every night to learn my life. It does not know what I have not thought of. Ask it about Bramble. Trust no one who knows exactly what you want to hear.",
      signature: "Harlan",
    },
  ],
  scenes: [
    {
      id: "bridge",
      title: "Under the Heron Bridge",
      readAloud:
        "Varrow's Bend smells of river mud, fresh bread and sawdust from the mills. On the quay beneath the old stone Heron Bridge, a knot of townsfolk stands around something covered with a sailcloth. A broad half-orc woman in a battered breastplate looks up from it, folds a pair of spectacles into her pocket and walks straight toward you. \"You lot carry swords like you've used them,\" she says quietly. \"I'm Captain Fenn of the watch. I have a dead clerk, a guildmaster who wants me to call it an accident, and nobody in this town I can trust. Walk with me.\"",
      dm:
        "Captain Fenn hires the party discreetly (50 gp each on results). The body is Edda Marsh, guild clerk; a DC 12 Wisdom (Medicine) check shows bruised wrists — she was held under. A ledger page is sewn into her coat lining (handout 'Ledger page': give it when they search the body or Fenn shows them). Cass Marsh, Edda's sister, is in the crowd and will talk (she has the playbill; give it when they speak with her or if the party is stuck). Leads: the guildhall (Vey), the docks (Heron & Daughters is unknown; dockhands whisper about 'Nell Quill'), and the theatre.",
      backdrop: "city-street",
      backdropText: "a river town street by an old stone bridge, townsfolk gathered on the quay",
      mood: "city",
      mapId: "watch-house",
      npcIds: ["fenn", "cass"],
      handoutIds: ["ledger"],
      clues: ["Edda was drowned, not an accident.", "Guild warehouses and the river toll were signed to 'Heron & Daughters' for 1 gp each.", "Vey signs left-handed; the forged signatures slope the wrong way."],
      next: [
        { scene: "guildhall", when: "they visit Guildmaster Vey" },
        { scene: "alley", when: "they ask questions at the docks, or after visiting the guildhall (at nightfall)" },
        { scene: "theatre", when: "they go straight to the Heron Theatre" },
      ],
    },
    {
      id: "guildhall",
      title: "The Rivermen's Guildhall",
      readAloud:
        "The Guildhall is all dark wood and brass, its counting tables crowded with clerks who stop talking when you walk in. Guildmaster Harlan Vey receives you in his office himself — a silver-haired, gentle-faced man who takes both your hands in his. \"Poor Edda,\" he says, and his eyes shine. \"Such a careful girl. Too careful, perhaps — she worked herself to exhaustion. Please. Whatever you need.\" He seems to know your questions before you ask them.",
      dm:
        "Sallow plays the grieving guildmaster and uses Read Thoughts to give each character the answer they want. Tells (each needs a DC 13 Wisdom (Insight) or (Perception) check, or players simply asking the right thing): he signs a pass for them with his right hand; a portrait of Vey with a hound hangs on the wall — ask the dog's name and he deflects ('Old boy… my memory, these days'); the clerks say he 'hasn't been himself since spring'. The guild's transfer book (DC 12 Investigation, or a clerk's help) shows the Heron & Daughters deeds, all registered at 'the Heron Theatre'. If accused openly, Sallow stays calm and sends the alley ambush that night.",
      backdrop: "castle-hall",
      backdropText: "a wood-panelled guildhall hall with brass lamps and counting tables, a manor-like office",
      mood: "city",
      mapId: "guildhall",
      npcIds: ["vey"],
      clues: ["The 'guildmaster' writes right-handed.", "He can't name the hound in his own portrait (Bramble).", "Heron & Daughters is registered at the Heron Theatre."],
      next: [{ scene: "alley", when: "night falls after they leave" }],
    },
    {
      id: "alley",
      title: "Tanner's Alley",
      readAloud:
        "Night comes down wet and foggy off the river. The lamplighters haven't reached the back lanes, and Tanner's Alley is a black slot between leaning warehouses that smell of lye and old leather. Halfway along it, you hear boots behind you — and ahead, a big shape steps out of a doorway, cracking its knuckles. \"Nell says you've been asking about her business,\" it rumbles. \"Nell says stop.\"",
      dm:
        "Ambush in Tanner's Alley (encounter). Lighting is night: anyone without darkvision needs a light, and the spy uses the darkness. Fleeing toughs dive into a sewer grate; a captured one gives up the warehouse under Mill Quay and the 'rat lady'. One tough carries a theatre key stamped with a heron.",
      backdrop: "city-street",
      backdropText: "a narrow foggy alley between town warehouses at night",
      mood: "city",
      mapId: "alley",
      encounterIds: ["alley"],
      treasure: { coins: { gp: 35, sp: 40 }, items: ["Potion of Healing"], where: "on the toughs, with a brass theatre key stamped with a heron" },
      next: [
        { scene: "sewers", when: "they follow the toughs into the sewers" },
        { scene: "theatre", when: "they go to the Heron Theatre" },
      ],
    },
    {
      id: "sewers",
      title: "The smugglers' warehouse",
      readAloud:
        "The sewers under Varrow's Bend are older than the town: brick tunnels arched like a cathedral, a black channel of water running down the middle, and everywhere the scratch and squeak of rats. Ahead the tunnel widens into a vault stacked with crates stencilled with the Rivermen's Guild mark — stolen from its own warehouses. A small woman with rings on every finger sits on a crate counting coins by candlelight. She looks up, and her nose twitches. \"Oh,\" she says. \"Visitors. My family loves visitors.\" The rats all stop moving at once.",
      dm:
        "The smugglers' warehouse (encounter). The crates hold guild cargo worth 300 gp (returnable to the guild — a reward later). Nell's ledger names 'S.' as her partner and 'the cellar' as where 'the old man' is kept. A hidden side vault behind a secret door (generated; DC 15, use search_secrets) holds Nell's stash. A tunnel runs north to the theatre cellar.",
      backdrop: "dungeon-corridor",
      backdropText: "old brick sewer tunnels with a black water channel and crates of smuggled goods",
      mood: "dungeon",
      mapId: "sewers",
      npcIds: ["nell"],
      encounterIds: ["sewers"],
      treasure: { coins: { gp: 120, sp: 300 }, items: ["Boots of Elvenkind", "Potion of Healing"], where: "Nell's stash in the hidden side vault" },
      next: [{ scene: "theatre", when: "they take the tunnel north to the theatre cellar" }],
    },
    {
      id: "theatre",
      title: "The Heron Theatre",
      readAloud:
        "The Heron Theatre has been shuttered since spring, but someone has been lighting its candelabras. Their light falls across rows of dusty benches and a stage still set for 'The Masked King': a painted castle, a cardboard throne — and a real man chained to it, gaunt and silver-haired, his head lolling. Then a second silver-haired man steps out of the wings in a velvet coat, and the two Harlan Veys face you across the footlights. \"Ah,\" says the one who is standing. \"The audience has arrived. Do take your seats.\" His face begins to slide like melting wax.",
      dm:
        "The last performance (encounter) — start_encounter. Sallow fights as described; Nell joins if alive. The real Vey is drugged (unconscious, 4 HP) — protect him. The prop room hides Vey's letter (handout 'Letter on the back of a costume list': give it when they search the prop room). If exposed earlier in public, run this fight at the guildhall instead.",
      backdrop: "castle-hall",
      backdropText: "the grand hall of the old Heron Theatre, a stage with a painted castle and a throne, candelabras",
      mood: "boss",
      mapId: "theatre",
      npcIds: ["old-vey"],
      encounterIds: ["theatre"],
      treasure: { coins: { gp: 200 }, items: ["Ring of Protection", "Spell Scroll"], where: "Sallow's dressing room (the scroll holds Detect Thoughts)" },
      next: [{ scene: "fair", when: "Sallow is defeated or driven off" }],
    },
    {
      id: "fair",
      title: "The Harvest Fair",
      readAloud:
        "Two days later, the Harvest Fair fills the market square with bunting, music and the smell of roasting chestnuts. On the Guildhall steps, a gaunt but upright Harlan Vey — the real one, leaning on Captain Fenn's arm — tears the Heron & Daughters deeds in half in front of the whole town, and the crowd roars. Cass Marsh, in her mourning shawl, finds you in the throng and presses something into your hands without a word.",
      dm:
        "Rewards: Fenn's 50 gp each; Vey adds 300 gp from the guild and the freedom of the town; Cass gives Edda's silver clerk's pen (a trinket — and a token of thanks). If Sallow escaped, it could be anyone — a recurring villain. Seeds: Heron & Daughters had a second office in a bigger city upriver.",
      backdrop: "market",
      backdropText: "a festive market square at the harvest fair with bunting and stalls",
      mood: "victory",
      treasure: { coins: { gp: 500 }, items: [], where: "Fenn's fee and the guild's reward" },
    },
  ],
  endings: [
    "Sallow destroyed and Vey restored: the party are heroes of Varrow's Bend with a powerful friend in the guild.",
    "Sallow escaped: Vey is free, but someone in town is no longer who they were — and remembers the party.",
    "Vey died in the theatre: Sallow is unmasked, but the guild falls into a bitter succession fight.",
  ],
};
