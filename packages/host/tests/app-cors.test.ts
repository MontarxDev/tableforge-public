import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, cleanupDb } from "./helpers/app";
import { shownName } from "../src/services/loot";

describe("store-app CORS + unidentified loot names", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });
  it("answers preflight only for the Capacitor app origins", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const pre = (origin: string) => app.request("/api/auth/login", { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
    const ok = await pre("https://localhost");
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://localhost");
    expect(ok.headers.get("access-control-allow-credentials")).toBe("true");
    expect((await pre("https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
  });
  it("log text hides magic item names", () => {
    expect(shownName({ name: "Bag of Holding", magic: true, rarity: "uncommon", category: "magic-item" })).toBe("an unidentified uncommon magic item");
    expect(shownName({ name: "Rope", magic: false })).toBe("Rope");
  });
});
