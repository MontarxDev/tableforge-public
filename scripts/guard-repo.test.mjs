#!/usr/bin/env node
// Planted violations: third-party game art in the client, a Windows package, a replaced icon, a killed train job.
import assert from "node:assert/strict";
import { checkIconAnchors, checkShippedPaths, checkTrainJobs, ICON_ANCHORS } from "./guard-repo.mjs";

const paths = checkShippedPaths([
  "packages/client/public/icons/study-refs/attack.png",
  "store/play/studio-logo.png",
  "packaging/windows/Tableforge-setup.exe",
  "packages/mobile/android/gradlew.bat",
  "data/art/tf-icons/README.md",
]);
assert.ok(paths.some((h) => h.includes("study-refs") && h.includes("[study-art-shipped]")), paths.join("\n"));
assert.ok(paths.some((h) => h.includes("studio-logo") && h.includes("[study-art-shipped]")), paths.join("\n"));
assert.ok(paths.some((h) => h.includes("[non-linux-packaging]") && h.includes("windows")), paths.join("\n"));
assert.ok(paths.some((h) => h.includes(".exe")), paths.join("\n"));
assert.equal(paths.filter((h) => h.includes("gradlew") || h.includes("README.md")).length, 0);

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

console.log("guard-repo.test: OK");
