import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { CampaignCreatePage } from "../src/pages/CampaignCreatePage";
import { ThemeProvider } from "../src/components/ThemeProvider";
import { COPILOT_PENDING_HINT } from "../src/copilot-copy";

describe("new campaign form (UX #14)", () => {
  it("asks who runs the game first and hides the edition under Advanced", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <CampaignCreatePage onCreated={() => {}} />
      </ThemeProvider>,
    );
    const modeAt = html.indexOf("Who runs the game?");
    const nameAt = html.indexOf("Campaign name");
    const editionAt = html.indexOf("Rules edition");
    const advancedAt = html.indexOf("Advanced");
    expect(modeAt).toBeGreaterThan(0);
    expect(modeAt).toBeLessThan(nameAt);
    expect(advancedAt).toBeGreaterThan(nameAt);
    expect(editionAt).toBeGreaterThan(advancedAt);
    expect(html).not.toMatch(/lock the catalog/i);
  });
});

describe("co-pilot player hint (UX #6)", () => {
  it("uses the deciding line on the table when a draft is proposed", () => {
    expect(COPILOT_PENDING_HINT).toBe("The DM is deciding…");
    const src = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/proposed[\s\S]{0,200}COPILOT_PENDING_HINT/);
    expect(src).toMatch(/copilot_pending/);
  });
});

describe("companion and reconnect (UX #13, #18)", () => {
  it("only mounts companion in human_copilot mode", () => {
    const src = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/dmMode === "human_copilot"[\s\S]{0,80}CompanionPanel/);
    expect(src).toMatch(/dmMode === "human_copilot"[\s\S]{0,80}CompanionPlayerBar/);
  });
  it("shows a reconnect banner after 3s, not only inside the menu", () => {
    const src = readFileSync(new URL("../src/components/phone/PlayerScreen.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/setTimeout\(\(\) => setShowReconnect\(true\), 3000\)/);
    expect(src).toMatch(/data-testid="reconnect-banner"/);
  });
});
