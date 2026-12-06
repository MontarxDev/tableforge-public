#!/usr/bin/env node
// Regression: a planted Google Fonts import and any other non-allowlisted https host fail the guard.
import assert from "node:assert/strict";
import { checkOffline, httpsAllowed } from "./guard-offline.mjs";

const css = `@import url("https://fonts.googleapis.com/css2?family=Roboto&display=swap");\n`;
const cloud = `const base = "https://evil.example.com/v1";\n`;
const build = `NODE_URL="https://nodejs.org/dist/v22/node.tar.gz"\n`;
const shippedBuildHost = `const u = "https://nodejs.org/dist/v22/node.tar.gz";\n`;

const fontHits = checkOffline([{ file: "packages/client/src/styles.css", text: css }]);
assert.ok(fontHits.some((h) => h.includes("[https-host]") && h.includes("fonts.googleapis.com")), fontHits.join("\n"));

const cloudHits = checkOffline([{ file: "packages/host/src/ai/ollama.ts", text: cloud }]);
assert.ok(cloudHits.some((h) => h.includes("evil.example.com")), cloudHits.join("\n"));

const imageHits = checkOffline([{ file: "packages/host/src/services/image-gen.ts", text: `const API = "https://api.x.ai/v1/images/generations";\n` }]);
assert.ok(imageHits.some((h) => h.includes("cloud-llm-host")), imageHits.join("\n"));
assert.ok(imageHits.some((h) => h.includes("api.x.ai")), imageHits.join("\n"));

assert.equal(checkOffline([{ file: "packaging/appimage/build.sh", text: build }]).length, 0);
assert.ok(checkOffline([{ file: "packages/host/src/index.ts", text: shippedBuildHost }]).some((h) => h.includes("nodejs.org")));
assert.equal(httpsAllowed("packaging/appimage/build.sh", "github.com"), true);
assert.equal(checkOffline([{ file: "packages/client/src/pages/ConnectPage.tsx", text: `placeholder="https://192.168.1.20:8443/j/CODE"\n` }]).length, 0);
assert.equal(httpsAllowed("packages/client/src/styles.css", "github.com"), false);

const fast = checkOffline([{ file: "scripts/omarchy-setup.sh", text: `echo "ollama pull qwen3:8b"\n` }]);
assert.ok(fast.some((h) => h.includes("fast-dm-model")), fast.join("\n"));
assert.equal(checkOffline([{ file: "scripts/llm-eval/run.mjs", text: `const model = "qwen3:8b";\n` }]).length, 0);

assert.equal(
  checkOffline([{ file: "packages/shared/src/offline-sheet.ts", text: `const n = "https://creativecommons.org/licenses/by/4.0/";\n` }]).length,
  0,
);
assert.ok(checkOffline([{ file: "packages/client/src/App.tsx", text: `const n = "https://creativecommons.org/licenses/by/4.0/";\n` }]).some((h) => h.includes("creativecommons.org")));

assert.equal(
  checkOffline([{ file: "packages/host/src/services/image-gen.ts", text: `export const POLLINATIONS_URL = "https://image.pollinations.ai/prompt";\n` }]).length,
  0,
);
assert.ok(
  checkOffline([{ file: "packages/client/src/App.tsx", text: `const u = "https://image.pollinations.ai/prompt";\n` }]).some((h) =>
    h.includes("image.pollinations.ai"),
  ),
);

console.log("guard-offline.test: OK");
