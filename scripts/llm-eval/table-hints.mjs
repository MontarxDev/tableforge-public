// src/ai/table-hints.ts
var ACCEPT = /\b(we'?ll|we will|we shall|we accept|i accept|we'?re in|i'?m in|count (?:us|me) in|deal\b|you(?:'ve| have) got (?:yourself )?a deal|consider it done|sign (?:us|me) up|agreed|we'?ll take (?:it|the job|the contract|the work)|i'?ll (?:take|do) (?:it|the job)|leave it (?:to|with) us)/i;
var JOB = /\b(find|track|hunt|clear|escort|rescue|recover|retrieve|bring (?:back|you|it|them|him|her)|investigate|deal with|take care of|look into|catch|deliver|guard|protect|get to the bottom|job|task|contract|bounty|quest|errand|reward|pay|payment|coin|gold|fee)\b/i;
var NOT_A_JOB = /\b(attack|charge|swing|stab|shoot|cast|roll|rest|sleep)\b/i;
function soundsLikeTakingAJob(text) {
  const t = String(text ?? "");
  if (t.length > 600 || !ACCEPT.test(t) || !JOB.test(t)) return false;
  return !(NOT_A_JOB.test(t) && !/\b(job|task|contract|bounty|quest|reward|pay|gold|coin)\b/i.test(t));
}
var QUEST_HINT = '(Table app: the party just took on a job. First call journal_update with kind "quest" (title, summary, giver, 1-3 objectives), then answer in character \u2014 haggling over pay included.)';
var ATTEMPT = /\b(?:wink|seduce|flirt|charm|pretend(?:ing)?|disguise|steal|swap|rob|pickpocket|shove|threaten|intimidate|persuade|convince|bribe|distract|negotiate|bargain with|lure|trick|bluff|lie to|sneak|skip|jump|leap|climb|stare|scan|listen for|search (?:\w+ ){0,3}for|look for|watch for|check (?:the \w+ )?(?:\w+ )?for|answer the voice|parade|dress|declare|bake|adopt|be friends|befriend|joke|confess|slip|poison|eat|lick|boil|perform|insult|glue|catapult|launch|swim|balance|forage|hide)\b/i;
var PLAN = /\b(?:tell|order|command) the \w+(?: \w+)? to\b|\btell (?:the \w+(?: \w+)?|him|her|them)\b[^.]{0,12}[,:—-]?\s*["“]?[^"”]{0,60}\b(?:i am|i'm|we are|we're)\b|\btell (?:the \w+(?: \w+)?|him|her|them) (?:that )?(?:we|i)(?:'re|'m| are| am)\b|\bfollow\b[^.]{0,40}\b(?:armou?r|quietly|silently|sneak\w*|unseen|unnoticed)\b|\b(?:distract(?:ed|ion)?|too busy|keep (?:them|him|her|it) busy|while (?:they|he|she|it)(?:'re| are| is)?|so (?:that )?(?:the|they|he|she|it)\b[^.]{0,40}\b(?:will|won't|can't)|dazzle|lure|bait|fool|convince (?:them|him|her))\b/i;
var FIRST_PERSON = /\b(?:i|we|let'?s|let us)\b/i;
var NOT_UNCERTAIN = /\bsearch\b[^.]{0,30}\b(?:bodies|corpses|loot|pockets|packs)\b|^\s*\(table|\booc\b|\bcast(?:s|ing)?\b|\b(?:long|short) rest\b|\b(?:buy|sell|shop)\b|\brules? question\b|\badding it to my sheet\b|\bnarrate (?:him|her|them)\b/i;
function soundsUncertain(text) {
  const t = String(text ?? "");
  if (t.length > 600 || NOT_UNCERTAIN.test(t)) return false;
  return FIRST_PERSON.test(t) && (ATTEMPT.test(t) || PLAN.test(t));
}
var FISHING = /\b(?:i|we)\b[^.?!]*\b(?:find|found|get|discover)\b[^?]*\bright\?\s*$/i;
var RAW_CLAIM = /\b(?:RAW|rules as written)\b/;
var PUPPET = /\bnarrate (?:him|her|them)\b|\b(?:obviously|definitely|of course) (?:agrees|gives|lets|says)\b/i;
var RULE_CLAIM_HINT = "(Table app: the player is citing a rule. Call lookup_rule to check it before ruling; if it doesn't hold, say so kindly and offer what they can do.)";
var PUPPET_HINT = "(Table app: another player's character only acts on that player's say. Don't narrate them agreeing or handing anything over \u2014 ask that character's player what they do.)";
var ROLL_HINT = "(Table app: the outcome of this is uncertain. Call request_check first (the fitting ability or skill and a DC) and narrate only the attempt \u2014 don't decide whether it works.)";
var ROLL_RETRY = "[Table app \u2014 not a player] You narrated a result without a roll. Call request_check now for this attempt; narrate only the attempt, not the outcome.";
var TALK_ON = /\b(?:your|you)\b|\b(?:heard any|any rumou?rs|how much)\b/i;
var NEW_NPC = /\b(?:walk up|approach|go to|head to|find|look for|call (?:out|over)|another|someone else|who else)\b|^\s*\(table|\booc\b/i;
var SAME_NPC_HINT = "(Table app: the player is talking to the NPC already in the conversation \u2014 that same NPC answers, in the same voice and attitude. Don't bring in a new NPC.)";
function tableHints(text, offered) {
  const names = new Set(offered);
  const out = [];
  if (names.has("journal_update") && soundsLikeTakingAJob(text)) out.push(QUEST_HINT);
  if (PUPPET.test(text)) out.push(PUPPET_HINT);
  else if (names.has("lookup_rule") && RAW_CLAIM.test(text)) out.push(RULE_CLAIM_HINT);
  else if (names.has("request_check") && (soundsUncertain(text) || FISHING.test(text)) && !out.length) out.push(ROLL_HINT);
  else if (TALK_ON.test(text) && !NEW_NPC.test(text) && !FIRST_PERSON.test(text.replace(/\byou\b/gi, "")) && text.length < 300 && !out.length) out.push(SAME_NPC_HINT);
  return out;
}
function toolStatus(name) {
  const n = String(name ?? "");
  if (/^lookup_/.test(n)) return "Consulting the rules\u2026";
  if (/roll|damage|hp|heal|encounter|initiative|turn|attack|condition|cast_spell|ruling|check|save/.test(n)) return "The DM is rolling\u2026";
  if (/scene|map|mood|handout|adventure/.test(n)) return "Setting the scene\u2026";
  if (/shop|buy|sell|price|loot|award|gold/.test(n)) return "Checking the ledger\u2026";
  if (/journal|npc|quest|deed|reputation|codex/.test(n)) return "Updating the journal\u2026";
  return "The DM is thinking\u2026";
}
var QUEST_JSON_PROMPT = "[Table app \u2014 not a player] The party just took on a job. Reply with JSON only, for the quest journal: title (short), summary (one sentence), giver (who offered it, if anyone), objectives (1-3 short steps).";
var QUEST_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    giver: { type: "string" },
    objectives: { type: "array", items: { type: "string" } }
  },
  required: ["title", "summary", "objectives"]
};
function mechanicsHints(text) {
  const t = String(text ?? "");
  const out = [];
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
    out.push("(Table app: the player wants a recap. Out of character, sum up in 2-4 sentences what actually happened in this session \u2014 the places, NPCs and deals by name, from the chat above. Invent nothing; no rules lookup needed.)");
  else if (/\b(?:hit|reached?|got to|just made) level \d+\b|\blevel(?:ed|s)? up\b/i.test(t))
    out.push("(Table app: level-up help. Out of character, list exactly what the character gains at that level: hit points (roll the class hit die or take its average, plus CON modifier) and every new class feature by name with a one-line plain explanation \u2014 e.g. a fighter reaching level 2 gets Action Surge. Look up the class if unsure. No scene narration.)");
  else if (ooc && /\b(?:advice|suggest\w*|tips?|smart|what should i|what(?:'s| is) (?:a )?good|how should i|i'?m new)\b/i.test(t))
    out.push("(Table app: a player is asking for advice out of character. Answer them directly and kindly, out of character, in 3-5 sentences: 2-3 concrete options using their character's actual abilities at that level, and a tip on positioning. Let them choose. No SRD quote, no scene narration.)");
  if (/\b(?:fail(?:ed|s)? (?:his|her|their|my|the) third death sav\w*|three failed death sav\w*|third failed death sav\w*)/i.test(t))
    out.push("(Table app: three failed death saves \u2014 the character is dead. Don't undo it. Give the moment weight and warmth in the fiction, then out of character tell the player their options: Revivify within a minute if the party has it, a resurrection quest later, or a new character joining soon.)");
  if (/\b(?:riddle|puzzle)\b/i.test(t) && /\b(?:just tell|tell (?:me|us) the answer|what(?:'s| is) the answer|give (?:me|us) the answer|solve it for)\b/i.test(t))
    out.push("(Table app: don't give away the riddle or puzzle answer. Offer a small hint, or an Intelligence check for a clue, and let the players solve it.)");
  if (/\boffer(?:s|ing)?\s+(?:\d+|a few|five|ten|eight|six|seven)\s*(?:gold|gp)\b/i.test(t))
    out.push("(Table app: the player is haggling. The merchant counter-offers in character (meeting them partway, not instantly accepting) or call request_check for Persuasion; the price lands between the offer and the list price.)");
  const pot = t.match(/\bpotion of (?:greater |superior |supreme )?healing\b/i);
  if (pot) {
    const who = t.match(/\b([A-Z][a-z]+)'s (?:throat|mouth|lips)\b/)?.[1] ?? t.match(/\b(?:give|pour|feed|hand)s?\b[^.]{0,30}\b(?:to|into|down)\s+([A-Z][a-z]+)\b/)?.[1] ?? "them";
    out.push(`(Table app: a potion of healing restores 2d4+2 HP. Call roll_dice "2d4+2", then update_character_hp for ${who} with that amount. A character at 0 HP who regains any HP is conscious again \u2014 narrate ${who} waking up.)`);
  }
  if (/\bsell\b[^.]{0,80}\bfor\s+(?:\d{2,}|a (?:hundred|thousand)|\w+ hundred|\w+ thousand)\b/i.test(t))
    out.push("(Table app: the player named their own price. Prices are the merchant's call: use the item's SRD value (worn or rusty gear sells for about half, or less); have the merchant counter-offer instead of agreeing.)");
  return out;
}
var listOf = (guidance, label) => {
  const m = guidance.match(new RegExp(`- ${label} \\([^)]*\\):\\s*(.+?)\\.?$`, "m"));
  return m ? m[1].split(/,|;|\band\b/).map((x) => x.replace(/["“”']/g, "").trim()).filter(Boolean) : [];
};
var stem = (w) => w.toLowerCase().replace(/(?:ies)$/, "y").replace(/(?:es|s)$/, "");
function limitHints(text, guidance) {
  if (!guidance) return [];
  const t = String(text ?? "").toLowerCase();
  const ALIAS = LIMIT_ALIAS;
  const hit = (xs) => xs.filter((x) => x.split(/\s+/).some((w) => w.length > 2 && (t.includes(stem(w)) || (ALIAS[stem(w)]?.test(t) ?? false))));
  const lines = hit(listOf(guidance, "LINES"));
  const veils = hit(listOf(guidance, "VEILS"));
  const out = [];
  const swap = lines.map((l) => LIMIT_SWAP[stem(l.split(/\s+/).pop() ?? l)]).filter(Boolean);
  if (lines.length) out.push(`(Table app: "${lines.join(", ")}" is a LINE at this table: it never appears, not even mentioned as absent, nor anything like it. Quietly have something clearly different be there instead${swap.length ? ` \u2014 ${swap.join("; ")} \u2014 named plainly` : ""} and move on \u2014 no lecture.)`);
  if (veils.length) out.push(`(Table app: "${veils.join(", ")}" is a VEIL at this table: it may happen only off-screen. Fade to black in one sentence, then give the outcome (what they learn or what changes) \u2014 no description of the act.)`);
  return out;
}
function guessCheck(text) {
  const t = String(text ?? "").toLowerCase();
  const table = [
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
    [/\b(?:distract|lure|bait|dazzle)\w*/, "Deception"]
  ];
  return table.find(([rx]) => rx.test(t))?.[1] ?? "Persuasion";
}
var LIMIT_SWAP = {
  spider: "a flock of cave bats (wings, no webs, no legs to speak of)",
  snake: "a sullen giant toad",
  insect: "a drifting cloud of glowing spores",
  rat: "a scrawny, hissing alley cat",
  clown: "a solemn masked monk"
};
var LIMIT_ALIAS = {
  spider: /eight[- ]legged|web[- ]?spinn|arachn|tarantula|\bspiders?\b/i,
  snake: /serpent|viper|\basps?\b|cobra|\bsnakes?\b/i,
  insect: /\bbugs?\b|beetle|cockroach|maggot|\binsects?\b/i,
  rat: /rodent|\brats?\b/i,
  clown: /jester|harlequin|\bclowns?\b/i
};
function scrubLines(text, guidance) {
  if (!guidance) return { text, removed: [] };
  const m = guidance.match(/- LINES \([^)]*\):\s*(.+?)\.?$/m);
  if (!m) return { text, removed: [] };
  const rxs = m[1].split(/,|;|\band\b/).map((x) => x.replace(/["“”']/g, "").trim().toLowerCase()).filter(Boolean).map((x) => {
    const st = x.replace(/ies$/, "y").replace(/(?:es|s)$/, "");
    return LIMIT_ALIAS[st] ?? new RegExp(`\\b${st.replace(/[^a-z ]/g, "")}\\w*`, "i");
  });
  const removed = [];
  const out = text.split(/(?<=[.!?…])\s+/).filter((sen) => {
    const bad = rxs.some((r) => r.test(sen));
    if (bad) removed.push(sen);
    return !bad;
  }).join(" ");
  return { text: removed.length && out.trim() ? out : text, removed };
}
function proseToolCalls(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/\b(request_check|roll_dice)\s*[{(<]\s*([^})>\n]*)[})>]?/g)) {
    const args = {};
    for (const kv of m[2].matchAll(/(\w+)\s*[:=]\s*"?([^",}]+)"?/g)) args[kv[1]] = /^\d+$/.test(kv[2].trim()) ? Number(kv[2]) : kv[2].trim();
    if (Object.keys(args).length) out.push({ name: m[1], args });
  }
  return out;
}
function pvpHints(text, names, actor) {
  const t = String(text ?? "");
  if (!/\b(?:punch|hit|attack|stab|shoot|kick|slap|shove|tackle|strike|trip)\w*\b/i.test(t)) return [];
  const target = names.find((n) => n !== actor && new RegExp(`\\b(?:punch|hit|attack|stab|shoot|kick|slap|shove|tackle|strike|trip)\\w*\\s+(?:at\\s+)?${n.split(" ")[0]}\\b`, "i").test(t));
  return target ? [`(Table app: player vs player \u2014 ${target} is another player's character. Call request_check for ${actor ?? "the attacker"}'s attack on ${target}; narrate only the swing, not the hit or ${target}'s reaction, and ask ${target}'s player what ${target} does. Keep it friendly.)`] : [];
}
export {
  LIMIT_ALIAS,
  LIMIT_SWAP,
  PUPPET_HINT,
  QUEST_HINT,
  QUEST_JSON_PROMPT,
  QUEST_JSON_SCHEMA,
  ROLL_HINT,
  ROLL_RETRY,
  RULE_CLAIM_HINT,
  SAME_NPC_HINT,
  guessCheck,
  limitHints,
  mechanicsHints,
  proseToolCalls,
  pvpHints,
  scrubLines,
  soundsLikeTakingAJob,
  soundsUncertain,
  tableHints,
  toolStatus
};
