/**
 * Battle-map asset library: seamless ground/wall textures and top-down props with transparent
 * backgrounds, all painted by xAI grok-imagine-image-2.0 (see generate-assets.mjs).
 *
 * Props: `cells` is the drawn width in 5-ft squares (height follows the image aspect unless `h`).
 * `light` (ft) makes the prop a light source (warm glow + darkness cut-out); `tint` its colour.
 */
export const TEXTURE_STYLE =
  "Seamless tileable square texture for a premium hand-painted fantasy tabletop RPG battle map, strictly top-down orthographic view (camera pointing straight down). " +
  "Detailed realistic painterly illustration, natural muted colours, soft even diffuse light, no cast shadows, no vignette, no lighting gradient, uniform density edge to edge, " +
  "no grid lines, no text, no border, no objects, no characters.";

export const PROP_STYLE =
  "Single fantasy tabletop RPG battle map asset seen from directly overhead (strict top-down orthographic bird's-eye view, camera pointing straight down, no perspective, no isometric angle, no side view). " +
  "Premium hand-painted VTT battle map art: detailed, realistic painterly gouache, soft natural shading from above. " +
  "Centered and isolated on a plain pure white background with generous margin, no cast shadow on the background, no ground, no floor, no text, no border.";

export const TEXTURES = {
  "floor-flagstone-a": "Old dungeon floor of irregular grey-brown flagstones, about eight stones across the image, thin dark mortar joints, worn edges, faint grit and tiny moss in the cracks.",
  "floor-flagstone-b": "Ancient castle floor of large rectangular grey limestone slabs in staggered courses, about six slabs across, chipped corners, dust, subtle stains.",
  "floor-tiles": "Worn square cut-stone floor tiles in a neat grid, about eight tiles across, grey with warm ochre undertones, hairline cracks, darker grout.",
  "floor-wood-a": "Tavern floor of long weathered oak floorboards running left to right, about fourteen boards top to bottom, warm honey and walnut browns, visible grain, knots, nail heads, scuffs.",
  "floor-wood-b": "Dark aged plank floor, long boards running left to right, about twelve boards top to bottom, deep brown with grey wear, gaps between boards, faint stains.",
  "floor-cave-a": "Natural cave floor: uneven grey-brown bedrock with shallow hollows, pebbles, gravel, mineral streaks and patches of fine dust.",
  "floor-cave-b": "Damp cavern floor: dark slate rock with puddle stains, loose stones, gravel and faint pale lichen.",
  "ground-grass-a": "Meadow ground: lush short green grass with clover, scattered tiny wildflowers and small bare patches, natural variation.",
  "ground-grass-b": "Late summer grassland: mixed green and straw-yellow grass tufts, small weeds, a few pebbles.",
  "ground-forest": "Forest floor: moss, fallen leaves, pine needles, small twigs, roots and patches of dark earth.",
  "ground-dirt": "Packed brown earth with small stones, footprints and faint wheel ruts, dry and dusty.",
  "ground-mud": "Wet swampy mud: dark brown sludge with puddles, reeds stubs and murky water patches.",
  "ground-sand": "Desert sand: fine golden sand with gentle wind ripples and a few small stones.",
  "ground-snow": "Fresh snow over ground: soft white snow with blue shadows in small drifts, a few tufts of dry grass poking through.",
  "ground-cobbles": "Old town cobblestone street: rounded grey and tan cobbles in rough rows, dark gaps with dirt.",
  "water-shallow": "Shallow clear stream water over pebbles and sand, soft ripples, green-teal tint.",
  "water-deep": "Deep dark lake water, teal-blue to near black, gentle ripples and subtle reflections.",
  "rock-mass": "Solid dark rock seen from above: rough black-grey basalt with fractures and faint blue-grey highlights, very dark overall.",
  "wall-stone": "Top of a thick dungeon wall made of dressed grey stone blocks in tight courses, chunky, about eight blocks across, dark joints.",
};

