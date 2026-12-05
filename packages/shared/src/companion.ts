/**
 * DM Companion (pure logic). A human DM runs the game; Tableforge listens to the table (local STT +
 * offline diarization or per-phone mics), keeps the canon ledger, catches spoken initiative rolls and
 * raises PRIVATE nudges for the DM only. Everything here is deterministic and offline: no model calls.
 * Rules follow 5e 2014 (SRD 5.1); anything that is not RAW is marked houseRule.
 */

export type CompanionNudgeType = "secret" | "contradiction" | "rule" | "combat";
export const COMPANION_NUDGE_TYPES: CompanionNudgeType[] = ["secret", "contradiction", "rule", "combat"];

export type CompanionNudge = {
  id: string;
  type: CompanionNudgeType;
  /** Dedupe key: the same reminder is not raised twice inside the cooldown. */
  key: string;
  title: string;
  detail: string;
  /** Canon lines this nudge is about (contradictions quote what they conflict with). */
  canon?: string[];
  houseRule?: boolean;
  segmentId?: string | null;
  createdAt: string;
  status?: "open" | "dismissed" | "snoozed";
  snoozeUntil?: number | null;
};

export type TranscriptSegment = {
  id: string;
  sessionId: string;
  /** Raw diarization label (S0…), a phone source (phone:<userId>) or a named speaker. */
  speakerLabel: string;
  speakerName: string;
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  text: string;
  /** What speech-to-text actually produced, when names were corrected. */
  heard?: string;
  source: "phone" | "room" | "typed";
  createdAt: string;
};

// ---------- initiative said out loud ----------

const NUM_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  "twenty-one": 21, "twenty one": 21, "twenty-two": 22, "twenty two": 22, "twenty-three": 23, "twenty three": 23,
  "twenty-four": 24, "twenty four": 24, "twenty-five": 25, "twenty five": 25, nat: 0,
};
const NUM = `(-?\\d{1,2}|twenty[- ](?:one|two|three|four|five)|${Object.keys(NUM_WORDS).filter((k) => !k.includes(" ") && !k.includes("-") && k !== "nat").join("|")})`;
const toNum = (s: string) => (/^-?\d+$/.test(s) ? Number(s) : NUM_WORDS[s.toLowerCase()] ?? NaN);

/**
 * "I got a 17", "mine is twelve", "rolled a nineteen", "initiative 14", "nat 20" → the number
 * (only in an initiative context: the caller passes awaitingInitiative when the DM called for it).
 */
export function parseInitiativeCallout(text: string, opts: { awaitingInitiative?: boolean } = {}): number | null {
  const t = ` ${String(text ?? "").toLowerCase().replace(/[.,!?]/g, " ")} `;
  const mentions = /\binit(iative)?\b/.test(t);
  if (!mentions && !opts.awaitingInitiative) return null;
  if (/\bnat(ural)? ?(20|twenty)\b/.test(t)) return 20; // caller adds the modifier if they said it
  const pats = [
    new RegExp(`\\binit(?:iative)?(?: roll)?(?: is| of|:)? (?:a |an )?${NUM}\\b`),
    new RegExp(`\\b(?:i|we|i've|i have)(?: just)? (?:got|get|rolled|roll|have|had) (?:a |an )?${NUM}\\b`),
    new RegExp(`\\b(?:mine is|mine's|that's a|thats a|it's a|its a) (?:a |an )?${NUM}\\b`),
    new RegExp(`^ ${NUM} (?:for (?:me|initiative)|total)?\\s*$`),
  ];
  for (const re of pats) {
    const m = t.match(re);
    if (m) {
      const n = toNum(m[1]!);
      if (Number.isFinite(n) && n >= -5 && n <= 40) return n;
    }
  }
  // Whisper often mangles the lead-in ("Mine is twelve" → "minus 12"): a short line with one number
  // right after the DM called for initiative is taken as the roll (the DM still confirms it).
  if (opts.awaitingInitiative && t.trim().split(/\s+/).length <= 8) {
    const nums = [...t.matchAll(new RegExp(`\\b${NUM}\\b`, "g"))].map((m) => toNum(m[1]!)).filter((n) => Number.isFinite(n) && n >= 1 && n <= 40);
    if (nums.length === 1) return nums[0]!;
  }
  return null;
}

