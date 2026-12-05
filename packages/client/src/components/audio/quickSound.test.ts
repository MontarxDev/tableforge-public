import { describe, expect, it } from "vitest";
import { SCENE_MOODS } from "@tableforge/shared";
import { quickSoundModel } from "./quickSound";

describe("Battle quick sound strip", () => {
  it("offers every mood battle-first plus Silence, and marks the current one", () => {
    const m = quickSoundModel({ mood: "tense", overlay: "rain" });
    expect(m.moods.map((x) => x.id).slice(0, 3)).toEqual(["combat", "boss", "tense"]);
    expect(m.moods).toHaveLength(SCENE_MOODS.length + 1);
    expect(m.moods.at(-1)).toEqual({ id: null, label: "Silence", on: false });
    expect(m.moods.find((x) => x.on)?.id).toBe("tense");
    expect(m.now).toBe("DM");
    const labels = quickSoundModel({ mood: null }).moods.map((x) => x.label);
    for (const name of ["Tavern", "DM", "Ambiance", "Boss fight", "Rest", "Camp", "Victory"]) expect(labels).toContain(name);
    expect(m.loops.find((l) => l.on)?.id).toBe("rain");
  });
  it("has five one-tap battle sound effects", () => {
    const m = quickSoundModel({ mood: null });
    expect(m.sfx.map((s) => s.id)).toEqual(["trap", "door", "hit", "spell", "roar"]);
    expect(m.now).toBe("Silence");
    expect(m.moods.at(-1)?.on).toBe(true);
  });
});
