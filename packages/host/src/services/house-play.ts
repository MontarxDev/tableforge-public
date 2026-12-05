/**
 * Live-sheet actions for the house 2014 rules: temp HP, death saves, exhaustion,
 * attunement, and the class resource pools.
 */
import {
  attunedAcBonus,
  deathSaveRoll,
  freshDeathSaves,
  higherTempHp,
  setItemAttuned,
  spendChannelUse,
  spendDivineSense,
  spendLayOnHands,
  syncClassResources,
  type SheetJson,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { getCharacter, saveSheet } from "./characters.js";

function rollFace(rng: () => number = Math.random) {
  return 1 + Math.floor(rng() * 20);
}

export function sheetWithResources(sheet: SheetJson): SheetJson {
  return { ...sheet, resources: syncClassResources(sheet) };
}

export function applyHouseAction(
  db: Db,
  characterId: string,
  body: { op?: string; amount?: number; level?: number; index?: number; on?: boolean; kind?: string },
  rng: () => number = Math.random,
): { sheet: SheetJson; text: string } {
  const ch = getCharacter(db, characterId);
  if (!ch) throw Object.assign(new Error("Character not found"), { status: 404 });
  let sheet = sheetWithResources(ch.sheet);
  const op = String(body.op ?? "");
  if (op === "temp") {
    const next = higherTempHp(Number(sheet.tempHp ?? 0), Number(body.amount ?? 0));
    sheet = { ...sheet, tempHp: next };
    saveSheet(db, characterId, sheet);
    return { sheet, text: `${ch.name} has ${next} temporary hit points` };
  }
  if (op === "death") {
    if (Number(sheet.currentHp) > 0) throw Object.assign(new Error("Death saves are for 0 hit points"), { status: 400 });
    const face = rollFace(rng);
    const rolled = deathSaveRoll(sheet.deathSaves ?? freshDeathSaves(), face);
    sheet = { ...sheet, deathSaves: rolled.saves, currentHp: sheet.currentHp + rolled.regain };
    saveSheet(db, characterId, sheet);
    return { sheet, text: `${ch.name} death save ${face}` };
  }
  if (op === "exhaust") {
    const level = Math.max(0, Math.min(6, Math.floor(Number(body.level ?? 0))));
    sheet = { ...sheet, exhaustion: level };
    if (level >= 6) sheet = { ...sheet, currentHp: 0, deathSaves: { success: 0, fail: 3, dead: true } };
    else if (level >= 4) sheet = { ...sheet, currentHp: Math.min(sheet.currentHp, Math.floor(sheet.maxHp / 2)) };
    saveSheet(db, characterId, sheet);
    return { sheet, text: `${ch.name} exhaustion ${level}` };
  }
  if (op === "attune") {
    const items = [...(sheet.inventory ?? [])];
    const r = setItemAttuned(items, Number(body.index ?? -1), Boolean(body.on));
    if (r.error) throw Object.assign(new Error(r.error), { status: 400 });
    sheet = { ...sheet, inventory: r.items };
    saveSheet(db, characterId, sheet);
    return { sheet, text: `Attuned ${attunedAcBonus(r.items) ? `bonus +${attunedAcBonus(r.items)} AC` : "updated"}` };
  }
  if (op === "resource") {
    const kind = String(body.kind ?? "");
    if (kind === "channel") {
      const spent = spendChannelUse(sheet.resources!);
      if (spent.error) throw Object.assign(new Error(spent.error), { status: 400 });
      sheet = { ...sheet, resources: spent.pools };
    } else if (kind === "sense") {
      const spent = spendDivineSense(sheet.resources!);
      if (spent.error) throw Object.assign(new Error(spent.error), { status: 400 });
      sheet = { ...sheet, resources: spent.pools };
    } else if (kind === "lay" || kind === "cure") {
      const spent = spendLayOnHands(sheet.resources!, Number(body.amount ?? 0), kind === "cure");
      if (spent.error) throw Object.assign(new Error(spent.error), { status: 400 });
      const currentHp = Math.min(sheet.maxHp, sheet.currentHp + spent.healed);
      sheet = { ...sheet, resources: spent.pools, currentHp };
    } else throw Object.assign(new Error("Unknown resource"), { status: 400 });
    saveSheet(db, characterId, sheet);
    return { sheet, text: `${ch.name} uses ${kind}` };
  }
  throw Object.assign(new Error("Unknown action"), { status: 400 });
}
