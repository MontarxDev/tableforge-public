import { describe, it, expect } from "vitest";
import {
  parseSegments,
  stripVoiceMarkup,
  npcIdFor,
  autoVoiceFor,
  castingTraits,
  voiceForSegment,
  npcsInSegments,
  VOICE_PROFILES,
  SCENE_MOODS,
  MOOD_TRACKS,
  isSceneMood,
  moodForSceneText,
  sfxForEvent,
} from "../src/voice";

describe("DM reply segments", () => {
  it("splits narration and tagged NPC dialogue with stable ids and clean display text", () => {
    const raw =
      'The door bangs open. <npc name="Grimble" traits="gruff old dwarf innkeeper">"Shut that, ye letting the cold in!"</npc> Behind him, a hooded figure stirs. <npc name="Sister Vell" traits="stern priestess">"Peace, Grimble."</npc> The fire pops.';
    const p = parseSegments(raw);
    expect(p.text).toBe('The door bangs open. "Shut that, ye letting the cold in!" Behind him, a hooded figure stirs. "Peace, Grimble." The fire pops.');
    expect(p.segments.map((s) => s.kind)).toEqual(["narration", "npc", "narration", "npc", "narration"]);
    const npc = p.segments[1] as any;
    expect(npc).toMatchObject({ npcId: "grimble", name: "Grimble", traits: "gruff old dwarf innkeeper", text: '"Shut that, ye letting the cold in!"' });
    expect((p.segments[3] as any).npcId).toBe("sister-vell");
    expect(npcsInSegments(p.segments).map((n) => n.npcId)).toEqual(["grimble", "sister-vell"]);
  });

  it("accepts id attributes, single quotes, and strips stray/unclosed tags", () => {
    const p = parseSegments(`<npc id='the-ferryman' name='The Ferryman'>"Coin first."</npc> <npc name="X">dangling`);
    expect(p.segments[0]).toMatchObject({ kind: "npc", npcId: "the-ferryman", name: "The Ferryman" });
    expect(p.text).not.toMatch(/<\/?npc/);
    expect(p.text).toContain("dangling");
    expect(stripVoiceMarkup('a <npc name="B">"c"</npc> d')).toBe('a "c" d');
  });

  it("plain narration is a single narration segment", () => {
    const p = parseSegments("Rain hammers the shutters. Something scratches below.");
    expect(p.segments).toEqual([{ kind: "narration", text: "Rain hammers the shutters. Something scratches below." }]);
  });

  it("falls back to quote attribution, excluding player characters and pronouns", () => {
    const p = parseSegments('"Stay back," growls Borin. You raise your torch. "Please," she whispers. Elara says, "I cast light."', { pcNames: ["Elara"] });
    const npcs = p.segments.filter((s) => s.kind === "npc") as any[];
    expect(npcs).toHaveLength(1);
    expect(npcs[0]).toMatchObject({ npcId: "borin", name: "Borin", text: '"Stay back,"' });
  });

  it("parses whole-reply JSON segments", () => {
    const p = parseSegments(JSON.stringify({ segments: [{ speaker: "narrator", text: "A shape looms." }, { speaker: "Old Mag", traits: "crone", text: "Closer, dearie." }] }));
    expect(p.segments).toEqual([
      { kind: "narration", text: "A shape looms." },
      { kind: "npc", npcId: "old-mag", name: "Old Mag", traits: "crone", text: "Closer, dearie." },
    ]);
    expect(p.text).toBe("A shape looms. Closer, dearie.");
  });

  it("npc ids are slugs without articles", () => {
    expect(npcIdFor("The Grey Warden")).toBe("grey-warden");
    expect(npcIdFor("Zoë")).toBe("zoe");
  });
});

