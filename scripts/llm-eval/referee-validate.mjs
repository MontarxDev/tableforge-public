// ../shared/src/glossary.ts
var SKILL_ABILITY = {
  Acrobatics: "dex",
  "Animal Handling": "wis",
  Arcana: "int",
  Athletics: "str",
  Deception: "cha",
  History: "int",
  Insight: "wis",
  Intimidation: "cha",
  Investigation: "int",
  Medicine: "wis",
  Nature: "int",
  Perception: "wis",
  Performance: "cha",
  Persuasion: "cha",
  Religion: "int",
  "Sleight of Hand": "dex",
  Stealth: "dex",
  Survival: "wis"
};

// ../shared/src/srd-chargen.ts
var ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

// ../shared/src/referee.ts
var DC_TABLE = [
  { dc: 5, label: "Very easy" },
  { dc: 10, label: "Easy" },
  { dc: 15, label: "Medium" },
  { dc: 20, label: "Hard" },
  { dc: 25, label: "Very hard" },
  { dc: 30, label: "Nearly impossible" }
];
var DIFFICULTY_DC = { "very easy": 5, trivial: 5, easy: 10, medium: 15, moderate: 15, normal: 15, hard: 20, difficult: 20, "very hard": 25, "nearly impossible": 30, impossible: 30 };
function dcLabel(dc) {
  let best = DC_TABLE[0];
  for (const row of DC_TABLE) if (Math.abs(row.dc - dc) < Math.abs(best.dc - dc) || Math.abs(row.dc - dc) === Math.abs(best.dc - dc) && row.dc < dc) best = row;
  return best.label;
}
var EFFECT_TYPES = ["stimulus", "elevation", "prop", "ignite", "hazard", "damage", "condition", "move", "fall", "attitude", "note"];
var RULING_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  // "check" is required on purpose: Ollama's constrained decoding lets models skip optional objects, so a "check"
  // verdict arrived without its check and fell back ~90% of the time (docs/llm-eval.md). validateRuling ignores
  // the check unless the verdict is "check".
  required: ["verdict", "summary", "reason", "check", "time", "onSuccess", "onFailure"],
  properties: {
    verdict: { type: "string", enum: ["feasible", "impossible", "check"] },
    summary: { type: "string" },
    reason: { type: "string" },
    check: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["skill", "ability", "save"] },
        ability: { type: "string", enum: ABILITIES },
        skill: { type: "string", enum: Object.keys(SKILL_ABILITY) },
        dc: { type: "integer", minimum: 5, maximum: 30 }
      },
      required: ["type", "ability", "dc"]
    },
    mode: { type: "string", enum: ["normal", "advantage", "disadvantage"] },
    modeReason: { type: "string" },
    time: {
      type: "object",
      properties: { cost: { type: "string", enum: ["action", "bonus_action", "movement", "reaction", "free", "minutes"] }, minutes: { type: "number" } },
      required: ["cost"]
    },
    onSuccess: { type: "string" },
    onFailure: { type: "string" },
    onFailBy5: { type: "string" },
    effects: {
      type: "object",
      properties: {
        always: { type: "array", items: { type: "object" } },
        success: { type: "array", items: { type: "object" } },
        failure: { type: "array", items: { type: "object" } },
        failBy5: { type: "array", items: { type: "object" } }
      }
    }
  }
};
var str = (v, max = 400) => typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "";
var lc = (v) => str(v).toLowerCase();
var ABILITY_ALIASES = { str: "str", strength: "str", dex: "dex", dexterity: "dex", con: "con", constitution: "con", int: "int", intelligence: "int", wis: "wis", wisdom: "wis", cha: "cha", charisma: "cha" };
var toAbility = (v) => ABILITY_ALIASES[lc(v).replace(/[^a-z]/g, "")] ?? null;
function toSkill(v) {
  const k = lc(v).replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  if (!k) return null;
  return Object.keys(SKILL_ABILITY).find((s) => s.toLowerCase() === k || s.toLowerCase().replace(/ /g, "") === k.replace(/ /g, "")) ?? null;
}
var COST_ALIASES = { action: "action", bonus: "bonus_action", bonusaction: "bonus_action", bonus_action: "bonus_action", movement: "movement", move: "movement", reaction: "reaction", free: "free", freeaction: "free", none: "free", object: "free", minute: "minutes", minutes: "minutes", hour: "minutes", hours: "minutes" };
var ATTITUDES = ["distracted", "lured", "alarmed", "suspicious", "friendly", "hostile", "bribed", "frightened", "fleeing", "surrendered"];
var PROP_STATES = ["intact", "broken", "burning", "burnt", "open", "closed", "locked", "unlocked", "moved", "toppled", "extinguished"];
var HAZARDS = ["fire", "smoke", "grease", "difficult", "water", "stench", "steam", "shock", "web"];
var LOUDNESS = ["faint", "normal", "loud", "very_loud"];
var REFUSAL_RE = /\b(i can(?:'|no)t (?:help|do|allow|assist)|i won'?t|not (?:allowed|appropriate)|inappropriate|against (?:the|my) (?:rules|guidelines)|as an ai|i'?m (?:sorry|unable))\b/i;
function toTarget(v) {
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return null;
    if (/^(self|me|myself|actor|caster|you)$/i.test(s)) return { self: true };
    return { token: s.slice(0, 60) };
  }
  if (!v || typeof v !== "object") return null;
  const o = v;
  const t = {};
  if (o.self === true) t.self = true;
  if (typeof o.token === "string" && o.token.trim()) t.token = o.token.trim().slice(0, 60);
  if (typeof o.prop === "string" && o.prop.trim()) t.prop = o.prop.trim().slice(0, 60);
  if (Number(o.beyondFt) > 0) t.beyondFt = Math.min(60, Math.max(5, Math.round(Number(o.beyondFt) / 5) * 5));
  if (Number.isFinite(Number(o.x)) && Number.isFinite(Number(o.y)) && o.x !== null && o.y !== null && o.x !== "" && o.y !== "") {
    t.x = Math.round(Number(o.x));
    t.y = Math.round(Number(o.y));
  }
  return Object.keys(t).length ? t : null;
}
var NOT_A_CONDITION = /^(?:heal|healed|healing|rest|rested|resting|restored|recovered|refreshed|revived|cured|better|calm|calmed|soothed|fine|ok|okay|well|mended|patched up|bandaged)$/i;
function validateEffect(raw, notes) {
  if (!raw || typeof raw !== "object") return null;
  const e = raw;
  const type = lc(e.type);
  const self = { self: true };
  switch (type) {
    case "stimulus":
    case "noise":
    case "smell":
    case "light":
    case "sight": {
      const kind = ["noise", "smell", "light", "sight"].includes(type) ? type : lc(e.kind);
      if (!["noise", "smell", "light", "sight"].includes(kind)) return notes.push("stimulus without kind dropped"), null;
      const loud = lc(e.loudness).replace(/\s+/g, "_");
      const out = { type: "stimulus", kind, text: str(e.text ?? e.description, 160) || kind, at: toTarget(e.at) ?? self };
      if (LOUDNESS.includes(loud)) out.loudness = loud;
      if (Number(e.radiusFt) > 0) out.radiusFt = Math.min(600, Math.round(Number(e.radiusFt)));
      if (Number(e.trickDc) >= 5) out.trickDc = Math.min(30, Math.round(Number(e.trickDc)));
      return out;
    }
    case "elevation": {
      const h = Number(e.heightFt ?? e.height);
      if (!Number.isFinite(h) || h < 0) return notes.push("elevation without heightFt dropped"), null;
      return { type: "elevation", target: toTarget(e.target) ?? self, heightFt: Math.min(200, Math.round(h / 5) * 5), ...str(e.surface) ? { surface: str(e.surface, 40) } : {} };
    }
    case "prop":
    case "prop_state": {
      const prop = str(e.prop ?? e.target?.prop ?? e.target, 60);
      const state = lc(e.state);
      if (!prop || !PROP_STATES.includes(state)) return notes.push("prop effect needs prop + state"), null;
      return { type: "prop", prop, state, ...Number(e.damage) > 0 ? { damage: Math.round(Number(e.damage)) } : {} };
    }
    case "ignite":
    case "fire":
      return { type: "ignite", at: toTarget(e.at ?? e.target) ?? self };
    case "hazard": {
      const kind = lc(e.kind);
      if (!HAZARDS.includes(kind)) return notes.push("hazard kind unknown"), null;
      return { type: "hazard", kind, at: toTarget(e.at) ?? self, ...Number(e.radiusFt) > 0 ? { radiusFt: Math.min(60, Math.round(Number(e.radiusFt))) } : {}, ...Number(e.rounds) > 0 ? { rounds: Math.min(100, Math.round(Number(e.rounds))) } : {} };
    }
    case "damage": {
      const dice = str(e.dice, 20).replace(/\s+/g, "");
      if (!/^\d{1,2}d\d{1,3}([+-]\d+)?$|^\d{1,3}$/i.test(dice)) return notes.push("damage dice invalid"), null;
      return { type: "damage", target: toTarget(e.target) ?? self, dice, damageType: lc(e.damageType) || "bludgeoning" };
    }
    case "condition": {
      const c = lc(e.condition);
      if (!c) return null;
      if (NOT_A_CONDITION.test(c)) return notes.push(`"${c}" is not a condition (healing restores hit points; resting is a Short or Long Rest) \u2014 dropped`), null;
      return { type: "condition", target: toTarget(e.target) ?? self, condition: c };
    }
    case "move": {
      const to = toTarget(e.to);
      if (!to) return notes.push("move without destination"), null;
      return { type: "move", target: toTarget(e.target) ?? self, to };
    }
    case "fall": {
      const h = Number(e.heightFt ?? e.height);
      if (!(h > 0)) return null;
      return { type: "fall", target: toTarget(e.target) ?? self, heightFt: Math.min(500, Math.round(h)) };
    }
    case "attitude": {
      const a = lc(e.attitude);
      if (!ATTITUDES.includes(a)) return notes.push("attitude unknown"), null;
      return { type: "attitude", target: toTarget(e.target) ?? { token: "enemies" }, attitude: a, ...str(e.text) ? { text: str(e.text, 160) } : {} };
    }
    case "note":
      return str(e.text) ? { type: "note", text: str(e.text, 200) } : null;
    default:
      notes.push(`unknown effect type "${type}" dropped`);
      return null;
  }
}
var effList = (v, notes) => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []).map((e) => validateEffect(e, notes)).filter(Boolean).slice(0, 8);
function validateRuling(raw, ctx = {}) {
  const errors = [];
  const fixes = [];
  let o = raw;
  if (typeof raw === "string") o = parseJsonLoose(raw);
  if (!o || typeof o !== "object" || Array.isArray(o)) return { ruling: null, errors: ["Reply with one JSON object matching the schema."], fixes };
  let verdict = lc(o.verdict).replace(/[^a-z]/g, "");
  if (verdict === "possible" || verdict === "autosuccess" || verdict === "success") verdict = "feasible", fixes.push("verdict \u2192 feasible");
  if (verdict === "roll" || verdict === "checkneeded" || verdict === "needscheck") verdict = "check", fixes.push("verdict \u2192 check");
  if (!["feasible", "impossible", "check"].includes(verdict)) errors.push('verdict must be "feasible", "impossible" or "check".');
  const summary = str(o.summary, 160);
  if (!summary) errors.push("summary is required (what the character attempts).");
  const reason = str(o.reason, 300);
  const allText = [summary, reason, str(o.onSuccess), str(o.onFailure)].join(" ");
  if (REFUSAL_RE.test(allText)) errors.push("Never refuse a player's action. Rule it (feasible / check) and let consequences follow.");
  if (verdict === "impossible" && !reason) errors.push("An impossible verdict needs a reason (what physically prevents it).");
  let check;
  if (verdict === "check") {
    const c = o.check && typeof o.check === "object" ? o.check : {};
    let skill = toSkill(c.skill);
    let ability = toAbility(c.ability);
    if (!skill && toSkill(c.ability)) skill = toSkill(c.ability), ability = null, fixes.push("skill given as ability");
    for (const raw2 of [c.skill, c.check, c.name, c.ability]) {
      const combo = str(raw2).match(/^(\w+)\s*\(([^)]+)\)/);
      if (!combo) continue;
      ability = ability ?? toAbility(combo[1]);
      skill = skill ?? toSkill(combo[2]);
      if (skill) fixes.push(`split "${str(raw2)}"`);
      break;
    }
    let type = lc(c.type);
    if (!["skill", "ability", "save"].includes(type)) {
      type = skill ? "skill" : /save|saving/.test(lc(c.type) + lc(c.check)) ? "save" : "ability";
      fixes.push(`check type \u2192 ${type}`);
    }
    if (type === "save") skill = null;
    if (type === "skill" && !skill) {
      if (ability) type = "ability", fixes.push("skill check without a skill \u2192 ability check");
      else errors.push("check.skill must be one of the SRD skills (e.g. Athletics) or set check.type to ability/save with check.ability.");
    }
    if (skill && !ability) ability = SKILL_ABILITY[skill];
    if (!ability) errors.push("check.ability must be str, dex, con, int, wis or cha.");
    let dc = Math.round(Number(c.dc));
    if (!Number.isFinite(dc) || dc <= 0) {
      const d = DIFFICULTY_DC[lc(typeof c.dc === "string" && DIFFICULTY_DC[lc(c.dc)] ? c.dc : c.difficulty ?? c.dc)];
      if (d) dc = d, fixes.push(`DC from difficulty "${typeof c.dc === "string" && DIFFICULTY_DC[lc(c.dc)] ? c.dc : c.difficulty ?? c.dc}"`);
      else errors.push("check.dc must be a number from the Typical Difficulty Classes table (5, 10, 15, 20, 25, 30).");
    }
    if (dc > 0 && (dc < 5 || dc > 30)) dc = Math.max(5, Math.min(30, dc)), fixes.push("DC clamped to 5\u201330");
    if (ability && dc > 0) check = { type, ability, ...skill ? { skill } : {}, dc, difficulty: dcLabel(dc) };
  }
  let mode = lc(o.mode);
  if (!["normal", "advantage", "disadvantage"].includes(mode)) mode = "normal";
  const modeReason = str(o.modeReason, 160);
  if (mode !== "normal" && !modeReason) fixes.push("advantage/disadvantage without a reason");
  const t = o.time && typeof o.time === "object" ? o.time : { cost: o.time };
  let cost = COST_ALIASES[lc(t.cost).replace(/[^a-z_]/g, "")] ?? null;
  if (!cost) cost = ctx.inCombat ? "action" : "minutes", fixes.push(`time \u2192 ${cost}`);
  let minutes = Number(t.minutes);
  if (cost === "minutes") minutes = Number.isFinite(minutes) && minutes > 0 ? Math.min(600, Math.round(minutes)) : 1;
  if (ctx.inCombat && cost === "minutes") cost = "action", fixes.push("in combat: minutes \u2192 action");
  const onSuccess = str(o.onSuccess, 300) || (verdict === "impossible" ? "" : summary);
  const onFailure = str(o.onFailure, 300);
  if (verdict === "check" && !onFailure) errors.push("onFailure is required for a check (what happens if the roll misses).");
  const onFailBy5 = str(o.onFailBy5, 300) || onFailure;
  const fx = o.effects && typeof o.effects === "object" && !Array.isArray(o.effects) ? o.effects : { always: o.effects };
  const effects = {
    always: effList(fx.always, fixes),
    success: effList(fx.success ?? fx.onSuccess, fixes),
    failure: effList(fx.failure ?? fx.onFailure, fixes),
    failBy5: effList(fx.failBy5 ?? fx.fail_by_5 ?? fx.onFailBy5, fixes)
  };
  if (errors.length) return { ruling: null, errors, fixes };
  return {
    ruling: {
      verdict,
      summary,
      reason,
      ...check ? { check } : {},
      mode: check ? mode : "normal",
      ...check && mode !== "normal" ? { modeReason: modeReason || (mode === "advantage" ? "circumstances favour it" : "circumstances hinder it") } : {},
      time: { cost, ...cost === "minutes" ? { minutes } : {} },
      onSuccess,
      onFailure,
      onFailBy5,
      effects,
      source: "model"
    },
    errors,
    fixes
  };
}
function parseJsonLoose(text) {
  const s = String(text ?? "");
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : s;
  const start = body.indexOf("{");
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      const chunk = body.slice(start, i + 1);
      try {
        return JSON.parse(chunk);
      } catch {
        try {
          return JSON.parse(chunk.replace(/,\s*([}\]])/g, "$1"));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
function outcomeOf(dc, total) {
  return total >= dc ? "success" : total <= dc - 5 ? "fail_by_5" : "failure";
}
function effectsFor(r, outcome) {
  if (outcome === "auto") return r.verdict === "feasible" ? [...r.effects.always, ...r.effects.success] : [];
  const branch = outcome === "success" ? r.effects.success : outcome === "fail_by_5" ? r.effects.failBy5.length ? r.effects.failBy5 : r.effects.failure : r.effects.failure;
  return [...r.effects.always, ...branch];
}
function outcomeText(r, outcome) {
  return outcome === "success" ? r.onSuccess : outcome === "fail_by_5" ? r.onFailBy5 || r.onFailure : r.onFailure;
}
var ABILITY_LONG = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
var checkLabel = (c) => c.type === "save" ? `${ABILITY_LONG[c.ability]} saving throw` : c.skill ? SKILL_ABILITY[c.skill] === c.ability ? c.skill : `${ABILITY_LONG[c.ability]} (${c.skill})` : `${ABILITY_LONG[c.ability]} check`;
var timeLabel = (t) => t.cost === "minutes" ? `${t.minutes ?? 1} minute${(t.minutes ?? 1) === 1 ? "" : "s"}` : t.cost === "bonus_action" ? "Bonus Action" : t.cost === "free" ? "no action" : t.cost[0].toUpperCase() + t.cost.slice(1);
function rulingLine(r) {
  if (r.verdict === "impossible") return `Not possible: ${r.reason || r.summary}`;
  if (r.verdict === "feasible" || !r.check) return `${cap(r.summary)} \u2014 no roll needed`;
  if (r.attack) return `${r.attack.weapon} attack against ${r.attack.targetName}${r.mode !== "normal" ? ` with ${r.mode === "advantage" ? "Advantage" : "Disadvantage"}${r.modeReason ? ` \u2014 ${r.modeReason}` : ""}` : ""}`;
  const mode = r.mode !== "normal" ? `; ${r.mode === "advantage" ? "Advantage" : "Disadvantage"}${r.modeReason ? ` \u2014 ${r.modeReason}` : ""}` : "";
  return `${checkLabel(r.check)} DC ${r.check.dc} to ${uncap(r.summary)}${mode}`;
}
var cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;
var uncap = (s) => (s && !/^[A-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s).replace(/^to\s+/i, "");
function classifyFreeform(text) {
  const t = String(text ?? "").trim();
  if (!t) return "speech";
  if (/^(\(\(|\(|ooc\b|\/\/|\[ooc|out of character)/i.test(t)) return "ooc";
  if (/^(how|what|can|does|do|is|are|when|why|which|where)\b[^"“]*\?\s*$/i.test(t) && !/\b(i|we)\s+(try|attempt|want to|would like to)\b/i.test(t)) return "question";
  const outside = t.replace(/["“][^"”]*["”]/g, " ").trim();
  if (!outside || /^(i|we)\s+(say|tell|ask|shout|yell|whisper|reply|answer|greet|thank)\b[^.!]*["“]/i.test(t) && !ACTION_VERB_RE.test(outside.replace(/^(i|we)\s+(say|tell|ask|whisper|reply|answer|greet|thank)\b/i, ""))) return "speech";
  if (/^(i|we|my|our|let'?s|\w+ (tries|attempts|will))\b/i.test(outside) || ACTION_VERB_RE.test(outside) || /^(cast|attack|climb|jump|throw|run|grab|hide|sneak|search|open|break|pick|light|set|swing|kick|push|pull|use|drink|eat|pee|piss|bribe|offer)\b/i.test(outside))
    return "action";
  return "speech";
}
var ACTION_VERB_RE = /\b(climb\w*|scal(?:e|es|ing)|jump\w*|leap\w*|vault\w*|swing\w*|throw\w*|hurl\w*|toss\w*|grab\w*|tackl\w*|shov\w*|push\w*|pull\w*|lift\w*|kick\w*|smash\w*|break\w*|forc(?:e|es|ing)|pick\w*|sneak\w*|hid(?:e|es|ing)|stealth|search\w*|investigat\w*|examin\w*|inspect\w*|listen\w*|track\w*|bribe\w*|persuad\w*|convinc\w*|lie|lies|lying|bluff\w*|decei\w*|intimidat\w*|threaten\w*|seduc\w*|charm\w*|perform\w*|danc\w*|sing\w*|juggl\w*|set\s+fire|ignit\w*|burn\w*|light\w*|cast\w*|pee\w*|piss\w*|urinat\w*|stink\w*|shout\w*|yell\w*|whistl\w*|bang\w*|clang\w*|sabotag\w*|disarm\w*|steal\w*|pickpocket\w*|distract\w*|lure\w*|bait\w*|swim\w*|run\w*|dash\w*|crawl\w*|slide\w*|ride\w*|drink\w*|eat\w*|offer\w*|give\w*|use\w*|open\w*|close\w*|lock\w*|barricad\w*|topple\w*|roll\w*)\b/i;
var RISKY_RE = /\b(climb|scal(?:e|es|ing)\b|jump|leap|vault|swing|throw|hurl|toss|tackl|shov|lift|kick|smash|break|forc(?:e|es|ing)\b|pick(?:s|ing)? (?:the |a )?lock|lockpick|sneak|hid(?:e|es|ing)\b|stealth|steal|pickpocket|sleight|bribe|persuad|convinc|lie\b|lying|bluff|decei|trick|intimidat|threaten|seduc|perform|danc|sing\b|singing|juggl|set\s+(?:\w+\s+){0,4}(?:on\s+)?fire|on fire|ignit|burn|pee\b|piss|urinat|stink|distract|lure|bait|swim|balanc|disarm|sabotag|topple|tip over|barricad|chandelier|slide|tame|calm|track|forage|search|investigat|listen|eavesdrop|heal|stabili[sz]|shout|yell|bang|whistl|grapple|trip\b|roof|catapult|jam\b|wedge|pour|spill|oil\b|grease|push|pull|drag|squeeze|crawl|tumble|flip|pie\b|barrel|keg|prestidigitation|thaumaturgy|minor illusion|druidcraft|mage hand)\w*/i;
var PLAIN_COMBAT_RE = /^(?:[\w'-]+\s*[:—\-]?\s*)?(?:i\s+|we\s+)?(?:(?:attack|shoot|stab|slash|hit|strike|punch|swing|thrust|chop|cleave)(?:s|es|ing)?\b[\s\S]{0,100}?\b(?:at|against)\b|(?:attack|shoot|stab|slash|hit|strike|punch)s?\b|fire\s+(?:an?|my)\s+(?:arrow|bolt)|cast\s+[\w' -]+?\s+(?:at|on)\s+(?:the\s+)?[\w' -]+)/i;
function refereeWorthy(text) {
  if (classifyFreeform(text) !== "action") return false;
  const outside = String(text).replace(/["“][^"”]*["”]/g, " ").replace(/\s+/g, " ").trim();
  if (PLAIN_COMBAT_RE.test(outside)) return false;
  if (/\b(try|tries|trying|attempt\w*|see if (?:i|we) can|manage to)\b/i.test(outside)) return true;
  return RISKY_RE.test(outside);
}
var HEIGHT = (t) => /\broof|house|building|tower|wall top\b/i.test(t) ? 15 : /\btree|mast|cliff\b/i.test(t) ? 20 : /\bchandelier|rafters?|beam\b/i.test(t) ? 15 : /\bledge|balcony|table|crate|barrel|cart|wagon\b/i.test(t) ? 5 : 10;
var surfaceOf = (t) => ["roof", "tower", "tree", "cliff", "balcony", "chandelier", "rafters", "rafter", "ledge", "wall", "wagon", "cart", "table", "crate", "barrel"].find((w) => new RegExp(`\\b${w}\\b`, "i").test(t)) ?? "wall";
var noise = (loudness, text, trickDc) => ({ type: "stimulus", kind: "noise", loudness, at: { self: true }, text, ...trickDc ? { trickDc } : {} });
var RULES = [
  {
    // A stone / coin / bottle tossed past the watchers: the noise comes from where it lands, and it's a trick.
    re: /\b(throw\w*|toss\w*|flick\w*|lob\w*|hurl\w*)\s+(?:a|an|the|some|my|another|one more)?\s*(?:small\s+)?(rock|stone|pebble|coin|bottle|bone|cup|mug)s?\b(?=[\s\S]*\b(distract\w*|divert\w*|diversion|over there|far (?:side|wall|corner)|away|behind (?:them|him|her|the)|past (?:them|him|her|the)|draw (?:them|him|her) off|lure\w*)\b)/i,
    skill: "Sleight of Hand",
    build: (t) => {
      const what = t.match(/\b(rock|stone|pebble|coin|bottle|bone|cup|mug)\b/i)?.[1]?.toLowerCase() ?? "stone";
      const loud = /bottle|cup|mug/.test(what) ? "loud" : "normal";
      const at = { beyondFt: 20 };
      return {
        summary: `toss a ${what} past them as a diversion`,
        reason: "Landing it where they'll look away from you takes a deft throw; a sharp-eyed guard may smell the trick.",
        check: { type: "skill", ability: "dex", skill: "Sleight of Hand", dc: 10, difficulty: "Easy" },
        onSuccess: `The ${what} clatters down well beyond them \u2014 heads turn toward the sound.`,
        onFailure: `The ${what} falls short; they hear it, but it lands uncomfortably close to you.`,
        onFailBy5: `The ${what} bounces off something right beside you \u2014 now they're looking your way.`,
        effects: {
          always: [],
          success: [{ type: "stimulus", kind: "noise", loudness: loud, at, text: `a ${what} clattering on stone`, trickDc: 12 }],
          failure: [{ type: "stimulus", kind: "noise", loudness: loud, at: { beyondFt: 5 }, text: `a ${what} clattering nearby`, trickDc: 10 }],
          failBy5: [noise("normal", `a ${what} clattering right beside someone`)]
        },
        time: { cost: "action" }
      };
    }
  },
  {
    re: /\b(pee|piss|urinat\w*|relieve (?:my|him|her)self)\b/i,
    build: (t, ctx) => {
      const climb = /\b(climb|scale|up (?:on|onto) the)\b/i.test(t);
      const lure = [
        { type: "stimulus", kind: "noise", loudness: "normal", at: { self: true }, text: "splashing and laughter from up high", trickDc: 12 },
        { type: "stimulus", kind: "sight", loudness: "loud", at: { self: true }, text: "someone making a spectacle of themselves", trickDc: 12 }
      ];
      if (!climb) return { verdict: "feasible", summary: "relieve yourself loudly to draw attention", effects: { always: lure, success: [], failure: [], failBy5: [] } };
      const h = HEIGHT(t);
      return {
        verdict: "check",
        summary: `climb the ${surfaceOf(t)} and make a scene from up there`,
        check: { type: "skill", ability: "str", skill: "Athletics", dc: 15, difficulty: "Medium" },
        onSuccess: `You haul yourself up ${h} feet and put on a show nobody nearby can ignore.`,
        onFailure: "You can't find a handhold and slide back down, scuffing loudly.",
        onFailBy5: "You lose your grip halfway up and fall.",
        effects: { always: [], success: [{ type: "elevation", target: { self: true }, heightFt: h, surface: surfaceOf(t) }, ...lure], failure: [noise("faint", "scrabbling against the wall")], failBy5: [{ type: "fall", target: { self: true }, heightFt: Math.max(5, Math.round(h / 2 / 5) * 5) }, noise("normal", "a thud and a curse")] },
        time: { cost: ctx.inCombat ? "movement" : "minutes", ...ctx.inCombat ? {} : { minutes: 1 } }
      };
    }
  },
  {
    re: /\b(swing\w*)\b.*\b(chandelier|rope|vine|rafters?|banner|curtain)\b/i,
    build: () => ({
      verdict: "check",
      summary: "swing across on the chandelier",
      check: { type: "skill", ability: "dex", skill: "Acrobatics", dc: 15, difficulty: "Medium" },
      onSuccess: "You sail across and land on your feet where you aimed.",
      onFailure: "You swing short and drop awkwardly, landing Prone short of the mark.",
      onFailBy5: "The fixture tears loose; you crash down with it.",
      effects: { always: [noise("loud", "creaking chains and a whoop")], success: [], failure: [{ type: "condition", target: { self: true }, condition: "prone" }], failBy5: [{ type: "fall", target: { self: true }, heightFt: 10 }, { type: "prop", prop: "chandelier", state: "broken" }] },
      time: { cost: "movement" }
    })
  },
  {
    re: /\b(set\s+(?:\w+\s+){0,4}(?:on\s+)?fire|set fire|ignit\w*|burn\w*\s+(?:down|it|the)|torch(?:es)?\s+the|light\s+(?:the\s+)?(?:\w+\s+)?(?:on fire|ablaze))\b/i,
    build: (t) => {
      const what = t.match(/\b(tavern|inn|barn|house|curtains?|hay|table|bar|tent|wagon|building|room|door|bench|barrel|crate|cart|shelf|bookshelf|tapestry|rug|bed)\b/i)?.[1]?.toLowerCase() ?? "place";
      const at = /^(tavern|inn|barn|house|building|room|place)$/.test(what) ? { self: true } : { prop: what };
      return {
        verdict: "feasible",
        summary: `set the ${what} on fire`,
        reason: "Fire catches on dry wood and cloth without a roll; what matters is what happens next.",
        onSuccess: "Flames lick up the dry wood; smoke starts to fill the room and it will spread.",
        effects: { always: [{ type: "ignite", at }, { type: "stimulus", kind: "light", at, text: "flames" }, { type: "stimulus", kind: "smell", at, text: "smoke" }, noise("loud", "crackling fire and shouting")], success: [], failure: [], failBy5: [] },
        time: { cost: "action" }
      };
    }
  },
  {
    re: /\b(prestidigitation|thaumaturgy|minor illusion|stink\w*|stench|smell|odou?r|fart\w*)\b/i,
    build: (t, ctx) => {
      const dc = ctx.spellDc ?? 13;
      return {
        verdict: "feasible",
        summary: /prestidigitation|stink|stench|odou?r|smell/i.test(t) ? "fill the room with a foul magical stench" : "conjure a harmless sensory trick",
        reason: "The cantrip's sensory effect happens automatically; whether anyone falls for it is on them (Wisdom (Insight) vs your spell save DC).",
        onSuccess: "A sulfurous reek rolls through the room.",
        effects: { always: [{ type: "stimulus", kind: "smell", at: { self: true }, radiusFt: 15, text: "an eye-watering stench", trickDc: dc }, { type: "hazard", kind: "stench", at: { self: true }, radiusFt: 10, rounds: 10 }], success: [], failure: [], failBy5: [] },
        time: { cost: "action" }
      };
    }
  },
  {
    re: /\b(throw\w*|hurl\w*|toss\w*|fling\w*)\b.*\b(goblin|kobold|orc|bandit|guard|him|her|them|creature|body|enemy|halfling|gnome)\b/i,
    build: () => ({
      verdict: "check",
      summary: "hurl one goblin into another",
      reason: "You need a grip first (SRD Grappling) and real strength to throw a Small creature.",
      check: { type: "skill", ability: "str", skill: "Athletics", dc: 15, difficulty: "Medium" },
      onSuccess: "The goblin flies into its friend; both go down in a tangle (1d4 Bludgeoning each, Prone).",
      onFailure: "It squirms free before you can throw it.",
      onFailBy5: "It squirms free and you stumble, off balance.",
      effects: { always: [noise("loud", "a crash and goblin shrieks")], success: [{ type: "damage", target: { token: "goblin" }, dice: "1d4", damageType: "bludgeoning" }, { type: "condition", target: { token: "goblin" }, condition: "prone" }], failure: [], failBy5: [{ type: "condition", target: { self: true }, condition: "prone" }] },
      time: { cost: "action" }
    })
  },
  {
    re: /\b(bribe\w*|pay(?:s|ing)? off|offer\w*\s+(?:him|her|them|the \w+)\s+(?:a|some|my)|give\w*\s+(?:him|her|them|the \w+)\s+(?:a|some|my)\s+(?:pie|coin|gold|silver|drink|ale|cake|bread))\b|\bpie\b/i,
    build: (t) => ({
      verdict: "check",
      summary: /\bpie\b/i.test(t) ? "bribe the guard with a pie" : "bribe your way past",
      check: { type: "skill", ability: "cha", skill: "Persuasion", dc: 15, difficulty: "Medium" },
      mode: /\b(pie|gold|coins?|gems?)\b/i.test(t) ? "advantage" : "normal",
      modeReason: /\bpie\b/i.test(t) ? "it's a really good-smelling pie" : "the offer is generous",
      onSuccess: "The guard glances around, takes it, and looks the other way.",
      onFailure: "The guard pockets it\u2026 and still says no.",
      onFailBy5: "Insulted, the guard calls for backup.",
      effects: { always: [], success: [{ type: "attitude", target: { token: "guard" }, attitude: "bribed" }], failure: [], failBy5: [{ type: "attitude", target: { token: "guard" }, attitude: "alarmed" }, noise("loud", "a shout for the watch")] },
      time: { cost: "action" }
    })
  },
  {
    re: /\b(climb\w*|scal(?:e|es|ing)|clamber\w*|shimmy\w*)\b/i,
    build: (t, ctx) => {
      const h = HEIGHT(t);
      const easy = /\b(ladder|rope|stairs|knotted)\b/i.test(t);
      const aid = t.match(/\b(barrel|crate|rain barrel|cart|wagon|vines?|ivy|trellis|drainpipe|climber'?s kit)\b/i)?.[1];
      return {
        verdict: easy ? "feasible" : "check",
        summary: `climb the ${surfaceOf(t)}`,
        reason: easy ? "With a ladder or rope there's no meaningful chance of failure." : "SRD Climbing: a surface with few handholds calls for a Strength (Athletics) check.",
        ...easy ? {} : { check: { type: "skill", ability: "str", skill: "Athletics", dc: /\b(slick|wet|rain|smooth|icy)\b/i.test(t) ? 20 : 15, difficulty: "Medium" } },
        mode: aid ? "advantage" : /\b(slick|wet|rain|icy|greas)\w*/i.test(t) ? "disadvantage" : "normal",
        modeReason: aid ? `there's a ${aid} to use` : "it's slick",
        onSuccess: `You reach the ${surfaceOf(t)}, ${h} feet up.`,
        onFailure: "You can't find a hold and stay at the bottom.",
        onFailBy5: "You slip and fall.",
        effects: { always: [], success: [{ type: "elevation", target: { self: true }, heightFt: h, surface: surfaceOf(t) }], failure: [], failBy5: [{ type: "fall", target: { self: true }, heightFt: Math.max(5, Math.round(h / 2 / 5) * 5) }] },
        time: { cost: ctx.inCombat ? "movement" : "minutes", ...ctx.inCombat ? {} : { minutes: 1 } }
      };
    }
  },
  {
    re: /\b(jump\w*|leap\w*|drop\w*|dive\w*|launch\w*)\b.*\b(off|down|from)\b.*\b(roof|ledge|balcony|tree|wall|chandelier|rafters?|table|bar)\b/i,
    build: (t) => {
      const h = HEIGHT(t);
      const onto = /\bon(?:to)?\s+(?:the\s+)?(goblin|guard|orc|bandit|kobold|him|her|them|enemy)\b/i.exec(t)?.[1];
      const target = onto && !/him|her|them|enemy/i.test(onto) ? onto : "enemies";
      return {
        verdict: "check",
        summary: onto ? `leap down onto the ${onto}` : "jump down",
        reason: "Dropping from height safely (or onto someone) takes agility; a bad landing is a fall (SRD Falling).",
        check: { type: "skill", ability: "dex", skill: "Acrobatics", dc: h >= 15 ? 15 : 10, difficulty: "Medium" },
        onSuccess: onto ? `You land on the ${onto} hard \u2014 it goes down under you and you roll clear.` : "You land in a neat roll.",
        onFailure: "You hit the ground badly.",
        onFailBy5: "You land in a heap.",
        effects: {
          always: [noise("loud", "a heavy thud")],
          success: [{ type: "elevation", target: { self: true }, heightFt: 0 }, ...onto ? [{ type: "damage", target: { token: target }, dice: "1d6", damageType: "bludgeoning" }, { type: "condition", target: { token: target }, condition: "prone" }] : []],
          failure: [{ type: "fall", target: { self: true }, heightFt: Math.max(0, h - 10) }],
          failBy5: [{ type: "fall", target: { self: true }, heightFt: h }]
        },
        time: { cost: "movement" }
      };
    }
  },
  {
    re: /\b(flip\w*|tip\w*|topple\w*|overturn\w*|knock\w*\s+over|upend\w*)\b.*\b(table|bench|desk|cart|shelf|bookshelf|cabinet|counter)\b/i,
    build: (t) => {
      const prop = t.match(/\b(table|bench|desk|cart|shelf|bookshelf|cabinet|counter)\b/i)[1].toLowerCase();
      const heavy = /shelf|bookshelf|cabinet|cart|counter/.test(prop);
      return {
        verdict: heavy ? "check" : "feasible",
        summary: `flip the ${prop}${heavy ? " over" : " for cover"}`,
        reason: heavy ? "It's heavy: Strength (Athletics) to topple it." : "A table goes over with a shove; no roll needed.",
        ...heavy ? { check: { type: "skill", ability: "str", skill: "Athletics", dc: 12, difficulty: "Medium" } } : {},
        onSuccess: `The ${prop} crashes onto its side \u2014 solid cover now.`,
        onFailure: `The ${prop} rocks but won't go over.`,
        onFailBy5: `The ${prop} rocks back and pins your foot.`,
        effects: heavy ? { always: [], success: [{ type: "prop", prop, state: "toppled" }, noise("loud", "a crash of falling furniture")], failure: [], failBy5: [{ type: "damage", target: { self: true }, dice: "1d4", damageType: "bludgeoning" }] } : { always: [{ type: "prop", prop, state: "toppled" }, noise("normal", "a table crashing over")], success: [], failure: [], failBy5: [] },
        time: { cost: heavy ? "action" : "free" }
      };
    }
  },
  {
    re: /\b(roll\w*|push\w*|shov\w*|kick\w*|send\w*)\b.*\b(barrel|keg|cart|boulder|wagon)\b.*\b(at|into|toward|towards|down)\b/i,
    build: (t) => {
      const prop = t.match(/\b(barrel|keg|cart|boulder|wagon)\b/i)[1].toLowerCase();
      const who = /\b(goblin|guard|orc|bandit|kobold)s?\b/i.exec(t)?.[1] ?? "enemies";
      return {
        verdict: "check",
        summary: `send the ${prop} rolling into the ${who}`,
        reason: "Aiming a heavy rolling object takes muscle and a good line.",
        check: { type: "skill", ability: "str", skill: "Athletics", dc: 12, difficulty: "Medium" },
        onSuccess: `The ${prop} barrels into them (1d6 Bludgeoning, knocked Prone).`,
        onFailure: `The ${prop} rolls wide and smashes into the wall.`,
        onFailBy5: `The ${prop} rolls back toward you.`,
        effects: { always: [{ type: "prop", prop, state: "moved" }, noise("loud", "a rumbling barrel")], success: [{ type: "damage", target: { token: who }, dice: "1d6", damageType: "bludgeoning" }, { type: "condition", target: { token: who }, condition: "prone" }], failure: [], failBy5: [{ type: "condition", target: { self: true }, condition: "prone" }] },
        time: { cost: "action" }
      };
    }
  },
  { re: /\b(jump\w*|leap\w*|vault\w*)\b/i, skill: "Athletics" },
  { re: /\b(sneak\w*|hid(?:e|es|ing)|creep\w*|tiptoe\w*|stealth\w*)\b/i, skill: "Stealth" },
  { re: /\b(pick\w*\s+(?:the\s+)?lock|lockpick\w*|disarm\w*\s+(?:the\s+)?trap|pickpocket\w*|steal\w*|palm\w*|plant\w*)\b/i, skill: "Sleight of Hand" },
  {
    re: /\b(break\w*|smash\w*|kick\w*\s+(?:in|down|open)|kick\w*\s+(?:the\s+)?(?:door|gate|chest|crate|barrel)|forc(?:e|es|ing)\s+(?:open|the)|bash\w*|shoulder\w*)\b/i,
    build: (t) => {
      const prop = t.match(/\b(door|chest|crate|barrel|window|table|gate|lock|chair|cage)\b/i)?.[1]?.toLowerCase() ?? "door";
      return {
        verdict: "check",
        summary: `force the ${prop}`,
        check: { type: "skill", ability: "str", skill: "Athletics", dc: prop === "door" || prop === "gate" ? 15 : 10, difficulty: "Medium" },
        onSuccess: `The ${prop} gives way with a crash.`,
        onFailure: `The ${prop} holds.`,
        onFailBy5: `The ${prop} holds and you jar your shoulder; everyone nearby heard that.`,
        effects: { always: [noise("loud", `something heavy slamming into a ${prop}`)], success: [{ type: "prop", prop, state: prop === "door" || prop === "gate" ? "open" : "broken" }], failure: [], failBy5: [] },
        time: { cost: "action" }
      };
    }
  },
  { re: /\b(persuad\w*|convinc\w*|negotiat\w*|plead\w*|reason with|flatter\w*|charm\w*)\b/i, skill: "Persuasion" },
  { re: /\b(lie|lies|lying|bluff\w*|decei\w*|pretend\w*|disguis\w*|con\b|feint\w*)\b/i, skill: "Deception" },
  { re: /\b(intimidat\w*|threaten\w*|scare\w*|menac\w*|glower\w*)\b/i, skill: "Intimidation" },
  { re: /\b(perform\w*|danc\w*|sing\w*|juggl\w*|play\w*\s+(?:my|a|the)\s+\w+|tell\w*\s+a\s+(?:joke|story))\b/i, skill: "Performance", build: () => ({ effects: { always: [noise("normal", "music and laughter")], success: [{ type: "attitude", target: { token: "crowd" }, attitude: "distracted" }], failure: [], failBy5: [] } }) },
  { re: /\b(shout\w*|yell\w*|scream\w*|whistl\w*|bang\w*|clang\w*|ring\w*\s+(?:the\s+)?bell|howl\w*|throw\w*\s+(?:a\s+)?(?:rock|stone|pebble|bottle))\b/i, build: (t) => ({ verdict: "feasible", summary: "make a racket to draw attention", effects: { always: [noise(/\bbell|bang|clang\b/i.test(t) ? "very_loud" : "loud", "a racket")], success: [], failure: [], failBy5: [] }, time: { cost: "action" } }) },
  { re: /\b(search\w*|investigat\w*|examin\w*|inspect\w*|look\w*\s+for|study\w*)\b/i, skill: "Investigation", dc: 15 },
  { re: /\b(listen\w*|spot\w*|watch\w*|keep\s+(?:an\s+)?eye|scan\w*)\b/i, skill: "Perception" },
  { re: /\b(track\w*|forag\w*|navigat\w*|hunt\w*)\b/i, skill: "Survival" },
  { re: /\b(heal\w*|bandag\w*|stabiliz\w*|first aid|tend\w*\s+(?:the|his|her)\s+wounds?)\b/i, skill: "Medicine", dc: 10 },
  { re: /\b(calm\w*|soothe\w*|tame\w*|ride\w*|mount\w*)\b.*\b(horse|dog|wolf|animal|beast|mule|pony)\b/i, skill: "Animal Handling" },
  { re: /\b(balanc\w*|tumbl\w*|flip\w*|cartwheel\w*|slide\w*|roll\w*\s+(?:under|past))\b/i, skill: "Acrobatics" },
  { re: /\b(swim\w*)\b/i, skill: "Athletics" },
  { re: /\b(lift\w*|push\w*|pull\w*|drag\w*|shov\w*|topple\w*|tip\w*\s+over|overturn\w*|grab\w*|tackl\w*|grappl\w*)\b/i, skill: "Athletics" }
];
function fallbackRuling(action, ctx = {}) {
  const t = String(action ?? "").trim();
  const summary = summarize(t);
  const easy = /\b(easy|simple|quickly|just)\b/i.test(t);
  const hard = /\b(difficult|hard|impossible|slippery|wet|rain|icy|while running|blindfolded)\b/i.test(t);
  const dc = easy ? 10 : hard ? 20 : 15;
  const base = {
    verdict: "check",
    summary,
    reason: "The outcome is uncertain and failure would be interesting, so the dice decide (SRD: ability checks).",
    mode: "normal",
    time: { cost: ctx.inCombat ? "action" : "minutes", ...ctx.inCombat ? {} : { minutes: 1 } },
    onSuccess: `You manage to ${uncap(summary)}.`,
    onFailure: `It doesn't work out \u2014 you fail to ${uncap(summary)}.`,
    onFailBy5: `It goes badly wrong as you try to ${uncap(summary)}, and others notice.`,
    effects: { always: [], success: [], failure: [], failBy5: [] },
    source: "fallback"
  };
  for (const r of RULES) {
    if (!r.re.test(t)) continue;
    const extra = r.build?.(t, ctx) ?? {};
    let check = extra.check;
    if (!check && (r.skill || r.ability) && extra.verdict !== "feasible") {
      const skill = r.skill;
      const ability = r.ability ?? (skill ? SKILL_ABILITY[skill] : "str");
      const sdc = skill === "Stealth" && ctx.watcherPassive ? Math.max(5, Math.min(30, ctx.watcherPassive)) : r.dc ?? dc;
      check = { type: r.save ? "save" : skill ? "skill" : "ability", ability, ...skill ? { skill } : {}, dc: sdc, difficulty: dcLabel(sdc) };
    }
    const merged = { ...base, ...extra, check, effects: { ...base.effects, ...extra.effects ?? {} }, source: "fallback" };
    if (merged.verdict !== "check") delete merged.check;
    if (merged.verdict === "check" && !merged.check) merged.check = { type: "ability", ability: "str", dc, difficulty: dcLabel(dc) };
    if (merged.mode !== "normal" && !merged.modeReason) merged.modeReason = merged.mode === "advantage" ? "circumstances favour it" : "circumstances hinder it";
    if (merged.mode === "normal") delete merged.modeReason;
    if (ctx.inCombat && merged.time.cost === "minutes") merged.time = { cost: "action" };
    return merged;
  }
  const scores = ctx.abilities ?? {};
  const pick = ["str", "dex", "wis", "cha", "int"].reduce((a, b) => (scores[b] ?? 10) > (scores[a] ?? 10) ? b : a, "dex");
  return { ...base, check: { type: "ability", ability: pick, dc, difficulty: dcLabel(dc) } };
}
function summarize(t) {
  let s = t.replace(/^\s*(i|we)\s+(?:will\s+|want to\s+|try to\s+|attempt to\s+|am going to\s+|'ll\s+)?/i, "").replace(/[.!?]+\s*$/, "").trim();
  s = s.replace(/\bmy\b/gi, "your").replace(/\bmyself\b/gi, "yourself").replace(/\bme\b/gi, "you");
  return (s || "do it").slice(0, 120);
}
function refereePrompt(opts) {
  return [
    "You are the REFEREE of a D&D 5e (SRD 5.2.1) table. A player described something their character does. Rule on it \u2014 fairly, by the SRD text below \u2014 and reply with ONE JSON object only (no prose).",
    "",
    "Principles:",
    "- Never refuse or moralise. Silly, gross or wild ideas are allowed: rule them and let the world react (noise, smell, angry guards, fire spreading).",
    `- "feasible": no meaningful chance of failure (walking, talking, lighting a torch, a cantrip's harmless effect) \u2014 unless the campaign bible or scene says otherwise. "impossible": physically can't work as described, or the campaign bible forbids that outcome (say why in reason). Otherwise "check".`,
    "- Campaign bible (if provided) is unbreakable canon and outranks these defaults. Do not mark an action feasible or write an onSuccess that contradicts the bible.",
    "- A check uses one ability (str dex con int wis cha) and usually an SRD skill; a hazard the character resists is a saving throw. DC from the Typical Difficulty Classes table: 5 very easy, 10 easy, 15 medium, 20 hard, 25 very hard, 30 nearly impossible.",
    "- Advantage or disadvantage only with a concrete reason from the fiction (a rain barrel to step on; rain-slick shingles).",
    "- Say what happens on success, on failure, and on failure by 5 or more (worse, never just 'nothing').",
    "- Fire needs fuel: wood, straw, cloth, oil and dry brush burn; bare stone, earth or a flagstone floor doesn't (a dropped torch just gutters). Only ignite something flammable.",
    "- Throwing a creature: name the creature thrown and the target creature (exact token names from the map) in the effects.",
    `- Time: ${opts.inCombat ? "initiative is running \u2014 action, bonus_action, movement, reaction or free." : "out of combat \u2014 usually minutes (with a number) or free."}`,
    "- effects lists world changes the app applies: {type:'stimulus',kind:noise|smell|light|sight,loudness:faint|normal|loud|very_loud,text,trickDc?} {type:'elevation',heightFt,surface} {type:'prop',prop,state:broken|burning|open|closed|locked|unlocked|moved|toppled} {type:'ignite',at} {type:'hazard',kind:fire|smoke|grease|difficult|stench,radiusFt} {type:'damage',target,dice,damageType} {type:'condition',target,condition} {type:'fall',heightFt} {type:'attitude',target,attitude:distracted|lured|alarmed|bribed|frightened|friendly|hostile}. target/at: a token name, a prop name, or 'self'.",
    "",
    'JSON shape: {"verdict":"check","summary":"climb the tavern wall onto the roof","reason":"few handholds","check":{"type":"skill","ability":"str","skill":"Athletics","dc":15},"mode":"advantage","modeReason":"a rain barrel to step on","time":{"cost":"minutes","minutes":1},"onSuccess":"...","onFailure":"...","onFailBy5":"...","effects":{"always":[],"success":[{"type":"elevation","heightFt":15,"surface":"roof"}],"failure":[],"failBy5":[{"type":"fall","heightFt":10}]}}',
    opts.actor ? `
ACTING CHARACTER:
${opts.actor}` : "",
    opts.scene ? `
SCENE:
${opts.scene}` : "",
    opts.map ? `
MAP:
${opts.map}` : "",
    opts.srd ? `
SRD GUIDANCE (rule by this):
${opts.srd}` : "",
    opts.spells ? `
SPELLS USED (exact SRD text \u2014 the effect must stay within it; a spell that deals no damage deals none; cite it in reason):
${opts.spells}` : "",
    opts.bible ? `
CAMPAIGN BIBLE (canon; never contradict):
${opts.bible}` : "",
    opts.table ? `
${opts.table}` : ""
  ].filter((x) => x !== "").join("\n");
}
export {
  DC_TABLE,
  EFFECT_TYPES,
  NOT_A_CONDITION,
  REFUSAL_RE,
  RULING_JSON_SCHEMA,
  checkLabel,
  classifyFreeform,
  dcLabel,
  effectsFor,
  fallbackRuling,
  outcomeOf,
  outcomeText,
  parseJsonLoose,
  refereePrompt,
  refereeWorthy,
  rulingLine,
  timeLabel,
  toAbility,
  toSkill,
  validateEffect,
  validateRuling
};