/** key → [prompt, cells wide, extra] */
export const PROPS = {
  // tavern / domestic
  "table-round": ["A round wooden tavern table with tankards, a plate of bread and a lit candle, four simple wooden chairs tucked around it.", 2],
  "table-long": ["A long rectangular wooden feast table with plates, tankards and a candle, with a wooden bench along each long side. Horizontal orientation.", 3],
  "table-small": ["A small square wooden table with a single candle and a mug on it, no chairs.", 1],
  chair: ["A single plain wooden chair seen from above.", 0.7],
  stool: ["A round three-legged wooden stool seen from above.", 0.55],
  bench: ["A plain long wooden bench, horizontal orientation.", 2],
  barrel: ["A single oak barrel with iron hoops, seen from above showing its round lid.", 0.9],
  "barrels-cluster": ["A tight cluster of four oak barrels with iron hoops seen from above.", 1.8],
  crate: ["A single square wooden crate with nailed planks, seen from above.", 0.9],
  "crates-stack": ["Three wooden crates and a sack piled together, seen from above.", 1.8],
  sacks: ["A pile of three tied burlap grain sacks seen from above.", 1.2],
  hearth: ["A large stone fireplace hearth with a crackling log fire, seen from directly above, rectangular stone surround, open on one long side.", 2.4, { light: 30, tint: "255,150,60" }],
  "rug-rect": ["An ornate rectangular woven rug with deep red, gold and navy patterns and tasselled ends, lying flat, horizontal.", 3],
  "rug-round": ["A round braided rug in warm red and ochre tones lying flat.", 2],
  "carpet-runner": ["A long narrow royal red carpet runner with gold trim, lying flat, horizontal orientation, very long and thin.", 5],
  "shelf-bottles": ["A narrow wooden wall shelf crowded with bottles, jugs and jars, seen from above, horizontal, long and thin.", 2],
  cauldron: ["A black iron cauldron with bubbling green stew over a small fire, seen from above.", 1.1, { light: 15, tint: "255,140,60" }],
  bed: ["A single wooden bed with a rumpled wool blanket and pillow, seen from directly above.", 1.2],
  chest: ["A closed wooden treasure chest with iron bands and a lock, seen from above.", 0.9],
  desk: ["A wooden writing desk covered with papers, an open book, a quill, an inkpot and a lit candle, with a chair, seen from above.", 1.6, { light: 12, tint: "255,190,110" }],
  bookshelf: ["A long wooden bookcase seen from directly above: the top board and the tops of rows of books and scrolls along one narrow shelf, horizontal, long and thin.", 2.2],
  candelabra: ["A tall iron candelabra with five lit candles seen from above.", 0.7, { light: 15, tint: "255,200,120" }],
  // dungeon / temple
  brazier: ["A round iron brazier filled with glowing coals and flames, seen from above.", 1, { light: 30, tint: "255,140,50" }],
  altar: ["A carved stone altar slab with candles, a chalice and an open holy book, seen from above.", 2, { light: 10, tint: "255,200,130" }],
  statue: ["A stone statue of an armored knight holding a sword, seen from directly above (top of head, shoulders, base), on a square plinth.", 1.4],
  sarcophagus: ["A carved stone sarcophagus with a knight effigy on the lid, seen from above, rectangular.", 1.2, { h: 2.4 }],
  throne: ["An ornate gilded throne with red velvet cushions seen from directly above, on a small stone dais.", 1.6],
  pillar: ["The round top of a thick carved stone pillar column seen from directly above, circular capital.", 1],
  "rubble-pile": ["A pile of broken masonry rubble, stone chunks and dust, seen from above, irregular shape.", 1.6],
  bones: ["A scattered pile of old bones and a skull lying flat, seen from above.", 1.2],
  "weapon-rack": ["A wooden weapon rack holding swords, spears and an axe, seen from above, horizontal.", 1.8],
  "blood-stain": ["A dried dark red blood splatter stain, flat decal.", 1.2],
  cobweb: ["A dusty grey corner cobweb, flat, triangular, delicate.", 1.2],
  "prison-bars": ["A row of rusty iron prison bars, horizontal, long and thin.", 2],
  // outdoor
  "tree-oak": ["The leafy canopy of a large oak tree seen from directly above, lush clustered foliage, irregular round silhouette.", 2.6],
  "tree-pine": ["The top of a tall pine tree seen from directly above: radial dark green needle branches, star-like round silhouette.", 2.2],
  "tree-birch": ["The light airy canopy of a birch tree seen from directly above, pale yellow-green small leaves, irregular round silhouette.", 2.2],
  "tree-dead": ["A dead leafless tree seen from directly above: bare twisted grey branches spreading from the trunk.", 2.2],
  "bush-a": ["A round leafy green shrub seen from above.", 1.1],
  "bush-b": ["A flowering bramble bush with small pink flowers seen from above, irregular.", 1.2],
  "boulder-a": ["A large grey granite boulder with lichen seen from above.", 1.3],
  "boulder-b": ["A cluster of three mossy rocks seen from above.", 1.4],
  "rocks-small": ["A few small scattered grey stones and pebbles, flat decal.", 0.9],
  "log-fallen": ["A fallen moss-covered tree log lying horizontally, seen from above, long and thin.", 2.6],
  stump: ["An old tree stump with roots seen from directly above, showing rings.", 0.9],
  campfire: ["A campfire with burning logs inside a ring of stones, seen from above.", 1.2, { light: 35, tint: "255,140,50" }],
  tent: ["A canvas camping tent seen from directly above, ridge line down the middle, rectangular.", 2.2],
  wagon: ["A wooden covered wagon with a canvas top and four wheels seen from directly above, horizontal orientation.", 3],
  well: ["A round stone well with a wooden roof frame and bucket, seen from directly above.", 1.6],
  "market-stall": ["A wooden market stall with a striped red and cream canvas awning seen from directly above, rectangular, with crates of produce.", 2.4],
  fence: ["A short section of rustic wooden split-rail fence, horizontal, long and thin.", 2],
  "hay-bale": ["A rectangular hay bale seen from above.", 1],
  flowers: ["A small patch of wildflowers and grass tufts, flat decal, irregular.", 1],
  "grass-tufts": ["A few tufts of tall wild grass, flat decal, irregular.", 0.9],
  reeds: ["A clump of marsh reeds and cattails seen from above.", 1],
  // cave
  "mushrooms-glow": ["A cluster of glowing blue-cyan bioluminescent cave mushrooms seen from above.", 1, { light: 15, tint: "90,200,255" }],
  crystals: ["A cluster of glowing violet crystals growing from rock seen from above.", 1, { light: 15, tint: "190,120,255" }],
  // doors
  "door-wood": ["A closed heavy wooden door with iron bands lying flat, seen from directly above, horizontal rectangle much longer than wide.", 1],
};

/** Drawn procedurally by the renderer instead (paintings were weak): bar-counter, torch (wall sconce), wall-timber; cot reuses bed, stalagmite reuses boulder-a. */
export const ALL_KEYS = [...Object.keys(TEXTURES).map((k) => `tex:${k}`), ...Object.keys(PROPS).map((k) => `prop:${k}`)];
