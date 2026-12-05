/**
 * Item illustrations (icon-style painted objects, data/art/items/<key>.webp, served at
 * /api/art/items/<key>.webp). Keys follow SRD 5.2.1 slugs; SRD 5.1 slugs are aliased.
 * Anything without its own picture falls back to a category illustration.
 */

export type ItemArtGroup = "weapon" | "armor" | "ammunition" | "potion" | "gear" | "tool" | "focus" | "pack" | "magic" | "treasure" | "fallback";

/** key → visual cue for the generator prompt (also the list of keys that have art). */
export const ITEM_ART: Record<string, { group: ItemArtGroup; cue: string }> = {};
const add = (group: ItemArtGroup, rows: Array<[string, string]>) => {
  for (const [key, cue] of rows) ITEM_ART[key] = { group, cue };
};

add("weapon", [
  ["battleaxe", "a steel battleaxe with a broad single-bladed head and leather-wrapped haft"],
  ["blowgun", "a slender hollow bamboo blowgun with brass end caps and a few darts"],
  ["club", "a knotted wooden club with iron studs"],
  ["dagger", "a steel dagger with a crossguard and wire-wrapped grip"],
  ["dart", "three steel throwing darts with feather fletching"],
  ["flail", "a flail: wooden handle, chain and spiked iron ball"],
  ["glaive", "a glaive polearm with a long curved single-edged blade on a pole"],
  ["greataxe", "a huge two-handed greataxe with a crescent double blade"],
  ["greatclub", "a massive two-handed wooden greatclub bound with iron bands"],
  ["greatsword", "a long two-handed greatsword with a wide crossguard"],
  ["halberd", "a halberd: axe blade topped with a spike on a long pole"],
  ["hand-crossbow", "a small one-handed hand crossbow of dark wood and steel"],
  ["handaxe", "a small throwing handaxe with a wooden handle"],
  ["heavy-crossbow", "a large heavy crossbow with a steel prod and crank"],
  ["javelin", "two light throwing javelins with leaf-shaped steel heads"],
  ["lance", "a long cavalry lance with a pennant and vamplate hand guard"],
  ["light-crossbow", "a wooden light crossbow with a loaded bolt"],
  ["light-hammer", "a small light throwing hammer"],
  ["longbow", "a tall yew longbow, strung, with a leather grip"],
  ["longsword", "a classic steel longsword with a leather grip and round pommel"],
  ["mace", "a flanged iron mace"],
  ["maul", "a huge two-handed iron maul hammer"],
  ["morningstar", "a morningstar: wooden haft topped with a spiked iron ball"],
  ["musket", "a long flintlock musket with a wooden stock and brass fittings"],
  ["pike", "a very long pike with a narrow steel spearhead"],
  ["pistol", "a flintlock pistol with brass fittings"],
  ["quarterstaff", "a plain wooden quarterstaff with iron-capped ends"],
  ["rapier", "an elegant rapier with a swept-hilt basket guard"],
  ["scimitar", "a curved scimitar with a brass hilt"],
  ["shortbow", "a recurved shortbow, strung"],
  ["shortsword", "a short steel stabbing sword"],
  ["sickle", "a hand sickle with a curved iron blade"],
  ["sling", "a leather sling with a few lead sling bullets"],
  ["spear", "a wooden spear with a leaf-shaped steel head"],
  ["trident", "a three-pronged steel trident"],
  ["war-pick", "a war pick with a pointed steel spike head"],
  ["warhammer", "a one-handed warhammer with a square striking face"],
  ["whip", "a coiled leather bullwhip"],
]);
add("armor", [
  ["padded-armor", "a quilted padded cloth armor gambeson"],
  ["leather-armor", "a boiled leather armor cuirass with shoulder pieces"],
  ["studded-leather-armor", "a studded leather armor jerkin with rivets"],
  ["hide-armor", "crude hide armor made of furs and thick animal skins"],
  ["chain-shirt", "a chain mail shirt of interlocking rings"],
  ["scale-mail", "a scale mail coat of overlapping metal scales"],
  ["breastplate", "a polished steel breastplate"],
  ["half-plate-armor", "a half plate armor set: breastplate, pauldrons and greaves"],
  ["ring-mail", "a leather coat with heavy iron rings sewn on"],
  ["chain-mail", "a full chain mail hauberk with coif"],
  ["splint-armor", "splint armor of vertical metal strips riveted to leather"],
  ["plate-armor", "a full suit of gleaming steel plate armor on a stand"],
  ["shield", "a round wooden shield with an iron boss and painted heraldry"],
]);
add("ammunition", [
  ["arrows", "a bundle of twenty arrows with grey goose fletching"],
  ["bolts", "a bundle of short crossbow bolts"],
  ["bullets-sling", "a small pile of lead sling bullets"],
  ["needles", "a few blowgun needles on a cloth"],
]);
add("potion", [
  ["potion-of-healing", "a small round glass potion bottle of glowing red healing liquid, cork stopper"],
  ["potion-of-healing-greater", "a larger ornate glass potion of deep crimson healing liquid with a gold wire seal"],
  ["potion-of-healing-superior", "an elegant faceted crystal vial of radiant ruby healing liquid"],
  ["potion-of-healing-supreme", "a regal crystal flask of brilliant glowing scarlet liquid with gold filigree"],
  ["potion-of-invisibility", "a glass vial whose liquid is almost invisible, faint shimmer"],
  ["potion-of-climbing", "a potion with brown, silver and grey layered liquid"],
  ["potion-of-flying", "a potion of pale blue liquid with a floating white feather inside"],
  ["potion-of-giant-strength", "a heavy stoneware potion jug with a giant fingernail floating in amber liquid"],
  ["potion-of-heroism", "a potion of bubbling bright blue liquid in a heraldic flask"],
  ["potion-of-resistance", "a potion with swirling multicolored elemental liquid"],
  ["potion-of-speed", "a potion of yellow liquid streaked with black, vibrating"],
  ["potion-of-water-breathing", "a potion of cloudy green sea-water with a bubble rising"],
  ["potion-of-poison", "a sinister potion flask with dark green liquid and a skull seal"],
  ["oil-of-slipperiness", "a small flask of sticky black oil"],
  ["elixir-of-health", "a clear crystal elixir bottle with tiny bubbles of light"],
  ["antitoxin", "a small clear vial of antitoxin with a wax seal"],
]);
add("gear", [
  ["acid", "a sealed glass vial of hissing green acid"],
  ["alchemists-fire", "a clay flask of alchemist's fire, sticky orange liquid with a fuse"],
  ["backpack", "a sturdy leather adventurer's backpack with buckles and a bedroll strap"],
  ["ball-bearings", "a small cloth bag spilling steel ball bearings"],
  ["bedroll", "a rolled wool bedroll tied with leather straps"],
  ["book", "a closed leather-bound book with brass corners"],
  ["caltrops", "a handful of iron caltrops"],
  ["candle", "a lit wax candle on a small brass holder"],
  ["chain", "a coil of heavy iron chain"],
  ["chest", "a wooden treasure chest bound in iron with a lock"],
  ["climbers-kit", "a climber's kit: pitons, boot tips, gloves and a harness"],
  ["clothes-fine", "folded fine noble's clothes of velvet with gold trim"],
  ["clothes-travelers", "folded traveler's clothes: hooded cloak, tunic and boots"],
  ["component-pouch", "a small leather spell component pouch with compartments"],
  ["crowbar", "an iron crowbar"],
  ["disguise-kit", "an open disguise kit with cosmetics, wigs and a mirror"],
  ["flask", "a pewter drinking flask"],
  ["grappling-hook", "an iron grappling hook with rope attached"],
  ["healers-kit", "a leather healer's kit with bandages, salves and splints"],
  ["holy-water", "a glass flask of holy water with a silver sun emblem"],
  ["hunting-trap", "a steel jaw hunting trap"],
  ["ink-pen", "a quill pen and an ink bottle"],
  ["lamp", "a brass oil lamp, lit"],
  ["lantern-bullseye", "a bullseye lantern with a focused beam"],
  ["lantern-hooded", "a hooded iron lantern, warm glow"],
  ["lock", "a heavy iron padlock with a key"],
  ["magnifying-glass", "a brass magnifying glass"],
  ["manacles", "a pair of iron manacles with chain"],
  ["map", "a rolled parchment map with a red ribbon"],
  ["mirror", "a small steel hand mirror"],
  ["net", "a folded fishing/throwing net with weights"],
  ["oil", "a clay flask of lamp oil"],
  ["parchment", "a few sheets of parchment and a wax seal"],
  ["perfume", "an elegant perfume vial"],
  ["poison-basic", "a tiny vial of basic poison, dark purple liquid"],
  ["pole", "a ten-foot wooden pole (shown short)"],
  ["pouch", "a small leather coin pouch with drawstring"],
  ["quiver", "a leather quiver full of arrows"],
  ["rations", "travel rations: dried meat, hard biscuits, cheese and nuts wrapped in cloth"],
  ["rope", "a coiled hemp rope"],
  ["sack", "a burlap sack tied at the top"],
  ["shovel", "an iron-bladed shovel"],
  ["spell-scroll", "a rolled spell scroll with glowing runes and a wax seal"],
  ["spellbook", "a thick leather-bound spellbook with arcane sigils and a clasp"],
  ["spyglass", "a brass spyglass telescope"],
  ["tent", "a small canvas two-person tent"],
  ["tinderbox", "a tinderbox with flint and steel"],
  ["torch", "a burning wooden torch"],
  ["vial", "an empty small glass vial"],
  ["waterskin", "a leather waterskin"],
]);
add("tool", [
  ["thieves-tools", "a thieves' tools roll: lockpicks, file and small mirror"],
  ["alchemists-supplies", "alchemist's supplies: alembic, flasks and mortar"],
  ["herbalism-kit", "an herbalism kit with dried herbs, clippers and jars"],
  ["smiths-tools", "smith's tools: hammer, tongs and file"],
  ["tinkers-tools", "tinker's tools with gears and small screwdrivers"],
  ["poisoners-kit", "a poisoner's kit of vials and a small blade"],
  ["navigators-tools", "navigator's tools: sextant, compass and charts"],
  ["lute", "a wooden lute with inlaid rosette"],
  ["flute", "a wooden flute"],
  ["drum", "a small hand drum"],
  ["dice", "a set of carved bone dice"],
  ["playing-cards", "a fanned deck of hand-painted playing cards"],
]);
add("focus", [
  ["amulet", "a holy amulet with a sun symbol on a chain"],
  ["crystal", "an arcane focus crystal, glowing faintly"],
  ["orb", "a glass arcane orb with swirling mist"],
  ["rod", "an ornate arcane rod with a gem tip"],
  ["staff", "a carved wizard's staff with a crystal headpiece"],
  ["wand", "a slim carved wooden wand"],
  ["sprig-of-mistletoe", "a druidic sprig of mistletoe tied with twine"],
  ["emblem", "a holy emblem embossed on a small shield-shaped plaque"],
]);
add("pack", [
  ["explorers-pack", "a stuffed explorer's pack with bedroll, rope and torches strapped on"],
  ["dungeoneer-pack", "a dungeoneer's pack with crowbar, hammer, pitons and torches"],
]);
add("magic", [
  ["bag-of-holding", "a bag of holding: a cloth sack whose open mouth shows a starry void"],
  ["cloak-of-protection", "a deep blue cloak of protection with a shimmering silver clasp"],
  ["cloak-of-elvenkind", "a grey-green elven cloak that blends into the background"],
  ["cloak-of-invisibility", "a translucent silvery cloak fading into invisibility"],
  ["boots-of-elvenkind", "soft elegant elven leather boots with leaf embroidery"],
  ["boots-of-speed", "boots of speed with small golden wings at the heels, motion streaks"],
  ["winged-boots", "leather boots with feathered wings at the ankles"],
  ["ring-of-protection", "a silver ring of protection with a faint blue shield aura"],
  ["ring-of-invisibility", "a plain gold ring with a faint shimmer of invisibility"],
  ["ring-of-spell-storing", "a ring with five small gems glowing with stored spells"],
  ["wand-of-magic-missiles", "a wand crackling with violet arcane darts"],
  ["wand-of-fireballs", "a red lacquered wand with a flickering flame tip"],
  ["wand-of-web", "a pale wand trailing sticky webbing"],
  ["weapon-plus-1-2-3", "a magic +1 longsword glowing with faint blue runes"],
  ["armor-plus-1-2-3", "magic plate armor etched with glowing protective runes"],
  ["shield-plus-1-2-3", "a magic steel shield with a glowing rune ring"],
  ["ammunition-plus-1-2-3", "three magic arrows with glowing blue arrowheads"],
  ["flame-tongue", "a longsword wreathed in bright flames"],
  ["frost-brand", "a sword rimed with frost and icy mist"],
  ["sun-blade", "a hilt projecting a blade of pure golden sunlight"],
  ["vorpal-sword", "a legendary razor-sharp vorpal sword gleaming silver"],
  ["holy-avenger", "a holy avenger sword radiating golden light"],
  ["dagger-of-venom", "a black dagger dripping green venom"],
  ["mace-of-disruption", "a mace glowing with holy radiant light"],
  ["javelin-of-lightning", "a javelin crackling with lightning"],
  ["oathbow", "an elven longbow with glowing green runes"],
  ["gauntlets-of-ogre-power", "heavy iron gauntlets of ogre power"],
  ["belt-of-giant-strength", "a massive leather belt with a giant's buckle"],
  ["amulet-of-health", "a ruby amulet of health pulsing with warm light"],
  ["headband-of-intellect", "a silver headband with a sapphire set in the center"],
  ["bracers-of-defense", "a pair of engraved bracers of defense"],
  ["bracers-of-archery", "leather bracers of archery with arrow motifs"],
  ["immovable-rod", "an iron rod with a button, floating fixed in mid-air"],
  ["decanter-of-endless-water", "a stoppered decanter with water pouring endlessly"],
  ["sending-stones", "a matched pair of smooth carved sending stones"],
  ["pearl-of-power", "a lustrous pearl glowing with arcane energy"],
  ["staff-of-healing", "a white wooden staff topped with a glowing healing symbol"],
  ["staff-of-power", "an ornate staff of power crackling with energy"],
  ["robe-of-the-archmagi", "a magnificent archmage's robe embroidered with runes"],
  ["necklace-of-fireballs", "a necklace hung with glowing orange beads"],
  ["mithral-armor", "a light shimmering mithral chain shirt"],
  ["adamantine-armor", "dark adamantine plate armor"],
  ["elven-chain", "fine elven chain mail of silver links"],
  ["dragon-scale-mail", "armor made of red dragon scales"],
  ["portable-hole", "a folded black cloth that opens into a void hole"],
  ["carpet-of-flying", "a flying carpet with intricate patterns, hovering"],
  ["broom-of-flying", "a broom of flying hovering in the air"],
  ["crystal-ball", "a crystal ball on a bronze stand with swirling visions"],
  ["handy-haversack", "a magical haversack with side pouches"],
  ["goggles-of-night", "dark-lensed goggles of night"],
  ["eyes-of-the-eagle", "crystal eye lenses of the eagle"],
  ["stone-of-good-luck-(luckstone)", "a polished agate luckstone"],
  ["ioun-stone", "a small glowing ioun stone orbiting in the air"],
  ["figurine-of-wondrous-power", "a small obsidian figurine of a horse"],
  ["rope-of-climbing", "a magic silken rope moving on its own"],
  ["lantern-of-revealing", "a lantern revealing ghostly shapes in its light"],
  ["periapt-of-wound-closure", "a periapt pendant with a healing rune"],
  ["helm-of-telepathy", "a helm with a glowing third-eye gem"],
  ["bag-of-tricks", "a small grey bag with a fuzzy animal emerging"],
  ["gem-of-brightness", "a brilliant prism gem casting light rays"],
]);
add("treasure", [
  ["coins-copper", "a small heap of copper coins"],
  ["coins-silver", "a small heap of silver coins"],
  ["coins-electrum", "a small heap of pale gold-silver electrum coins"],
  ["coins-gold", "a small heap of gold coins"],
  ["coins-platinum", "a small heap of gleaming platinum coins"],
  ["coin-hoard", "an overflowing treasure hoard of gold and silver coins, a goblet and jewels"],
  ["gem-10", "a few small modest gemstones: azurite, hematite, turquoise"],
  ["gem-50", "polished semi-precious stones: bloodstone, onyx, moonstone"],
  ["gem-100", "fine gemstones: amethyst, garnet, pearl, jade"],
  ["gem-500", "precious gemstones: alexandrite, aquamarine, black pearl"],
  ["gem-1000", "rare gemstones: emerald, black opal, blue sapphire"],
  ["gem-5000", "exquisite large gemstones: diamond, ruby, star sapphire"],
  ["art-25", "a small art object: silver ewer and a carved bone statuette"],
  ["art-250", "an art object: gold ring with bloodstones, carved ivory statuette"],
  ["art-750", "an art object: silver chalice set with moonstones, gold dragon comb"],
  ["art-2500", "an art object: jeweled gold crown fragment, fine gold chain with fire opal"],
  ["art-7500", "a priceless art object: jeweled gold crown and bejeweled ivory drinking horn"],
]);
add("fallback", [
  ["cat-weapon", "a crossed sword and axe"],
  ["cat-armor", "a steel cuirass and helmet"],
  ["cat-potion", "three assorted potion bottles"],
  ["cat-gear", "an adventurer's assorted gear: rope, lantern and tinderbox"],
  ["cat-tool", "an artisan's tool roll"],
  ["cat-focus", "a glowing arcane focus crystal on a staff head"],
  ["cat-ammunition", "a quiver of arrows and crossbow bolts"],
  ["cat-pack", "a full adventurer's pack"],
  ["cat-scroll", "a sealed scroll"],
  ["cat-magic-ring", "a magic gold ring glowing with runes"],
  ["cat-magic-wand", "a magic wand with sparkles"],
  ["cat-magic-staff", "a magic staff with a glowing crystal"],
  ["cat-magic-weapon", "a glowing enchanted sword"],
  ["cat-magic-armor", "enchanted armor with glowing runes"],
  ["cat-wondrous", "a mysterious glowing wondrous item: an ornate box with light spilling out"],
  ["cat-mount", "a saddle and bridle"],
]);

