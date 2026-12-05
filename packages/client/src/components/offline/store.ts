import { offlineSheet as O } from "@tableforge/shared";
type C = import("@tableforge/shared").offlineSheet.OfflineCharacter;
const KEY = "tf.offline.characters.v1";
export const PENDING_IMPORT = "tf.offline.pendingImport";

export function loadCharacters(): C[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
/** Saves only if the sheet passes every rule + number check. Returns the errors otherwise. */
export function saveCharacter(c: C): string[] {
  const errs = O.validateCharacter(c);
  if (errs.length) return errs;
  const all = loadCharacters().filter((x) => x.id !== c.id);
  all.unshift({ ...c, updatedAt: new Date().toISOString() });
  localStorage.setItem(KEY, JSON.stringify(all));
  return [];
}
export function deleteCharacter(id: string) {
  localStorage.setItem(KEY, JSON.stringify(loadCharacters().filter((x) => x.id !== id)));
}
