import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPanel, type ChatItem } from "../src/components/ChatPanel";
import { LLM_OFFLINE_MESSAGE, looksLikeOfflineLlm } from "../src/llm-health";

describe("offline AI DM errors", () => {
  it("maps raw network errors to the AI-offline copy", () => {
    expect(looksLikeOfflineLlm(new Error("fetch failed"))).toBe(true);
    expect(looksLikeOfflineLlm(new Error("Failed to fetch"))).toBe(true);
    expect(looksLikeOfflineLlm(new Error("HTTP 500"))).toBe(false);
    expect(LLM_OFFLINE_MESSAGE).toMatch(/AI DM is offline/);
    expect(LLM_OFFLINE_MESSAGE).toMatch(/Retry/);
  });
  it("marks an undelivered player line with Not delivered · Retry", () => {
    const items: ChatItem[] = [{ role: "player", text: "I search the shrine", mine: true, undelivered: true }];
    const html = renderToStaticMarkup(<ChatPanel items={items} onSend={async () => {}} />);
    expect(html).toContain("I search the shrine");
    expect(html).toContain("Not delivered · Retry");
    expect(html).toContain("data-testid=\"chat-undelivered\"");
  });
  it("does not show Retry on a delivered line", () => {
    const items: ChatItem[] = [{ role: "player", text: "I search the shrine", mine: true }];
    const html = renderToStaticMarkup(<ChatPanel items={items} onSend={async () => {}} />);
    expect(html).not.toContain("Not delivered");
  });
});

describe("phone combat turn pill (TF-003)", () => {
  it("clears bottom when the turn pill is docked so it does not stretch over the map", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/components/phone/phone.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.ps-body\.tab-map \.bm-turn\.with-dock[^{]*\{[^}]*bottom:\s*auto/);
  });
});
