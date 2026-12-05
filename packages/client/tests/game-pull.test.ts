import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { offlineSheet as O, offlinePlay as P } from "@tableforge/shared";
import { applyFromGame, stashFromGame, FROM_GAME_PREFIX } from "../src/components/offline/bridge";
import { loadCharacters, saveCharacter } from "../src/components/offline/store";
import { artSrc } from "../src/art-src";

/** Two origins (bundled shell vs DM host) with separate localStorage, one native Preferences store. */
const prefs = new Map<string, string>();
const makeLS = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), _m: m }; };
const bundledLS = makeLS(), hostLS = makeLS();
/** Native side of the WebView bridge: the Preferences plugin, reachable as Capacitor.Plugins (bundled) or raw androidBridge messages (host page). */
const posted: any[] = [];
const prefsPlugin = {
  get: async ({ key }: any) => ({ value: prefs.get(key) ?? null }),
  set: async ({ key, value }: any) => void prefs.set(key, value),
  remove: async ({ key }: any) => void prefs.delete(key),
  keys: async () => ({ keys: [...prefs.keys()] }),
};
const at = (origin: "bundled" | "host") => {
  (globalThis as any).localStorage = origin === "bundled" ? bundledLS : hostLS;
  (globalThis as any).window = origin === "bundled"
    ? { location: { hostname: "localhost", origin: "https://localhost" }, Capacitor: { isNativePlatform: () => true, Plugins: { Preferences: prefsPlugin } } }
    : { location: { hostname: "abc.trycloudflare.com", origin: "https://abc.trycloudflare.com" },
        // No Capacitor runtime on the DM's page, only the native message bridge (Capacitor's own wire format).
        androidBridge: { postMessage: (json: string) => { const m = JSON.parse(json); posted.push(m); expect(m.pluginId).toBe("Preferences"); void (prefsPlugin as any)[m.methodName](m.options); } } };
};
afterEach(() => { delete (globalThis as any).window; });

describe("game → phone pull through the app's native storage", () => {
  beforeEach(() => { prefs.clear(); bundledLS._m.clear(); hostLS._m.clear(); });
  it("the game page stashes the table state; the bundled shell applies it (leaving the game / next launch)", async () => {
    at("bundled");
    let c = O.suggestNewCharacter("cleric", { name: "Mira" });
    c = P.ensureInventory({ ...c, equipment: O.startingEquipment("cleric", c.background, []).items, inventory: undefined } as any);
    c = { ...c, link: { origin: "https://abc.trycloudflare.com", campaignId: "camp", characterId: "h1" } };
    expect(saveCharacter(c)).toEqual([]);

    at("host"); // in the game: the host origin can't see the phone's characters
    expect(loadCharacters()).toEqual([]);
    const played = { ...c, slotsUsed: [1] };
    const hostSheet = { level: 2, offlineSheet: played, currentHp: 3, conditions: ["frightened"], inventory: [{ slug: "unidentified-0", name: "Unidentified potion", qty: 1, identified: false }], coins: { gp: 25 } };
    await stashFromGame("h1", hostSheet);
    expect(prefs.has(FROM_GAME_PREFIX + c.id)).toBe(true);
    expect(posted.at(-1)).toMatchObject({ type: "message", pluginId: "Preferences", methodName: "set" });
    expect([...hostLS._m.keys()].some((k) => k.startsWith(FROM_GAME_PREFIX))).toBe(false); // native storage, not the host origin's

    at("bundled");
    const notes = await applyFromGame();
    expect(notes[0]).toMatch(/Mira updated from the game: .*HP.*conditions.*spell slots.*items.*1 level to spend/);
    const got = loadCharacters().find((x) => x.id === c.id)!;
    expect(got.currentHp).toBe(3);
    expect(got.conditions).toEqual(["frightened"]);
    expect(got.slotsUsed).toEqual([1]);
    expect(got.coins!.gp).toBe(25);
    expect(got.inventory!.some((i) => i.name === "Unidentified potion")).toBe(true);
    expect(got.pendingLevelUps).toBe(1);
    expect(prefs.has(FROM_GAME_PREFIX + c.id)).toBe(false); // applied once
    expect(await applyFromGame()).toEqual([]);
  });
  it("keeps the stash for a character this phone doesn't have yet", async () => {
    at("host");
    await stashFromGame("h9", { offlineSheet: { id: "nobody" }, currentHp: 1 });
    at("bundled");
    expect(await applyFromGame()).toEqual([]);
    expect(prefs.has(FROM_GAME_PREFIX + "nobody")).toBe(true);
  });
});

describe("item art inside the app", () => {
  it("bundled shell uses the item art shipped in the APK; other art goes to the host", () => {
    at("bundled");
    expect(artSrc("/api/art/items/cat-weapon.webp")).toBe("/offline-art/items/cat-weapon.webp");
    at("host");
    expect(artSrc("/api/art/items/cat-weapon.webp")).toBe("/api/art/items/cat-weapon.webp"); // same origin as the API
  });
});

describe("app launch", () => {
  it("reopening the app lands on Home, not the host's Register/Login", async () => {
    (globalThis as any).window = { location: { hostname: "localhost", href: "https://localhost/", hash: "", pathname: "/", search: "" } };
    (globalThis as any).history = { replaceState() {} };
    const { startsOnHome } = await import("../src/App");
    const none = { hostParam: null, join: null, campaignId: null };
    expect(startsOnHome(none, true, { hostname: "localhost" })).toBe(true); // saved host or not
    expect(startsOnHome({ ...none, join: "ABCD" }, true, { hostname: "localhost" })).toBe(false);
    expect(startsOnHome(none, true, { hostname: "abc.trycloudflare.com" })).toBe(false); // in the game
    expect(startsOnHome(none, false, { hostname: "localhost" })).toBe(false); // web dev
  });
});
