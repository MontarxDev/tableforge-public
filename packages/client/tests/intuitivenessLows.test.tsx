import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LoginPage } from "../src/pages/LoginPage";

describe("register and characters copy (UX #19)", () => {
  it("says any email stays on this computer when registering", () => {
    const html = renderToStaticMarkup(<LoginPage onAuthed={() => {}} />);
    expect(html).toMatch(/Any email works; it never leaves this computer/);
  });
  it("renames the header button to My characters (offline)", () => {
    const src = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/My characters \(offline\)/);
    expect(src).toMatch(/data-testid="nav-characters"/);
  });
});

describe("join character code and install prompt (UX #20, #21)", () => {
  const join = readFileSync(new URL("../src/pages/JoinPage.tsx", import.meta.url), "utf8");
  const inst = readFileSync(new URL("../src/components/pwa/InstallPrompt.tsx", import.meta.url), "utf8");
  it("hides tfc1_ jargon behind I already made a character", () => {
    expect(join).toMatch(/I already made a character/);
    expect(join).toMatch(/pending-character-chip/);
    expect(join).not.toMatch(/defaultValue=\{localStorage.getItem\(PENDING_IMPORT\)/);
  });
  it("does not show the install chip until a hero exists", () => {
    expect(inst).toMatch(/hasMadeAHero/);
    expect(inst).toMatch(/heroReady/);
  });
  it("marks a hero made when a pregen, import, or Quick start succeeds", () => {
    const imp = readFileSync(new URL("../src/components/utility/CharacterImport.tsx", import.meta.url), "utf8");
    const table = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
    expect(imp).toMatch(/markHeroMade\(\)/);
    expect(imp).toMatch(/characters\/pregen[\s\S]*markHeroMade\(\)/);
    expect(table).toMatch(/async function quickStartHero\([\s\S]*markHeroMade\(\)/);
  });
  it("stays off the table so it cannot cover Send on a phone", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/<InstallPrompt hidden=\{screen === "table"\} \/>/);
    expect(inst).toMatch(/props\.hidden/);
  });
});

describe("companion setup copy (UX #22)", () => {
  it("does not show a shell command, and points at the setup guide", () => {
    const src = readFileSync(new URL("../src/components/companion/CompanionPanel.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/fetch-models\.sh/);
    expect(src).toMatch(/docs\/dm-companion\.md/);
    expect(src).toMatch(/isn(?:'|&apos;)t set up on this PC yet/);
  });
});

describe("glossary chips do not steal action names (tutorial fight)", () => {
  it("labels RuleTerm as Rules help so Attack on the sheet stays the weapon button", () => {
    const help = readFileSync(new URL("../src/components/rules/RuleHelp.tsx", import.meta.url), "utf8");
    const sheet = readFileSync(new URL("../src/components/phone/PlayerScreen.tsx", import.meta.url), "utf8");
    expect(help).toMatch(/aria-label=\{\`Rules help: \$\{props\.termKey\}\`\}/);
    expect(sheet).toMatch(/aria-label=\{\`\$\{a\.name\} attack \$\{fmtMod\(a\.attackBonus\)\}\`\}/);
    expect(sheet).toMatch(/data-coach=\{i === 0 \? "attacks" : undefined\}/);
  });
});
