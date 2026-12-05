import { describe, expect, it } from "vitest";
import { combatLogEntry, filterCombatLog, isCombatLogEvent, rollKindOf } from "../src/combat-log.js";

const attack = {
  id: "e1",
  kind: "roll",
  payload: {
    characterName: "Aelar",
    kind: "weapon_attack",
    label: "Longsword",
    text: "Aelar attacks the Ogre with Longsword: 18",
    dice: [14, 8],
    kept: 14,
    total: 18,
    mode: "advantage",
    outcome: "success",
    attack: { targetName: "Ogre", hit: true, crit: false },
    math: { parts: [{ label: "Proficiency", value: 2 }, { label: "STR", value: 2 }], modeReasons: ["Helped: Advantage on the next attack or check"] },
    dc: undefined,
    dm: { dc: 13 },
  },
};
const save = {
  id: "e2",
  kind: "roll",
  payload: { characterName: "Aelar", kind: "save", label: "DEX save", text: "Aelar DEX save: 9 vs DC 14", dice: [7], total: 9, dc: 14, outcome: "failure" },
};
const check = {
  id: "e3",
  kind: "roll",
  payload: { characterName: "Aelar", kind: "skill", label: "Perception", text: "Aelar Perception: 15", dice: [12], total: 15, dc: 13, outcome: "success" },
};
const chatter = { id: "e4", kind: "chat", payload: { text: "hi" } };

describe("combat log helpers", () => {
  it("classifies and filters roll events", () => {
    expect(rollKindOf(attack)).toBe("attack");
    expect(rollKindOf(save)).toBe("save");
    expect(rollKindOf(check)).toBe("check");
    expect(isCombatLogEvent(chatter)).toBe(false);
    expect(filterCombatLog([attack, save, check, chatter], "all").map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
    expect(filterCombatLog([attack, save, check], "save").map((e) => e.id)).toEqual(["e2"]);
  });

  it("hides the DM-only AC from players and shows it to the DM", () => {
    const player = combatLogEntry(attack, { isDm: false, showDc: true });
    expect(player?.dc).toBeNull();
    expect(player?.dmNote).toBeNull();
    expect(player?.hit).toBe(true);
    expect(player?.total).toBe(18);
    expect(player?.modeReasons[0]).toMatch(/Helped/);

    const dm = combatLogEntry(attack, { isDm: true });
    expect(dm?.dc).toBe(13);
    expect(dm?.dmNote).toMatch(/DC 13/);
  });

  it("keeps a public check DC for everyone when the payload includes it", () => {
    const row = combatLogEntry(save, { isDm: false, showDc: true });
    expect(row?.dc).toBe(14);
    expect(row?.outcome).toBe("failure");
  });
});