/** SRD 5.1 slug → art key. */
const ALIASES: Record<string, string> = {
  "crossbow-hand": "hand-crossbow",
  "crossbow-heavy": "heavy-crossbow",
  "crossbow-light": "light-crossbow",
  "acid-vial": "acid",
  "alchemists-fire-flask": "alchemists-fire",
  "antitoxin-vial": "antitoxin",
  "ball-bearings-bag-of-1000": "ball-bearings",
  "chain-10-feet": "chain",
  "clothes-common": "clothes-travelers",
  "clothes-traveler-s": "clothes-travelers",
  "holy-water-flask": "holy-water",
  "oil-flask": "oil",
  "mirror-steel": "mirror",
  "paper-one-sheet": "parchment",
  "parchment-one-sheet": "parchment",
  paper: "parchment",
  "perfume-vial": "perfume",
  "poison-basic-vial": "poison-basic",
  "pole-10-foot": "pole",
  "rations-1-day": "rations",
  robes: "clothes-travelers",
  robe: "clothes-travelers",
  "rope-hempen-50-feet": "rope",
  "rope-silk-50-feet": "rope",
  "tent-two-person": "tent",
  "flask-or-tankard": "flask",
  "ink-1-ounce-bottle": "ink-pen",
  ink: "ink-pen",
  "dice-set": "dice",
  "playing-card-set": "playing-cards",
  arrow: "arrows",
  "crossbow-bolt": "bolts",
  "sling-bullet": "bullets-sling",
  "blowgun-needle": "needles",
  "wooden-staff": "staff",
  "yew-wand": "wand",
  "dungeoneers-pack": "dungeoneer-pack",
  "potion-of-healing-common": "potion-of-healing",
  "potions-of-healing": "potion-of-healing",
  "spell-scroll-cantrip": "spell-scroll",
  "spell-scroll-level-1": "spell-scroll",
  "stone-of-good-luck-luckstone": "stone-of-good-luck-(luckstone)",
  "glamoured-studded-leather-armor": "studded-leather-armor",
  "bullets-firearm": "bullets-sling",
};

