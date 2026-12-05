import { parseLooseJson } from "./loose-json.js";
/**
 * Tool-call argument hygiene for local models (qwen3:8b, gemma4:12b): coerce the near-misses they actually
 * produce (numbers as strings, "['a','b']" lists, "smithy" for blacksmith, a missing shop type that the shop's
 * name gives away), then validate against the tool's JSON schema. Invalid calls get one helpful error with a
 * correct example so the model can repair itself; the loop stops a tool after repeated identical failures.
 * Pure: no host imports, so scripts/llm-eval bundles the exact same code.
 */
type Schema = { type?: string | string[]; enum?: readonly unknown[]; properties?: Record<string, Schema>; required?: readonly string[]; items?: Schema; description?: string };
export type ToolDef = { type?: string; function: { name: string; description?: string; parameters?: Schema } };
export type ArgCheck = { ok: boolean; args: Record<string, unknown>; errors: string[]; fixes: string[]; message?: string };

/** Synonyms local models use for enum values, per "tool.field". */
const ENUM_ALIASES: Record<string, Record<string, string>> = {
  "open_shop.type": {
    smith: "blacksmith", smithy: "blacksmith", forge: "blacksmith", armorer: "blacksmith", armourer: "blacksmith", weaponsmith: "blacksmith", armory: "blacksmith", armoury: "blacksmith", weapons: "blacksmith", armor: "blacksmith",
    apothecary: "alchemist", herbalist: "alchemist", potions: "alchemist", potion: "alchemist", healer: "alchemist",
    inn: "tavern", pub: "tavern", alehouse: "tavern", taproom: "tavern",
    store: "general", market: "general", trader: "general", merchant: "general", "general store": "general", outfitter: "general", shop: "general",
    arcane: "magic", wizard: "magic", enchanter: "magic", curio: "magic", "magic shop": "magic",
  },
  "journal_update.kind": { job: "quest", task: "quest", mission: "quest", bounty: "quest", lore: "clue", secret: "clue", rumor: "clue", rumour: "clue", monster: "creature", location: "place", treasure: "item" },
  "journal_update.status": { accepted: "active", open: "active", ongoing: "active", done: "completed", complete: "completed", finished: "completed", success: "completed", lost: "failed", abandoned: "failed" },
  "take_rest.type": { "short rest": "short", "long rest": "long" },
  // Round 12 (seen in the v9 gate re-run: set_battle_map lighting "dim" was rejected and the map never went up).
  "set_battle_map.lighting": {
    dim: "dusk", twilight: "dusk", evening: "dusk", sunset: "dusk", dawn: "dusk", gloomy: "dusk",
    bright: "daylight", day: "daylight", sunny: "daylight", sunlight: "daylight", morning: "daylight", noon: "daylight", outdoor: "daylight",
    dark: "night", moonlit: "night", moonlight: "night", midnight: "night", pitch: "night",
    "lamp-lit": "indoor", lamplit: "indoor", "lamp lit": "indoor", candlelit: "indoor", torchlit: "indoor", firelit: "indoor", interior: "indoor", inside: "indoor",
    cave: "underground", cavern: "underground", dungeon: "underground", subterranean: "underground",
  },
  "award_loot.kind": { individual_treasure: "individual", pocket: "individual", coins: "individual", treasure: "hoard", chest: "hoard", lair: "hoard" },
};

/** Required fields a call's other arguments give away. */
const INFER: Record<string, (a: Record<string, unknown>) => Record<string, unknown>> = {
  open_shop: (a) => {
    if (a.type !== undefined || a.close) return {};
    const hay = `${a.name ?? ""} ${a.keeper ?? ""}`.toLowerCase();
    const t = /smith|forge|anvil|armou?r|weapon|blade|steel/.test(hay) ? "blacksmith" : /apothecar|alchem|potion|herb|remed/.test(hay) ? "alchemist" : /arcan|wizard|magic|curio|enchant|wand/.test(hay) ? "magic" : /inn\b|tavern|pub\b|ale|flagon/.test(hay) ? "tavern" : hay.trim() ? "general" : "";
    return t ? { type: t } : {};
  },
  journal_update: (a) => (a.kind === undefined && (a.objectives || a.giver || a.status) ? { kind: "quest" } : {}),
  set_scene: (a) => (a.description === undefined && typeof a.title === "string" && typeof a.mood === "string" ? { description: `${a.title}, ${a.mood}` } : {}),
};

