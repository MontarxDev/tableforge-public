#!/usr/bin/env node
// usage: appimage-check-deps.mjs <app-lib-dir>
// Every package the host or shared source imports statically must be installed in the AppImage's
// node_modules, or the packaged host dies at start with ERR_MODULE_NOT_FOUND (jsonrepair, 2026-11-14).
// Dynamic import("x") is treated as optional (e.g. @lancedb/lancedb behind TF_EMBED).
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";

const lib = process.argv[2];
if (!lib) { console.error("usage: appimage-check-deps.mjs <lib-dir>"); process.exit(2); }
const roots = ["packages/host/src", "packages/shared/src"].map((r) => path.join(lib, r));
const builtins = new Set(builtinModules);
const need = new Map();
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== "tests" && e.name !== "node_modules") walk(p); continue; }
    if (!/\.(ts|mts|js|mjs)$/.test(e.name) || /\.test\./.test(e.name)) continue;
    const src = fs.readFileSync(p, "utf8");
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm)) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) continue;
      const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (builtins.has(pkg)) continue;
      if (!need.has(pkg)) need.set(pkg, path.relative(lib, p));
    }
  }
};
for (const r of roots) if (fs.existsSync(r)) walk(r);
const missing = [...need].filter(([pkg]) => !fs.existsSync(path.join(lib, "node_modules", pkg, "package.json")));
if (missing.length) {
  for (const [pkg, from] of missing) console.error(`missing in AppImage node_modules: ${pkg} (imported by ${from})`);
  process.exit(1);
}
console.log(`appimage deps OK (${need.size} packages: ${[...need.keys()].sort().join(", ")})`);
