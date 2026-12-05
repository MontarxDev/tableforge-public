import { describe, it, expect } from "vitest";
import {
  characterPortraitPrompt,
  createPollinationsClient,
  pollinationsSize,
} from "../src/services/image-gen.js";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("Pollinations (free, no key)", () => {
  it("sizes a bust and a wide scene modestly", () => {
    expect(pollinationsSize({ aspectRatio: "3:4", resolution: "1k" })).toEqual({ width: 768, height: 1024 });
    expect(pollinationsSize({ aspectRatio: "16:9" }).width).toBe(1024);
  });

  it("builds a portrait prompt from the sheet", () => {
    const p = characterPortraitPrompt({ name: "Lira", speciesSlug: "elf", classSlug: "wizard" });
    expect(p).toMatch(/Lira/);
    expect(p).toMatch(/elf/);
    expect(p).toMatch(/wizard/);
  });

  it("GETs the public Pollinations URL with no Authorization header", async () => {
    let seen = "";
    let auth: string | null = "unset";
    const client = createPollinationsClient({
      baseUrl: "https://image.pollinations.ai/prompt",
      fetchImpl: (async (url: any, init?: any) => {
        seen = String(url);
        auth = init?.headers?.authorization ?? init?.headers?.Authorization ?? null;
        return new Response(PNG_1X1, { headers: { "content-type": "image/png" } });
      }) as typeof fetch,
    });
    const buf = await client.generate("an elf wizard", { aspectRatio: "3:4", resolution: "1k" });
    expect(buf.equals(PNG_1X1)).toBe(true);
    expect(seen).toMatch(/^https:\/\/image\.pollinations\.ai\/prompt\//);
    expect(seen).toContain("nologo=true");
    expect(seen).toContain("width=768");
    expect(auth).toBeNull();
  });

  it("surfaces a short error when the service fails, so callers can fall back to an upload", async () => {
    const client = createPollinationsClient({
      fetchImpl: (async () => new Response("nope", { status: 503, headers: { "content-type": "text/plain" } })) as typeof fetch,
    });
    await expect(client.generate("a goblin")).rejects.toThrow(/Pollinations unavailable/);
  });
});
