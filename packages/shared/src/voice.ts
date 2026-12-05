/**
 * DM / NPC voices + scene audio — shared between host and client.
 *
 * The AI DM marks NPC dialogue inline:
 *   The innkeeper looks up. <npc name="Grimble" traits="gruff old dwarf innkeeper">"Rooms are two silver."</npc>
 * parseSegments() turns that into ordered narration / NPC segments (each NPC with a stable id)
 * and a clean display text with the markup removed. A whole-reply JSON form
 * ({"segments":[{"speaker":"narrator"|"<npc name>", "text": "..."}]}) and plain
 * `"…," growls Grimble` attributions are accepted as fallbacks.
 */

// ───────────────────────────── segments ─────────────────────────────

export type VoiceSegment =
  | { kind: "narration"; text: string }
  | { kind: "npc"; npcId: string; name: string; traits?: string; text: string };

export type ParsedReply = { text: string; segments: VoiceSegment[] };

export function npcIdFor(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/^(the|a|an)\s+/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "npc"
  );
}

const ATTR_RE = /([a-zA-Z_-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(ATTR_RE)) out[m[1].toLowerCase()] = m[3] ?? m[4] ?? "";
  return out;
}

const tidy = (s: string) => s.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n");

const SAY_VERBS =
  "says|said|asks|asked|growls|growled|whispers|whispered|mutters|muttered|snaps|snapped|hisses|hissed|replies|replied|calls|called|shouts|shouted|barks|barked|rasps|rasped|sneers|sneered|laughs|laughed|murmurs|murmured|booms|boomed|croaks|croaked|answers|answered|adds|added|warns|warned|grumbles|grumbled|purrs|purred|intones|intoned|cries|cried|bellows|bellowed|declares|declared";

/** `"…," growls Grimble.` / `Grimble growls, "…"` / `Grimble: "…"` — capitalised names only. */
function attributeQuotes(text: string, exclude: Set<string>): VoiceSegment[] {
  const name = "((?:[A-Z][\\w'’-]+)(?:\\s+(?:the\\s+)?[A-Z][\\w'’-]+){0,2})";
  const q = `(["“][^"”]{2,}["”])`;
  const after = new RegExp(`${q}\\s*,?\\s*(?:${SAY_VERBS})\\s+${name}|${q}\\s*,?\\s*${name}\\s+(?:${SAY_VERBS})`, "g");
  const before = new RegExp(`${name}\\s+(?:${SAY_VERBS})\\s*[,:]?\\s*${q}|${name}\\s*:\\s*${q}`, "g");
  type Hit = { start: number; end: number; qStart: number; quote: string; who: string };
  const hits: Hit[] = [];
  const push = (m: RegExpMatchArray, quote: string | undefined, who: string | undefined) => {
    if (!quote || !who) return;
    const w = who.trim();
    if (exclude.has(w.toLowerCase()) || /^(You|Your|I|We|He|She|They|It|The|A|An)$/i.test(w)) return;
    const qStart = (m.index ?? 0) + m[0].indexOf(quote);
    hits.push({ start: qStart, end: qStart + quote.length, qStart, quote, who: w });
  };
  for (const m of text.matchAll(after)) push(m, m[1] ?? m[3], m[2] ?? m[4]);
  for (const m of text.matchAll(before)) push(m, m[2] ?? m[4], m[1] ?? m[3]);
  if (!hits.length) return [{ kind: "narration", text }];
  hits.sort((a, b) => a.start - b.start);
  const out: VoiceSegment[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.start < pos) continue;
    if (h.start > pos) out.push({ kind: "narration", text: text.slice(pos, h.start) });
    out.push({ kind: "npc", npcId: npcIdFor(h.who), name: h.who, text: h.quote });
    pos = h.end;
  }
  if (pos < text.length) out.push({ kind: "narration", text: text.slice(pos) });
  return out;
}

