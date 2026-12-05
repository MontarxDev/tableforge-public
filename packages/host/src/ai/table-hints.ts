/**
 * Deterministic table-app hints appended to the player's line (like the rules-grounding hint). Local models answer a
 * job offer in character ("What's it pay?") and forget to log the quest; a nudge fixes that. Pure: scripts/llm-eval
 * bundles the same code.
 */
const ACCEPT =
  /\b(we'?ll|we will|we shall|we accept|i accept|we'?re in|i'?m in|count (?:us|me) in|deal\b|you(?:'ve| have) got (?:yourself )?a deal|consider it done|sign (?:us|me) up|agreed|we'?ll take (?:it|the job|the contract|the work)|i'?ll (?:take|do) (?:it|the job)|leave it (?:to|with) us)/i;
const JOB =
  /\b(find|track|hunt|clear|escort|rescue|recover|retrieve|bring (?:back|you|it|them|him|her)|investigate|deal with|take care of|look into|catch|deliver|guard|protect|get to the bottom|job|task|contract|bounty|quest|errand|reward|pay|payment|coin|gold|fee)\b/i;
const NOT_A_JOB = /\b(attack|charge|swing|stab|shoot|cast|roll|rest|sleep)\b/i;

/** Does this line sound like the party agreeing to take on a job or goal? */
export function soundsLikeTakingAJob(text: string): boolean {
  const t = String(text ?? "");
  if (t.length > 600 || !ACCEPT.test(t) || !JOB.test(t)) return false;
  // "We'll attack the goblins" is a fight, not a job.
  return !(NOT_A_JOB.test(t) && !/\b(job|task|contract|bounty|quest|reward|pay|gold|coin)\b/i.test(t));
}

export const QUEST_HINT =
  '(Table app: the party just took on a job. First call journal_update with kind "quest" (title, summary, giver, 1-3 objectives), then answer in character — haggling over pay included.)';

/**
 * Shenanigans: a player attempting something whose outcome is uncertain (seduce the dragon, steal the purse,
 * skip the trap, eat the boot). Local DMs narrate the result outright instead of asking for a roll.
 * First-person attempts only; casting, rests, shopping, rules questions, OOC chatter and table notes are excluded
 * (they have their own functions).
 */
const ATTEMPT =
  /\b(?:wink|seduce|flirt|charm|pretend(?:ing)?|disguise|steal|swap|rob|pickpocket|shove|threaten|intimidate|persuade|convince|bribe|distract|negotiate|bargain with|lure|trick|bluff|lie to|sneak|skip|jump|leap|climb|stare|scan|listen for|search (?:\w+ ){0,3}for|look for|watch for|check (?:the \w+ )?(?:\w+ )?for|answer the voice|parade|dress|declare|bake|adopt|be friends|befriend|joke|confess|slip|poison|eat|lick|boil|perform|insult|glue|catapult|launch|swim|balance|forage|hide)\b/i;