/** One correct call per tool, shown with the error so the model sees the exact shape. */
export const TOOL_EXAMPLES: Record<string, Record<string, unknown>> = {
  open_shop: { type: "blacksmith", name: "Coldiron Forge", keeper: "Tamsin, broad-shouldered smith", settlement: "Harrowgate" },
  journal_update: { kind: "quest", title: "Safe Passage", summary: "Escort the spice caravan to Harrowgate", status: "active", giver: "Mistress Aldine", objectives: ["Reach the river crossing", "Deliver the caravan"] },
  introduce_npc: { name: "Dunstan Reed", species: "halfling", role: "tollkeeper", description: "Tiny man in a too-big coat", location: "the north bridge", disposition: "unfriendly", important: false },
  record_deed: { deed: "Put out the granary fire before the whole town", tags: ["fire brigade"], notoriety: 2, public: true, rumor: "They say the strangers carried the well up the hill!", reputation: [{ name: "Harrowgate", kind: "settlement", delta: 2 }] },
  award_loot: { kind: "individual", cr: 2, source: "the cultists" },
  set_scene: { title: "The Crooked Lantern", description: "Low beams, a sputtering hearth, sawdust on the floor", mood: "cozy" },
  set_scene_mood: { mood: "tavern" },
  lookup_rule: { query: "restrained condition" },
  roll_dice: { expr: "1d20+3", reason: "Athletics to force the door" },
  take_rest: { type: "long" },
  update_character_hp: { characterId: "Brann", delta: -9 },
  apply_damage: { target: "Goblin 2", damage: 7, damage_type: "slashing" },
  apply_condition: { characterId: "Brann", slug: "prone" },
  start_encounter: { monsters: [{ monster: "wolf", count: 2 }], scene: "forest road at night, broken wagon" },
  rule_spell_use: { spell: "Mage Hand", use: "lift the jailer keys from his belt", effect: "The spectral hand slips the key ring free" },
};

