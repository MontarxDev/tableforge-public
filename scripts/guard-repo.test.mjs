#!/usr/bin/env node
// Planted violations: third-party game art in the client, a Windows package, a replaced icon, a killed train job.
import assert from "node:assert/strict";
import { checkCopiedHelpers, checkEditionChecks, checkIconAnchors, checkShippedPaths, checkTrainJobs, ICON_ANCHORS } from "./guard-repo.mjs";

const paths = checkShippedPaths([
  "packages/client/public/icons/study-refs/attack.png",
  "store/play/larian-logo.png",
  "packaging/windows/Tableforge-setup.exe",
  "packages/mobile/android/gradlew.bat",
  "data/art/tf-icons/STYLE.md",
]);
assert.ok(paths.some((h) => h.includes("study-refs") && h.includes("[larian-shipped]")), paths.join("\n"));
assert.ok(paths.some((h) => h.includes("larian-logo") && h.includes("[larian-shipped]")), paths.join("\n"));
assert.ok(paths.some((h) => h.includes("[non-linux-packaging]") && h.includes("windows")), paths.join("\n"));
assert.ok(paths.some((h) => h.includes(".exe")), paths.join("\n"));
assert.equal(paths.filter((h) => h.includes("gradlew") || h.includes("STYLE.md")).length, 0);

const [anchor, sha] = Object.entries(ICON_ANCHORS)[0];
assert.equal(checkIconAnchors(() => null).length, Object.keys(ICON_ANCHORS).length);
assert.equal(checkIconAnchors((file) => (file === anchor ? Buffer.from("nope") : Buffer.from("x"))).some((h) => h.includes(anchor)), true);
assert.equal(checkIconAnchors(() => Buffer.from("x")).length, Object.keys(ICON_ANCHORS).length);
assert.equal(sha.length, 64);

const jobs = checkTrainJobs([
  { file: "scripts/omarchy-stop.sh", text: "systemctl --user stop tf-train-v5\n" },
  { file: "scripts/long-session-gpu-check.sh", text: "systemctl --user list-units --type=service 'tf-train*'\n# do not pkill tf-train\n" },
]);
assert.equal(jobs.length, 1);
assert.ok(jobs[0].includes("[tf-train-job]"), jobs.join("\n"));

const editions = checkEditionChecks([
  { file: "packages/client/src/Foo.tsx", text: 'const ed = props.catalogId === "dnd.srd51.ccby.v1" ? "2014" : "2024";\n' },
  { file: "packages/host/src/services/shops.ts", text: 'const editionOf = (catalogId: string) => (catalogId === "dnd.srd51.ccby.v1" ? "2014" : "2024");\n' },
  { file: "packages/shared/src/adventures.ts", text: 'export const foeSlug = (f: any, catalogId: string) => (catalogId.includes("srd51") ? f.srd51 : f.srd521);\n' },
  { file: "packages/shared/src/catalog.ts", text: 'export function editionForCatalog(catalogId?: string | null) { return catalogId?.includes("srd521") ? "2024" : "2014"; }\n' },
]);
assert.equal(editions.length, 3, editions.join("\n"));
assert.ok(editions.every((h) => h.includes("[ad-hoc-edition]") && h.includes("editionForCatalog")), editions.join("\n"));

const copies = checkCopiedHelpers([
  { file: "packages/host/src/services/audio-state.ts", text: "const sid = sessionId || latestSessionId(db, campaignId);\n" },
  { file: "packages/host/src/services/loot.ts", text: "function saveSheet(db, id, sheet) {\n  return sheet;\n}\n" },
  { file: "packages/host/src/services/sessions.ts", text: "export function latestSessionId(db, campaignId) { return null; }\n" },
  { file: "packages/host/src/services/characters.ts", text: "export function saveSheet(db, id, sheet) { return sheet; }\n" },
]);
assert.equal(copies.length, 2, copies.join("\n"));
assert.ok(copies.some((h) => h.includes("[session-copy]") && h.includes("resolveSessionId")), copies.join("\n"));
assert.ok(copies.some((h) => h.includes("[sheet-copy]") && h.includes("saveSheet")), copies.join("\n"));

console.log("guard-repo.test: OK");
