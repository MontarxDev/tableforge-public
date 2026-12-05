/**
 * Reply guards (playtest 2026-11-15). Deterministic fixes on the DM's text before it reaches the table:
 * - a reply that is only a rules citation ("[SRD 5.1, “Grappling”]") is not a reply;
 * - the player's own line pasted back into the narration (": I'm gonna grab my dagger…") is removed;
 * - paragraphs repeated word for word from the DM's last replies are dropped (stale beats);
 * - the reply addressed to the wrong player character, or a spell credited to a PC who doesn't have it, is fixed;
 * - the one-action-per-turn limit is a combat rule — it isn't stated outside initiative;
 * - a Perception check into a heavily obscured area becomes the blinded rule;
 * - a beginner's rules question the reply skipped gets a short plain "Rules tip:".
 */
import { scrubObscuredSight } from "../services/sight-guard.js";

export type ReplyPc = { name: string; spells: string[] };
export type ReplyGuardCtx = {
  actor: string | null;
  pcs: ReplyPc[];
  /** This turn's player line plus recent ones. */
  playerLines: string[];
  /** The DM's last few replies (oldest first). */
  recentReplies: string[];
  inCombat: boolean;
  /** This turn's player line (rules questions). */
  playerText: string;
  /** Plain facts for a spell the question names (duration, concentration…), or null. */
  spellTip?: (question: string) => string | null;
  /** Roll cards waiting on a player's phone: the reply must name the check on the card. */
  pendingCards?: { name: string; check: string; type: "check" | "save" }[];
  /** In a fight: the live encounter's foes ("Giant Rat 1"…). Narrated foes outside it are rewritten (round 5). */
  roster?: string[];
  /** Tools the DM called this turn; undefined = unknown (the loot check then stays off). */
  toolsCalled?: string[];
  /** Round 8: an attack whose roll hasn't resolved (the engine just started the fight, or the card is up / refused). */
  unresolvedAttack?: UnresolvedAttack;
};
export type ReplyGuardResult = { text: string; fixes: string[]; empty: boolean };

