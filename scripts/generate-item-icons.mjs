#!/usr/bin/env node
/**
 * Procedural item icons (no AI, no network): game-icons.net silhouettes (CC BY 3.0, vendored in
 * data/art/icon-sources/) embossed as metal / glass / gem emblems on the same warm parchment as the
 * painted item art. Fills every ITEM_ART key that has no painted picture yet (or --force <keys>).
 *
 *   node scripts/generate-item-icons.mjs            # only missing keys
 *   node scripts/generate-item-icons.mjs --force gem-10 cat-weapon
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC = path.join(ROOT, "data/art/icon-sources");
const OUT = path.join(ROOT, "data/art/items");

// Palettes: [highlight, mid, shadow] for the emblem fill; glow = magical aura colour (or null).
const P = {
  steel: ["#f4f6f8", "#a9b0ba", "#4a515c"],
  darksteel: ["#c9ccd4", "#5d6370", "#22262e"],
  silver: ["#ffffff", "#c8ccd4", "#6c7280"],
  mithral: ["#ffffff", "#d9ecf5", "#7f9cb0"],
  gold: ["#fff3c4", "#e0b552", "#8a5a12"],
  bronze: ["#ffe2b8", "#c08a4c", "#6a3f17"],
  copper: ["#ffd2b0", "#c8754a", "#6e3418"],
  electrum: ["#fffbe0", "#d8cf8e", "#857a3c"],
  platinum: ["#ffffff", "#e3e6ea", "#8e96a3"],
  leather: ["#e8c79a", "#9a6a3c", "#4b2e15"],
  wood: ["#e5c08a", "#9b6b37", "#4d3016"],
  crimson: ["#ffb3a8", "#c8322a", "#5c0d0b"],
  azure: ["#d8f0ff", "#4a9be0", "#123e75"],
  teal: ["#d4fff4", "#2fb59a", "#0b4f45"],
  violet: ["#efdcff", "#9b5fe0", "#3d1670"],
  emerald: ["#d8ffe0", "#2fae55", "#0c4a1f"],
  ivory: ["#fffdf4", "#e6dcc2", "#9a8b66"],
  obsidian: ["#9aa0b4", "#3a3d4c", "#101118"],
};
const G = { arcane: "#a77dff", fire: "#ff8a2a", frost: "#8fdcff", holy: "#ffe27a", venom: "#7dff6a", storm: "#9fd0ff", life: "#ff6b6b", nature: "#9be37a", shadow: "#7a5cff", gleam: "#fff6c8" };

/** key → [icon file (author/name), palette, glow?] */
const ICONS = {
  "ring-of-spell-storing": ["skoll/big-diamond-ring", "silver", "arcane"],
  "wand-of-magic-missiles": ["lorc/crystal-wand", "violet", "arcane"],
  "wand-of-fireballs": ["lorc/fairy-wand", "crimson", "fire"],
  "wand-of-web": ["willdabeast/orb-wand", "ivory", "gleam"],
  "weapon-plus-1-2-3": ["lorc/crossed-swords", "steel", "storm"],
  "armor-plus-1-2-3": ["lorc/breastplate", "steel", "storm"],
  "shield-plus-1-2-3": ["lorc/magic-shield", "steel", "storm"],
  "ammunition-plus-1-2-3": ["delapouite/quiver", "leather", "storm"],
  "flame-tongue": ["lorc/broadsword", "steel", "fire"],
  "frost-brand": ["lorc/pointy-sword", "mithral", "frost"],
  "sun-blade": ["lorc/zeus-sword", "gold", "holy"],
  "vorpal-sword": ["lorc/relic-blade", "darksteel", "arcane"],
  "holy-avenger": ["lorc/winged-sword", "silver", "holy"],
  "dagger-of-venom": ["lorc/sacrificial-dagger", "darksteel", "venom"],
  "mace-of-disruption": ["delapouite/flanged-mace", "gold", "holy"],
  "javelin-of-lightning": ["lorc/thrown-spear", "steel", "storm"],
  oathbow: ["delapouite/bow-arrow", "wood", "nature"],
  "gauntlets-of-ogre-power": ["delapouite/gauntlet", "bronze", "fire"],
  "belt-of-giant-strength": ["lucasms/belt", "leather", "holy"],
  "amulet-of-health": ["lorc/gem-pendant", "gold", "life"],
  "headband-of-intellect": ["delapouite/headband-knot", "azure", "arcane"],
  "bracers-of-defense": ["skoll/bracers", "silver", "storm"],
  "bracers-of-archery": ["delapouite/bracer", "leather", "nature"],
  "immovable-rod": ["delapouite/winged-scepter", "darksteel", "arcane"],
  "decanter-of-endless-water": ["delapouite/jug", "azure", "frost"],
  "sending-stones": ["lorc/rune-stone", "obsidian", "storm"],
  "pearl-of-power": ["delapouite/oyster-pearl", "ivory", "arcane"],
  "staff-of-healing": ["delapouite/crescent-staff", "wood", "life"],
  "staff-of-power": ["lorc/wizard-staff", "violet", "arcane"],
  "robe-of-the-archmagi": ["lorc/robe", "violet", "arcane"],
  "necklace-of-fireballs": ["lorc/gem-necklace", "gold", "fire"],
  "mithral-armor": ["willdabeast/chain-mail", "mithral", "gleam"],
  "adamantine-armor": ["lorc/layered-armor", "obsidian", "shadow"],
  "elven-chain": ["lorc/armor-vest", "mithral", "nature"],
  "dragon-scale-mail": ["lorc/scale-mail", "crimson", "fire"],
  "portable-hole": ["delapouite/hole", "obsidian", "shadow"],
  "carpet-of-flying": ["delapouite/red-carpet", "crimson", "arcane"],
  "broom-of-flying": ["delapouite/magic-broom", "wood", "arcane"],
  "crystal-ball": ["lorc/crystal-ball", "azure", "arcane"],
  "handy-haversack": ["delapouite/light-backpack", "leather", "arcane"],
  "goggles-of-night": ["delapouite/steampunk-goggles", "bronze", "nature"],
  "eyes-of-the-eagle": ["delapouite/eagle-head", "gold", "holy"],
  "stone-of-good-luck-(luckstone)": ["lorc/stone-sphere", "teal", "holy"],
  "ioun-stone": ["lorc/crystal-shine", "violet", "arcane"],
  "figurine-of-wondrous-power": ["lorc/lion", "obsidian", "arcane"],
  "rope-of-climbing": ["delapouite/rope-coil", "leather", "nature"],
  "lantern-of-revealing": ["delapouite/old-lantern", "bronze", "arcane"],
  "periapt-of-wound-closure": ["delapouite/heart-necklace", "crimson", "life"],
  "helm-of-telepathy": ["lorc/crested-helmet", "silver", "arcane"],
  "bag-of-tricks": ["lorc/swap-bag", "leather", "nature"],
  "gem-of-brightness": ["lorc/cut-diamond", "ivory", "gleam"],
  "coins-copper": ["delapouite/two-coins", "copper"],
  "coins-silver": ["delapouite/two-coins", "silver"],
  "coins-electrum": ["delapouite/two-coins", "electrum"],
  "coins-platinum": ["delapouite/two-coins", "platinum"],
  "coin-hoard": ["delapouite/coins-pile", "gold", "gleam"],
  "gem-10": ["lorc/gems", "azure"],
  "gem-50": ["lorc/crystal-cluster", "teal"],
  "gem-100": ["lorc/crystal-growth", "violet"],
  "gem-500": ["skoll/diamonds", "azure", "gleam"],
  "gem-1000": ["lorc/emerald", "emerald", "gleam"],
  "gem-5000": ["lorc/cut-diamond", "ivory", "gleam"],
  "art-25": ["delapouite/porcelain-vase", "ivory"],
  "art-250": ["delapouite/column-vase", "gold"],
  "art-750": ["lorc/jeweled-chalice", "gold", "gleam"],
  "art-2500": ["delapouite/jewel-crown", "gold", "gleam"],
  "art-7500": ["lorc/queen-crown", "platinum", "holy"],
  "cat-weapon": ["lorc/crossed-swords", "steel"],
  "cat-armor": ["lorc/breastplate", "steel"],
  "cat-potion": ["caro-asercion/round-potion", "crimson"],
  "cat-gear": ["delapouite/powder-bag", "leather"],
  "cat-tool": ["delapouite/toolbox", "darksteel"],
  "cat-focus": ["lorc/concentration-orb", "azure"],
  "cat-ammunition": ["delapouite/quiver", "leather"],
  "cat-pack": ["delapouite/backpack", "leather"],
  "cat-scroll": ["lorc/scroll-unfurled", "ivory"],
  "cat-magic-ring": ["skoll/big-diamond-ring", "gold", "arcane"],
  "cat-magic-wand": ["delapouite/lunar-wand", "silver", "arcane"],
  "cat-magic-staff": ["lorc/wizard-staff", "wood", "arcane"],
  "cat-magic-weapon": ["lorc/broadsword", "steel", "arcane"],
  "cat-magic-armor": ["lorc/armor-vest", "steel", "arcane"],
  "cat-wondrous": ["lorc/magic-lamp", "gold", "arcane"],
  "cat-mount": ["lorc/horse-head", "bronze"],
};

