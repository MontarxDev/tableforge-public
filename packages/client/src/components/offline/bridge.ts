import { offlinePlay as P } from "@tableforge/shared";
import { loadCharacters, saveCharacter } from "./store";
type C = import("@tableforge/shared").offlineSheet.OfflineCharacter;

/**
 * Game → phone hand-off. In the app the DM's game runs on the host's origin and the offline sheets on the
 * bundled origin, and the two never share localStorage. Capacitor Preferences is the app's own native
 * storage, reachable from both: the bundled shell through the Capacitor runtime, the host page through
 * the WebView's native message bridge (androidBridge, the same channel Capacitor's runtime uses). The game
 * page stashes the newest table state per character; the bundled shell applies it when the player leaves
 * the game (Home) or at the next launch. In a plain browser the same keys live in localStorage.
 */
export const FROM_GAME_PREFIX = "tf.offline.fromGame.v1.";
type Entry = { characterId: string; at: string; sheet: any };
export type BridgeStore = { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; remove(k: string): Promise<void>; keys(): Promise<string[]> };

let seq = 0;
export function bridgeStore(): BridgeStore {
  const w: any = typeof window !== "undefined" ? window : null;
  const pref = w?.Capacitor?.Plugins?.Preferences;
  if (pref && w.Capacitor?.isNativePlatform?.()) {
    return {
      get: async (key) => (await pref.get({ key }))?.value ?? null,
      set: async (key, value) => { await pref.set({ key, value }); },
      remove: async (key) => { await pref.remove({ key }); },
      keys: async () => (await pref.keys())?.keys ?? [],
    };
  }
  if (typeof w?.androidBridge?.postMessage === "function") {
    // Host page inside the app: write-only, fire-and-forget calls into the Preferences plugin.
    const call = (methodName: string, options: Record<string, unknown>) =>
      w.androidBridge.postMessage(JSON.stringify({ type: "message", callbackId: `tf${Date.now()}${seq++}`, pluginId: "Preferences", methodName, options }));
    return {
      get: async () => null,
      set: async (key, value) => { call("set", { key, value }); },
      remove: async (key) => { call("remove", { key }); },
      keys: async () => [],
    };
  }
  const ls = () => (typeof localStorage === "undefined" ? null : localStorage);
  return {
    get: async (k) => ls()?.getItem(k) ?? null,
    set: async (k, v) => { ls()?.setItem(k, v); },
    remove: async (k) => { ls()?.removeItem(k); },
    keys: async () => { const l: any = ls(); if (!l) return []; if (typeof l.length === "number" && typeof l.key === "function") return Array.from({ length: l.length }, (_, i) => l.key(i) as string); return l._keys?.() ?? []; },
  };
}

/** Game page: remember the newest table state for this offline character (called on every table update). */
export async function stashFromGame(characterId: string, sheet: any, s: BridgeStore = bridgeStore()) {
  const id = sheet?.offlineSheet?.id;
  if (!id) return;
  const e: Entry = { characterId, at: new Date().toISOString(), sheet };
  await s.set(FROM_GAME_PREFIX + id, JSON.stringify(e));
}

/** Bundled shell: fold stashed game state into the phone's characters. Returns one notice per character. */
export async function applyFromGame(s: BridgeStore = bridgeStore()): Promise<string[]> {
  const keys = (await s.keys()).filter((k) => k.startsWith(FROM_GAME_PREFIX));
  if (!keys.length) return [];
  const mine = new Map(loadCharacters().map((c) => [c.id, c] as const));
  const notes: string[] = [];
  for (const k of keys) {
    const id = k.slice(FROM_GAME_PREFIX.length);
    const local = mine.get(id) as C | undefined;
    if (!local) continue; // keep it until this phone has the character (e.g. imported later)
    let e: Entry | null = null;
    try { e = JSON.parse((await s.get(k)) || "null"); } catch { e = null; }
    if (!e?.sheet) { await s.remove(k); continue; }
    const { c, changed } = P.pullFromGame(local, e.sheet);
    const errs = saveCharacter(c);
    if (errs.length) { notes.push(`${local.name}: couldn't apply the game's changes (${errs[0]})`); continue; }
    await s.remove(k);
    if (changed.length) notes.push(`${c.name} updated from the game: ${changed.join(", ")}`);
  }
  return notes;
}