function tryJsonSegments(raw: string): VoiceSegment[] | null {
  const t = raw.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return null;
  try {
    const j = JSON.parse(t);
    const arr: any[] = Array.isArray(j) ? j : Array.isArray(j?.segments) ? j.segments : null;
    if (!arr) return null;
    const out: VoiceSegment[] = [];
    for (const s of arr) {
      const text = String(s?.text ?? "").trim();
      if (!text) continue;
      const who = String(s?.npc ?? s?.name ?? s?.speaker ?? "narrator").trim();
      if (!who || /^(narrator|narration|dm)$/i.test(who) || s?.kind === "narration") out.push({ kind: "narration", text });
      else out.push({ kind: "npc", npcId: s?.npcId ? npcIdFor(String(s.npcId)) : npcIdFor(who), name: who, traits: s?.traits ? String(s.traits) : undefined, text });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

function mergeAndClean(segs: VoiceSegment[]): VoiceSegment[] {
  const out: VoiceSegment[] = [];
  for (const s of segs) {
    const text = tidy(s.text).trim();
    if (!text || !/[\p{L}\p{N}]/u.test(text)) continue;
    const prev = out[out.length - 1];
    if (prev && prev.kind === "narration" && s.kind === "narration") prev.text = `${prev.text} ${text}`;
    else out.push({ ...s, text });
  }
  return out;
}

/**
 * Split a DM reply into speakable segments. Never throws; malformed markup degrades to narration.
 * `pcNames` are excluded from quote attribution (the DM shouldn't voice player characters).
 */
/**
 * Models sometimes improvise the markup: <Goblin Warrior 2 hisses, cruel>"Meat!"</Goblin Warrior 2>.
 * Rewrite a capitalised tag whose closing tag repeats the name into a proper npc tag (the extra
 * words become voice traits); drop any other stray capitalised tags so markup never reaches the screen.
 */
const HTML_TAGS = new Set(["b", "i", "u", "s", "em", "strong", "br", "p", "span", "div", "a", "small", "sup", "sub", "code"]);

function normalizeLooseTags(src: string): string {
  // <Name extra…>inner</Name> where the closing tag repeats the start of the opening one
  // (any case: models write <bugbear warrior growls>…</bugbear> too).
  const loose = /<([A-Za-z][\w'’-]*)([^<>]{0,160})>([\s\S]{1,1500}?)<\/([A-Za-z][\w'’ -]{0,60}?)\s*>/g;
  let out = src.replace(loose, (m, first: string, extra: string, inner: string, close: string) => {
    if (/^_?npc$/i.test(first) || HTML_TAGS.has(first.toLowerCase())) return m;
    const open = `${first}${extra}`.replace(/\s+/g, " ").trim();
    const closing = close.replace(/\s+/g, " ").trim();
    if (!open.toLowerCase().startsWith(closing.toLowerCase())) return m;
    const after = open.slice(closing.length);
    if (after && !/^[\s,;:—-]/.test(after)) return m;
    // Keep following capitalised words / numbers as part of the name (Goblin Warrior 2).
    let name = closing;
    let rest = after;
    const more = /^\s+([A-Z0-9][\w'’-]*)/;
    for (let k = 0, mm = more.exec(rest); mm && k < 3; k++, mm = more.exec(rest)) {
      name += ` ${mm[1]}`;
      rest = rest.slice(mm[0].length);
    }
    name = name.replace(/\b\p{Ll}/gu, (c) => c.toUpperCase());
    const traits = rest.replace(/^[\s,;:—-]+/, "").replace(/"/g, "'").trim();
    return `<npc name="${name}"${traits ? ` traits="${traits}"` : ""}>${inner}</npc>`;
  });
  // Any other stray tag-like markup (not npc, not simple HTML) never reaches the screen.
  out = out.replace(/<\/?([A-Za-z][\w'’-]*)((?:[\s,][^<>]{0,120})?)>/g, (m, tag: string) =>
    /^_?npc$/i.test(tag) || HTML_TAGS.has(tag.toLowerCase()) ? m : "",
  );
  return out;
}

export function parseSegments(raw: string, opts: { pcNames?: string[] } = {}): ParsedReply {
  const src = normalizeLooseTags(String(raw ?? ""));
  const json = tryJsonSegments(src);
  if (json) {
    const segments = mergeAndClean(json);
    return { text: segments.map((s) => s.text).join(" "), segments };
  }
  const exclude = new Set((opts.pcNames ?? []).map((n) => n.toLowerCase()));
  const segs: VoiceSegment[] = [];
  let display = "";
  const tagRe = /<_?npc\b([^>]*)>([\s\S]*?)<\/_?npc\s*>/gi;
  let pos = 0;
  let tagged = false;
  for (const m of src.matchAll(tagRe)) {
    const before = src.slice(pos, m.index);
    const a = attrs(m[1]);
    const name = (a.name || a.id || "Stranger").trim();
    const inner = m[2].trim();
    display += before + inner;
    segs.push({ kind: "narration", text: before });
    segs.push({ kind: "npc", npcId: npcIdFor(a.id || name), name, traits: a.traits || a.voice || undefined, text: inner });
    pos = (m.index ?? 0) + m[0].length;
    tagged = true;
  }
  const rest = src.slice(pos);
  display += rest;
  if (tagged) segs.push({ kind: "narration", text: rest });
  // Stray / unclosed tags never reach the screen or the speaker.
  const strip = (s: string) => s.replace(/<\/?_?npc\b[^>]*>/gi, "");
  display = tidy(strip(display)).trim();
  if (!tagged) {
    return { text: display, segments: mergeAndClean(attributeQuotes(display, exclude)) };
  }
  return { text: display, segments: mergeAndClean(segs.map((s) => ({ ...s, text: strip(s.text) }))) };
}

/** Display text only (markup removed). */
export function stripVoiceMarkup(raw: string): string {
  return parseSegments(raw).text;
}

/** NPCs that speak in a reply (first appearance order, deduped). */
export function npcsInSegments(segs: VoiceSegment[]): Array<{ npcId: string; name: string; traits?: string }> {
  const seen = new Map<string, { npcId: string; name: string; traits?: string }>();
  for (const s of segs) if (s.kind === "npc" && !seen.has(s.npcId)) seen.set(s.npcId, { npcId: s.npcId, name: s.name, traits: s.traits });
  return [...seen.values()];
}

// ───────────────────────────── voices ─────────────────────────────

export type VoiceEffect = "none" | "lower" | "growl" | "hiss" | "fey";

export type VoiceProfile = {
  id: string;
  label: string;
  gender: "male" | "female" | "neutral";
  blurb: string;
  /** Local Piper model (file stem in the voices dir) + speaker + pacing. */
  piper: { model: string; speaker?: number; lengthScale?: number };
  /** xAI built-in voice id. */
  xai: { voice: string; speed?: number };
  /** Post-processing applied by the host with ffmpeg when available. */
  effect: VoiceEffect;
  /** Hints for the browser speechSynthesis fallback. */
  browser: { pitch: number; rate: number };
};

export const VOICE_PROFILES: VoiceProfile[] = [
  { id: "narrator", label: "Narrator (deep)", gender: "male", blurb: "Slow, resonant storyteller", piper: { model: "en_US-norman-medium", lengthScale: 1.12 }, xai: { voice: "orion", speed: 0.95 }, effect: "none", browser: { pitch: 0.8, rate: 0.92 } },
  { id: "narrator-warm", label: "Narrator (warm, female)", gender: "female", blurb: "Calm, luminous storyteller", piper: { model: "en_GB-cori-high", lengthScale: 1.08 }, xai: { voice: "aurora", speed: 0.95 }, effect: "none", browser: { pitch: 1, rate: 0.95 } },
  { id: "male-gruff", label: "Gruff man", gender: "male", blurb: "Dwarves, guards, innkeepers, sailors", piper: { model: "en_GB-northern_english_male-medium" }, xai: { voice: "rex" }, effect: "lower", browser: { pitch: 0.7, rate: 1 } },
  { id: "male-noble", label: "Noble man", gender: "male", blurb: "Lords, priests, elves, scholars", piper: { model: "en_US-joe-medium", lengthScale: 1.05 }, xai: { voice: "altair" }, effect: "none", browser: { pitch: 0.95, rate: 0.95 } },
  { id: "male-young", label: "Young man", gender: "male", blurb: "Squires, urchins, halflings, gnomes", piper: { model: "en_US-john-medium", lengthScale: 0.95 }, xai: { voice: "sirius", speed: 1.05 }, effect: "none", browser: { pitch: 1.15, rate: 1.08 } },
  { id: "female-warm", label: "Warm woman", gender: "female", blurb: "Healers, barkeeps, mothers, merchants", piper: { model: "en_US-kristin-medium" }, xai: { voice: "ara" }, effect: "none", browser: { pitch: 1.1, rate: 1 } },
  { id: "female-stern", label: "Stern woman", gender: "female", blurb: "Queens, captains, priestesses", piper: { model: "en_GB-cori-high" }, xai: { voice: "celeste" }, effect: "none", browser: { pitch: 0.95, rate: 0.95 } },
  { id: "female-young", label: "Young woman", gender: "female", blurb: "Maidens, apprentices, street kids", piper: { model: "en_US-libritts_r-medium", speaker: 29 }, xai: { voice: "iris", speed: 1.05 }, effect: "none", browser: { pitch: 1.35, rate: 1.08 } },
  { id: "elder", label: "Elder", gender: "male", blurb: "Sages, hermits, crones, the very old", piper: { model: "en_US-libritts_r-medium", speaker: 3, lengthScale: 1.18 }, xai: { voice: "lux", speed: 0.85 }, effect: "none", browser: { pitch: 0.75, rate: 0.82 } },
  { id: "crone", label: "Old woman", gender: "female", blurb: "Crones, grandmothers, wise women", piper: { model: "en_US-libritts_r-medium", speaker: 2, lengthScale: 1.15 }, xai: { voice: "ursa", speed: 0.88 }, effect: "none", browser: { pitch: 0.9, rate: 0.85 } },
  { id: "creature-growl", label: "Creature (growl)", gender: "neutral", blurb: "Orcs, ogres, dragons, demons, beasts", piper: { model: "en_GB-northern_english_male-medium", lengthScale: 1.1 }, xai: { voice: "zagan", speed: 0.85 }, effect: "growl", browser: { pitch: 0.3, rate: 0.8 } },
  { id: "creature-hiss", label: "Creature (hiss)", gender: "neutral", blurb: "Goblins, kobolds, serpents, undead", piper: { model: "en_US-kristin-medium", lengthScale: 1.05 }, xai: { voice: "helix", speed: 0.95 }, effect: "hiss", browser: { pitch: 1.6, rate: 1.15 } },
  { id: "fey", label: "Fey / spirit", gender: "neutral", blurb: "Sprites, dryads, ghosts, spirits", piper: { model: "en_GB-cori-high", lengthScale: 1.1 }, xai: { voice: "luna", speed: 0.92 }, effect: "fey", browser: { pitch: 1.5, rate: 0.9 } },
];

export const VOICE_IDS = VOICE_PROFILES.map((v) => v.id);
export function voiceProfile(id: string | null | undefined): VoiceProfile {
  return VOICE_PROFILES.find((v) => v.id === id) ?? VOICE_PROFILES[0];
}
export function isVoiceId(id: unknown): id is string {
  return typeof id === "string" && VOICE_IDS.includes(id);
}

const KW: Array<[string, RegExp]> = [
  ["creature-growl", /\b(orcs?|ogres?|trolls?|dragons?|wyrms?|demons?|devils?|fiends?|beasts?|wolf|wolves|bears?|giants?|monsters?|golems?|minotaurs?|gnolls?|bugbears?|hobgoblins?|owlbears?|werewolf|behemoth)\b/],
  ["creature-hiss", /\b(goblins?|kobolds?|snakes?|serpents?|lizard(folk)?|yuan-?ti|nagas?|spiders?|ghouls?|wraiths?|vampires?|liches?|undead|zombies?|skeletons?|hags?|imps?|cultists? of the deep|aboleth)\b/],
  ["fey", /\b(fey|fairy|faerie|sprites?|pixies?|dryads?|nymphs?|spirits?|ghosts?|phantoms?|wisps?|banshees?|eladrin|ethereal)\b/],
  ["elder", /\b(old|elder(ly)?|ancient|(?<!middle-)aged|wizened|grandmother|grandfather|granny|gran|crone|hermit|sage|venerable|greybeard|graybeard)\b/],
];
const FEMALE = /\b(she|her|woman|women|lady|queen|princess|girl|mother|wife|sister|priestess|witch|matron|barmaid|duchess|countess|female|maiden|daughter|aunt|empress|baroness|abbess|heroine|madam|mistress|widow)\b/;
const F_YOUNG = /\b(girl|maiden|young|daughter|apprentice|lass|urchin|child|kid)\b/;
const F_STERN = /\b(queen|empress|captain|commander|priestess|abbess|duchess|countess|baroness|stern|cold|general|knight|paladin|magistrate|judge)\b/;
const M_GRUFF = /\b(dwarf|dwarves|dwarven|gruff|blacksmith|smith|guards?|soldiers?|captain|mercenar(y|ies)|bandits?|innkeeper|barkeep|bartender|sailors?|pirates?|thugs?|brutes?|sergeant|miner|hunter|warrior|barbarian|half-orc|tough|scarred)\b/;
const M_NOBLE = /\b(lord|king|prince|duke|count|baron|noble|nobleman|priest|cleric|mage|wizard|scholar|elf|elves|elven|emperor|chancellor|merchant prince|archmage|bishop|steward|courtier|bard|diplomat|refined)\b/;
const M_YOUNG = /\b(boy|lad|young|youth|apprentice|squire|urchin|halfling|gnome|child|kid|stable ?hand|page|nervous)\b/;
const MALE = /\b(he|him|his|man|men|male|boy|lad|lord|king|sir|father|husband|brother|son|uncle|grandfather|monk|friar|nobleman|gentleman|old man)\b/;

/** "male" | "female" | null from free-text traits. */
export function genderCue(text: string): "male" | "female" | null {
  const t = text.toLowerCase();
  const f = FEMALE.test(t);
  const m = MALE.test(t);
  return f && !m ? "female" : m && !f ? "male" : null;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Pick a voice from an NPC's name + traits. Deterministic, never returns a narrator voice. */
export function autoVoiceFor(npc: { npcId?: string; name: string; traits?: string }): string {
  const t = `${npc.name} ${npc.traits ?? ""}`.toLowerCase();
  for (const [id, re] of KW) {
    // A dwarf / half-orc stays gruff even when old ("gruff old dwarf innkeeper").
    if (id === "elder" && /\b(dwarf|dwarves|dwarven|half-orc|gruff)\b/.test(t) && !FEMALE.test(t)) return "male-gruff";
    if (re.test(t)) return id === "elder" && (FEMALE.test(t) || /\b(crone|granny|grandmother)\b/.test(t)) ? "crone" : id;
  }
  if (FEMALE.test(t)) return F_STERN.test(t) ? "female-stern" : F_YOUNG.test(t) ? "female-young" : "female-warm";
  if (M_GRUFF.test(t)) return "male-gruff";
  if (M_NOBLE.test(t)) return "male-noble";
  if (M_YOUNG.test(t)) return "male-young";
  // No keyword hit: stay true to a stated gender ("middle-aged human man, frightened miller").
  const pool = MALE.test(t) ? ["male-gruff", "male-noble", "male-young"] : ["male-gruff", "male-noble", "female-warm", "male-young", "female-young", "female-stern"];
  return pool[hash(npc.npcId ?? npcIdFor(npc.name)) % pool.length];
}

/**
 * Traits for voice casting: the DM's tag traits, plus a gender word when the tag didn't say but
 * the narration around the NPC's name does ("Maeve, a sturdy woman in her forties… She nods").
 */
export function castingTraits(npc: { name: string; traits?: string }, replyText: string): string {
  const traits = npc.traits ?? "";
  const lower = traits.toLowerCase();
  if (FEMALE.test(lower) || /\b(he|him|his|man|men|male|boy|lad|lord|king|sir)\b/.test(lower)) return traits;
  const first = npc.name.split(/\s+/).find((w) => w.length > 2) ?? npc.name;
  const sentences = replyText.split(/(?<=[.!?…])\s+/);
  const near: string[] = [];
  sentences.forEach((s2, i) => {
    if (s2.includes(first)) near.push(s2, sentences[i + 1] ?? "");
  });
  const ctx = near.join(" ").toLowerCase();
  const fem = (ctx.match(/\b(she|her|woman|lady|girl|mother|matron|queen|wife|sister)\b/g) ?? []).length;
  const masc = (ctx.match(/\b(he|him|his|man|boy|father|king|husband|brother)\b/g) ?? []).length;
  if (fem > masc) return `${traits} woman`.trim();
  if (masc > fem) return `${traits} man`.trim();
  return traits;
}

/** Per-campaign NPC voice book. `source` = "auto" (traits) or "dm" (override). */
export type NpcVoice = { npcId: string; name: string; traits?: string; voiceId: string; source: "auto" | "dm"; updatedAt?: string };

/** Voice to use for a segment given the campaign's book (unknown NPCs get an auto voice). */
export function voiceForSegment(seg: VoiceSegment, book: Record<string, NpcVoice>, narratorVoice = "narrator"): string {
  if (seg.kind === "narration") return isVoiceId(narratorVoice) ? narratorVoice : "narrator";
  return book[seg.npcId]?.voiceId ?? autoVoiceFor(seg);
}

// ───────────────────────────── scene audio ─────────────────────────────

export const SCENE_MOODS = ["tavern", "forest", "dungeon", "cave", "city", "storm", "combat", "boss", "victory", "rest", "camp", "tense"] as const;
export type SceneMood = (typeof SCENE_MOODS)[number];
export function isSceneMood(m: unknown): m is SceneMood {
  return typeof m === "string" && (SCENE_MOODS as readonly string[]).includes(m);
}

/** Deterministic mood for a scene title or "set the scene" brief. First match wins. */
const SCENE_MOOD_WORDS: Array<[SceneMood, RegExp]> = [
  ["boss", /\b(boss|dragon|lich|beholder)\b/],
  ["victory", /\b(victory|triumph)\b/],
  ["camp", /\b(camp|campsite|campfire|long rest|make camp)\b/],
  ["rest", /\b(short rest|rest)\b/],
  ["tavern", /\b(tavern|inn|alehouse|pub)\b/],
  ["dungeon", /\b(dungeon|crypt|tomb|catacomb|sewer)\b/],
  ["cave", /\b(cave|cavern)\b/],
  ["city", /\b(city|town|market|street)\b/],
  ["storm", /\b(storm|thunder|downpour)\b/],
  ["forest", /\b(forest|woods|wilderness|road|explore|exploration|ambiance|ambient|travel)\b/],
  ["combat", /\b(combat|ambush|battle|fight)\b/],
  ["tense", /\b(tense|suspense|set the scene)\b/],
];
export function moodForSceneText(text: string): SceneMood | null {
  const t = text.toLowerCase();
  for (const [mood, re] of SCENE_MOOD_WORDS) if (re.test(t)) return mood;
  return null;
}

/** Static files served by the client (packages/client/public/audio). */
export const MOOD_TRACKS: Record<SceneMood, { label: string; ambience: string; music: string; stinger?: string }> = {
  tavern: { label: "Tavern", ambience: "/audio/ambience/tavern.ogg", music: "/audio/music/tavern.ogg" },
  forest: { label: "Ambiance", ambience: "/audio/ambience/forest.ogg", music: "/audio/music/explore.ogg" },
  dungeon: { label: "Dungeon", ambience: "/audio/ambience/dungeon.ogg", music: "/audio/music/dark.ogg" },
  cave: { label: "Cave", ambience: "/audio/ambience/cave.ogg", music: "/audio/music/dark.ogg" },
  city: { label: "City", ambience: "/audio/ambience/city.ogg", music: "/audio/music/explore.ogg" },
  storm: { label: "Storm", ambience: "/audio/ambience/storm.ogg", music: "/audio/music/dark.ogg" },
  combat: { label: "Combat", ambience: "/audio/ambience/combat.ogg", music: "/audio/music/combat.ogg" },
  boss: { label: "Boss fight", ambience: "/audio/ambience/boss.ogg", music: "/audio/music/boss.ogg" },
  victory: { label: "Victory", ambience: "/audio/ambience/forest.ogg", music: "/audio/music/victory.ogg", stinger: "/audio/sfx/victory.ogg" },
  rest: { label: "Rest", ambience: "/audio/ambience/rest.ogg", music: "/audio/music/rest.ogg" },
  camp: { label: "Camp", ambience: "/audio/ambience/rest.ogg", music: "/audio/music/rest.ogg" },
  tense: { label: "DM", ambience: "/audio/ambience/combat.ogg", music: "/audio/music/dark.ogg" },
};

export const SFX = {
  dice: "/audio/sfx/dice.ogg",
  dice2: "/audio/sfx/dice-2.ogg",
  crit: "/audio/sfx/crit.ogg",
  fumble: "/audio/sfx/fumble.ogg",
  spell: "/audio/sfx/spell.ogg",
  levelup: "/audio/sfx/levelup.ogg",
  victory: "/audio/sfx/victory.ogg",
  trap: "/audio/sfx/trap.ogg",
  door: "/audio/sfx/door.ogg",
  hit: "/audio/sfx/hit.ogg",
  roar: "/audio/sfx/roar.ogg",
} as const;
export type SfxId = keyof typeof SFX;
export function isSfxId(s: unknown): s is SfxId {
  return typeof s === "string" && s in SFX;
}

/** Named ambience loops the DM can layer (rain/fire reuse existing CC0 beds so the AppImage stays lean). */
export const AMBIENCE_LOOPS = {
  rain: { label: "Rain", url: "/audio/ambience/storm.ogg" },
  fire: { label: "Fire", url: "/audio/ambience/rest.ogg" },
  wind: { label: "Wind", url: "/audio/ambience/forest.ogg" },
  cave: { label: "Cave drip", url: "/audio/ambience/cave.ogg" },
} as const;
export type AmbienceLoopId = keyof typeof AMBIENCE_LOOPS;
export function isAmbienceLoopId(s: unknown): s is AmbienceLoopId {
  return typeof s === "string" && s in AMBIENCE_LOOPS;
}

/** Labels for the Battle / Build sound-effect palette. */
export const SFX_LABELS: Record<SfxId, string> = {
  dice: "Dice",
  dice2: "Dice",
  crit: "Crit",
  fumble: "Fumble",
  spell: "Spell whoosh",
  levelup: "Level up",
  victory: "Victory",
  trap: "Trap click",
  door: "Door creak",
  hit: "Sword hit",
  roar: "Roar",
};

export const SFX_PALETTE: SfxId[] = ["trap", "door", "hit", "spell", "roar", "crit", "levelup", "victory"];

/** Which SFX a table event should trigger (null = none). */
export function sfxForEvent(ev: { kind: string; payload?: any }): SfxId | null {
  const p = ev.payload ?? {};
  if (ev.kind === "roll") return p.nat20 ? "crit" : p.nat1 ? "fumble" : "dice";
  if (ev.kind === "tool_result" && p.name === "roll_dice" && p.result?.ok) return "dice";
  if (ev.kind === "spell_cast") return "spell";
  if (ev.kind === "level_up") return "levelup";
  return null;
}
