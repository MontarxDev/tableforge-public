import { describe, expect, it, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createArtLibrary } from "./art-library.js";
import { createLookaheadService } from "./lookahead.js";
import { createImageSettingsStore } from "./image-settings.js";
import { executeArtTool } from "../ai/art-tools.js";
import { executeTool } from "../ai/tools.js";

function mockImageGen() {
  // 1x1 PNG
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  return {
    model: "mock",
    generate: async () => png,
  };
}

describe("art library + tool binding (Lord Varrow / Varrow Manor)", () => {
  let root: string;
  let library: ReturnType<typeof createArtLibrary>;
  let imageSettings: ReturnType<typeof createImageSettingsStore>;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "tf-art-"));
    imageSettings = createImageSettingsStore({
      filePath: path.join(root, "img.json"),
      sessionSecret: "test-secret-at-least-32-chars-long!!",
    });
    library = createArtLibrary({
      rootDir: path.join(root, "lib"),
      getImageGen: () => mockImageGen(),
    });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("upload + search binds names/aliases", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const portrait = await library.addUpload({
      kind: "npc",
      name: "Lord Varrow",
      aliases: ["the evil lord", "Varrow"],
      tags: ["villain", "noble"],
      brief: "Gaunt pale noble in black velvet, cruel smile",
      whenToUse: "When Lord Varrow appears or speaks",
      links: { npcId: "npc-varrow-1", campaignId: "camp1" },
      buffer: png,
    });
    const manor = await library.addUpload({
      kind: "location",
      name: "Varrow Manor",
      aliases: ["the evil lord's manor"],
      tags: ["manor", "landmark"],
      brief: "Storm-lashed gothic manor on a cliff",
      whenToUse: "When the party arrives at Lord Varrow's estate",
      links: { locationId: "look-manor", campaignId: "camp1" },
      buffer: png,
    });
    const tavern = await library.addUpload({
      kind: "location",
      name: "The Crooked Lantern",
      aliases: ["tavern"],
      tags: ["tavern"],
      brief: "Cozy inn",
      whenToUse: "When entering the Crooked Lantern",
      buffer: png,
    });

    const npcHit = library.search({ kind: "npc", name: "Lord Varrow", campaignId: "camp1" });
    expect(npcHit?.entry.id).toBe(portrait.id);

    const manorHit = library.search({ kind: "location", name: "Varrow Manor", campaignId: "camp1" });
    expect(manorHit?.entry.id).toBe(manor.id);
    expect(manorHit?.entry.id).not.toBe(tavern.id);

    const aliasHit = library.search({ name: "the evil lord's manor" });
    expect(aliasHit?.entry.id).toBe(manor.id);

    // Privacy: catalogForDm with empty revealed hides everything
    const hidden = library.catalogForDm({ campaignId: "camp1", revealedIds: [], allVisible: false });
    expect(hidden.rows).toHaveLength(0);

    const shown = library.catalogForDm({
      campaignId: "camp1",
      revealedIds: [portrait.id, manor.id],
      allVisible: false,
    });
    expect(shown.text).toContain("Lord Varrow");
    expect(shown.text).toContain("Varrow Manor");
    expect(shown.text).not.toContain("Crooked Lantern");
  });

  it("search_art / select_art tools bind Varrow correctly", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const portrait = await library.addUpload({
      kind: "npc",
      name: "Lord Varrow",
      aliases: ["the evil lord"],
      whenToUse: "When Lord Varrow appears",
      buffer: png,
    });
    await library.addUpload({
      kind: "location",
      name: "Varrow Manor",
      aliases: ["the evil lord's manor"],
      whenToUse: "At the manor",
      buffer: png,
    });
    await library.addUpload({
      kind: "location",
      name: "The Crooked Lantern",
      tags: ["tavern"],
      whenToUse: "At the tavern",
      buffer: png,
    });

    const ctx: any = {
      rng: Math.random,
      characterId: null,
      userId: "u1",
      campaignId: "camp1",
      sessionId: "s1",
      artLibrary: library,
      scenes: {
        setScene: (input: any) => ({
          scene: { title: input.title, url: input.preferUrl },
          reused: true,
          pending: false,
        }),
      },
      lookahead: {
        markShown: () => null,
        readyArtFor: () => null,
      },
    };

    const searchNpc = await executeArtTool("search_art", { query: "Lord Varrow", kind: "npc" }, ctx);
    expect(searchNpc?.ok).toBe(true);
    expect((searchNpc as any).data.matches[0].id).toBe(portrait.id);

    const searchManor = await executeArtTool("search_art", { query: "Varrow Manor", kind: "location" }, ctx);
    expect(searchManor?.ok).toBe(true);
    expect((searchManor as any).data.matches[0].name).toBe("Varrow Manor");

    const selectManor = await executeArtTool("select_art", { name: "Varrow Manor", target: "scene" }, ctx);
    expect(selectManor?.ok).toBe(true);
    expect((selectManor as any).data.name).toBe("Varrow Manor");
    expect((selectManor as any).data.url).toContain("/api/art-library/");

    // set_scene via executeTool should prefer library manor, not tavern
    const set = await executeTool("set_scene", { title: "Varrow Manor", description: "the cliff manor" }, ctx);
    expect(set.ok).toBe(true);
    expect((set as any).data.art).toBe("library");
    expect((set as any).data.libraryId).toBeTruthy();
  });

  it("lookahead reuses library before calling cloud", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const manor = await library.addUpload({
      kind: "location",
      name: "Varrow Manor",
      aliases: ["the evil lord's manor"],
      brief: "Storm-lashed gothic manor on a cliff",
      whenToUse: "At the manor",
      tags: ["manor"],
      buffer: png,
    });
    const scenes: any = {
      findArtByBriefHash: () => null,
      findArtByKey: () => null,
      generateFromBrief: async () => {
        throw new Error("should not call cloud when library hits");
      },
    };
    const lookahead = createLookaheadService({
      uploadRoot: root,
      scenes,
      imageSettings,
      artLibrary: library,
    });
    const plan = lookahead.update("camp1", [
      {
        kind: "location",
        title: "Varrow Manor",
        brief: "Storm-lashed gothic manor on a cliff",
        aliases: ["the evil lord's manor"],
        tags: ["manor"],
        whenToUse: "At the manor",
      },
    ]);
    const place = plan.places.find((p) => p.title === "Varrow Manor");
    expect(place?.status).toBe("ready");
    expect(place?.libraryId).toBe(manor.id);
    expect(place?.artUrl).toBe(manor.url);
  });
});