export const callsForInitiative = (text: string) => /\b(roll|role|rule|rolling|give me|everyone,? roll) (for )?initiative\b|\binitiative,? everyone\b/i.test(text);

// ---------- what the DM said → canon candidates ----------

export type CompanionCanonFact = {
  kind: "npc" | "secret" | "quest" | "reward" | "place" | "note";
  key: string;
  text: string;
  status?: string;
  visibility: "table" | "dm";
  name?: string;
};

const ROLES = "hermit|chief|chieftain|mayor|captain|priest|priestess|innkeeper|merchant|king|queen|lord|lady|guard|wizard|witch|smith|blacksmith|baron|duke|sheriff|sergeant|bandit|cultist|elder|druid|knight|prince|princess|thief|sage|farmer|dragon|boss|leader";
const STOP_NAMES = new Set(["The", "A", "An", "He", "She", "They", "It", "You", "I", "We", "Okay", "Ok", "Sure", "Meanwhile", "Then", "And", "But", "So", "Roll", "Everyone", "That", "This", "Yes", "No", "As", "When", "While", "Now"]);
const NAME = "([A-Z][a-z]{2,}(?: [A-Z][a-z]{2,})?)";
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function npcNamesIn(text: string): string[] {
  const out = new Set<string>();
  const add = (n?: string) => {
    if (!n) return;
    const first = n.split(" ")[0]!;
    if (STOP_NAMES.has(first)) return;
    out.add(n);
  };
  const s = String(text ?? "");
  for (const m of s.matchAll(new RegExp(`\\b(?:${ROLES}),? ${NAME}\\b`, "g"))) add(m[1]);
  for (const m of s.matchAll(new RegExp(`\\b${NAME},? the (?:old |young )?(?:${ROLES})\\b`, "g"))) add(m[1]);
  for (const m of s.matchAll(new RegExp(`\\b(?:named|called) ${NAME}\\b`, "g"))) add(m[1]);
  return [...out];
}

