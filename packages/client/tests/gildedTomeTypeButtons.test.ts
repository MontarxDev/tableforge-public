import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(here, "../src");

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (p.endsWith(".css")) acc.push(p);
  }
  return acc;
}

describe("Gilded Tome type scale, buttons, and panels", () => {
  const styles = readFileSync(join(srcRoot, "styles.css"), "utf8");
  const surfaces = readFileSync(join(srcRoot, "theme/surfaces.css"), "utf8");
  const main = readFileSync(join(srcRoot, "main.tsx"), "utf8");

  it("imports surfaces after tokens and does not style raw button as a CTA", () => {
    expect(main).toMatch(/import "\.\/theme\/tokens\.css";\s*import "\.\/theme\/surfaces\.css";/);
    expect(styles).not.toMatch(/button \{[^}]*linear-gradient/);
    expect(surfaces).toMatch(/\.btn-primary/);
    expect(surfaces).toMatch(/min-height:\s*44px/);
    expect(surfaces).toMatch(/\.panel--leather|\.panel-leather/);
    expect(surfaces).toMatch(/\.frame-thin/);
  });

  it("uses the type scale for headings", () => {
    expect(styles).toMatch(/h1 \{ font-size: var\(--tf-fs-2xl\)/);
    expect(styles).toMatch(/h2 \{ font-size: var\(--tf-fs-xl\)/);
    expect(styles).toMatch(/h3 \{ font-size: var\(--tf-fs-lg\)/);
  });

  it("has no transition: all and no outline: none", () => {
    const css = walk(srcRoot);
    const hitsAll: string[] = [];
    const hitsOutline: string[] = [];
    for (const file of css) {
      const text = readFileSync(file, "utf8");
      if (/transition:\s*all/.test(text)) hitsAll.push(file);
      if (/outline:\s*none/.test(text)) hitsOutline.push(file);
    }
    expect(hitsAll, hitsAll.join("\n")).toEqual([]);
    expect(hitsOutline, hitsOutline.join("\n")).toEqual([]);
  });
});
