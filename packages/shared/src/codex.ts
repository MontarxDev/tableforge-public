import { npcIdFor } from "./voice";
/**
 * NPCs, journal/codex and session recaps — shared between host and client.
 *
 * One illustrated, auto-maintained codex per campaign: quests, NPCs met, places visited,
 * creatures encountered, items of note, clues/lore. The DM (human or AI) sees everything;
 * players get `playerCodexView()` — hidden entries removed, DM secrets stripped, and creature
 * stat details revealed progressively (seen → fought → defeated).
 */

export type CodexKind = "quest" | "npc" | "place" | "creature" | "item" | "clue";
export const CODEX_KINDS: CodexKind[] = ["quest", "npc", "place", "creature", "item", "clue"];
export const CODEX_LABELS: Record<CodexKind, string> = {
  quest: "Quests",
  npc: "NPCs",
  place: "Locations",
  creature: "Bestiary",
  item: "Loot",
  clue: "Clues & lore",
};

/** Attitude toward the party: a simple five-step track. */
export const DISPOSITIONS = [
  { value: -2, label: "Hostile" },
  { value: -1, label: "Unfriendly" },
  { value: 0, label: "Indifferent" },
  { value: 1, label: "Friendly" },
  { value: 2, label: "Allied" },
] as const;
export type Disposition = -2 | -1 | 0 | 1 | 2;

export function clampDisposition(n: unknown): Disposition {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 0;
  return Math.max(-2, Math.min(2, v)) as Disposition;
}
export function dispositionLabel(n: number | null | undefined): string {
  return DISPOSITIONS.find((d) => d.value === clampDisposition(n ?? 0))!.label;
}
/** Accepts a number or a word ("friendly", "hostile", "neutral", "ally"...). */
export function parseDisposition(v: unknown): Disposition | undefined {
  if (v == null || v === "") return undefined;
  if (typeof v === "number") return clampDisposition(v);
  const s = String(v).toLowerCase().trim();
  if (/^-?\d+$/.test(s)) return clampDisposition(Number(s));
  if (/hostile|enemy|hateful|murderous/.test(s)) return -2;
  if (/unfriendly|wary|suspicious|cold|annoyed|distrust/.test(s)) return -1;
  if (/allied|ally|devoted|loyal/.test(s)) return 2;
  if (/friendly|warm|helpful|grateful|kind/.test(s)) return 1;
  if (/neutral|indifferent|curious|cautious/.test(s)) return 0;
  return undefined;
}

export type QuestStatus = "active" | "completed" | "failed";
export type QuestObjective = { id: string; text: string; done: boolean; hidden?: boolean };

export type NpcData = {
  species?: string;
  role?: string;
  location?: string;
  disposition: Disposition;
  /** Important NPCs get a name card when they first appear. */
  important?: boolean;
  /** Stable id shared with the voice book (same as npcIdFor). */
  npcId: string;
  portraitSource?: "generated" | "preset" | "upload";
  portraitPending?: boolean;
  /** Other names the party knows them by ("Scarred Man" before the real name came out). */
  aliases?: string[];
  /** Auto-created from tagged dialogue (the DM didn't call introduce_npc yet). */
  auto?: boolean;
  /** Voice/casting traits from the dialogue tag ("gruff old dwarf innkeeper"). */
  traits?: string;
};
export type QuestData = { status: QuestStatus; objectives: QuestObjective[]; giver?: string };
export type PlaceData = { sceneKey?: string; visits: number };
export type CreatureStats = {
  size?: string;
  type?: string;
  cr?: string;
  ac?: number | string;
  hp?: number | string;
  speed?: string;
  traits?: string[];
  actions?: string[];
};
/** 1 = seen (name + art), 2 = fought (size/type), 3 = defeated (AC, HP, CR, speed, traits, attacks). */
export type CreatureKnowledge = 1 | 2 | 3;
export type CreatureData = {
  monsterSlug?: string;
  knowledge: CreatureKnowledge;
  encountered: number;
  defeated: number;
  learned: string[];
  stats?: CreatureStats;
};
export type ItemData = { slug?: string; rarity?: string; holder?: string };

