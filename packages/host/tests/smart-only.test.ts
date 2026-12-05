import { describe, it, expect } from "vitest";
import { normalizeTableSettings } from "@tableforge/shared";
import { withPreset, presetModels } from "../src/ai/presets";

describe("Smart-only table DM (Phase 1.5)", () => {
  it("normalizeTableSettings always returns smart, even if fast was saved", () => {
    expect(normalizeTableSettings({ aiPreset: "fast" }).aiPreset).toBe("smart");
    expect(normalizeTableSettings({}).aiPreset).toBe("smart");
  });

  it("withPreset routes the DM to the Smart model; presets expose no Fast model", async () => {
    const models: string[] = [];
    const client = {
      chatCompletion: async (opts: any) => {
        models.push(opts.model);
        return { choices: [{ message: { content: "ok" } }] };
      },
    } as any;
    await withPreset(client, "smart").chatCompletion({ messages: [] });
    await withPreset(client, undefined).chatCompletion({ messages: [] });
    const m = presetModels();
    expect(models).toEqual([m.smart, m.smart]);
    expect(Object.keys(m)).not.toContain("fast");
    // @ts-expect-error "fast" is not an AiPreset: the Smart-only rule is enforced by the type.
    withPreset(client, "fast");
  });
});

describe("Smart fallback chain (tableforge-dm -> stock gemma4:12b -> fallback)", () => {
  it("tries the Smart fallback before the plain fallback when the Smart model fails", async () => {
    const tried: string[] = [];
    const m = presetModels();
    const client = {
      chatCompletion: async (opts: any) => {
        tried.push(opts.model);
        if (opts.model === m.smart && m.smartFallback && m.smartFallback !== m.smart) throw new Error("model not found");
        return { choices: [{ message: { content: "ok" } }] };
      },
    } as any;
    await withPreset(client, "smart").chatCompletion({ messages: [] });
    if (m.smartFallback && m.smartFallback !== m.smart) expect(tried).toEqual([m.smart, m.smartFallback]);
    else expect(tried).toEqual([m.smart]);
  });

  it("streams restart once per fallback hop", async () => {
    const m = presetModels();
    let restarts = 0;
    const tried: string[] = [];
    const client = {
      chatCompletion: async () => ({ choices: [{ message: { content: "ok" } }] }),
      chatCompletionStream: async (opts: any) => {
        tried.push(opts.model);
        if (opts.model !== m.fallback) throw new Error("down");
        return { content: "ok" };
      },
    } as any;
    await withPreset(client, "smart").chatCompletionStream!({ messages: [] } as any, { onRestart: () => restarts++ } as any);
    expect(tried[tried.length - 1]).toBe(m.fallback);
    expect(restarts).toBe(tried.length - 1);
  });
});