describe("NPC voice assignment", () => {
  it("auto-assigns by traits and never picks a narrator voice", () => {
    expect(autoVoiceFor({ name: "Grimble", traits: "gruff dwarf innkeeper" })).toBe("male-gruff");
    expect(autoVoiceFor({ name: "Queen Aster", traits: "cold ruler" })).toBe("female-stern");
    // A man with no keyword hit never lands on a woman's voice (any npc id).
    for (const id of ["miller-bramwell", "a", "b", "c", "d", "e", "f", "g"])
      expect(["male-gruff", "male-noble", "male-young"]).toContain(autoVoiceFor({ npcId: id, name: "Miller Bramwell", traits: "middle-aged human man, frightened miller" }));
    expect(autoVoiceFor({ name: "Mossy", traits: "giggling pixie" })).toBe("fey");
    expect(autoVoiceFor({ name: "Skrik", traits: "sneaky goblin scout" })).toBe("creature-hiss");
    expect(autoVoiceFor({ name: "Vorgath", traits: "red dragon" })).toBe("creature-growl");
    expect(autoVoiceFor({ name: "Hermit Ilo", traits: "wizened sage" })).toBe("elder");
    expect(autoVoiceFor({ name: "Tam", traits: "nervous stable boy" })).toBe("male-young");
    expect(autoVoiceFor({ name: "Maeve", traits: "middle-aged human woman, brisk tavernkeeper" })).toBe("female-warm");
    expect(autoVoiceFor({ name: "Old Mag", traits: "toothless old woman" })).toBe("crone");
    expect(autoVoiceFor({ name: "Gran Tilly", traits: "crone" })).toBe("crone");
    for (let i = 0; i < 40; i++) expect(autoVoiceFor({ name: `Npc${i}` })).not.toMatch(/^narrator/);
    expect(autoVoiceFor({ name: "Same" })).toBe(autoVoiceFor({ name: "Same" }));
  });

  it("casting traits pick up gender from the narration when the tag omits it", () => {
    const text = 'Behind the bar, Maeve the barkeep, a sturdy woman in her forties, looks up. She nods. "Rooms?"';
    expect(castingTraits({ name: "Maeve", traits: "no-nonsense barkeep, gravelly voice" }, text)).toBe("no-nonsense barkeep, gravelly voice woman");
    expect(autoVoiceFor({ name: "Maeve", traits: castingTraits({ name: "Maeve", traits: "no-nonsense barkeep" }, text) })).toBe("female-warm");
    expect(castingTraits({ name: "Borin", traits: "dwarf man" }, text)).toBe("dwarf man");
    expect(castingTraits({ name: "Nobody", traits: "x" }, text)).toBe("x");
  });

  it("DM override in the voice book wins; narration uses the narrator voice", () => {
    const seg = { kind: "npc" as const, npcId: "grimble", name: "Grimble", traits: "dwarf", text: "Hi" };
    expect(voiceForSegment(seg, {})).toBe("male-gruff");
    expect(voiceForSegment(seg, { grimble: { npcId: "grimble", name: "Grimble", voiceId: "fey", source: "dm" } })).toBe("fey");
    expect(voiceForSegment({ kind: "narration", text: "x" }, {}, "narrator-warm")).toBe("narrator-warm");
  });

  it("every profile maps to a Piper model and an xAI voice", () => {
    expect(VOICE_PROFILES.length).toBeGreaterThanOrEqual(10);
    for (const v of VOICE_PROFILES) {
      expect(v.piper.model).toMatch(/^en_(US|GB)-/);
      expect(v.xai.voice).toMatch(/^[a-z]+$/);
    }
  });
});

describe("scene moods + sfx", () => {
  it("has the ten moods with ambience + music files", () => {
    expect([...SCENE_MOODS]).toEqual(["tavern", "forest", "dungeon", "cave", "city", "storm", "combat", "boss", "victory", "rest", "camp", "tense"]);
    for (const m of SCENE_MOODS) {
      expect(MOOD_TRACKS[m].ambience).toMatch(/^\/audio\/ambience\/.+\.ogg$/);
      expect(MOOD_TRACKS[m].music).toMatch(/^\/audio\/music\/.+\.ogg$/);
    }
    expect(isSceneMood("tavern")).toBe(true);
    expect(isSceneMood("disco")).toBe(false);
  });

  it("maps table events to sfx", () => {
    expect(sfxForEvent({ kind: "roll", payload: { nat20: true } })).toBe("crit");
    expect(sfxForEvent({ kind: "roll", payload: { nat1: true } })).toBe("fumble");
    expect(sfxForEvent({ kind: "roll", payload: {} })).toBe("dice");
    expect(sfxForEvent({ kind: "spell_cast" })).toBe("spell");
    expect(sfxForEvent({ kind: "level_up" })).toBe("levelup");
    expect(sfxForEvent({ kind: "assistant_message" })).toBeNull();
  });

  it("lists the new table SFX and lean ambience loops", async () => {
    const { SFX, isSfxId, AMBIENCE_LOOPS, isAmbienceLoopId, SFX_PALETTE, MOOD_TRACKS } = await import("../src/voice");
    for (const id of ["trap", "door", "hit", "roar", "spell"] as const) {
      expect(isSfxId(id)).toBe(true);
      expect(SFX[id]).toMatch(/^\/audio\/sfx\/.+\.ogg$/);
    }
    expect(isSfxId("laser")).toBe(false);
    expect(SFX_PALETTE).toContain("trap");
    expect(AMBIENCE_LOOPS.rain.url).toBe("/audio/ambience/storm.ogg");
    expect(AMBIENCE_LOOPS.fire.url).toBe("/audio/ambience/rest.ogg");
    expect(isAmbienceLoopId("wind")).toBe(true);
    expect(MOOD_TRACKS.tense.music).toBe("/audio/music/dark.ogg");
  });
});