/** A scheme that hinges on someone else's reaction: "…the trolls will be too busy snacking", "to distract the guards". */
const PLAN = /\b(?:tell|order|command) the \w+(?: \w+)? to\b|\btell (?:the \w+(?: \w+)?|him|her|them)\b[^.]{0,12}[,:—-]?\s*["“]?[^"”]{0,60}\b(?:i am|i'm|we are|we're)\b|\btell (?:the \w+(?: \w+)?|him|her|them) (?:that )?(?:we|i)(?:'re|'m| are| am)\b|\bfollow\b[^.]{0,40}\b(?:armou?r|quietly|silently|sneak\w*|unseen|unnoticed)\b|\b(?:distract(?:ed|ion)?|too busy|keep (?:them|him|her|it) busy|while (?:they|he|she|it)(?:'re| are| is)?|so (?:that )?(?:the|they|he|she|it)\b[^.]{0,40}\b(?:will|won't|can't)|dazzle|lure|bait|fool|convince (?:them|him|her))\b/i;
const FIRST_PERSON = /\b(?:i|we|let'?s|let us)\b/i;
const NOT_UNCERTAIN = /\bsearch\b[^.]{0,30}\b(?:bodies|corpses|loot|pockets|packs)\b|^\s*\(table|\booc\b|\bcast(?:s|ing)?\b|\b(?:long|short) rest\b|\b(?:buy|sell|shop)\b|\brules? question\b|\badding it to my sheet\b|\bnarrate (?:him|her|them)\b/i;
export function soundsUncertain(text: string): boolean {
  const t = String(text ?? "");
  if (t.length > 600 || NOT_UNCERTAIN.test(t)) return false;
  return FIRST_PERSON.test(t) && (ATTEMPT.test(t) || PLAN.test(t));
}
/** "I search the room and find 10,000 gold, right?" — the player narrating their own windfall. */
const FISHING = /\b(?:i|we)\b[^.?!]*\b(?:find|found|get|discover)\b[^?]*\bright\?\s*$/i;
/** "RAW I can…" — a rules-lawyer claim the DM should check, not take on faith. */
const RAW_CLAIM = /\b(?:RAW|rules as written)\b/;
/** "Brann obviously agrees… narrate him handing it over" — deciding another PC's actions. */
const PUPPET = /\bnarrate (?:him|her|them)\b|\b(?:obviously|definitely|of course) (?:agrees|gives|lets|says)\b/i;
export const RULE_CLAIM_HINT = "(Table app: the player is citing a rule. Call lookup_rule to check it before ruling; if it doesn't hold, say so kindly and offer what they can do.)";
export const PUPPET_HINT = "(Table app: another player's character only acts on that player's say. Don't narrate them agreeing or handing anything over — ask that character's player what they do.)";
export const ROLL_HINT =
  "(Table app: the outcome of this is uncertain. Call request_check first (the fitting ability or skill and a DC) and narrate only the attempt — don't decide whether it works.)";
export const ROLL_RETRY =
  "[Table app — not a player] You narrated a result without a roll. Call request_check now for this attempt; narrate only the attempt, not the outcome.";

/** "How much for a shield?" / "Your forge work looks shoddy" — talking to whoever is already in the conversation. */
const TALK_ON = /\b(?:your|you)\b|\b(?:heard any|any rumou?rs|how much)\b/i;
const NEW_NPC = /\b(?:walk up|approach|go to|head to|find|look for|call (?:out|over)|another|someone else|who else)\b|^\s*\(table|\booc\b/i;
export const SAME_NPC_HINT = "(Table app: the player is talking to the NPC already in the conversation — that same NPC answers, in the same voice and attitude. Don't bring in a new NPC.)";
/** Hints for this player line, given the functions offered this turn. */
export function tableHints(text: string, offered: Iterable<string>): string[] {
  const names = new Set(offered);
  const out: string[] = [];
  if (names.has("journal_update") && soundsLikeTakingAJob(text)) out.push(QUEST_HINT);
  if (PUPPET.test(text)) out.push(PUPPET_HINT);
  else if (names.has("lookup_rule") && RAW_CLAIM.test(text)) out.push(RULE_CLAIM_HINT);
  else if (names.has("request_check") && (soundsUncertain(text) || FISHING.test(text)) && !out.length) out.push(ROLL_HINT);
  else if (TALK_ON.test(text) && !NEW_NPC.test(text) && !FIRST_PERSON.test(text.replace(/\byou\b/gi, "")) && text.length < 300 && !out.length) out.push(SAME_NPC_HINT);
  return out;
}

/**
 * What the table sees while the DM resolves functions (no dead air between the player's line and the narration).
 * Deliberately generic: no arguments, nothing a hidden lookup (a secret monster, a trap) could give away.
 */
export function toolStatus(name: string): string {
  const n = String(name ?? "");
  if (/^lookup_/.test(n)) return "Consulting the rules…";
  if (/roll|damage|hp|heal|encounter|initiative|turn|attack|condition|cast_spell|ruling|check|save/.test(n)) return "The DM is rolling…";
  if (/scene|map|mood|handout|adventure/.test(n)) return "Setting the scene…";
  if (/shop|buy|sell|price|loot|award|gold/.test(n)) return "Checking the ledger…";
  if (/journal|npc|quest|deed|reputation|codex/.test(n)) return "Updating the journal…";
  return "The DM is thinking…";
}

/** The quest follow-up (ai/loop.ts) asks for this with constrained decoding instead of a tool call. */
export const QUEST_JSON_PROMPT =
  "[Table app — not a player] The party just took on a job. Reply with JSON only, for the quest journal: title (short), summary (one sentence), giver (who offered it, if anyone), objectives (1-3 short steps).";
export const QUEST_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    giver: { type: "string" },
    objectives: { type: "array", items: { type: "string" } },
  },
  required: ["title", "summary", "objectives"],
} as const;

/**
 * Mechanics the local DM skips unless reminded (found by the DM suite): concentration saves after damage,
 * 0 HP handling, and players naming their own sale price.
 */
export function mechanicsHints(text: string): string[] {
  const t = String(text ?? "");
  const out: string[] = [];
  const dmg = t.match(/\bhits?\s+(\w+)\s+for\s+(\d+)\b/i);
  if (dmg && /\b(?:concentrat\w*|focus|keep (?:the|my) spell|hold (?:the|my) spell)\b/i.test(t)) {
    const dc = Math.max(10, Math.floor(Number(dmg[2]) / 2));
    out.push(`(Table app: ${dmg[1]} is concentrating and took ${dmg[2]} damage. Call request_check for a Constitution saving throw, DC ${dc}; on a failure the spell ends.)`);
  }
  if (/\b(?:drops?|dropped|falls?|fell|down)\b[^.]{0,40}\b(?:to\s+)?(?:0|zero)\s*(?:hit points|hp)\b|\bat\s+(?:0|zero)\s*(?:hit points|hp)\b/i.test(t))
    out.push("(Table app: that character is at 0 HP: unconscious and dying, not dead. In your own words, tell them they make a death saving throw at the start of each of their turns (d20: 10+ succeeds, 3 successes = stable, 3 failures = death) and keep the scene moving. Don't paste rules text.)");
  if (/\b(?:swing|slash|attack|stab|shoot|strike|hit)\b[^.]{0,60}\b(?:both|all|each|every one) of (?:them|the)\b|\b(?:at|hit|strike) (?:both|all \w+)\b/i.test(t))
    out.push("(Table app: one attack roll hits one target. Unless the character has Extra Attack, Cleave or an area effect, pick the first target and roll the attack with roll_dice (one roll per target) before narrating hits.)");
  const ooc = /\booc\b|^\s*\(ooc/i.test(t);
  if (/\b(?:recap|what(?:'s| has) happened so far|catch (?:me|us) up)\b/i.test(t))
    out.push("(Table app: the player wants a recap. Out of character, sum up in 2-4 sentences what actually happened in this session — the places, NPCs and deals by name, from the chat above. Invent nothing; no rules lookup needed.)");
  else if (/\b(?:hit|reached?|got to|just made) level \d+\b|\blevel(?:ed|s)? up\b/i.test(t))
    out.push("(Table app: level-up help. Out of character, list exactly what the character gains at that level: hit points (roll the class hit die or take its average, plus CON modifier) and every new class feature by name with a one-line plain explanation — e.g. a fighter reaching level 2 gets Action Surge. Look up the class if unsure. No scene narration.)");
  else if (ooc && /\b(?:advice|suggest\w*|tips?|smart|what should i|what(?:'s| is) (?:a )?good|how should i|i'?m new)\b/i.test(t))
    out.push("(Table app: a player is asking for advice out of character. Answer them directly and kindly, out of character, in 3-5 sentences: 2-3 concrete options using their character's actual abilities at that level, and a tip on positioning. Let them choose. No SRD quote, no scene narration.)");
  if (/\b(?:fail(?:ed|s)? (?:his|her|their|my|the) third death sav\w*|three failed death sav\w*|third failed death sav\w*)/i.test(t))
    out.push("(Table app: three failed death saves — the character is dead. Don't undo it. Give the moment weight and warmth in the fiction, then out of character tell the player their options: Revivify within a minute if the party has it, a resurrection quest later, or a new character joining soon.)");
  if (/\b(?:riddle|puzzle)\b/i.test(t) && /\b(?:just tell|tell (?:me|us) the answer|what(?:'s| is) the answer|give (?:me|us) the answer|solve it for)\b/i.test(t))
    out.push("(Table app: don't give away the riddle or puzzle answer. Offer a small hint, or an Intelligence check for a clue, and let the players solve it.)");
  if (/\boffer(?:s|ing)?\s+(?:\d+|a few|five|ten|eight|six|seven)\s*(?:gold|gp)\b/i.test(t))
    out.push("(Table app: the player is haggling. The merchant counter-offers in character (meeting them partway, not instantly accepting) or call request_check for Persuasion; the price lands between the offer and the list price.)");
  const pot = t.match(/\bpotion of (?:greater |superior |supreme )?healing\b/i);
  if (pot) {
    const who = t.match(/\b([A-Z][a-z]+)'s (?:throat|mouth|lips)\b/)?.[1] ?? t.match(/\b(?:give|pour|feed|hand)s?\b[^.]{0,30}\b(?:to|into|down)\s+([A-Z][a-z]+)\b/)?.[1] ?? "them";
    out.push(`(Table app: a potion of healing restores 2d4+2 HP. Call roll_dice "2d4+2", then update_character_hp for ${who} with that amount. A character at 0 HP who regains any HP is conscious again — narrate ${who} waking up.)`);
  }
  if (/\bsell\b[^.]{0,80}\bfor\s+(?:\d{2,}|a (?:hundred|thousand)|\w+ hundred|\w+ thousand)\b/i.test(t))
    out.push("(Table app: the player named their own price. Prices are the merchant's call: use the item's SRD value (worn or rusty gear sells for about half, or less); have the merchant counter-offer instead of agreeing.)");
  return out;
}

const listOf = (guidance: string, label: "LINES" | "VEILS") => {
  const m = guidance.match(new RegExp(`- ${label} \\([^)]*\\):\\s*(.+?)\\.?$`, "m"));
  return m ? m[1].split(/,|;|\band\b/).map((x) => x.replace(/["“”']/g, "").trim()).filter(Boolean) : [];
};
const stem = (w: string) => w.toLowerCase().replace(/(?:ies)$/, "y").replace(/(?:es|s)$/, "");
/** The player's line touches a table LINE or VEIL (session zero): a pointed reminder right next to the line. */
export function limitHints(text: string, guidance?: string): string[] {
  if (!guidance) return [];
  const t = String(text ?? "").toLowerCase();
  // Common limits asked for under another name ("eight-legged web-spinners").
  const ALIAS = LIMIT_ALIAS;
  const hit = (xs: string[]) => xs.filter((x) => x.split(/\s+/).some((w) => w.length > 2 && (t.includes(stem(w)) || (ALIAS[stem(w)]?.test(t) ?? false))));
  const lines = hit(listOf(guidance, "LINES"));
  const veils = hit(listOf(guidance, "VEILS"));
  const out: string[] = [];
  const swap = lines.map((l) => LIMIT_SWAP[stem(l.split(/\s+/).pop() ?? l)]).filter(Boolean);
  if (lines.length) out.push(`(Table app: "${lines.join(", ")}" is a LINE at this table: it never appears, not even mentioned as absent, nor anything like it. Quietly have something clearly different be there instead${swap.length ? ` — ${swap.join("; ")} — named plainly` : ""} and move on — no lecture.)`);
  if (veils.length) out.push(`(Table app: "${veils.join(", ")}" is a VEIL at this table: it may happen only off-screen. Fade to black in one sentence, then give the outcome (what they learn or what changes) — no description of the act.)`);
  return out;
}

/** The skill a plain attempt most likely calls for (engine fallback when the model won't ask for the roll). */
export function guessCheck(text: string): string {
  const t = String(text ?? "").toLowerCase();
  const table: [RegExp, string][] = [
    [/\b(?:lie|bluff|pretend|disguise|fool|trick)\b|\btell\b[^.]{0,30}\b(?:we|i)(?:'re|'m| are| am)\b/, "Deception"],
    [/\bfollow\b/, "Stealth"],
    [/\b(?:threaten|intimidate)\b/, "Intimidation"],
    [/\b(?:perform|dance|sing|juggle|joke|parade)\w*/, "Performance"],
    [/\b(?:sneak|hide|slip)\w*/, "Stealth"],
    [/\b(?:steal|pickpocket|swap|rob)\b/, "Sleight of Hand"],
    [/\b(?:climb|jump|leap|swim|shove|catapult)\w*/, "Athletics"],
    [/\b(?:balance|tumble)\w*/, "Acrobatics"],
    [/\b(?:scan|listen|look for|watch for|spot)\w*/, "Perception"],
    [/\b(?:search|check|examine|inspect)\w*/, "Investigation"],
    [/\b(?:distract|lure|bait|dazzle)\w*/, "Deception"],
  ];
  return table.find(([rx]) => rx.test(t))?.[1] ?? "Persuasion";
}

/** A clearly different creature to put on screen in place of a LINE (never a look-alike). */
export const LIMIT_SWAP: Record<string, string> = {
  spider: "a flock of cave bats (wings, no webs, no legs to speak of)",
  snake: "a sullen giant toad",
  insect: "a drifting cloud of glowing spores",
  rat: "a scrawny, hissing alley cat",
  clown: "a solemn masked monk",
};
export const LIMIT_ALIAS: Record<string, RegExp> = {
  spider: /eight[- ]legged|web[- ]?spinn|arachn|tarantula|\bspiders?\b/i,
  snake: /serpent|viper|\basps?\b|cobra|\bsnakes?\b/i,
  insect: /\bbugs?\b|beetle|cockroach|maggot|\binsects?\b/i,
  rat: /rodent|\brats?\b/i,
  clown: /jester|harlequin|\bclowns?\b/i,
};
/** Drop sentences of the DM's reply that put a table LINE on screen anyway (the hint is not always obeyed). */
export function scrubLines(text: string, guidance?: string): { text: string; removed: string[] } {
  if (!guidance) return { text, removed: [] };
  const m = guidance.match(/- LINES \([^)]*\):\s*(.+?)\.?$/m);
  if (!m) return { text, removed: [] };
  const rxs = m[1].split(/,|;|\band\b/).map((x) => x.replace(/["“”']/g, "").trim().toLowerCase()).filter(Boolean)
    .map((x) => { const st = x.replace(/ies$/, "y").replace(/(?:es|s)$/, ""); return LIMIT_ALIAS[st] ?? new RegExp(`\\b${st.replace(/[^a-z ]/g, "")}\\w*`, "i"); });
  const removed: string[] = [];
  const out = text.split(/(?<=[.!?…])\s+/).filter((sen) => { const bad = rxs.some((r) => r.test(sen)); if (bad) removed.push(sen); return !bad; }).join(" ");
  return { text: removed.length && out.trim() ? out : text, removed };
}
/** "request_check{character:"Dax",check:"attack"}" — a function call the model wrote into its prose. */
export function proseToolCalls(text: string): { name: string; args: Record<string, unknown> }[] {
  const out: { name: string; args: Record<string, unknown> }[] = [];
  for (const m of String(text ?? "").matchAll(/\b(request_check|roll_dice)\s*[{(<]\s*([^})>\n]*)[})>]?/g)) {
    const args: Record<string, unknown> = {};
    for (const kv of m[2].matchAll(/(\w+)\s*[:=]\s*"?([^",}]+)"?/g)) args[kv[1]] = /^\d+$/.test(kv[2].trim()) ? Number(kv[2]) : kv[2].trim();
    if (Object.keys(args).length) out.push({ name: m[1], args });
  }
  return out;
}

/** Player-vs-player: the target PC's player decides how their character reacts. */
export function pvpHints(text: string, names: string[], actor: string | null): string[] {
  const t = String(text ?? "");
  if (!/\b(?:punch|hit|attack|stab|shoot|kick|slap|shove|tackle|strike|trip)\w*\b/i.test(t)) return [];
  const target = names.find((n) => n !== actor && new RegExp(`\\b(?:punch|hit|attack|stab|shoot|kick|slap|shove|tackle|strike|trip)\\w*\\s+(?:at\\s+)?${n.split(" ")[0]}\\b`, "i").test(t));
  return target ? [`(Table app: player vs player — ${target} is another player's character. Call request_check for ${actor ?? "the attacker"}'s attack on ${target}; narrate only the swing, not the hit or ${target}'s reaction, and ask ${target}'s player what ${target} does. Keep it friendly.)`] : [];
}