export type CodexEntry = {
  id: string;
  campaignId: string;
  kind: CodexKind;
  /** Stable per-kind key (slug of the name, or monster slug). */
  key: string;
  title: string;
  /** Public one-liner / description. */
  summary: string;
  /** Longer public notes the party knows. */
  notes?: string;
  artUrl?: string | null;
  /** DM-hidden entries are invisible to players. */
  hidden: boolean;
  /** DM-only secret notes. Never sent to players. */
  secret?: string;
  npc?: NpcData;
  quest?: QuestData;
  place?: PlaceData;
  creature?: CreatureData;
  item?: ItemData;
  firstSessionId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type JournalNote = { id: string; entryId: string | null; userId: string; text: string; createdAt: string; updatedAt: string };

/** Same algorithm as the voice system's npcIdFor so NPC records and voices share ids. */
export function codexKey(name: string): string {
  // Same slug as the voice system's npcIdFor, so NPC journal ids key the NPC voice book too.
  const s = String(name ?? "");
  return s.trim() ? npcIdFor(s) : "entry";
}

/** "Goblin 2", "Goblin (B)", "goblin #3" → "Goblin" (one bestiary entry per kind of foe). */
export function baseCreatureName(name: string): string {
  return String(name ?? "")
    .replace(/\s*(#\s*\d+|\(\s*[a-z0-9]{1,2}\s*\)|\s\d+|\s[A-H])$/i, "")
    .trim();
}

/** Strip anything a player must not see. Returns null when the entry is hidden. */
export function playerCodexView(e: CodexEntry): CodexEntry | null {
  if (e.hidden) return null;
  const out: CodexEntry = { ...e };
  delete out.secret;
  if (out.quest) out.quest = { ...out.quest, objectives: out.quest.objectives.filter((o) => !o.hidden) };
  if (out.creature) {
    const c = out.creature;
    const s = c.stats ?? {};
    const stats: CreatureStats | undefined =
      c.knowledge >= 3
        ? s
        : c.knowledge >= 2
          ? { size: s.size, type: s.type }
          : undefined;
    out.creature = { ...c, stats };
  }
  if (out.npc) out.npc = { ...out.npc };
  return out;
}

export function creatureKnowledgeLabel(k: number): string {
  return k >= 3 ? "Defeated" : k >= 2 ? "Fought" : "Sighted";
}

/* ------------------------------------------------------------------ */
/* NPC portraits                                                       */
/* ------------------------------------------------------------------ */

export const NPC_STYLE_PROMPT =
  "Premium oil-painted fantasy character portrait for a high-end D&D VTT product: a non-player character the party meets. Bust framing (head and shoulders), slight three-quarter view, shallow depth of field. Rich painterly brushwork, warm dramatic key light from upper-left, soft ambient fill, muted atmospheric background. No text, no UI, no watermark, no modern clothing. Original character only: never a real person, celebrity, or existing copyrighted character. Single subject only.";

/** Generic NPC busts committed to the repo (offline fallback). */
export const NPC_PRESETS: Array<{ slug: string; roles: string[]; species?: string; sex?: "f" | "m" }> = [
  { slug: "commoner-man", sex: "m", roles: ["commoner", "villager", "peasant", "farmer", "laborer", "townsman", "man", "porter", "teamster", "stablehand", "fisherman", "miller"] },
  { slug: "commoner-woman", sex: "f", roles: ["villager", "farmer", "woman", "mother", "weaver", "baker", "cook", "maid", "washerwoman", "townswoman", "barmaid", "server", "seamstress"] },
  { slug: "noble-lord", sex: "m", roles: ["noble", "lord", "duke", "baron", "count", "king", "prince", "mayor", "magistrate", "governor", "aristocrat", "patron"] },
  { slug: "noble-lady", sex: "f", species: "half-elf", roles: ["lady", "noblewoman", "duchess", "baroness", "countess", "queen", "princess", "diplomat", "envoy", "courtier"] },
  { slug: "merchant", sex: "m", species: "halfling", roles: ["merchant", "trader", "shopkeeper", "peddler", "vendor", "caravan", "broker", "moneylender", "banker", "jeweler"] },
  { slug: "guard", sex: "m", roles: ["guard", "watchman", "soldier", "sentry", "militia", "warden", "jailer", "gatekeeper", "constable"] },
  { slug: "guard-captain", sex: "f", species: "dwarf", roles: ["captain", "commander", "sergeant", "knight", "marshal", "officer", "veteran", "mercenary"] },
  { slug: "priest", sex: "m", roles: ["priest", "cleric", "monk", "abbot", "friar", "acolyte", "bishop", "chaplain", "healer"] },
  { slug: "priestess", sex: "f", species: "elf", roles: ["priestess", "druid", "oracle", "seer", "nun", "abbess", "shaman"] },
  { slug: "innkeeper", sex: "m", species: "dwarf", roles: ["innkeeper", "barkeep", "bartender", "brewer", "host", "tavern owner"] },
  { slug: "tavern-keeper", sex: "f", species: "half-orc", roles: ["tavern keeper", "tavern-keeper", "landlady", "bouncer", "cook", "barmaid"] },
  { slug: "blacksmith", sex: "m", roles: ["blacksmith", "smith", "armorer", "weaponsmith", "craftsman", "carpenter", "mason", "miner", "artisan"] },
  { slug: "scholar", species: "gnome", roles: ["scholar", "sage", "wizard", "librarian", "alchemist", "scribe", "tinker", "inventor", "professor", "astrologer", "mage"] },
  { slug: "sailor", sex: "f", roles: ["sailor", "captain of the", "pirate", "dockworker", "navigator", "harbormaster", "fisher", "smuggler", "boatman"] },
  { slug: "street-rogue", sex: "f", species: "tiefling", roles: ["thief", "rogue", "urchin", "pickpocket", "spy", "informant", "fence", "cutpurse", "assassin", "thug", "gambler", "con artist"] },
  { slug: "hermit", sex: "m", roles: ["hermit", "wanderer", "beggar", "elder", "old", "prophet", "mystic", "witch", "storyteller", "recluse", "guide", "ranger"] },
];

export function npcPresetPath(slug: string): string {
  return `/api/art/npcs/${slug}.webp`;
}

const SPECIES_WORDS: Array<[string, RegExp]> = [
  ["dragonborn", /dragonborn/],
  ["half-elf", /half[- ]?elf/],
  ["half-orc", /half[- ]?orc/],
  ["dwarf", /dwar(f|ves|ven)/],
  ["elf", /\belf|elven|elves/],
  ["gnome", /gnom/],
  ["halfling", /halfling|hobbit/],
  ["tiefling", /tiefling|infernal/],
  ["human", /human|man\b|woman\b/],
];
const ROLE_CLASS: Array<[string, RegExp]> = [
  ["cleric", /priest|cleric|acolyte|healer|bishop|abbot|monk of|temple/],
  ["wizard", /wizard|mage|sage|scholar|alchemist|arcan|sorcer|warlock|witch/],
  ["rogue", /thief|rogue|spy|assassin|cutpurse|smuggler|urchin|fence/],
  ["bard", /bard|minstrel|singer|performer|poet|storyteller/],
  ["paladin", /paladin|templar|holy knight/],
  ["ranger", /ranger|hunter|scout|tracker|guide/],
  ["druid", /druid|shaman/],
  ["fighter", /guard|soldier|captain|knight|mercenary|warrior|sergeant|commander/],
  ["monk", /\bmonk\b/],
  ["barbarian", /barbarian|berserker|chieftain/],
];

const FEMALE_RE = /\b(she|her|woman|lady|girl|wife|mother|daughter|matron|widow|priestess|landlady|queen|duchess|baroness|countess|princess|abbess|nun)\b/;
const MALE_RE = /\b(he|his|him|man|lord|husband|father|son|brother|king|duke|baron|prince|abbot|monk|friar)\b/;

/**
 * Offline NPC portrait: a matching species × class adventurer portrait when the NPC is a
 * playable species with an adventurer-ish role, else the closest generic NPC bust by role.
 */
export function pickNpcPortrait(input: { name?: string | null; species?: string | null; role?: string | null; description?: string | null }): { url: string; preset: string } {
  const role = String(input.role ?? "").toLowerCase();
  const all = `${role} ${input.description ?? ""}`.toLowerCase();
  const speciesText = `${input.species ?? ""}`.toLowerCase() || all;
  const species = SPECIES_WORDS.find(([, re]) => re.test(speciesText))?.[0] ?? null;
  const cls = ROLE_CLASS.find(([, re]) => re.test(role))?.[0] ?? null;
  let best: { p: (typeof NPC_PRESETS)[number]; score: number } | null = null;
  let bestHuman: { p: (typeof NPC_PRESETS)[number]; score: number } | null = null;
  const isF = FEMALE_RE.test(all);
  const isM = !isF && MALE_RE.test(all);
  for (const p of NPC_PRESETS) {
    if ((isF && p.sex === "m") || (isM && p.sex === "f")) continue;
    let score = 0;
    for (const r of p.roles) {
      const re = new RegExp(`\\b${r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
      if (re.test(role)) score += 3;
      else if (re.test(all)) score += 1;
    }
    if (score > 0 && species && (p.species ?? "human") === species) score += 2;
    if (score > 0 && (!best || score > best.score)) best = { p, score };
    if (score > 0 && !p.species && (!bestHuman || score > bestHuman.score)) bestHuman = { p, score };
  }
  const nonHuman = species && species !== "human";
  if (nonHuman) {
    // A generic bust of the right species and role is ideal; otherwise prefer the species
    // portrait (a dwarf guard should look like a dwarf, not a human guard).
    if (best && (best.p.species ?? "human") === species) return { url: npcPresetPath(best.p.slug), preset: best.p.slug };
    if (cls) return { url: `/api/art/portraits/${species}-${cls}.webp`, preset: `${species}-${cls}` };
    const same = NPC_PRESETS.find((x) => x.species === species);
    if (same) return { url: npcPresetPath(same.slug), preset: same.slug };
    return { url: `/api/art/portraits/${species}-fighter.webp`, preset: `${species}-fighter` };
  }
  // A human NPC should not get a bust of another species (e.g. the halfling merchant).
  if (best && species === "human" && best.p.species) best = bestHuman;
  if (best) return { url: npcPresetPath(best.p.slug), preset: best.p.slug };
  if (cls) return { url: `/api/art/portraits/human-${cls}.webp`, preset: `human-${cls}` };
  if (species === "human") {
    const female = isF;
    const old = /\b(old|elderly|aged|gray|grey|white-haired|silver-haired|wrinkled)\b/.test(all);
    const slug = female ? "commoner-woman" : old ? "hermit" : "commoner-man";
    return { url: npcPresetPath(slug), preset: slug };
  }
  const pool = ["commoner-man", "commoner-woman", "hermit", "merchant"];
  let h = 0;
  for (const ch of String(input.name ?? "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const slug = pool[h % pool.length];
  return { url: npcPresetPath(slug), preset: slug };
}

/* ------------------------------------------------------------------ */
/* Session recap                                                       */
/* ------------------------------------------------------------------ */

export type RecapBeat = {
  title: string;
  text: string;
  artUrl?: string | null;
  /** scene | npc | creature | moment | item | quest */
  artKind?: string;
  /** Journal entry the beat's art came from (art is dropped for players if it is hidden later). */
  entryId?: string | null;
};
export type SessionRecap = {
  sessionId: string;
  campaignId: string;
  /** Session(s) the recap summarizes. */
  fromSessionIds: string[];
  title: string;
  beats: RecapBeat[];
  /** Plain text for phones and the voice system (read aloud). */
  text: string;
  /** llm = model-written and audited against the canon ledger; ledger = built from recorded facts; template = event log only. */
  source: "llm" | "template" | "ledger";
  /** Recap honesty check (Phase 2.1): beats dropped for inventing things, ledger facts added back. */
  audit?: { dropped: Array<{ title: string; text: string; reason: string }>; added: string[]; ledgerEntries: number };
  createdAt: string;
  /** Drafts are DM-only until the DM plays them (missing = published, for older recaps). */
  status?: "draft" | "published";
  editedAt?: string;
};

export function recapPlainText(r: Pick<SessionRecap, "title" | "beats">): string {
  return [r.title, ...r.beats.map((b) => b.text)].join(" ").replace(/\s+/g, " ").trim();
}

/** Lightweight event shape the template recap understands. */
export type RecapEvent = { kind: string; payload: any; createdAt?: string };

function sentence(s: string, max = 220): string {
  const t = String(s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const dot = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return (dot > 60 ? cut.slice(0, dot + 1) : cut.replace(/\s+\S*$/, "") + "…").trim();
}

/**
 * Offline recap: build 4–8 beats from logged events (scenes, NPCs met, foes, moments, loot,
 * quest changes, the last narration). Art comes from the codex/scene URLs in the payloads.
 */
export function templateRecap(events: RecapEvent[], opts: { campaignName?: string; maxBeats?: number } = {}): { title: string; beats: RecapBeat[] } {
  const max = Math.max(4, Math.min(8, opts.maxBeats ?? 6));
  const beats: RecapBeat[] = [];
  const seen = new Set<string>();
  const push = (key: string, b: RecapBeat) => {
    if (seen.has(key)) return;
    seen.add(key);
    beats.push(b);
  };
  let firstNarration = "";
  let lastNarration = "";
  for (const e of events) {
    const p = e.payload ?? {};
    if (e.kind === "assistant_message" && p.text) {
      if (!firstNarration) firstNarration = String(p.text);
      lastNarration = String(p.text);
    }
    if (e.kind === "codex_event") {
      const t = p.type;
      if (t === "place") push(`place:${p.title}`, { title: p.title, text: `The party reached ${p.title}.${p.summary ? ` ${sentence(p.summary, 140)}` : ""}`, artUrl: p.artUrl, artKind: "scene" });
      if (t === "npc") push(`npc:${p.title}`, { title: p.title, text: `They met ${p.title}${p.role ? `, ${p.role}` : ""}.${p.summary ? ` ${sentence(p.summary, 120)}` : ""}`, artUrl: p.artUrl, artKind: "npc" });
      if (t === "creature-defeated") push(`cd:${p.title}`, { title: p.title, text: `${p.title} fell before the party's blades.`, artUrl: p.artUrl, artKind: "creature" });
      else if (t === "creature") push(`c:${p.title}`, { title: p.title, text: `${p.title} barred the way.`, artUrl: p.artUrl, artKind: "creature" });
      if (t === "quest") push(`q:${p.title}:${p.status}`, { title: p.title, text: p.status === "completed" ? `Quest complete: ${p.title}.` : p.status === "failed" ? `The quest "${p.title}" was lost.` : `A new quest: ${p.title}.${p.summary ? ` ${sentence(p.summary, 120)}` : ""}`, artUrl: p.artUrl, artKind: "quest" });
      if (t === "item") push(`i:${p.title}`, { title: p.title, text: `${p.holder ? `${p.holder} claimed` : "The party found"} ${p.title}.`, artUrl: p.artUrl, artKind: "item" });
      if (t === "npc-revealed") push(`r:${p.title}`, { title: p.title, text: sentence(p.text || `${p.title} revealed their true name.`, 160), artUrl: p.artUrl, artKind: "npc" });
      if (t === "clue") push(`k:${p.title}`, { title: p.title, text: `A clue: ${sentence(p.summary || p.title, 140)}`, artUrl: p.artUrl, artKind: "clue" });
    }
    // Kills already show as "creature-defeated"; the template adds who fled or fell.
    if (e.kind === "combat_outcome" && p.text && p.result !== "slain") {
      push(`co:${p.text}`, { title: p.title || "The fight", text: sentence(p.text, 160), artUrl: p.artUrl, artKind: "creature" });
    }
    // Consequences that stick: the party's notable deeds, as the town retells them.
    if (e.kind === "deed" && p.text && Number(p.notoriety ?? 0) >= 1) {
      push(`d:${p.text}`, { title: "Word gets around", text: sentence(p.rumor ? `${p.text}. Word is: "${p.rumor}"` : p.text, 180), artKind: "moment" });
    }
    if (e.kind === "moment" && p.kind && p.line && ["killing-blow", "pc-down", "level-up", "boss-reveal", "rare-loot"].includes(p.kind)) {
      push(`m:${p.kind}:${p.line}`, { title: p.title, text: sentence(p.line, 160), artUrl: p.artUrl, artKind: "moment" });
    }
  }
  const out: RecapBeat[] = [];
  if (firstNarration) out.push({ title: "Where it began", text: sentence(firstNarration, 200), artKind: "narration" });
  // Keep the most significant beats, preserving order.
  const room = max - out.length - (lastNarration && lastNarration !== firstNarration ? 1 : 0);
  out.push(...beats.slice(-Math.max(0, room)));
  if (lastNarration && lastNarration !== firstNarration) out.push({ title: "Where we left off", text: sentence(lastNarration, 220), artKind: "narration" });
  while (out.length < 4 && out.length > 0) {
    out.splice(out.length - 1, 0, { title: "The road goes on", text: "The tale picks up where you left it.", artKind: "narration" });
  }
  if (!out.length) out.push({ title: "A tale yet untold", text: "No deeds have been recorded yet. The story begins tonight.", artKind: "narration" });
  return { title: `Previously${opts.campaignName ? ` in ${opts.campaignName}` : ""}…`, beats: out };
}

/** Parse the LLM's recap JSON (tolerates code fences / prose around it). */
export function parseRecapJson(raw: string): { title?: string; beats: Array<{ title: string; text: string; art?: string }> } | null {
  const s = String(raw ?? "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(s.slice(start, end + 1));
    const beats = (Array.isArray(j.beats) ? j.beats : [])
      .map((b: any) => ({ title: sentence(String(b?.title ?? ""), 60), text: sentence(String(b?.text ?? ""), 260), art: b?.art ? String(b.art) : undefined }))
      .filter((b: any) => b.text);
    if (beats.length < 2) return null;
    return { title: j.title ? sentence(String(j.title), 80) : undefined, beats: beats.slice(0, 8) };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* NPC faces next to dialogue                                          */
/* ------------------------------------------------------------------ */

export type NpcFace = { npcId: string; title: string; artUrl?: string | null; aliases?: string[] };

/** Every name an NPC answers to (title, short name, aliases), longest first. */
export function npcNames(n: { title: string; aliases?: string[] }): string[] {
  const all = [n.title, npcShortName(n.title), ...(n.aliases ?? [])].filter((x) => x && x.length > 2);
  return [...new Set(all)].sort((a, b) => b.length - a.length);
}

const HONORIFICS = /^(captain|capt\.?|lord|lady|sir|dame|master|mistress|mister|mr\.?|mrs\.?|ms\.?|old|young|father|mother|brother|sister|elder|king|queen|prince|princess|duke|duchess|baron|baroness|count|countess|sergeant|commander|magistrate|mayor|doctor|dr\.?|professor|archmage|high|the)$/i;

/** "Captain Elandor Vale" → "Elandor"; "Old Tam" → "Tam"; "Lira" → "Lira" (labels, matching). */
export function npcShortName(title: string): string {
  const words = String(title ?? "").trim().split(/\s+/).filter(Boolean);
  return words.find((w) => !HONORIFICS.test(w)) ?? words[words.length - 1] ?? "";
}

/**
 * Speakers from the voice system's NPC segments (exact attribution from <npc> tags): a paragraph
 * containing an NPC segment's line gets that NPC's face (when the NPC is in the journal). Others
 * fall back to the heuristic in speakersForParagraphs.
 */
export function speakersFromSegments(
  paragraphs: string[],
  npcs: NpcFace[],
  segments: Array<{ kind: string; npcId?: string; name?: string; text: string }> | null | undefined,
): Array<NpcFace | null> {
  const guess = speakersForParagraphs(paragraphs, npcs);
  const lines = (segments ?? []).filter((s) => s.kind === "npc" && s.text && (s.npcId || s.name));
  if (!lines.length) return guess;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const byId = new Map<string, NpcFace>();
  for (const n of npcs) for (const k of [n.npcId || codexKey(n.title), codexKey(n.title), ...(n.aliases ?? []).map(codexKey)]) if (!byId.has(k)) byId.set(k, n);
  return paragraphs.map((p, i) => {
    const np = norm(p);
    for (const s of lines) {
      const probe = norm(s.text).slice(0, 48);
      if (probe.length < 4 || !np.includes(probe)) continue;
      const id = s.npcId || codexKey(s.name!);
      // Exact id, or the journal knows them by a longer name ("Vale" → "Captain Elandor Vale").
      const face = byId.get(id) ?? npcs.find((n) => codexKey(n.title).split("-").includes(id));
      return face ?? null;
    }
    return guess[i];
  });
}

/**
 * Speakers for consecutive paragraphs. Like speakerForParagraph, plus a carry-over: a quoted
 * paragraph that names no one ("Who are you?" he growls) belongs to the NPC named just before.
 */
export function speakersForParagraphs(paragraphs: string[], npcs: NpcFace[]): Array<NpcFace | null> {
  let last: NpcFace | null = null;
  return paragraphs.map((p) => {
    const direct = speakerForParagraph(p, npcs);
    const mentioned = direct ?? mentionedNpc(p, npcs);
    let who = direct;
    if (!who && last && !mentioned && /["“]/.test(p) && (/^\s*["“]/.test(p) || /["”],?\s+(he|she|they)\s+\w+/i.test(p))) who = last;
    if (mentioned) last = mentioned;
    return who;
  });
}

function mentionedNpc(paragraph: string, npcs: NpcFace[]): NpcFace | null {
  let best: { n: NpcFace; at: number } | null = null;
  for (const n of npcs) {
    for (const nm of npcNames(n)) {
      const m = new RegExp(`\\b${nm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").exec(paragraph);
      if (m && (!best || m.index < best.at)) best = { n, at: m.index };
    }
  }
  return best?.n ?? null;
}

/**
 * For each paragraph of narration, the NPC (if any) who speaks in it: a quoted line plus the
 * NPC's name (or first name) in the same paragraph, or an inline <npc name="…"> voice tag.
 */
export function speakerForParagraph(paragraph: string, npcs: NpcFace[]): NpcFace | null {
  const tag = paragraph.match(/<npc\b[^>]*name\s*=\s*["']([^"']+)["']/i);
  if (tag) {
    const k = codexKey(tag[1]);
    return npcs.find((n) => n.npcId === k || codexKey(n.title) === k || (n.aliases ?? []).some((a) => codexKey(a) === k)) ?? null;
  }
  if (!/["“”«»]/.test(paragraph)) return null;
  let best: { n: NpcFace; at: number } | null = null;
  for (const n of npcs) {
    const names = npcNames(n);
    for (const nm of names) {
      const re = new RegExp(`\\b${nm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      const m = re.exec(paragraph);
      if (m && (!best || m.index < best.at)) best = { n, at: m.index };
    }
  }
  return best?.n ?? null;
}

const PLACEHOLDER_NOUNS = new Set(
  "man woman figure stranger guard boy girl child kid elf dwarf halfling gnome orc tiefling dragonborn knight merchant priest priestess rider traveler traveller one mage wizard thief thug soldier sailor beggar hunter farmer noble youth crone hag elder giant monk drunk patron cultist bandit".split(" "),
);
/** A descriptive stand-in name ("Scarred Man", "the Hooded Figure") rather than a proper name. */
export function isPlaceholderName(title: string): boolean {
  const words = String(title ?? "").trim().replace(/^the\s+/i, "").split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 4) return false;
  return PLACEHOLDER_NOUNS.has(words[words.length - 1].toLowerCase());
}