describe("mangled npc tags", () => {
  it("accepts <_npc> (a model typo) and never leaks it into the display text", () => {
    const p = parseSegments('He snarls. <_npc name="Garrick Vane" traits="scarred thug">"You made a mistake, elf."</_npc> Steel glints.');
    expect(p.text).not.toMatch(/<|_npc/);
    expect(p.segments.find((s) => s.kind === "npc")?.name).toBe("Garrick Vane");
    expect(stripVoiceMarkup('a <_npc name="B">"c"</_npc> d')).toBe('a "c" d');
  });
});


describe("loose NPC markup", () => {
  it("rewrites <Name traits>…</Name> into an NPC line and never shows the tags", async () => {
    const { parseSegments } = await import("../src/voice");
    const r = parseSegments('The second darts in. <Goblin Warrior 2 hisses, high-pitched and cruel>"Meat for the chief!"</Goblin Warrior 2> Steel scrapes.');
    expect(r.text).toBe('The second darts in. "Meat for the chief!" Steel scrapes.');
    const npc = r.segments.find((s) => s.kind === "npc") as any;
    expect(npc).toMatchObject({ name: "Goblin Warrior 2", npcId: "goblin-warrior-2", text: '"Meat for the chief!"' });
    expect(npc.traits).toMatch(/high-pitched/);
    // Stray capitalised tags vanish; ordinary text with < or > stays.
    expect(parseSegments("A <Bugbear growls> shape moves. 3 < 5 and 7 > 2.").text).toBe("A shape moves. 3 < 5 and 7 > 2.");
    // Lower-case variant where the closing tag only repeats the first word.
    const low = parseSegments('It lunges. <bugbear warrior growls, deep and guttural> "Meat!" </bugbear> The blow lands.');
    expect(low.text).toBe('It lunges. "Meat!" The blow lands.');
    expect(low.segments.find((s) => s.kind === "npc")).toMatchObject({ name: "Bugbear", text: '"Meat!"' });
  });
});

describe("scene mood from the words on the table", () => {
  it("maps a set-the-scene line onto one mood, places before a generic fight", () => {
    expect(moodForSceneText("The Crooked Lantern tavern, hearth and sawdust")).toBe("tavern");
    expect(moodForSceneText("The party makes camp for a long rest")).toBe("camp");
    expect(moodForSceneText("a short rest by the fire")).toBe("rest");
    expect(moodForSceneText("A dripping dungeon corridor")).toBe("dungeon");
    expect(moodForSceneText("The road north, open wilderness")).toBe("forest");
    expect(moodForSceneText("The dragon reveals itself")).toBe("boss");
    expect(moodForSceneText("nothing in particular")).toBeNull();
    expect(isSceneMood("forest")).toBe(true);
    expect(MOOD_TRACKS.forest.label).toBe("Ambiance");
    expect(MOOD_TRACKS.tense.label).toBe("DM");
    expect(MOOD_TRACKS.rest.label).toBe("Rest");
    expect(MOOD_TRACKS.camp.label).toBe("Camp");
    expect(MOOD_TRACKS.camp.music).toBe(MOOD_TRACKS.rest.music);
    expect(MOOD_TRACKS.rest.music).toMatch(/rest/);
    expect(SCENE_MOODS).toContain("combat");
  });
});