const typeList = (s: Schema) => (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function parseListish(v: string): unknown[] | null {
  const t = v.trim();
  if (/^\[[\s\S]*\]$/.test(t)) {
    try {
      const j = parseLooseJson(t);
      if (Array.isArray(j)) return j;
    } catch {
      /* fall through */
    }
    return t.slice(1, -1).split(",").map((x) => x.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
  }
  return null;
}

/** Coerce one value toward its schema; records what changed. */
function coerce(v: unknown, s: Schema | undefined, at: string, fixes: string[], aliasKey: string): unknown {
  if (!s || v === undefined || v === null) return v;
  const types = typeList(s);
  if (typeof v === "string") {
    if (types.includes("array")) {
      const list = parseListish(v) ?? (s.items && typeList(s.items).includes("string") ? v.split(/\s*[,;]\s*/).filter(Boolean) : null);
      if (list) {
        fixes.push(`${at}: list`);
        return list.map((x, i) => coerce(x, s.items, `${at}[${i}]`, fixes, aliasKey));
      }
    }
    if ((types.includes("object")) && /^\{[\s\S]*\}$/.test(v.trim())) {
      try {
        const j = parseLooseJson(v);
        fixes.push(`${at}: object`);
        return coerce(j, s, at, fixes, aliasKey);
      } catch {
        /* leave it */
      }
    }
    if ((types.includes("number") || types.includes("integer")) && /^\s*[+-]?\d+(\.\d+)?\s*$/.test(v)) {
      fixes.push(`${at}: number`);
      const n = Number(v);
      return types.includes("integer") && !types.includes("number") ? Math.round(n) : n;
    }
    if (types.includes("boolean") && /^(true|false|yes|no)$/i.test(v.trim())) {
      fixes.push(`${at}: boolean`);
      return /^(true|yes)$/i.test(v.trim());
    }
    if (s.enum && !s.enum.includes(v)) {
      const low = v.trim().toLowerCase();
      const hit = s.enum.find((e) => typeof e === "string" && e.toLowerCase() === low) ?? ENUM_ALIASES[aliasKey]?.[low] ?? ENUM_ALIASES[aliasKey]?.[low.replace(/[_-]+/g, " ")];
      if (hit !== undefined && s.enum.includes(hit)) {
        fixes.push(`${at}: ${JSON.stringify(v)} → ${JSON.stringify(hit)}`);
        return hit;
      }
    }
    return v;
  }
  if (typeof v === "number" && types.includes("integer") && !types.includes("number") && !Number.isInteger(v)) {
    fixes.push(`${at}: integer`);
    return Math.round(v);
  }
  if (typeof v === "number" && types.includes("string") && !types.includes("number")) return String(v);
  if (isObj(v) && types.includes("array") && s.items && typeList(s.items).includes("object")) {
    fixes.push(`${at}: wrapped in a list`);
    return [coerce(v, s.items, `${at}[0]`, fixes, aliasKey)];
  }
  if (Array.isArray(v) && s.items) return v.map((x, i) => coerce(x, s.items, `${at}[${i}]`, fixes, aliasKey));
  if (isObj(v) && s.properties) {
    const out: Record<string, unknown> = { ...v };
    for (const [k, sub] of Object.entries(s.properties)) if (k in out) out[k] = coerce(out[k], sub, at ? `${at}.${k}` : k, fixes, aliasKey.includes(".") ? aliasKey : `${aliasKey}.${k}`);
    return out;
  }
  return v;
}

function typeOk(v: unknown, s: Schema): boolean {
  const types = typeList(s);
  if (!types.length) return true;
  return types.some((t) => (t === "integer" ? Number.isInteger(v) : t === "number" ? typeof v === "number" && Number.isFinite(v) : t === "array" ? Array.isArray(v) : t === "object" ? isObj(v) : t === "null" ? v === null : typeof v === t));
}

function validate(v: unknown, s: Schema, at: string, errs: string[]) {
  if (!typeOk(v, s)) {
    errs.push(`${at || "arguments"} must be ${typeList(s).join(" or ")}${s.enum ? ` (one of ${s.enum.join(", ")})` : ""}`);
    return;
  }
  if (s.enum && !s.enum.includes(v)) errs.push(`${at} must be one of ${s.enum.join(", ")} (got ${JSON.stringify(v)})`);
  if (isObj(v)) {
    for (const r of s.required ?? []) if (v[r] === undefined || v[r] === null || v[r] === "") errs.push(`${at ? `${at}.` : ""}${r} is required${s.properties?.[r]?.enum ? ` (one of ${s.properties[r].enum!.join(", ")})` : ""}`);
    for (const [k, sub] of Object.entries(s.properties ?? {})) if (v[k] !== undefined && v[k] !== null) validate(v[k], sub, at ? `${at}.${k}` : k, errs);
  }
  if (Array.isArray(v) && s.items) v.forEach((x, i) => validate(x, s.items!, `${at}[${i}]`, errs));
}

/** Coerce + validate a tool call's raw arguments (string or object) against its definition. */
export function checkToolArgs(def: ToolDef | undefined, raw: unknown): ArgCheck {
  const name = def?.function.name ?? "unknown";
  if (!def) return { ok: false, args: {}, errors: [`unknown function ${String(raw)}`], fixes: [], message: "That function doesn't exist this turn. Use only the functions offered, or just narrate." };
  let parsed: unknown = raw;
  const fixes: string[] = [];
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!t) parsed = {};
    else
      try {
        parsed = JSON.parse(t);
      } catch {
        try {
          parsed = parseLooseJson(t);
          fixes.push("arguments: repaired JSON");
        } catch {
          return finish(name, {}, ["arguments are not valid JSON"], fixes);
        }
      }
  }
  if (parsed === null || parsed === undefined) parsed = {};
  if (!isObj(parsed)) return finish(name, {}, ["arguments must be a JSON object"], fixes);
  const schema = def.function.parameters ?? { type: "object", properties: {} };
  let args = coerce(parsed, schema, "", fixes, name) as Record<string, unknown>;
  const inferred = INFER[name]?.(args) ?? {};
  for (const [k, v] of Object.entries(inferred)) {
    args = { ...args, [k]: v };
    fixes.push(`${k}: inferred ${JSON.stringify(v)}`);
  }
  const errs: string[] = [];
  validate(args, schema, "", errs);
  return finish(name, args, errs, fixes);
}

function finish(name: string, args: Record<string, unknown>, errors: string[], fixes: string[]): ArgCheck {
  if (!errors.length) return { ok: true, args, errors, fixes };
  const ex = TOOL_EXAMPLES[name];
  const message =
    `${name} was not run: ${errors.join("; ")}.` +
    (ex ? ` A correct call looks like: ${name} ${JSON.stringify(ex)}.` : "") +
    ` Call ${name} once more with fixed arguments, or carry on narrating without it.`;
  return { ok: false, args, errors, fixes, message };
}

/**
 * Per-turn failure tracker: the first invalid call of a tool gets the repair hint; a second identical failure
 * (same tool, same errors) — or a third failure of any kind — blocks the tool for the rest of the turn.
 */
export class ToolFailureGuard {
  private failures = new Map<string, string[]>();
  readonly blocked = new Set<string>();
  /** Record a failed call; returns the message to send back as the tool result. */
  fail(name: string, errors: string[], message: string): string {
    const sig = errors.slice().sort().join("|");
    const prev = this.failures.get(name) ?? [];
    prev.push(sig);
    this.failures.set(name, prev);
    const identical = prev.filter((s) => s === sig).length >= 2;
    if (identical || prev.length >= 3) {
      this.blocked.add(name);
      return `${name} failed again the same way, so it is switched off for this turn. Do not call it again — narrate the scene without it; the DM can do it by hand.`;
    }
    return message;
  }
  isBlocked(name: string) {
    return this.blocked.has(name);
  }
  blockedMessage(name: string) {
    return `${name} is switched off for this turn after repeated invalid calls. Narrate without it.`;
  }
}

