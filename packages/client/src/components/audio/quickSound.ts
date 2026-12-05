import { AMBIENCE_LOOPS, MOOD_TRACKS, SCENE_MOODS, SFX_LABELS, SFX_PALETTE, type AmbienceLoopId, type SceneMood, type SfxId } from "@tableforge/shared";

/** Battle-first order for the DM's quick mood picker. */
const MOOD_ORDER: SceneMood[] = ["combat", "boss", "tense", "dungeon", "cave", "forest", "city", "tavern", "storm", "rest", "camp", "victory"];

export type QuickSoundModel = {
  moods: { id: SceneMood | null; label: string; on: boolean }[];
  sfx: { id: SfxId; label: string }[];
  loops: { id: AmbienceLoopId; label: string; on: boolean }[];
  now: string;
};

/** What the Battle view's quick sound strip shows: every mood (+ Silence), the 5 battle SFX, and the ambience loops. */
export function quickSoundModel(audio: { mood: SceneMood | null; overlay?: AmbienceLoopId | null }): QuickSoundModel {
  const ordered = [...MOOD_ORDER.filter((m) => (SCENE_MOODS as readonly string[]).includes(m)), ...SCENE_MOODS.filter((m) => !MOOD_ORDER.includes(m))];
  return {
    moods: [...ordered.map((id) => ({ id, label: MOOD_TRACKS[id].label, on: audio.mood === id })), { id: null, label: "Silence", on: audio.mood == null }],
    sfx: SFX_PALETTE.slice(0, 5).map((id) => ({ id, label: SFX_LABELS[id] })),
    loops: (Object.keys(AMBIENCE_LOOPS) as AmbienceLoopId[]).map((id) => ({ id, label: AMBIENCE_LOOPS[id].label, on: audio.overlay === id })),
    now: audio.mood ? MOOD_TRACKS[audio.mood].label : "Silence",
  };
}
