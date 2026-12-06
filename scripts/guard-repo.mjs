#!/usr/bin/env node
// Static checks for rules that used to live only as prose.
//  1. a third-party studio study art (study-refs and anything named larian) is not shipped.
//  2. The Attack, Dash, Shove, and Help icons stay the approved originals.
//  3. packaging/ has no macOS or Windows targets.
//  4. Scripts do not stop Omarchy tf-train* units.
//  5. Edition detection from catalogId uses editionForCatalog() from @tableforge/shared.
//  6. Session lookup and sheet saves go through the shared helpers.
// Run: node scripts/guard-repo.mjs
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** sha256 of the shipped originals. Replacing one is a deliberate edit of this table. */
export const ICON_ANCHORS = {
  "packages/client/public/icons/generated/128/actions/attack.png": "5a3f4818e3aacaf740da669c99756ecf047ec9cfcec95b9c9d1504819ac291ff",
  "packages/client/public/icons/generated/128/actions/dash.png": "7577d003d46f9e8f3c6f625b9a31143b8e528bd95d273fc6f1aa7d58724e75b8",
  "packages/client/public/icons/generated/128/actions/shove.png": "6c202cefccbac05e7837825fd8c28eee8547ccedd94fa7d7be7e73c2efc78dcb",
  "packages/client/public/icons/generated/128/actions/help.png": "a46186c1de8d40041fc6203a68a78ad6c72e48f9e49091b213563f178979b6b4",
  "packages/client/public/icons/generated/64/actions/attack.png": "c13cc26638abb440428e43cb8838895baeaf7037eca6d449576d80818aa6e9c2",
  "packages/client/public/icons/generated/64/actions/dash.png": "df4ab17f7e6524a46519ab106fc5cbbdfb1fbbce8fb19c64969d455a4238f04a",
  "packages/client/public/icons/generated/64/actions/shove.png": "2780c9382e065198d2faf6b40c9109befa05cbe6c6a85a3e7db187b4cfcd39f0",
  "packages/client/public/icons/generated/64/actions/help.png": "a4c309a92e6fc166b9072bc234382af0e16985020458e5488006957d110782e2",
};

/** @param {string[]} files tracked paths */
export function checkShippedPaths(files) {
  const hits = [];
  for (const file of files) {
    const shipped = file.startsWith("packages/") || file.startsWith("packaging/") || file.startsWith("store/");
    if (shipped && /study-refs|larian/i.test(file)) hits.push(`${file} [larian-shipped]`);
    if (file.startsWith("packaging/") && (/(^|\/)(macos|windows|darwin|win32)(\/|$)/i.test(file) || /\.(dmg|msi|exe)$/i.test(file))) {
      hits.push(`${file} [non-linux-packaging]`);
    }
  }
  return hits;
}

/** @param {(file: string) => Buffer | null} read null when the file is missing */
export function checkIconAnchors(read) {
  const hits = [];
  for (const [file, sha] of Object.entries(ICON_ANCHORS)) {
    const bytes = read(file);
    if (!bytes) {
      hits.push(`${file} [icon-anchor] missing`);
      continue;
    }
    const got = createHash("sha256").update(bytes).digest("hex");
    if (got !== sha) hits.push(`${file} [icon-anchor] sha256 changed`);
  }
  return hits;
}

/** @param {{ file: string, text: string }[]} files */
export function checkTrainJobs(files) {
  const hits = [];
  for (const { file, text } of files) {
    text.split("\n").forEach((line, i) => {
      if (/^\s*#/.test(line) || !/tf-train/.test(line)) return;
      if (/\b(pkill|killall)\b/.test(line) || /systemctl\b[^\n]*\b(stop|kill)\b/.test(line)) {
        hits.push(`${file}:${i + 1} [tf-train-job] ${line.trim().slice(0, 140)}`);
      }
    });
  }
  return hits;
}

const AD_HOC_EDITION_RE = [
  /catalogId\??\.(?:includes|startsWith)\(\s*["']srd5(?:1|21)/,
  /catalogId\s*[!=]==?\s*["']dnd\.srd5(?:1|21)\.ccby\.v1["']/,
  /String\([^)]*catalogId[^)]*\)\.includes\(\s*["']srd5(?:1|21)/,
  /\b(?:function|const)\s+(?:editionFor|editionOf)\s*[=(]/,
  /editionOf\([^)]*catalogId[^)]*\)\??\.edition\s*[!=]==?\s*["'](?:2014|2024)["']/,
];

/** @param {{ file: string, text: string }[]} files */
export function checkEditionChecks(files) {
  const hits = [];
  for (const { file, text } of files) {
    if (file === "packages/shared/src/catalog.ts" || file === "packages/host/src/catalog/edition-check.ts") continue;
    text.split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (AD_HOC_EDITION_RE.some((re) => re.test(line))) {
        hits.push(`${file}:${i + 1} [ad-hoc-edition] use editionForCatalog() from @tableforge/shared: ${line.trim().slice(0, 120)}`);
      }
    });
  }
  return hits;
}

const SESSION_COPY = [
  /\bfunction\s+(latestSessionId|sessionFor|sessionIdOf)\b/,
  /\|\|\s*latestSessionId\s*\(/,
];

/** @param {{ file: string, text: string }[]} files */
export function checkCopiedHelpers(files) {
  const hits = [];
  for (const { file, text } of files) {
    text.split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (file !== "packages/host/src/services/sessions.ts" && SESSION_COPY.some((re) => re.test(line))) {
        hits.push(`${file}:${i + 1} [session-copy] use resolveSessionId() from services/sessions.ts: ${line.trim().slice(0, 120)}`);
      }
      if (file !== "packages/host/src/services/characters.ts" && /\bfunction\s+saveSheet\b/.test(line)) {
        hits.push(`${file}:${i + 1} [sheet-copy] use saveSheet() from services/characters.ts: ${line.trim().slice(0, 120)}`);
      }
    });
  }
  return hits;
}

function tracked(args) {
  return execFileSync("git", ["ls-files", ...args], { encoding: "utf8" }).split("\n").filter(Boolean);
}

function main() {
  const srcFiles = tracked(["--", "packages/shared/src", "packages/host/src", "packages/client/src"])
    .filter((file) => existsSync(file) && /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => ({ file, text: readFileSync(file, "utf8") }));
  const hostSrc = tracked(["--", "packages/host/src"]).filter((file) => existsSync(file) && file.endsWith(".ts")).map((file) => ({ file, text: readFileSync(file, "utf8") }));
  const hits = [
    ...checkShippedPaths(tracked(["--", "packages", "packaging", "store"])),
    ...checkIconAnchors((file) => (existsSync(file) ? readFileSync(file) : null)),
    ...checkTrainJobs(tracked(["--", "scripts", "packaging"]).filter((file) => file !== "scripts/guard-repo.test.mjs" && existsSync(file) && /\.(sh|mjs|js|py)$/.test(file)).map((file) => ({ file, text: readFileSync(file, "utf8") }))),
    ...checkEditionChecks(srcFiles),
    ...checkCopiedHelpers(hostSrc),
  ];
  if (hits.length) {
    console.error(`guard-repo: ${hits.length} violation(s):\n` + hits.join("\n"));
    process.exit(1);
  }
  console.log("guard-repo: OK");
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