function iconPath(file) {
  const svg = fs.readFileSync(path.join(SRC, file.replace("/", "__") + ".svg"), "utf8");
  // game-icons: first path is the black 512² backdrop, the rest is the white glyph.
  const paths = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]).filter((d) => !/^M0 0h512v512H0z$/.test(d));
  if (!paths.length) throw new Error(`no glyph in ${file}`);
  return paths.join(" ");
}

function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) % 1000;
}

function svgFor(key, [file, paletteName, glowName]) {
  const [hi, mid, lo] = P[paletteName];
  const glow = glowName ? G[glowName] : null;
  const d = iconPath(file);
  const seed = hash(key);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs>
  <radialGradient id="bg" cx="46%" cy="40%" r="75%"><stop offset="0" stop-color="#efdfbd"/><stop offset=".62" stop-color="#d9c095"/><stop offset="1" stop-color="#a98b5c"/></radialGradient>
  <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="3" seed="${seed}"/><feColorMatrix values="0 0 0 0 .35  0 0 0 0 .25  0 0 0 0 .12  0 0 0 .22 0"/></filter>
  <filter id="mottle" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".012" numOctaves="3" seed="${seed + 7}"/><feColorMatrix values="0 0 0 0 .45  0 0 0 0 .32  0 0 0 0 .15  0 0 0 .28 0"/></filter>
  <linearGradient id="fill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hi}"/><stop offset=".45" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></linearGradient>
  <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur in="SourceAlpha" stdDeviation="9"/><feOffset dx="10" dy="14"/><feComponentTransfer><feFuncA type="linear" slope=".45"/></feComponentTransfer></filter>
  <filter id="emboss" x="-5%" y="-5%" width="110%" height="110%">
    <feGaussianBlur in="SourceAlpha" stdDeviation="3" result="b"/>
    <feSpecularLighting in="b" surfaceScale="5" specularConstant="1.25" specularExponent="18" lighting-color="#fff8e6" result="spec"><feDistantLight azimuth="225" elevation="48"/></feSpecularLighting>
    <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn"/>
    <feComposite in="SourceGraphic" in2="specIn" operator="arithmetic" k1="0" k2="1" k3=".5" k4="0"/>
  </filter>
  ${glow ? `<filter id="aura" x="-30%" y="-30%" width="160%" height="160%"><feMorphology in="SourceAlpha" operator="dilate" radius="8" result="m"/><feGaussianBlur in="m" stdDeviation="14" result="b"/><feFlood flood-color="${glow}" flood-opacity="1"/><feComposite in2="b" operator="in"/></filter>
  <radialGradient id="halo" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${glow}" stop-opacity=".38"/><stop offset=".6" stop-color="${glow}" stop-opacity=".1"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>` : ""}
  <radialGradient id="vig" cx="50%" cy="50%" r="72%"><stop offset=".55" stop-color="#3a2410" stop-opacity="0"/><stop offset="1" stop-color="#3a2410" stop-opacity=".42"/></radialGradient>
</defs>
<rect width="512" height="512" fill="url(#bg)"/>
<rect width="512" height="512" filter="url(#mottle)"/>
<rect width="512" height="512" filter="url(#grain)"/>
<circle cx="256" cy="256" r="196" fill="none" stroke="#7a5a2e" stroke-opacity=".28" stroke-width="2"/>
<circle cx="256" cy="256" r="186" fill="none" stroke="#7a5a2e" stroke-opacity=".16" stroke-width="1"/>
${glow ? `<circle cx="256" cy="256" r="230" fill="url(#halo)"/>` : ""}
<g transform="translate(76 76) scale(.703)">
  <path d="${d}" filter="url(#shadow)"/>
  ${glow ? `<path d="${d}" filter="url(#aura)"/>` : ""}
  <path d="${d}" fill="url(#fill)" stroke="${lo}" stroke-width="7" stroke-linejoin="round" paint-order="stroke" filter="url(#emboss)"/>
  <path d="${d}" fill="url(#sheen)" opacity=".4"/>
  <path d="${d}" fill="none" stroke="#2a1a0c" stroke-opacity=".55" stroke-width="2.5" stroke-linejoin="round"/>
</g>
${glow ? sparkles(seed, glow) : ""}
<rect width="512" height="512" fill="url(#vig)"/>
</svg>`;
}

function sparkles(seed, color) {
  let s = seed + 1;
  const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  let out = "";
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2, d = 120 + r() * 110, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d, z = 1.2 + r() * 2.8;
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${z.toFixed(1)}" fill="${color}" opacity="${(0.45 + r() * 0.5).toFixed(2)}"/>`;
  }
  return out;
}

const args = process.argv.slice(2);
const force = args[0] === "--force" ? new Set(args.slice(1)) : null;
fs.mkdirSync(OUT, { recursive: true });
let made = 0;
for (const [key, spec] of Object.entries(ICONS)) {
  const out = path.join(OUT, `${key}.webp`);
  if (force ? !(force.has(key) || force.has("all")) : fs.existsSync(out)) continue;
  await sharp(Buffer.from(svgFor(key, spec))).webp({ quality: 86 }).toFile(out);
  made++;
}
console.log(`item icons: ${made} written`);
export { ICONS };
