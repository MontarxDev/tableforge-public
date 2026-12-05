import { describe, it, expect } from "vitest";
import { applyTheme } from "../src/theme/applyTheme";

describe("applyTheme", () => {
  it("sets CSS variables on root", () => {
    const calls: Array<[string, string]> = [];
    const root = {
      style: { setProperty: (k: string, v: string) => calls.push([k, v]) },
    } as unknown as HTMLElement;
    applyTheme(root, { "--tf-bg": "#1a1410" });
    expect(calls).toContainEqual(["--tf-bg", "#1a1410"]);
  });
});