const CITATION = /\[(?:SRD|Basic Rules|PHB|Rules)[^\]\n]{0,160}\]|\((?:SRD|Source:)[^)\n]{0,160}\)/gi;
const words = (s: string) => (s.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter((w) => w.length > 2);
const firstName = (n: string) => n.split(/\s+/)[0];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Share of a sentence's words that come from the line (order-free). */
function overlap(sentence: string, line: string): number {
  const a = words(sentence);
  if (a.length < 5) return 0;
  const b = new Set(words(line));
  return a.filter((w) => b.has(w)).length / a.length;
}

const sentences = (para: string) => para.match(/[^.!?\n]+[.!?]*["”’)]*\s*/g) ?? [para];

/** Drop sentences that are a player's own line echoed back (quoted, prefixed with ":", or near-verbatim). */
export function stripEcho(text: string, playerLines: string[]): { text: string; removed: string[] } {
  const lines = playerLines.map((l) => String(l ?? "").trim()).filter((l) => words(l).length >= 4);
  const removed: string[] = [];
  let t = String(text ?? "").replace(/^\s*:\s+/, (m) => (removed.push(m), ""));
  if (!lines.length) return { text: t, removed };
  const paras = t.split(/\n{2,}/).map((p) => {
    const out = sentences(p).filter((s) => {
      const bare = s.trim().replace(/^["“'‘:]+|["”'’]+$/g, "");
      if (lines.some((l) => overlap(bare, l) >= 0.8)) {
        removed.push(s.trim());
        return false;
      }
      return true;
    });
    return out.join("").trim();
  });
  t = paras.filter(Boolean).join("\n\n");
  return { text: t, removed };
}

/** Paragraphs (and long sentences) the DM already said word for word in a recent reply. */
export function stripStale(text: string, recentReplies: string[]): { text: string; removed: string[] } {
  const past = recentReplies.map(norm).filter(Boolean);
  if (!past.length) return { text, removed: [] };
  const removed: string[] = [];
  const paras = String(text).split(/\n{2,}/).map((p) => {
    const kept = sentences(p).filter((s) => {
      const n = norm(s);
      if (n.length >= 40 && past.some((r) => r.includes(n))) {
        removed.push(s.trim());
        return false;
      }
      return true;
    });
    return kept.join("").trim();
  });
  return { text: paras.filter(Boolean).join("\n\n"), removed };
}

/** A reply that is nothing but a citation (or empty) after the strips. */
export function isCitationOnly(text: string): boolean {
  const t = String(text ?? "");
  const cited = new RegExp(CITATION.source, "i").test(t);
  let rest = t.replace(CITATION, " ");
  // A bare quoted line stapled to a citation (the player's words echoed back) isn't narration either.
  if (cited) rest = rest.replace(/"[^"]*"|“[^”]*”/g, " ");
  return words(rest.replace(/[\s"“”'’:.,;—-]+/g, " ").trim()).length < 3;
}

/** "Nix, …" when Pip is acting and Nix isn't part of it: the reply is for Pip. */
export function fixVocative(text: string, ctx: Pick<ReplyGuardCtx, "actor" | "pcs" | "playerText">): { text: string; fixed: string | null } {
  if (!ctx.actor) return { text, fixed: null };
  const actorFirst = firstName(ctx.actor);
  const m = String(text).match(/^(\s*)([A-Z][a-z]+)(\s[A-Z][a-z]+)?(,|\s—|\s-)/);
  if (!m) return { text, fixed: null };
  const named = ctx.pcs.find((p) => firstName(p.name) === m[2]);
  if (!named || named.name === ctx.actor) return { text, fixed: null };
  if (new RegExp(`\\b${esc(firstName(named.name))}\\b`, "i").test(ctx.playerText)) return { text, fixed: null };
  if (new RegExp(`\\b${esc(actorFirst)}\\b`).test(text)) return { text, fixed: null };
  return { text: text.replace(m[0], `${m[1]}${actorFirst}${m[4]}`), fixed: `${named.name} → ${ctx.actor}` };
}

/** "<PC> casts <Spell>" where that PC doesn't have the spell but the acting PC does: credit the actor. */
export function fixSpellAttribution(text: string, ctx: Pick<ReplyGuardCtx, "actor" | "pcs">): { text: string; fixed: string[] } {
  const actor = ctx.pcs.find((p) => p.name === ctx.actor);
  if (!actor) return { text, fixed: [] };
  const fixed: string[] = [];
  let t = String(text);
  for (const spell of actor.spells) {
    for (const pc of ctx.pcs) {
      if (pc.name === actor.name || pc.spells.some((s) => s.toLowerCase() === spell.toLowerCase())) continue;
      const who = `(?:${esc(pc.name)}|${esc(firstName(pc.name))})`;
      const re = new RegExp(`\\b${who}(?:'s|’s)?(\\s+(?:\\w+\\s+){0,3}?(?:casts?|casting|channels?|invokes?|weaves?|calls? (?:on|up)|speaks?|whispers?|utters?)\\b[^.!?\\n]{0,40}?\\b${esc(spell)}\\b)`, "gi");
      const re2 = new RegExp(`\\b${who}(?:'s|’s)\\s+(${esc(spell)})\\b`, "gi");
      const before = t;
      t = t.replace(re, `${firstName(actor.name)}$1`).replace(re2, `${firstName(actor.name)}'s $1`);
      if (t !== before) fixed.push(`${spell}: ${pc.name} → ${actor.name}`);
    }
  }
  return { text: t, fixed };
}

const ACTION_LIMIT = /[^.!?\n]*\b(?:only (?:take|do|have|get) one (?:action|thing)|one action (?:per|each|a) turn|a single action (?:per|each|this) turn|you(?:'ve| have) (?:already )?used your action|your action (?:for|this) turn is (?:used|spent))\b[^.!?\n]*[.!?]?/gi;
/** The one-action-per-turn limit only exists in combat (initiative). */
export function stripOutOfCombatActionLimit(text: string, inCombat: boolean): { text: string; removed: string[] } {
  if (inCombat) return { text, removed: [] };
  const removed: string[] = [];
  const t = String(text).replace(ACTION_LIMIT, (s) => (removed.push(s.trim()), "")).replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return { text: t, removed };
}

type Faq = { ask: RegExp; answered: RegExp; tip: string };
const FAQ: Faq[] = [
  { ask: /\b(heal|healing|hit points? back|regain|get (?:my )?hp|patch (?:me|us) up)\b/i, answered: /\b(regain|short rest|long rest|hit dice|potion)\b/i, tip: "You get hit points back from healing magic (Healing Word, Cure Wounds), a potion of healing, or rest — a short rest lets you spend Hit Dice, a long rest restores all your HP." },
  { ask: /\b(ability check|skill check|what(?:'s| is) a check|how do (?:checks|rolls) work|what do i roll|how do i roll)\b/i, answered: /\bd20\b/i, tip: "For a check you roll a d20 and add the bonus on your roll card; meet or beat the DC and you succeed." },
  { ask: /\b(holy symbol|spell(?:casting)? focus|components?)\b/i, answered: /\bfocus\b/i, tip: "A cleric can use a holy symbol as a spellcasting focus — held, or worn visibly — in place of material components that don't list a cost." },
  { ask: /\bconcentrat/i, answered: /\b(constitution|con) sav/i, tip: "A Concentration spell lasts until its duration runs out, you cast another Concentration spell, or you fail a Constitution save after taking damage (DC 10 or half the damage, whichever is higher)." },
  { ask: /\bcantrips?\b/i, answered: /\bat will\b|\bno (?:spell )?slot\b|\bwithout (?:a|using a) slot\b/i, tip: "Cantrips can be cast at will — they never use a spell slot." },
  { ask: /\b(spell )?slots?\b/i, answered: /\blong rest\b/i, tip: "A leveled spell uses a spell slot of its level or higher; you get your slots back after a long rest." },
  { ask: /\b(advantage|disadvantage)\b/i, answered: /\btwo d20|\b2d20|\bhigher\b|\blower\b/i, tip: "With advantage you roll two d20s and keep the higher; with disadvantage, the lower." },
  { ask: /\bbonus action\b/i, answered: /\bbonus action\b[^.]{0,60}\b(only|when|feature|spell)\b/i, tip: "A bonus action is a quick extra thing you can do on your turn in combat — only when a feature or spell (like Healing Word) says it takes one." },
  { ask: /\b(initiative|whose turn|turn order)\b/i, answered: /\binitiative\b[^.]{0,60}\b(d20|order|dex)/i, tip: "Initiative is a Dexterity roll at the start of a fight; everyone then acts in that order, one turn each per round." },
];
const QUESTION = /\?\s*$|^\s*(how|what|can|could|do|does|is|are|should|which|why|when|wait)\b|\b(how (?:do|does|long)|what(?:'s| is| does)|can i|do i|does it|how many)\b/i;

/** One short plain answer for a beginner's rules question the narration didn't answer. */
export function rulesTip(playerText: string, reply: string, spellTip?: (q: string) => string | null): string | null {
  const q = String(playerText ?? "");
  if (!QUESTION.test(q) || /\brules tip\b/i.test(reply)) return null;
  const s = spellTip?.(q) ?? null;
  if (s && /\b(how long|duration|last|concentrat|range|how far|what does|how does|cantrip|slot)\b/i.test(q)) return s;
  for (const f of FAQ) if (f.ask.test(q) && !f.answered.test(reply)) return f.tip;
  return null;
}

const SKILL_NAMES = ["Acrobatics", "Animal Handling", "Arcana", "Athletics", "Deception", "History", "Insight", "Intimidation", "Investigation", "Medicine", "Nature", "Perception", "Performance", "Persuasion", "Religion", "Sleight of Hand", "Stealth", "Survival", "Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
const ABBR: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };

/**
 * The named check matches the card (playtest round 2: "make an Athletics check" while the card on
 * Nix's phone was Sleight of Hand). Only rewrites a skill named in a sentence about that character,
 * or anywhere when just one card is waiting.
 */
export function fixCheckName(text: string, ctx: Pick<ReplyGuardCtx, "pendingCards">): { text: string; fixed: string[] } {
  const cards = (ctx.pendingCards ?? []).filter((c) => c.check);
  if (!cards.length) return { text, fixed: [] };
  const fixed: string[] = [];
  const names = SKILL_NAMES.map(esc).join("|");
  const skillRx = new RegExp(`\\b(?:(an?)\\s+)?(${names})(\\s*\\((?:Str|Dex|Con|Int|Wis|Cha|${names})\\w*\\))?(\\s+(?:check|roll|save|saving throw))\\b`, "gi");
  const sentences = text.split(/((?<=[.!?])\s+)/);
  const out = sentences.map((sent) => {
    if (!sent.trim()) return sent;
    const card = cards.length === 1 ? cards[0] : cards.find((c) => new RegExp(`\\b${esc(firstName(c.name))}\\b`, "i").test(sent));
    if (!card) return sent;
    const want = ABBR[card.check.toLowerCase()] ?? card.check;
    return sent.replace(skillRx, (m, art: string | undefined, skill: string, paren: string | undefined, tail: string) => {
      if (skill.toLowerCase() === want.toLowerCase() && !paren) return m;
      if (skill.toLowerCase() === want.toLowerCase() && paren && new RegExp(esc(want), "i").test(paren)) return m;
      fixed.push(`${skill}${paren ?? ""}->${want}`);
      const article = art ? `${/^[aeiou]/i.test(want) ? "an" : "a"} ` : "";
      const cased = art && art[0] === "A" ? article[0].toUpperCase() + article.slice(1) : article;
      return `${cased}${want}${tail}`;
    });
  });
  return { text: fixed.length ? out.join("") : text, fixed };
}

/** Monster words the DM might narrate (singular). */
const MONSTER_WORDS = ["goblin", "hobgoblin", "bugbear", "kobold", "orc", "ogre", "troll", "gnoll", "wolf", "dire wolf", "spider", "giant spider", "skeleton", "zombie", "ghoul", "wraith", "bandit", "cultist", "harpy", "lizardfolk", "rat", "giant rat", "mimic"];
const plural = (w: string) => (/(?:wolf)$/.test(w) ? w.replace(/wolf$/, "wolves") : /folk$/.test(w) ? w : `${w}s`);

/**
 * Foes the DM narrates in a fight must be in the live encounter (playtest: "you find the goblin pinned beneath
 * Bram" during a giant-rat fight). A monster word that matches no foe in the roster is rewritten to the roster's
 * kind (one kind) or "creature" (mixed). Words the player said themself are left alone.
 */
export function fixRosterFoes(text: string, ctx: Pick<ReplyGuardCtx, "roster" | "inCombat" | "playerText">): { text: string; fixed: string[] } {
  const roster = (ctx.roster ?? []).map((n) => n.replace(/\s+(?:[A-Z]|\d+)$/, "").trim().toLowerCase()).filter(Boolean);
  if (!ctx.inCombat || !roster.length) return { text, fixed: [] };
  const kinds = [...new Set(roster)];
  const inRoster = (w: string) => kinds.some((k) => k === w || k.endsWith(` ${w}`) || k.startsWith(`${w} `) || w.endsWith(` ${k}`) || k.includes(w));
  const said = String(ctx.playerText ?? "").toLowerCase();
  const fixed: string[] = [];
  let t = String(text);
  // Longest words first so "giant spider" wins over "spider".
  for (const w of [...MONSTER_WORDS].sort((a, b) => b.length - a.length)) {
    if (inRoster(w) || new RegExp(`\\b${esc(w)}`, "i").test(said)) continue;
    const re = new RegExp(`\\b(${esc(w)}|${esc(plural(w))})\\b`, "gi");
    t = t.replace(re, (m: string) => {
      const many = m.toLowerCase() === plural(w);
      const base = kinds.length === 1 ? kinds[0] : "creature";
      const out = many ? plural(base) : base;
      fixed.push(`${m}->${out}`);
      return m[0] === m[0].toUpperCase() ? out[0].toUpperCase() + out.slice(1) : out;
    });
  }
  return { text: t, fixed };
}

/** Drop whole sentences matching `bad`, but never blank the reply. */
function dropSentences(text: string, bad: (s: string) => boolean): { text: string; removed: string[] } {
  const removed: string[] = [];
  const paras = String(text).split(/\n{2,}/).map((p) =>
    p
      .split(/(?<=[.!?…]["”']?)\s+/)
      .filter((s) => (bad(s) ? (removed.push(s.trim()), false) : true))
      .join(" "),
  );
  const out = paras.filter((p) => p.trim()).join("\n\n").trim();
  return out ? { text: out, removed } : { text, removed: [] };
}

/** Round 6: new foes narrated into a running fight ("Two more rats skitter out") that the tracker doesn't have. */
const FOE_NOUN = "(?:rats?|goblins?|creatures?|figures?|shapes?|kobolds?|wolf|wolves|spiders?|skeletons?|zombies?|bandits?|cultists?|foes?|enem(?:y|ies)|monsters?|beasts?|bats?|snakes?|guards?|orcs?|things?)";
const ARRIVAL = new RegExp(`\\b(?:(?:another|(?:two|three|four|five|a few|several|\\d+) more|more|a second (?:group|wave|pack|pair) of|a fresh wave of)\\s+(?:[a-z-]+\\s+){0,2}?${FOE_NOUN}|reinforcements)\\b[^.!?]{0,50}?\\b(?:appear|appears|emerge|emerges|arrive|arrives|joins? (?:the|in)|(?:burst|bursts|pour|pours|skitter|skitters|scurry|scurries|crawl|crawls|spill|spills|drop|drops|swarm|swarms|rush|rushes|clamber|clambers) (?:out|in|from|through|down))\\b`, "i");
export function stripPhantomArrivals(text: string, ctx: Pick<ReplyGuardCtx, "inCombat" | "playerText">): { text: string; removed: string[] } {
  if (!ctx.inCombat) return { text, removed: [] };
  return dropSentences(text, (s) => ARRIVAL.test(s) && !/\?\s*$/.test(s) && !/\b(?:if|might|could|may|would|unless)\b/i.test(s));
}

/** Round 6: specific coins / magic items handed out in narration with no award_loot (the sheet never gets them). */
const LOOT_TOOLS = /^(?:award_loot|open_shop|give_handout|adventure_handout|adventure_reveal)$/;
const GAIN = /\b(?:you|the party|your party)\b[^.!?]{0,40}\b(?:find|discover|uncover|pocket|loot|collect|receive|gain|scoop up|pick up|take|claim)\b|\b(?:hands?|gives?|tosses?|presses?|rewards?)\s+(?:you|the party)\b|\b(?:yours? (?:now|to keep)|is yours|are yours)\b/i;
const LOOT = /\b(?:\d+|a handful of|a pouch of|a purse of|a sack of|a few|several|dozens? of)\s+(?:gold|silver|copper|platinum|electrum)(?:\s+(?:pieces?|coins?))?\b|\b\d+\s*(?:gp|sp|cp|pp)\b|\bpotions? of [a-z]+|\+\d\s+[a-z]+|\b(?:magic(?:al)?|enchanted)\s+(?:sword|dagger|ring|amulet|cloak|staff|wand|bow|shield|armou?r|boots|gloves|helm|blade|axe)\b/i;
export function stripPhantomLoot(text: string, ctx: Pick<ReplyGuardCtx, "toolsCalled">): { text: string; removed: string[] } {
  if (!ctx.toolsCalled || ctx.toolsCalled.some((t) => LOOT_TOOLS.test(t))) return { text, removed: [] };
  return dropSentences(text, (s) => GAIN.test(s) && LOOT.test(s) && !/\?\s*$/.test(s) && !/\b(?:if|might|could|may|would|unless|perhaps|whether)\b/i.test(s));
}

/**
 * Round 8: the result of an attack narrated before its roll resolves ("your blade whistles past, narrowly missing
 * the rat") — the engine started the fight or put the attack card up, so hit / miss / damage / a kill isn't known yet.
 * Outcome sentences are dropped (questions, hypotheticals and roll instructions stay); a reply left too thin gets the
 * caller's fallback line. Off when the DM resolved something with a function this turn (roll_dice, apply_damage…).
 */
const OUTCOME = /\b(?:hits?|hitting|struck|strikes? (?:true|home)|connects?|connecting|lands? (?:a |the |its |true|squarely|solidly|cleanly)|finds? (?:its|their|his|her) mark|miss(?:es|ed|ing)?|whiffs?|glances? off|deflect(?:s|ed)|damage[sd]?|wounds?|wounded|wounding|bleeds?|bleeding|draws? blood|blood (?:sprays|spurts|wells|splatters)|kills?|killed|slays?|slain|dies|died|drops? dead|falls? (?:dead|still|limp)|lifeless|cleaves?|cleaving|slices? (?:into|through|open|across)|carves? (?:into|through)|bites? (?:into|deep)|sinks? (?:into|deep)|impales?|impaled|skewers?|skewered|crumples?|collapses?|(?:shrieks?|squeals?|yelps?|howls?) in pain|in agony)\b/i;
/** Round 9: a spell's result in words ("fails to ignite the hide", "the fur singes") — the same guard for spells. */
const SPELL_OUTCOME = /\b(?:fails? to (?:ignite|burn|harm|hurt|touch|catch|reach|land|take hold)|scorch(?:es|ed|ing)?|singe[sd]?|singeing|sears?|seared|searing (?:into|through)|blister(?:s|ed|ing)?|charred|catch(?:es)? fire|bursts? into flames?|unharmed|unscathed|untouched by|unaffected|shrugs? (?:it )?off|resists? the|before it can (?:strike|reach|land|hit|touch)|fizzl(?:es|ed|ing)|dissipat(?:es|ed|ing)|fades? harmlessly|swallows? the (?:light|spell|flame|bolt))\b/i;
/** A foe going down — the only result left to strip when the engine applied damage that didn't drop it. */
const DOWN = /\b(?:kills?|killed|slays?|slain|dies|died|drops? dead|falls? (?:dead|still|limp)|lifeless|crumples?|collapses?|goes? still|lies? still|moves? no more)\b/i;
/**
 * What the engine knows about the result: nothing yet (an attack card is up — no outcome may be narrated), or a
 * resolved save spell that hurt but didn't drop the target (only a kill is stripped: keepHarm).
 */
export type UnresolvedAttack = { fallback: string; keepHarm?: boolean };
const OUTCOME_KEEP = /\?\s*["”']?\s*$|\b(?:if|might|could|may|would|unless|whether|roll|rolls|card|dice|d20|initiative)\b/i;
const RESOLVING_TOOLS = /^(?:roll_dice|apply_damage|update_character_hp|cast_spell|request_check|apply_condition)$/;
export function stripUnresolvedOutcome(text: string, ctx: Pick<ReplyGuardCtx, "unresolvedAttack" | "toolsCalled">): { text: string; removed: string[] } {
  if (!ctx.unresolvedAttack || (ctx.toolsCalled ?? []).some((t) => RESOLVING_TOOLS.test(t))) return { text, removed: [] };
  const bad = ctx.unresolvedAttack.keepHarm ? (s: string) => DOWN.test(s) : (s: string) => OUTCOME.test(s) || SPELL_OUTCOME.test(s);
  const removed: string[] = [];
  const paras = String(text)
    .split(/\n{2,}/)
    .map((p) => p.split(/(?<=[.!?…]["”']?)\s+/).filter((s) => (bad(s) && !OUTCOME_KEEP.test(s) ? (removed.push(s.trim()), false) : true)).join(" "))
    .filter((p) => p.trim());
  if (!removed.length) return { text, removed };
  let out = paras.join("\n\n").trim();
  const kept = out.split(/(?<=[.!?…]["”']?)\s+/).filter((s) => s.replace(/[^A-Za-z]/g, "").length >= 8).length;
  if (kept < 2) out = `${out} ${ctx.unresolvedAttack.fallback}`.trim();
  return { text: out, removed };
}

/** Round 8: a reply cut off by the output cap ends mid-sentence — keep it up to the last full sentence. */
export function trimCutOff(text: string): string {
  const t = String(text ?? "").trimEnd();
  if (!t || /[.!?…]["”'’)*_]*$/.test(t)) return t;
  const m = t.match(/^[\s\S]*[.!?…]["”'’)*_]*(?=\s)/);
  return m && m[0].replace(/[^A-Za-z]/g, "").length >= 20 ? m[0].trim() : t;
}

/**
 * A menu of rewrites instead of narration ("Depending on the tone… here are a few ways…" then **Option** / > quote
 * blocks): keep the first option only.
 */
export function stripRewriteMenu(text: string): { text: string; fixed: boolean } {
  const t = String(text ?? "").trim();
  if (!/^(?:depending on[^\n]{0,120}|here (?:are|is) (?:a few|some|several|two|three|\d+|a couple of) (?:ways|options|versions|takes|variations|approaches|possible)[^\n]{0,120})\n/i.test(t)) return { text, fixed: false };
  const lines = t.split("\n").slice(1);
  const quote: string[] = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) quote.push(l.replace(/^\s*>\s?/, ""));
    else if (quote.length) break;
  }
  let pick = quote.join(" ").trim();
  if (!pick) {
    const body = lines.map((l) => l.trim()).filter((l) => l && !/^(?:\*\*[^*]+\*\*:?|#+ .*|[-*]\s*\*\*[^*]+\*\*:?|\d+\.\s*\*\*[^*]+\*\*:?|option \d+:?)$/i.test(l));
    pick = (body[0] ?? "").replace(/^(?:[-*]|\d+\.)\s*(?:\*\*[^*]+\*\*:?\s*)?/, "");
  }
  pick = pick.replace(/^["“]|["”]$/g, "").replace(/\*\*/g, "").trim();
  return pick.length > 20 ? { text: pick, fixed: true } : { text, fixed: false };
}

export function guardReply(draft: string, ctx: ReplyGuardCtx): ReplyGuardResult {
  const fixes: string[] = [];
  let text = String(draft ?? "");
  const menu = stripRewriteMenu(text);
  if (menu.fixed) (text = menu.text, fixes.push("rewrite_menu"));
  const echo = stripEcho(text, ctx.playerLines);
  if (echo.removed.length) (text = echo.text, fixes.push(`echo:${echo.removed.length}`));
  const stale = stripStale(text, ctx.recentReplies);
  if (stale.removed.length && !isCitationOnly(stale.text)) (text = stale.text, fixes.push(`stale:${stale.removed.length}`));
  const lim = stripOutOfCombatActionLimit(text, ctx.inCombat);
  if (lim.removed.length) (text = lim.text, fixes.push("action_limit_out_of_combat"));
  const sight = scrubObscuredSight(text);
  if (sight !== text) (text = sight, fixes.push("obscured_sight"));
  const voc = fixVocative(text, ctx);
  if (voc.fixed) (text = voc.text, fixes.push(`vocative:${voc.fixed}`));
  const att = fixSpellAttribution(text, ctx);
  if (att.fixed.length) (text = att.text, fixes.push(...att.fixed.map((f) => `attribution:${f}`)));
  const arr = stripPhantomArrivals(text, ctx);
  if (arr.removed.length) (text = arr.text, fixes.push(`phantom_arrival:${arr.removed.length}`));
  const loot = stripPhantomLoot(text, ctx);
  if (loot.removed.length) (text = loot.text, fixes.push(`phantom_loot:${loot.removed.length}`));
  const unres = stripUnresolvedOutcome(text, ctx);
  if (unres.removed.length) (text = unres.text, fixes.push(`unresolved_outcome:${unres.removed.length}`));
  const ros = fixRosterFoes(text, ctx);
  if (ros.fixed.length) (text = ros.text, fixes.push(...ros.fixed.map((f) => `roster:${f}`)));
  const chk = fixCheckName(text, ctx);
  if (chk.fixed.length) (text = chk.text, fixes.push(...chk.fixed.map((f) => `check_name:${f}`)));
  const empty = isCitationOnly(text);
  if (!empty) {
    const tip = rulesTip(ctx.playerText, text, ctx.spellTip);
    if (tip) (text = `${text.trim()}\n\nRules tip: ${tip}`, fixes.push("rules_tip"));
  }
  return { text: text.trim(), fixes, empty };
}