const PREFIX_ALIASES: Array<[RegExp, string]> = [
  [/^weapon(-\d)?$/, "weapon-plus-1-2-3"],
  [/^armor(-\d)?$/, "armor-plus-1-2-3"],
  [/^ammunition(-\d)?$/, "ammunition-plus-1-2-3"],
  [/^shield-\d$/, "shield-plus-1-2-3"],
  [/^spell-scroll/, "spell-scroll"],
  [/^potion-of-resistance-/, "potion-of-resistance"],
  [/^potion-of-giant-strength-/, "potion-of-giant-strength"],
  [/^belt-of-giant-strength-/, "belt-of-giant-strength"],
  [/^dragon-scale-mail-/, "dragon-scale-mail"],
  [/^carpet-of-flying-/, "carpet-of-flying"],
  [/^figurine-of-wondrous-power-/, "figurine-of-wondrous-power"],
  [/^ioun-stone-/, "ioun-stone"],
  [/^bag-of-tricks-/, "bag-of-tricks"],
  [/^wand-of-the-war-mage/, "cat-magic-wand"],
  [/^gem-/, "gem-10"],
  [/^art-/, "art-25"],
];

/** Art key for an item (own picture, alias, or category fallback). */
export function itemArtKey(slug: string, info?: { category?: string | null; itemType?: string | null; name?: string | null; weaponRange?: string | null }): string {
  const s = String(slug ?? "").toLowerCase();
  if (ITEM_ART[s]) return s;
  if (ALIASES[s]) return ALIASES[s];
  for (const [re, key] of PREFIX_ALIASES) if (re.test(s) && ITEM_ART[key]) return s.startsWith("gem-") || s.startsWith("art-") ? nearestTreasure(s) : key;
  const cat = String(info?.category ?? "").toLowerCase();
  const type = String(info?.itemType ?? "").toLowerCase();
  const name = String(info?.name ?? s).toLowerCase();
  if (cat === "magic-item") {
    if (/\bring\b/.test(type) || /^ring-of/.test(s)) return "cat-magic-ring";
    if (/\bwand\b/.test(type) || /^wand-of/.test(s)) return "cat-magic-wand";
    if (/\b(staff|rod)\b/.test(type) || /^(staff|rod)-of/.test(s)) return "cat-magic-staff";
    if (/\bweapon\b/.test(type) || /sword|axe|blade|bow|hammer|mace/.test(name)) return "cat-magic-weapon";
    if (/\b(armor|shield)\b/.test(type)) return "cat-magic-armor";
    if (/\bpotion\b/.test(type) || /^(potion|oil|elixir|philter)/.test(s)) return "cat-potion";
    if (/\bscroll\b/.test(type)) return "cat-scroll";
    return "cat-wondrous";
  }
  if (cat === "potion") return "cat-potion";
  if (cat === "weapon") return "cat-weapon";
  if (cat === "armor") return "cat-armor";
  if (cat === "ammunition") return "cat-ammunition";
  if (cat === "tool") return "cat-tool";
  if (cat === "focus") return "cat-focus";
  if (cat === "pack") return "cat-pack";
  if (cat === "mount-vehicle") return "cat-mount";
  if (/scroll/.test(s)) return "cat-scroll";
  return "cat-gear";
}

