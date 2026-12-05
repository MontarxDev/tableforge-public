import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const journal = readFileSync(new URL("../src/components/journal/journal.css", import.meta.url), "utf8");
const login = readFileSync(new URL("../src/pages/LoginPage.tsx", import.meta.url), "utf8");
const create = readFileSync(new URL("../src/pages/CampaignCreatePage.tsx", import.meta.url), "utf8");
const table = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");

describe("Gilded Tome lobby, journal and war table", () => {
  it("uses an original Cinzel Tableforge wordmark and framed campaign tomes", () => {
    expect(login).toMatch(/tf-wordmark/);
    expect(create).toMatch(/tf-wordmark/);
    expect(styles).toMatch(/\.tf-wordmark/);
    expect(styles).toMatch(/--tf-font-display/);
    expect(styles).toMatch(/continue-card/);
  });

  it("styles the journal as a leather book with ribbon tabs and parchment pages", () => {
    expect(journal).toMatch(/--tf-surface-leather/);
    expect(journal).toMatch(/--tf-surface-parchment/);
    expect(journal).toMatch(/jr-kind\.on/);
    expect(journal).toMatch(/rotate\(45deg\)/);
  });

  it("skins the DM tools as a leather war-table drawer and parchment prep cards", () => {
    expect(table).toMatch(/dm-war-table/);
    expect(styles).toMatch(/dm-war-table/);
    expect(styles).toMatch(/\.dm-prep/);
  });
});
