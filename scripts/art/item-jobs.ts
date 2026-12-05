/**
 * Adds the item illustration jobs (kind "item") to data/art/prompts.json from the shared
 * ITEM_ART list. Run: packages/host/node_modules/.bin/tsx scripts/art/item-jobs.ts
 * then: node scripts/generate-art.mjs --only items
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ITEM_ART, ITEM_ART_STYLE } from "../../packages/shared/src/item-art";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const file = path.join(root, "data/art/prompts.json");
const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
cfg.jobs = cfg.jobs.filter((j: any) => j.kind !== "item");
for (const [key, { group, cue }] of Object.entries(ITEM_ART)) {
  const glow = group === "magic" ? " Subtle magical glow appropriate to the item." : "";
  cfg.jobs.push({ id: `item:${key}`, kind: "item", group, out: `items/${key}.webp`, aspect_ratio: "1:1", prompt: `${ITEM_ART_STYLE} Subject: ${cue}.${glow}` });
}
cfg.counts.items = Object.keys(ITEM_ART).length;
cfg.counts.total = cfg.jobs.length;
fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
console.log(`item jobs: ${cfg.counts.items}`);
