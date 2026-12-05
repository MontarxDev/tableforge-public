import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { RulebooksPage, countLine } from "../src/pages/RulebooksPage";

describe("Rulebooks page", () => {
  it("explains what it does, where books go, and which formats work", () => {
    const html = renderToStaticMarkup(<RulebooksPage onBack={() => {}} />);
    expect(html).toContain("<h1");
    expect(html).toMatch(/Everything stays on this computer/);
    expect(html).toMatch(/PDF<\/strong>, <strong>Markdown<\/strong>/);
    expect(html).toMatch(/photos or scans/);
    expect(html).toMatch(/data-testid="rb-upload"/);
    expect(html).toMatch(/aria-label="Choose book files to add"/);
    expect(html).toMatch(/Check folder now/);
    expect(html).toMatch(/Only add books you own/);
  });

  it("summarizes counts in plain words", () => {
    expect(countLine({ species: 1, spell: 3, item: 2, rule_chunk: 17 })).toBe("1 species · 3 spells · 2 magic items · 17 rules sections");
    expect(countLine({ subclass: 1, monster: 1 })).toBe("1 subclass · 1 creature");
    expect(countLine({})).toBe("Nothing found yet");
  });

  it("is reachable from the campaign screen on the host computer only", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/api\("\/api\/rulebooks"\)\.then\(\(\) => live && setCanRulebooks\(true\)\)/);
    expect(app).toMatch(/data-testid="nav-rulebooks"/);
    const create = readFileSync(new URL("../src/pages/CampaignCreatePage.tsx", import.meta.url), "utf8");
    expect(create).toMatch(/data-testid="create-rulebooks-link"/);
  });

  it("the builder shows the book an option came from and marks incomplete classes instead of hiding them", () => {
    const src = readFileSync(new URL("../src/components/CharacterBuilder.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/setClasses\(c\.entities\)/);
    expect(src).not.toMatch(/setClasses\(c\.entities\.filter\(\(x\) => !x\.data\?\.partial\)\)/);
    expect(src).toMatch(/c\.data\?\.partial \? " \(incomplete\)" : ""/);
    expect(src).toMatch(/data-testid="cb-partial-class"/);
    expect(src).toMatch(/data-testid="cb-dm-override"/);
    expect(src).toMatch(/\{s\.name\}\{bookTag\(s\)\}/);
  });
});
