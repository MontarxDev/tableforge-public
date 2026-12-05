/**
 * Canon ledger (Phase 2.1): an engine-kept record of what is TRUE in a campaign — rewards promised
 * and paid, NPCs met and their attitude, fight outcomes, quests, secrets actually discovered, items
 * gained, where the party is. Entries are written from engine events (tool results, combat state,
 * loot, handouts, adventure reveals, the DM's own narration as shown to the table), never from a
 * model's recollection. The ledger is injected into every DM turn and is the spine of every
 * "Previously on…" recap.
 *
 * Scene travel (Phase 2.2) also lives here: pure detection of "the party left / arrived" from the
 * player's words, the narration and tool signals.
 */

export type CanonKind = "reward" | "npc" | "combat" | "quest" | "secret" | "item" | "place" | "handout" | "note";
export const CANON_KINDS: CanonKind[] = ["reward", "quest", "combat", "npc", "secret", "item", "place", "handout", "note"];

export type CanonVisibility = "table" | "dm";

export type CanonEntry = {
  id: string;
  campaignId: string;
  sessionId: string | null;
  kind: CanonKind;
  /** Dedupe key (one entry per promise / NPC / fight / quest …). */
  key: string;
  text: string;
  /** reward: promised | paid · quest: active | completed | failed · npc: attitude · combat: active | ended · place: current | visited */
  status?: string | null;
  /** What wrote it: tool:<name> | combat | handout | narration | loot | adventure | dm */
  source: string;
  visibility: CanonVisibility;
  /** The DM edited the text: engine updates no longer overwrite it. */
  dmEdited?: boolean;
  /** Soft-deleted by the DM (kept so the same engine event doesn't resurrect it). */
  deleted?: boolean;
  data?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

const KIND_LABEL: Record<CanonKind, string> = {
  reward: "Rewards & promises",
  quest: "Quests",
  combat: "Fights",
  npc: "People met",
  secret: "Secrets discovered",
  item: "Items & treasure",
  place: "Places",
  handout: "Handouts",
  note: "DM notes",
};

export const canonKey = (...parts: Array<string | number | null | undefined>) =>
  parts
    .filter((p) => p != null && p !== "")
    .map((p) =>
      String(p)
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .join(":");

/**
 * Compact system-prompt block. Live entries only; the DM's notes and DM-only entries are labelled.
 * Kept under `max` characters by trimming the oldest entries of the busiest kinds first.
 */
export function ledgerPromptBlock(entries: CanonEntry[], opts: { max?: number } = {}): string {
  const max = opts.max ?? 1600;
  const live = entries.filter((e) => !e.deleted && e.text.trim());
  if (!live.length) return "";
  const head =
    "CANON LEDGER — engine-recorded facts from play (true; never contradict them). When anyone asks what happened before, answer from this ledger and the recent log only. If something is not recorded here, the characters aren't sure: say so in character instead of inventing an outcome, a reward or a name.";
  const perKind = new Map<CanonKind, CanonEntry[]>();
  for (const k of CANON_KINDS) perKind.set(k, []);
  for (const e of [...live].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) perKind.get(e.kind)?.push(e);
  const caps: Record<CanonKind, number> = { reward: 6, quest: 6, combat: 5, npc: 10, secret: 6, item: 6, place: 4, handout: 4, note: 6 };
  const render = () => {
    const lines: string[] = [head];
    for (const k of CANON_KINDS) {
      const list = (perKind.get(k) ?? []).slice(-caps[k]);
      if (!list.length) continue;
      lines.push(`${KIND_LABEL[k]}:`);
      for (const e of list) lines.push(`- ${e.status ? `[${e.status}] ` : ""}${e.text}${e.visibility === "dm" ? " (DM only — not known to the players)" : ""}`);
    }
    return lines.join("\n");
  };
  let out = render();
  while (out.length > max) {
    const busiest = CANON_KINDS.filter((k) => caps[k] > 1).sort((a, b) => caps[b] - caps[a])[0];
    if (!busiest) break;
    caps[busiest] -= 1;
    out = render();
  }
  return out.length > max ? out.slice(0, max) : out;
}

/* ------------------------------------------------------------------ coins in text */

const NUM_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};

function wordsToNumber(raw: string): number | null {
  const s = raw.toLowerCase().replace(/,/g, "").trim();
  if (/^\d+$/.test(s)) return Number(s);
  let total = 0;
  let cur = 0;
  let any = false;
  for (const w of s.split(/[\s-]+/)) {
    if (w === "and") continue;
    if (w === "hundred") {
      cur = (cur || 1) * 100;
      any = true;
      continue;
    }
    if (w === "thousand") {
      total += (cur || 1) * 1000;
      cur = 0;
      any = true;
      continue;
    }
    const n = NUM_WORDS[w];
    if (n == null) return null;
    cur += n;
    any = true;
  }
  return any ? total + cur : null;
}

const NUM = String.raw`(\d[\d,]*|(?:(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|and)[\s-]*)+)`;
const UNIT = String.raw`(gp|sp|cp|pp|gold|silver|copper|platinum)(?:\s+(?:pieces?|coins?|crowns?|marks?|sovereigns?|nobles?))?`;
const COIN_RE = new RegExp(String.raw`\b${NUM}\s*${UNIT}\b`, "gi");

export type CoinAmount = { amount: number; unit: "gp" | "sp" | "cp" | "pp" };

/** Coin amounts mentioned in text ("25 gp", "twenty-five gold crowns", "50 silver"). */
export function coinsInText(text: string): CoinAmount[] {
  const out: CoinAmount[] = [];
  for (const m of String(text ?? "").matchAll(COIN_RE)) {
    const n = wordsToNumber(m[1]);
    if (n == null || n <= 0) continue;
    const u = m[2].toLowerCase();
    const unit = (u === "gold" ? "gp" : u === "silver" ? "sp" : u === "copper" ? "cp" : u === "platinum" ? "pp" : u) as CoinAmount["unit"];
    out.push({ amount: n, unit });
  }
  return out;
}

export const coinLabel = (c: CoinAmount) => `${c.amount} ${c.unit}`;

const OFFER_RE = /\b(offer(?:s|ed|ing)?|reward|bount(?:y|ies)|pay(?:s|ing)?|paid|promis(?:e|es|ed|ing)|yours if|for your trouble|i'?ll give|we'?ll give|she'?ll give|he'?ll give|will give|purse of|fee|wage|hire|payment|compensat\w*)\b/i;
const PRICE_RE = /\b(costs?|price[sd]?|for sale|sells?|selling|buy|buys|bought|haggl\w*|per (?:night|day|mug|meal|room)|a (?:mug|pint|night|room|meal) (?:is|costs))\b/i;

export type RewardPromise = { who: string | null; coins: CoinAmount[]; quote: string };

function splitSentences(text: string): string[] {
  return String(text ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+(?=["“'A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Rewards offered in what the table actually saw/heard (an NPC line, the narration, a handout).
 * Prices in shops and tavern tabs are ignored; only offer/reward/pay language counts.
 */
export function rewardPromisesFromText(
  text: string,
  opts: { segments?: Array<{ kind: string; name?: string; text: string }>; knownNames?: string[] } = {},
): RewardPromise[] {
  const out: RewardPromise[] = [];
  const consider = (chunk: string, speaker: string | null) => {
    const sents = splitSentences(chunk);
    for (let i = 0; i < sents.length; i++) {
      const s = sents[i];
      const coins = coinsInText(s);
      if (!coins.length) continue;
      const ctx = `${sents[i - 1] ?? ""} ${s}`;
      if (!OFFER_RE.test(ctx) || PRICE_RE.test(s)) continue;
      let who = speaker;
      if (!who) {
        // "Marta Hobb offers 25 gp…" — a known name in the sentence (or the one before) is the promiser.
        const names = (opts.knownNames ?? []).filter((n) => n && new RegExp(`\\b${n.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(ctx));
        who = names[0] ?? null;
      }
      out.push({ who, coins, quote: s.length > 220 ? `${s.slice(0, 217)}…` : s });
    }
  };
  const npcSegs = (opts.segments ?? []).filter((s) => s.kind === "npc" && s.name);
  if (npcSegs.length) {
    for (const seg of opts.segments ?? []) consider(seg.text, seg.kind === "npc" ? seg.name ?? null : null);
  } else consider(text, null);
  // One promise per (who, amount).
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = `${p.who ?? ""}|${p.coins.map(coinLabel).join(",")}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ------------------------------------------------------------------ recap honesty */

const FLED_RE = /\b(fled|flee(?:s|ing)?|rout(?:ed|s)?|retreat(?:ed|ing|s)?|ran (?:off|away)|turned tail|escap(?:e|ed|es|ing)|scatter(?:ed|s)?|surrender(?:ed|s)?|shrieked and fled)\b/i;
const KILL_RE = /\b(slain|slew|killed|kills?|died|dies|dead|defeated|vanquish(?:ed)?|destroyed|cut (?:them |it )?down|fell before|wiped out|routed|bested|overcame|triumph(?:ed)?|victor(?:y|ious))\b/i;

const FOE_WORDS = "foe foes enemy enemies monster monsters creature creatures goblin kobold bandit orc skeleton zombie wolf wolves rat spider cultist raider beast undead attacker attackers band ambusher brigand thug guard specter ghost ghoul hobgoblin bugbear gnoll troll ogre warrior boss".split(" ");
function distinctiveFoe(name: string): string[] {
  return String(name ?? "")
    .toLowerCase()
    .replace(/×\d+|\d+/g, " ")
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3 && !["the", "and", "of"].includes(w));
}

/** A ledger fact phrased for a "Previously on…" beat (same facts, table voice). */
export function canonRecapText(e: Pick<CanonEntry, "kind" | "text">): string {
  if (e.kind === "combat") {
    const m = e.text.match(/^Fight vs (.+?) at (.+?): (.*)$/s);
    if (m) return `At ${m[2]} you fought ${m[1]} — ${m[3]}`;
    const n = e.text.match(/^Fight vs (.+?): (.*)$/s);
    if (n) return `You fought ${n[1]} — ${n[2]}`;
  }
  return e.text;
}

export type RecapBeatLike = { title: string; text: string; artUrl?: string | null; artKind?: string; entryId?: string | null };
export type RecapAudit = { dropped: Array<{ title: string; text: string; reason: string }>; added: string[]; ledgerEntries: number };

const CAP_STOP = new Set(
  "You Your The A An And But Then When While As At In On Of To For With Without From By After Before Previously Meanwhile Now Soon Later There Here It Its This That These Those They Their Them He She His Her We Our Us I Into Onto Upon Under Over Beyond Within Across Through Every Each Some Any No Not Yet Still Only Even Just So If Or Nor Where What Who Why How Night Day Dawn Dusk Morning Evening Session Tonight Chapter Quest Fight Treasure Reward Promise One Two Three Four Five Six Seven Eight Nine Ten Both Several Many Few All Most Another Once Finally Together A".split(/\s+/),
);

/**
 * Proper-name-looking words in text. Mid-sentence capitals count; a sentence-initial word counts
 * only when it is possessive ("Grizznak's") or starts a multi-word name ("Old Wendel").
 * `titleCase` (beat titles): only possessives count, since every word is capitalised.
 */
function namesIn(text: string, opts: { titleCase?: boolean } = {}): string[] {
  const out: string[] = [];
  const clean = (raw: string) => raw.replace(/^[^A-Za-z]+|[^A-Za-z'’]+$/g, "");
  const capital = (w: string) => w.length >= 3 && /^[A-Z][a-z]/.test(w) && !CAP_STOP.has(w);
  for (const sent of opts.titleCase ? [text] : splitSentences(text)) {
    const words = sent.split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      const raw = clean(words[i]);
      const possessive = /['’]s$/.test(raw);
      const w = raw.replace(/['’]s$/, "");
      if (!capital(w)) continue;
      if (opts.titleCase) {
        if (possessive) out.push(w);
        continue;
      }
      if (i === 0 && !possessive && !capital(clean(words[i + 1] ?? "").replace(/['’]s$/, ""))) continue;
      out.push(w);
    }
  }
  return out;
}

/**
 * Keep a model-written recap honest. Each beat must be supported by the ledger + log:
 *  - no unrevealed secret (the caller's `scrub` would change the text);
 *  - no fight outcome the engine didn't record (a "rout", a kill, a flight);
 *  - no coin amount nobody mentioned;
 *  - no proper name that appears nowhere in the ledger / log / party.
 * Missing key ledger facts (promised rewards, fight outcomes) are added back as their own beats.
 */
export function auditRecapBeats(
  beats: RecapBeatLike[],
  input: { ledger: CanonEntry[]; corpus: string; knownNames?: string[]; scrub?: (text: string) => string },
): { beats: RecapBeatLike[]; audit: RecapAudit } {
  const ledger = input.ledger.filter((e) => !e.deleted && e.visibility === "table");
  const ledgerText = ledger.map((e) => e.text).join("\n");
  const combat = ledger.filter((e) => e.kind === "combat").map((e) => e.text).join("\n");
  const corpus = `${input.corpus}\n${ledgerText}\n${(input.knownNames ?? []).join(" ")}`.toLowerCase();
  const fledOk = /\bfled\b|\bwithdrew\b|\bran\b|\bescaped\b/i.test(combat);
  const killOk = /\bslain\b|every foe down|\bdefeated\b/i.test(combat);
  const corpusCoins = new Set(coinsInText(corpus).map(coinLabel));
  const dropped: RecapAudit["dropped"] = [];
  const kept: RecapBeatLike[] = [];
  const foeWords = new Set<string>(FOE_WORDS);
  for (const e of ledger.filter((x) => x.kind === "combat")) {
    for (const f of ((e.data?.foes as any[]) ?? []).map((x: any) => String(x?.name ?? ""))) for (const w of distinctiveFoe(f)) foeWords.add(w);
    const m = e.text.match(/^Fight vs ([^:]+?)(?: at |:)/);
    if (m) for (const w of distinctiveFoe(m[1])) foeWords.add(w);
  }
  const aboutFoes = (sent: string) => sent.toLowerCase().split(/[^a-z]+/).some((w) => foeWords.has(w) || foeWords.has(w.replace(/(?:es|s)$/, "")) || (w.endsWith("ves") && foeWords.has(`${w.slice(0, -3)}f`)));
  for (const b of beats) {
    const text = `${b.title}. ${b.text}`;
    const sents = splitSentences(text);
    let reason = "";
    if (input.scrub && input.scrub(text).replace(/\s+/g, " ").trim() !== text.replace(/\s+/g, " ").trim()) reason = "names a secret the party hasn't discovered";
    else if (sents.some((x) => FLED_RE.test(x) && aboutFoes(x)) && !fledOk) reason = "claims foes fled/routed, but the engine recorded no flight";
    else if (sents.some((x) => KILL_RE.test(x) && aboutFoes(x)) && !killOk) reason = "claims a kill/victory the engine didn't record";
    else if (coinsInText(text).some((c) => !corpusCoins.has(coinLabel(c)))) reason = "mentions a coin amount nobody offered";
    else {
      // Beat titles are Title Case ("Goblin Ambush"), so only the body is checked for names; plurals of known words pass.
      const known = (n: string) => {
        const w = n.toLowerCase();
        return corpus.includes(w) || corpus.includes(w.replace(/(?:es|s)$/, "")) || corpus.includes(w.replace(/s$/, ""));
      };
      const unknown = [...namesIn(b.title, { titleCase: true }), ...namesIn(b.text)].filter((n) => !known(n));
      if (unknown.length) reason = `names someone/something not in the log (${unknown.slice(0, 3).join(", ")})`;
    }
    if (reason) dropped.push({ title: b.title, text: b.text, reason });
    else kept.push(b);
  }
  const added: string[] = [];
  const all = () => kept.map((b) => `${b.title} ${b.text}`).join("\n").toLowerCase();
  const insert = (b: RecapBeatLike) => {
    const at = kept.length ? kept.length - 1 : 0;
    kept.splice(at, 0, b);
    added.push(b.text);
  };
  for (const e of ledger.filter((x) => x.kind === "reward")) {
    const coins = coinsInText(e.text);
    if (!coins.length || coins.some((c) => all().includes(String(c.amount)))) continue;
    insert({ title: e.status === "paid" ? "A debt paid" : "A promise made", text: e.text, artKind: "quest" });
  }
  for (const e of ledger.filter((x) => x.kind === "combat" && x.status === "ended")) {
    const standing = /still standing|wounded/i.test(e.text);
    const said = standing ? /still standing|wounded|unfinished|broke off|ended/i.test(all()) : /slain|down|defeat/i.test(all());
    if (said) continue;
    insert({ title: "The fight", text: canonRecapText(e), artKind: "creature" });
  }
  return { beats: kept.slice(0, 8), audit: { dropped, added, ledgerEntries: ledger.length } };
}

/**
 * Deterministic recap from the ledger alone (offline, or when a model's recap fails the audit):
 * every beat is a recorded fact; the first/last beats quote the table's own narration.
 */
export function ledgerRecapBeats(entries: CanonEntry[], opts: { firstNarration?: string; lastNarration?: string; max?: number } = {}): RecapBeatLike[] {
  const max = Math.max(3, Math.min(8, opts.max ?? 7));
  const live = entries.filter((e) => !e.deleted && e.visibility === "table").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const trim = (s: string, n: number) => {
    const t = String(s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (t.length <= n) return t;
    const cut = t.slice(0, n);
    const dot = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    return dot > 40 ? cut.slice(0, dot + 1) : `${cut.replace(/\s+\S*$/, "")}…`;
  };
  const rank: Record<CanonKind, number> = { reward: 0, combat: 1, quest: 2, secret: 3, npc: 4, item: 5, place: 6, handout: 7, note: 8 };
  const title: Record<CanonKind, string> = { reward: "A promise", combat: "The fight", quest: "The task", secret: "What you learned", npc: "A new face", item: "Spoils", place: "On the road", handout: "A message", note: "Remember" };
  const facts = live.filter((e) => e.kind !== "note");
  // Most important kinds first when there is too much; then back into story order.
  const room = max - (opts.firstNarration ? 1 : 0) - (opts.lastNarration ? 1 : 0);
  const chosen = [...facts].sort((a, b) => rank[a.kind] - rank[b.kind] || a.createdAt.localeCompare(b.createdAt)).slice(0, Math.max(1, room));
  chosen.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const beats: RecapBeatLike[] = [];
  if (opts.firstNarration) beats.push({ title: "Where it began", text: trim(opts.firstNarration, 200), artKind: "narration" });
  for (const e of chosen) beats.push({ title: e.kind === "reward" && e.status === "paid" ? "A debt paid" : title[e.kind], text: trim(canonRecapText(e), 220), artKind: e.kind === "combat" ? "creature" : e.kind === "npc" ? "npc" : e.kind === "place" ? "scene" : e.kind });
  if (opts.lastNarration && opts.lastNarration !== opts.firstNarration) beats.push({ title: "Where we left off", text: trim(opts.lastNarration, 220), artKind: "narration" });
  if (!beats.length) beats.push({ title: "A tale yet untold", text: "No deeds have been recorded yet. The story begins tonight.", artKind: "narration" });
  return beats;
}

/* ------------------------------------------------------------------ scene travel (2.2) */

export type TravelScene = { id: string; title: string; when?: string };
export type TravelSignal = { sceneId: string; title: string; confidence: "high" | "low"; reason: string; score: number };

const LEAVE_RE =
  /\b(leave|leaves|leaving|left (?:the|town|the inn|the tavern)|head(?:s|ing|ed)? (?:out|off|up|down|over|back|to|for|toward|towards|into)|set(?:s|ting)? (?:out|off)|depart(?:s|ing|ed)?|walk(?:s|ing|ed)? (?:out|up|down|to|into|toward)|step(?:s|ping|ped)? (?:outside|out into)|go(?:es|ing)? (?:to|up|down|into|toward|towards|out)|went (?:to|up|down|into|out)|travel(?:s|ing|led)?|make (?:our|my|their|your) way|made (?:our|their|your) way|climb(?:s|ing|ed)?|follow(?:s|ing|ed)? (?:the )?(?:tracks|trail|path|road|tunnel|stair)|ride|rides|riding|march(?:es|ing|ed)?|journey|exit(?:s|ing)?|descend(?:s|ing|ed)?|enter(?:s|ing)?|delve|press on|move on)\b/i;
const NARR_LEAVE_RE = /\b(you (?:leave|set out|set off|head|make your way|climb|descend|follow|step out|walk out|depart|start up|start down|enter|push through)|the door (?:closes|swings shut) behind you|leaving (?:the|behind)|behind you, the|as you (?:climb|walk|ride|travel|head|descend))\b/i;
const ARRIVE_RE = /\b(you (?:arrive|reach|come to|crest|stand before|step into|enter|emerge|find yourselves|stand at|stand in|descend into)|(?:arriv(?:e|es|ed|ing)|reach(?:es|ed)?) (?:at |the )|before you (?:stands|rises|looms|lies)|ahead (?:of you )?(?:stands|rises|looms|lies)|at last,? (?:you|the))\b/i;
const STAY_RE = /\b(stay|remain|wait here|not yet|before we (?:leave|go)|don'?t (?:leave|go)|back in the|still in the)\b/i;

const TRAVEL_STOP = new Set(
  "the a an of up down to into and or for with when they them their party sets set out off goes go heads head follow follows following back through via its it this that from at in on by after before over under the's toward towards along around near".split(/\s+/),
);

function distinctive(s: string): string[] {
  return [
    ...new Set(
      String(s ?? "")
        .toLowerCase()
        .replace(/['’]s\b/g, "")
        .split(/[^a-z]+/)
        .filter((w) => w.length >= 4 && !TRAVEL_STOP.has(w)),
    ),
  ];
}

function sentencesWith(text: string, re: RegExp) {
  return splitSentences(text).filter((s) => re.test(s));
}

/**
 * Did the party travel this turn? Scores each candidate scene (the current scene's exits first)
 * from the player's words, the DM's narration and tool signals (a set_scene title). High
 * confidence → the engine moves the scene itself; low → the DM gets a one-tap "Move to …?" chip.
 */
export function detectTravel(input: {
  playerText: string;
  narration: string;
  current: TravelScene | null;
  next: TravelScene[];
  others?: TravelScene[];
  /** Titles passed to set_scene / location tools this turn. */
  toolPlaces?: string[];
}): TravelSignal | null {
  const player = String(input.playerText ?? "");
  // NPC dialogue ("…if you head up Chapel Hill…") is not the party moving: only the narrator's own voice counts.
  const narr = String(input.narration ?? "")
    .replace(/<npc\b[^>]*>[\s\S]*?<\/npc>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/“[^”]*”|"[^"]*"/g, " ");
  if (!input.next.length && !(input.others ?? []).length) return null;
  const leaveP = LEAVE_RE.test(player) && !STAY_RE.test(player);
  const leaveSents = sentencesWith(narr, NARR_LEAVE_RE);
  const leaveN = leaveSents.length > 0;
  const arriveSents = sentencesWith(narr, ARRIVE_RE);
  const moveText = [...leaveSents, ...arriveSents].join(" ");
  const curWords = new Set(distinctive(input.current?.title ?? ""));
  let best: TravelSignal | null = null;
  const consider = (s: TravelScene, isNext: boolean) => {
    if (input.current && s.id === input.current.id) return;
    const titleWords = distinctive(s.title).filter((w) => !curWords.has(w));
    const whenWords = distinctive(s.when ?? "").filter((w) => !curWords.has(w));
    const words = [...new Set([...titleWords, ...whenWords])];
    const hit = (t: string) => words.filter((w) => new RegExp(`\\b${w}`, "i").test(t));
    const pHits = hit(player);
    const nHits = hit(moveText);
    const arriveHits = arriveSents.flatMap((x) => hit(x));
    const toolHit = (input.toolPlaces ?? []).some((t) => {
      const tw = distinctive(t);
      const shared = titleWords.filter((w) => tw.includes(w));
      return shared.length >= Math.min(2, titleWords.length) && shared.length > 0;
    });
    let score = 0;
    const why: string[] = [];
    if (toolHit) (score += 3), why.push("set_scene names it");
    if (arriveHits.length) (score += 2), why.push(`narration arrives (${[...new Set(arriveHits)].join(", ")})`);
    if (leaveP) (score += 1), why.push("player leaves");
    if (leaveN) (score += 1), why.push("narration leaves");
    if (pHits.length) (score += 1), why.push(`player names it (${pHits.join(", ")})`);
    else if (nHits.length) (score += 1), why.push(`narration names it (${nHits.join(", ")})`);
    const named = pHits.length > 0 || nHits.length > 0 || toolHit;
    if (!isNext) score -= 1;
    if (!named) {
      // The only exit and the party clearly leaves: still worth asking the DM.
      if (isNext && input.next.length === 1 && leaveP && leaveN) score = Math.min(score, 2);
      else return;
    }
    if (score < 2) return;
    const confidence: TravelSignal["confidence"] = score >= 4 && (toolHit || arriveHits.length > 0) ? "high" : "low";
    const sig: TravelSignal = { sceneId: s.id, title: s.title, confidence, reason: why.join("; "), score };
    if (!best || sig.score > best.score) best = sig;
  };
  for (const s of input.next) consider(s, true);
  for (const s of input.others ?? []) if (!input.next.some((n) => n.id === s.id)) consider(s, false);
  return best;
}

/** Player text that tries to move the party on (used to hold actions while a ruling is pending). */
export function isTravelIntent(text: string): boolean {
  return LEAVE_RE.test(String(text ?? "")) && !STAY_RE.test(String(text ?? ""));
}