const sentences = (text: string) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** Facts worth keeping from the DM's own words (never from players' guesses). */
export function factsFromDmSpeech(text: string, knownNpcs: string[] = []): CompanionCanonFact[] {
  const facts: CompanionCanonFact[] = [];
  const names = new Set([...knownNpcs, ...npcNamesIn(text)]);
  for (const sent of sentences(text)) {
    const here = [...names].filter((n) => sent.includes(n));
    for (const n of npcNamesIn(sent)) facts.push({ kind: "npc", key: `npc:${slug(n)}`, name: n, text: `${n}: ${sent}`.slice(0, 300), visibility: "table" });
    for (const n of here) {
      if (new RegExp(`\\b${n}\\b[^.]*\\b(is|falls|lies) (dead|slain|killed)\\b|\\b(killed|slew|slain) ${n}\\b`, "i").test(sent))
        facts.push({ kind: "npc", key: `npc:${slug(n)}`, name: n, text: `${n} is dead. (${sent})`.slice(0, 300), status: "dead", visibility: "table" });
    }
    const secret = sent.match(new RegExp(`\\b(${[...names].join("|") || "__none__"}|he|she|they)\\b[^.]*\\b(knows|secretly|is hiding|hides|is really|is actually|lied)\\b`, "i"));
    if (secret) {
      const who = here[0] ?? null;
      facts.push({ kind: "secret", key: `secret:${slug(sent).slice(0, 60)}`, name: who ?? undefined, text: sent.slice(0, 300), status: "unrevealed", visibility: "dm" });
    }
    if (/\b(promised|offers?|offered|will pay|reward of|bounty)\b[^.]*\b\d+\s*(gp|gold|sp|silver|pp|platinum)\b/i.test(sent)) {
      const gold = sent.match(/(\d+)\s*(gp|gold|sp|silver|pp|platinum)/i)!;
      const who = here[0] ?? "Someone";
      facts.push({ kind: "reward", key: `reward:${slug(who)}`, name: who, text: `${who} promised ${gold[1]} ${gold[2]}. (${sent})`.slice(0, 300), status: "promised", visibility: "table" });
    }
    const quest = sent.match(/\b(find|retrieve|recover|rescue|return|track down|stop|deliver)\s+(the [a-z][\w' -]{2,40}?)(?=[,.!?]| to | for | before |$)/i);
    if (quest && !/^\s*(i|we)\b/i.test(sent)) facts.push({ kind: "quest", key: `quest:${slug(quest[2]!)}`, text: `${quest[1]} ${quest[2]}`.replace(/^./, (c) => c.toUpperCase()), status: "active", visibility: "table" });
    const place = sent.match(/\b(?:toward|towards|into|to|reach|arrive at) the ((?:[a-z]+ )?(?:ruins|caves?|keep|tower|temple|forest|woods|village|town|crypt|mine|swamp|castle|fort|bridge|road))\b/i);
    if (place) facts.push({ kind: "place", key: `place:${slug(place[1]!)}`, text: `The ${place[1]}`, status: "mentioned", visibility: "table" });
  }
  const seen = new Set<string>();
  return facts.filter((f) => (seen.has(f.key + f.status) ? false : (seen.add(f.key + f.status), true)));
}

// ---------- nudges ----------

export type CanonLine = { kind: string; key: string; text: string; status?: string | null; visibility: string; updatedAt?: string; data?: Record<string, unknown> };

const STOP = new Set("the a an and or of to in on at for with is are was were be he she they it you i we this that from his her their your my our as by not but".split(" "));
const words = (s: string) => String(s ?? "").toLowerCase().replace(/['’]s\b/g, "").match(/[a-z']{4,}/g)?.filter((w) => !STOP.has(w)) ?? [];

/** A secret the DM set up that this moment touches, not mentioned recently. */
export function secretNudges(text: string, canon: CanonLine[], recentText: string): Omit<CompanionNudge, "id" | "createdAt">[] {
  const out: Omit<CompanionNudge, "id" | "createdAt">[] = [];
  const now = words(text);
  const recent = recentText.toLowerCase();
  for (const c of canon) {
    if (c.visibility !== "dm" || (c.kind !== "secret" && c.kind !== "quest" && c.kind !== "note") || c.status === "revealed") continue;
    const keys = words(c.text);
    const names = (c.text.match(/\b[A-Z][a-z]{2,}\b/g) ?? []).map((n) => n.toLowerCase()).filter((n) => !STOP.has(n));
    const hitName = names.some((n) => now.includes(n));
    const overlap = keys.filter((k) => now.includes(k)).length;
    if (!(hitName || overlap >= 2)) continue;
    if (recent && c.text && recent.includes(c.text.toLowerCase().slice(0, 40))) continue;
    out.push({ type: "secret", key: `secret:${c.key}`, title: "Secret you set up", detail: `This scene touches a secret: “${c.text}”. Want to drop a hint?`, canon: [c.text] });
  }
  return out;
}

const ALIVE_VERBS = "says|said|speaks|smiles|walks|watches|nods|laughs|attacks|greets|waves|asks|tells|shouts|whispers|arrives|appears|runs|grins|offers";

/** Possible story contradictions against the ledger. */
export function contradictionNudges(text: string, canon: CanonLine[]): Omit<CompanionNudge, "id" | "createdAt">[] {
  const out: Omit<CompanionNudge, "id" | "createdAt">[] = [];
  for (const c of canon) {
    const name = String(c.data?.name ?? c.text.split(/[:.(]/)[0] ?? "").trim();
    if (!name || name.length < 3 || !text.includes(name)) continue;
    if (c.kind === "npc" && c.status === "dead" && new RegExp(`\\b${name}\\b[^.]{0,40}\\b(${ALIVE_VERBS})\\b`).test(text) && !/\b(ghost|spirit|undead|zombie|corpse|body|memory|remember|flashback|statue|portrait)\b/i.test(text))
      out.push({ type: "contradiction", key: `dead:${c.key}`, title: `${name} is dead in canon`, detail: `You just described ${name} acting, but the ledger has them dead.`, canon: [c.text] });
    if (c.kind === "reward" && c.status === "promised") {
      const was = c.text.match(/(\d+)\s*(gp|gold|sp|silver|pp|platinum)/i);
      const now = text.match(/(\d+)\s*(gp|gold|sp|silver|pp|platinum)/i);
      if (was && now && was[1] !== now[1] && /\b(promised|offer|pay|reward)/i.test(text))
        out.push({ type: "contradiction", key: `reward:${c.key}:${now[1]}`, title: `Reward amount changed`, detail: `${name} now offers ${now[1]} ${now[2]}; canon says ${was[1]} ${was[2]}.`, canon: [c.text] });
    }
  }
  return out;
}

type RuleHint = { re: RegExp; key: string; title: string; detail: string; houseRule?: boolean };
const RULES: RuleHint[] = [
  { re: /\b(burst out|ambush(es|ed)?|leap out|jump out|surprise[sd]?|unaware)\b/i, key: "surprise", title: "Surprise?", detail: "5e: compare the ambushers' Stealth to each target's passive Perception. Anyone who notices no threat is surprised: no move or action on their first turn and no reactions until it ends." },
  { re: /\b(high ledge|high ground|higher ground|from above|on the roof|on a ledge|elevated)\b/i, key: "high-ground", title: "High ground", detail: "5e RAW has no high-ground bonus; a ledge or parapet can give half cover (+2 AC). House rule (tactical-mode): +2 to attack rolls from higher ground, −2 from lower.", houseRule: true },
  { re: /\b(leaves?|moves? away|runs? (off|away)|flees?|retreats?|backs? off|walks? past)\b/i, key: "opportunity", title: "Opportunity attack", detail: "Leaving a creature's reach without Disengaging provokes an opportunity attack (uses the reaction, one melee attack)." },
  { re: /\b(hide|hides|hiding|sneak attack|sneaks?)\b/i, key: "stealth", title: "Hide & Sneak Attack", detail: "Hiding: a Dexterity (Stealth) check vs. passive Perception, needs cover or obscurement. Sneak Attack needs advantage, or an ally within 5 ft of the target and no disadvantage (finesse or ranged weapon)." },
  { re: /\b(prone|knocked down|trips?|falls? over)\b/i, key: "prone", title: "Prone", detail: "Melee attacks within 5 ft have advantage against a prone target; ranged attacks have disadvantage. Standing up costs half movement." },
  { re: /\b(invisible|can't see|blinded|darkness|heavily obscured)\b/i, key: "unseen", title: "Unseen attacker / target", detail: "Attacking a target you can't see: disadvantage. An attacker the target can't see: advantage." },
  { re: /\b(hits?|that's a hit|strikes?)\b[^.]*\b(\d+|seven|eight|nine|ten|eleven|twelve) (damage|points)\b/i, key: "reaction-hit", title: "Reactions on a hit", detail: "Before damage lands the target may react: Shield (+5 AC, can turn the hit into a miss), Uncanny Dodge (halve the damage), Hellish Rebuke after taking damage." },
  { re: /\b(help(s|ing)? (him|her|them)? ?up|stabilize|medicine check)\b/i, key: "help-down", title: "Downed ally", detail: "5e: stabilize with a DC 10 Wisdom (Medicine) check or healing. House rule (tactical-mode): the Help action revives a downed ally at 1 HP.", houseRule: true },
  { re: /\b(grapple[sd]?|grabs?|pins?)\b/i, key: "grapple", title: "Grapple", detail: "Grapple: Athletics vs. the target's Athletics or Acrobatics; the target's speed becomes 0. Escaping uses its action." },
];

export function ruleNudges(text: string, opts: { inCombat?: boolean; houseRules?: boolean } = {}): Omit<CompanionNudge, "id" | "createdAt">[] {
  return RULES.filter((r) => r.re.test(text))
    .filter((r) => opts.inCombat !== false || !["opportunity", "reaction-hit"].includes(r.key))
    .map((r) => ({ type: "rule" as const, key: `rule:${r.key}`, title: r.title, detail: r.detail, houseRule: !!r.houseRule }));
}

/** Concentration / condition / HP reminders that ride with the initiative order. */
export function combatNudges(input: {
  text: string;
  combat?: { round?: number; turnIndex?: number; combatants: Array<{ id: string; name: string; hp?: number; maxHp?: number; conditions?: string[]; isPc?: boolean }> } | null;
  concentrating?: Record<string, string>;
}): Omit<CompanionNudge, "id" | "createdAt">[] {
  const out: Omit<CompanionNudge, "id" | "createdAt">[] = [];
  const dmg = input.text.match(/\b(\d{1,3}|seven|eight|nine|ten|eleven|twelve|fifteen|twenty) (?:points of )?(?:\w+ )?damage\b/i);
  for (const [who, spell] of Object.entries(input.concentrating ?? {})) {
    if (dmg && new RegExp(`\\b${who}\\b`, "i").test(input.text)) {
      const n = toNum(dmg[1]!);
      const dc = Math.max(10, Math.floor((Number.isFinite(n) ? n : 0) / 2));
      out.push({ type: "combat", key: `conc:${who}:${input.text.length}`, title: `${who}: concentration save`, detail: `${who} is concentrating on ${spell}. Taking ${n} damage needs a DC ${dc} Constitution save or ${spell} ends.` });
    }
  }
  const c = input.combat;
  if (c?.combatants?.length) {
    const cur = c.combatants[c.turnIndex ?? 0];
    if (cur) {
      if (cur.conditions?.length) out.push({ type: "combat", key: `cond:${c.round}:${cur.id}`, title: `${cur.name}'s turn: conditions`, detail: `${cur.name} is ${cur.conditions.join(", ")}. Check end-of-turn saves and durations.` });
      if (cur.isPc && cur.hp === 0) out.push({ type: "combat", key: `ds:${c.round}:${cur.id}`, title: `${cur.name} is down`, detail: `${cur.name} is at 0 HP: roll a death saving throw (DC 10; nat 20 = 1 HP; nat 1 = two failures).` });
      if (concFor(input.concentrating, cur.name)) out.push({ type: "combat", key: `concturn:${c.round}:${cur.id}`, title: `${cur.name} is concentrating`, detail: `Still holding ${concFor(input.concentrating, cur.name)}; casting another concentration spell ends it.` });
    }
    for (const x of c.combatants) if (x.maxHp && x.hp != null && x.hp > 0 && x.hp <= x.maxHp / 2 && !x.isPc) out.push({ type: "combat", key: `bloodied:${x.id}`, title: `${x.name} is bloodied`, detail: `${x.name} is at ${x.hp}/${x.maxHp} HP: a good moment to describe wounds, or for it to flee or call for help.` });
  }
  return out;
}
const concFor = (m: Record<string, string> | undefined, name: string) => m?.[name] ?? Object.entries(m ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

/** "I cast bless and I'm concentrating on it" → bless. */
export function concentrationFromSpeech(text: string): string | null {
  if (!/\bconcentrat/i.test(text)) return null;
  const m = text.match(/\bcast(?:ing|s)? ([a-z][a-z' ]{2,30}?)(?= and| on|[,.!]|$)/i) ?? text.match(/\bconcentrating on ([a-z][a-z' ]{2,30}?)(?=[,.!]|$)/i);
  if (!m || /^(it|that|this)$/i.test(m[1]!.trim())) return null;
  return m[1]!.trim().toLowerCase();
}

// ---------- pacing ----------

export type NudgePolicy = { maxPerWindow: number; windowMs: number; cooldownMs: number };
export const DEFAULT_NUDGE_POLICY: NudgePolicy = { maxPerWindow: 3, windowMs: 2 * 60_000, cooldownMs: 15 * 60_000 };

export type NudgeGateState = { sent: Array<{ key: string; at: number }>; muted: CompanionNudgeType[] };

/** Rate limit: at most maxPerWindow nudges per window, same key once per cooldown, muted types never. Contradictions jump the queue (still limited). */
export function gateNudges<T extends { key: string; type: CompanionNudgeType }>(cands: T[], st: NudgeGateState, now: number, policy = DEFAULT_NUDGE_POLICY): T[] {
  const order: CompanionNudgeType[] = ["contradiction", "combat", "secret", "rule"];
  const sorted = [...cands].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const out: T[] = [];
  const inWindow = st.sent.filter((s) => now - s.at < policy.windowMs).length;
  for (const c of sorted) {
    if (st.muted.includes(c.type)) continue;
    if (st.sent.some((s) => s.key === c.key && now - s.at < policy.cooldownMs)) continue;
    if (out.some((o) => o.key === c.key)) continue;
    if (inWindow + out.length >= policy.maxPerWindow) break;
    out.push(c);
  }
  return out;
}

// ---------- transcript ----------

const ts = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(x).padStart(2, "0")}`;
};

export function transcriptText(segs: TranscriptSegment[]): string {
  return segs.map((s) => `[${ts(s.start)}] ${s.speakerName}: ${s.text}`).join("\n") + "\n";
}

export function transcriptMarkdown(segs: TranscriptSegment[], meta: { title?: string; recap?: string | null } = {}): string {
  const lines = [`# ${meta.title ?? "Session transcript"}`, ""];
  if (meta.recap) lines.push("## Recap", "", meta.recap, "");
  lines.push("## Transcript", "");
  for (const s of segs) lines.push(`**[${ts(s.start)}] ${s.speakerName}:** ${s.text.replace(/\n+/g, " ")}  `);
  return lines.join("\n") + "\n";
}

/** Offline extractive recap: what the DM established (facts), who was there, and the closing beat. */
export function extractiveRecap(segs: TranscriptSegment[], dmName = "DM"): string {
  if (!segs.length) return "";
  const speakers = [...new Set(segs.map((s) => s.speakerName))].filter((n) => n !== dmName);
  const dmLines = segs.filter((s) => s.speakerName === dmName).map((s) => s.text);
  const facts = factsFromDmSpeech(dmLines.join(" ")).filter((f) => f.visibility === "table");
  const bullets = [...new Map(facts.map((f) => [f.key, f])).values()].slice(0, 8).map((f) => `- ${f.text.replace(/\s*\(.*\)$/, "")}`);
  const last = dmLines[dmLines.length - 1];
  return [speakers.length ? `At the table: ${speakers.join(", ")}.` : "", ...bullets, last ? `Where we left off: ${last}` : ""].filter(Boolean).join("\n");
}

// ---------- fuzzy spoken names ----------

/** Rough sound-alike key: Gruck/Grukk → gruk, Elrich/Elric → elrik, Phyllis/Filis → filis. */
export function soundKey(name: string): string {
  return String(name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z]/g, "")
    .replace(/ph/g, "f")
    .replace(/ck|q|c(?=[aou]|$|[^eiy])/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/[yi]/g, "i")
    .replace(/(?<=.)h/g, "")
    .replace(/z/g, "s")
    .replace(/(.)\1+/g, "$1")
    .replace(/(?<=.{3})[aeiou]$/, "");
}

function lev(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j]!;
      d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length]!;
}

/** Best known name for a heard word, or null. Exact sound-key match, else ≤1 edit on keys of 4+ letters (≤2 on 7+). */
export function matchName(heard: string, known: string[]): string | null {
  const k = soundKey(heard);
  if (k.length < 3) return null;
  let best: { n: string; d: number } | null = null;
  for (const n of known) {
    const nk = soundKey(n);
    if (!nk) continue;
    const d = nk === k ? 0 : lev(k, nk);
    const max = Math.min(k.length, nk.length) >= 7 ? 2 : Math.min(k.length, nk.length) >= 4 ? 1 : 0;
    if (d <= max && (!best || d < best.d)) best = { n, d };
  }
  return best?.n ?? null;
}

/**
 * Fix how speech-to-text spelled known names (canon NPCs, the party): "Gruck snarls" → "Grukk snarls".
 * Only capitalised words are touched, so ordinary words never get rewritten.
 */
export function correctNames(text: string, known: string[]): { text: string; fixes: Array<{ heard: string; name: string }> } {
  const names = [...new Set(known.map((n) => n.trim()).filter((n) => n.length >= 3))];
  const fixes: Array<{ heard: string; name: string }> = [];
  if (!names.length) return { text, fixes };
  const single = names.filter((n) => !n.includes(" "));
  const out = String(text ?? "").replace(/\b([A-Z][a-z]{2,})(['’]s)?\b/g, (all, w: string, poss: string | undefined) => {
    if (STOP_NAMES.has(w) || single.includes(w)) return all;
    const m = matchName(w, single);
    if (!m) return all;
    fixes.push({ heard: w, name: m });
    return m + (poss ?? "");
  });
  return { text: out, fixes };
}