function nearestTreasure(s: string): string {
  const [kind, raw] = s.split("-");
  const v = Number(raw) || 0;
  const tiers = kind === "gem" ? [10, 50, 100, 500, 1000, 5000] : [25, 250, 750, 2500, 7500];
  let best = tiers[0];
  for (const t of tiers) if (v >= t) best = t;
  return `${kind}-${best}`;
}

export function itemArtUrl(slug: string, info?: Parameters<typeof itemArtKey>[1]): string {
  return `/api/art/items/${itemArtKey(slug, info)}.webp`;
}

/** Coin illustration for a denomination. */
export function coinArtUrl(coin: "cp" | "sp" | "ep" | "gp" | "pp" | "hoard"): string {
  const k = { cp: "coins-copper", sp: "coins-silver", ep: "coins-electrum", gp: "coins-gold", pp: "coins-platinum", hoard: "coin-hoard" }[coin];
  return `/api/art/items/${k}.webp`;
}

export const ITEM_ART_STYLE =
  "Premium painted fantasy item illustration for a high-end tabletop RPG inventory, one single object centered, icon-style composition with generous margin, three-quarter view, rich oil-paint brushwork with crisp readable silhouette, warm candlelight key light from upper-left, soft drop shadow, plain warm aged-parchment background with a subtle vignette, cohesive set style. No text, no letters, no labels, no UI, no watermark, no hands, no people, no border frame.";