/** Read one balanced JSON object starting at s[i] === "{"; returns its end index (exclusive) or -1. */
function jsonEnd(s: string, i: number): number {
  let depth = 0;
  let str = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (str) {
      if (c === "\\") k++;
      else if (c === '"') str = false;
    } else if (c === '"') str = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return k + 1;
  }
  return -1;
}

export type TextToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

/**
 * Local models sometimes write a function call as text instead of a real tool call — `apply_damage {"target":…}`,
 * `<tool_call>{"name":…,"arguments":…}</tool_call>` or a bare `{"name":…,"arguments":…}`. Rescue those (offered
 * functions only, valid JSON only) so they run instead of being read out to the table; `rest` is the prose left.
 */
export function extractTextToolCalls(content: string, offered: Set<string>): { calls: TextToolCall[]; rest: string } {
  const calls: TextToolCall[] = [];
  const cut: Array<[number, number]> = [];
  // Case-insensitive: qwen3:8b has written "Journal_update {…}" at the start of a reply.
  const re = /(<tool_call>\s*)?(?:\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\s*\(?\s*(\{)|(\{)\s*"name"\s*:)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    const start = m.index;
    const brace = m[3] ? start + m[0].length - 1 : start + m[0].indexOf("{", (m[1] ?? "").length);
    const end = jsonEnd(content, brace);
    if (end < 0) continue;
    let obj: any;
    try {
      obj = parseLooseJson(content.slice(brace, end));
    } catch {
      continue;
    }
    let name: string | undefined;
    let args: unknown;
    if (m[2]) {
      name = m[2].toLowerCase();
      args = obj;
    } else if (obj && typeof obj.name === "string") {
      name = obj.name.toLowerCase();
      args = obj.arguments ?? obj.parameters ?? {};
    }
    if (!name || !offered.has(name)) continue;
    let stop = end;
    const tail = /^\s*\)?\s*(<\/tool_call>)?/.exec(content.slice(end));
    if (tail) stop += tail[0].length;
    calls.push({ id: `text_${calls.length}`, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}) } });
    cut.push([start, stop]);
    re.lastIndex = stop;
  }
  if (!calls.length) return { calls, rest: content };
  let rest = "";
  let at = 0;
  for (const [a, b] of cut) {
    rest += content.slice(at, a);
    at = b;
  }
  rest += content.slice(at);
  return { calls, rest: rest.replace(/\n{3,}/g, "\n\n").trim() };
}

/**
 * The DM voiced a newly named NPC (`<npc name="Marta Quill" traits="…">`) but never called introduce_npc:
 * record them from the voice tag. `known` holds names already in the journal (case-insensitive).
 */
export function npcTagIntroductions(content: string, known: Iterable<string> = []): TextToolCall[] {
  const seen = new Set([...known].map((k) => k.toLowerCase()));
  const out: TextToolCall[] = [];
  for (const m of String(content ?? "").matchAll(/<npc\s+name="([^"]{2,60})"(?:\s+traits="([^"]{0,200})")?/gi)) {
    const name = m[1].trim();
    if (!/^[A-Z]/.test(name) || /^(?:the|a|an)\s/i.test(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ id: `npc_tag_${out.length}`, type: "function", function: { name: "introduce_npc", arguments: JSON.stringify({ name, description: (m[2] ?? "").trim() || name }) } });
  }
  return out;
}

/**
 * Round 13: tools that only set things up or look things up — calling one again with the same arguments in the
 * same turn changes nothing. Seen in the v9 gate: under the adventure prompt both models re-called adventure_scene
 * for the scene they had just entered until the round cap, so the turn never got narrated. Mechanics (dice, damage,
 * checks, loot) are left out on purpose: two identical rolls can be two real attacks.
 */
export const IDEMPOTENT_TOOLS = new Set([
  "adventure_scene", "adventure_handout", "adventure_reveal", "set_scene", "set_scene_mood", "set_battle_map",
  "introduce_npc", "open_shop", "lookup_rule", "lookup_spell", "lookup_character_option", "search_secrets", "table_rule",
]);
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
/** An earlier successful call this turn with the same tool and arguments, for a set-up/lookup tool. */
export function repeatedCall(name: string, args: unknown, earlier: { name: string; args: unknown; result?: unknown }[]): boolean {
  if (!IDEMPOTENT_TOOLS.has(name)) return false;
  const key = canon(args ?? {});
  return earlier.some((t) => t.name === name && (t.result as any)?.ok !== false && canon(t.args ?? {}) === key);
}
export const REPEAT_RESULT = {
  ok: true,
  already: true,
  note: "Already done this turn with these exact arguments (see the earlier result). Do not call it again: narrate the scene for the players now.",
};
