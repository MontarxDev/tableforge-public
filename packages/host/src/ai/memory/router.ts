/**
 * Per-turn router (long-session memory M1 + Laya-inspired gates). One interface, swappable backends:
 *   - "rules" (default): regex/intent rules + optional nomic-embed-text similarity. No LLM call, ~0.1 ms.
 *   - "laya": a CPU-only Laya decision-model sidecar on localhost (laya-serve, POST /v1/systemone).
 *     Optional; selected with TF_ROUTER=laya. Any error/timeout falls back to the rules backend.
 * Decides, per player turn:
 *   tool groups to offer (prompt diet), whether a roll is needed, how deep memory recall goes,
 *   and the remember filter (decision / reference / quest / smalltalk + importance).
 */
export type ToolGroup = "core" | "combat" | "map" | "world" | "social" | "economy" | "rest" | "art" | "adventure" | "confirm" | "memory";
export type RecallLevel = "none" | "normal" | "deep";
export type RememberTag = "decision" | "reference" | "quest" | "smalltalk";

export type RouteInput = {
  text: string;
  inCombat?: boolean;
  hasAdventure?: boolean;
  dmMode?: string;
  /** Names the memory already knows (NPCs, places, PCs) for reference detection. */
  knownNames?: string[];
  /** Table cue (monster turn, resolved roll) rather than a player line. */
  quiet?: boolean;
};

export type RouteDecision = {
  groups: ToolGroup[];
  needsRoll: boolean;
  recall: RecallLevel;
  remember: { tag: RememberTag; importance: number; keep: boolean };
  backend: string;
  ms: number;
};

export interface TurnRouter {
  readonly name: string;
  route(input: RouteInput): Promise<RouteDecision>;
}

/** Tool name → group. Unknown tools (added later) default to "core" so nothing silently disappears. */
export const TOOL_GROUPS: Record<string, ToolGroup> = {
  roll_dice: "core", request_check: "core", update_character_hp: "core", cast_spell: "core", apply_condition: "core", remove_condition: "core",
  lookup_rule: "core", lookup_spell: "core", lookup_monster: "core", lookup_item: "core", lookup_character_option: "core",
  set_scene: "core", set_scene_mood: "core", introduce_npc: "core", journal_update: "core", rule_spell_use: "core", start_encounter: "core",
  recall: "memory",
  apply_damage: "combat", next_turn: "combat", end_encounter: "combat", plan_monster_turn: "combat",
  set_battle_map: "map", place_tokens: "map", move_token: "map", reveal_area: "map", set_light: "map", set_elevation: "map", search_secrets: "map",
  create_stimulus: "world", change_prop_state: "world", spawn_hazard: "world", ignite: "world", advance_world: "world",
  update_npc: "social", merge_npc: "social", record_deed: "social",
  open_shop: "economy", award_loot: "economy", give_handout: "economy", award_xp: "economy", grant_level: "economy",
  take_rest: "rest",
  search_art: "art", select_art: "art", update_lookahead_plan: "art", request_scene_art: "art",
  adventure_scene: "adventure", adventure_handout: "adventure", adventure_reveal: "adventure",
  request_confirm: "confirm",
};

const RX = {
  combat: /\b(attack|swing|stab|slash|shoot|fire (?:an? )?arrow|punch|kick|smite|strike|charge|fight|kill|ambush|initiative|draw (?:my )?(?:sword|blade|weapon|bow)|hit (?:it|him|her|them|the)|damage|grapple|shove|dodge|disengage)\b/i,
  map: /\b(move|step|run|dash|go (?:to|toward|around|behind)|flank|hide behind|cover|torch|light|dark|search (?:the )?(?:room|wall|floor)|secret door|map|token|climb (?:up|onto)|jump (?:to|onto|across)|position)\b/i,
  world: /\b(burn|set fire|ignite|oil|explode|collapse|knock over|topple|cut the rope|chandelier|barrel|flood|lever|trap|hazard|smash|break the)\b/i,
  social: /\b(persuade|convince|intimidate|threaten|bribe|lie|deceive|flirt|charm|ask|tell|talk|speak|say|greet|negotiate|haggle|apolog|insult|befriend|reputation|rumou?r)\b/i,
  economy: /\b(buy|sell|shop|merchant|price|cost|gold|gp|coin|loot|treasure|search (?:the )?(?:bod(?:y|ies)|corpse|pack|chest)|reward|pay|xp|level up)\b/i,
  rest: /\b(rest|sleep|camp|short rest|long rest|take a breather|bed down|inn for the night)\b/i,
  art: /\b(look around|what does .* look like|describe|portrait|picture|arrive|enter|we reach|we come to)\b/i,
  roll: /\b(climb|sneak|stealth|hide|persuade|convince|intimidate|deceive|lie|bluff|pick (?:the )?lock|disarm|jump|leap|swing from|balance|grab|catch|steal|pickpocket|force (?:the )?door|break|lift|push|pull|track|search|investigate|perception|insight|notice|recall what|attack|shoot|stab|swing|strike|grapple|shove|acrobat|athletics|tumble|backflip|surf|ride|chase)\b/i,
  recallNormal: /\b(remember|recall|earlier|last time|before|again|who was|who is|what was|what did|where did|where is|where are|did we|have we|we met|the one who|said (?:that|he|she|they)|promised|owe|back at|secret|password|how close)\b/i,
  recallDeep: /\b(everything (?:we|i) know|all we know|history of|what do we know about|remind (?:me|us)|summar(?:y|ise|ize)|recap|connection between|how (?:is|are) .* (?:connected|related)|who (?:else )?(?:knows|works for)|last session|sessions? ago)\b/i,
  question: /\?\s*$|^(?:who|what|where|when|why|how|do|does|did|is|are|can|could)\b/i,
  decision: /\b(we (?:will|'ll|agree|accept|decide|choose|go with|take the)|i (?:will|'ll|agree|accept|promise|swear|vow|choose|decide)|let'?s|deal\b|agreed|it'?s settled|we refuse|i refuse|we side with|i give|i trade|i hand over|we split)\b/i,
  quest: /\b(quest|job|task|mission|contract|bounty|find the|retrieve|deliver|rescue|escort|hunt|clear (?:out )?the|investigate|reward|by (?:dawn|nightfall|midnight|tomorrow)|deadline|before the)\b/i,
  smalltalk: /^(?:\(?ooc\)?[: ]|lol|lmao|haha|brb|afk|ok(?:ay)?\b|k\b|hi\b|hey\b|hello\b|thanks|thank you|gg\b|nice\b|cool\b|yes\b|no\b|sure\b|mhm|hmm|wait\b|one sec|be right back|snacks?|pizza|what time)/i,
  number: /\b\d+\s*(?:gp|sp|cp|gold|silver|copper|coins?|days?|hours?|miles?)\b|\b\d{2,}\b/i,
};

const NOT_NAMES = /^(I|We|The|A|An|Let|Ok|Okay|So|And|But|Yes|No|What|Who|Where|When|Why|How|Do|Does|Did|Can|Could|Is|Are|Was|Lord|Lady|Sir|My|Our|Your|Remind|Tell|Any|Anyone)$/;
/** Proper nouns that aren't sentence-initial function words (fantasy names the memory may know). */
export function properNouns(text: string): string[] {
  return (text.match(/\b[A-Z][a-z]{2,}\b/g) ?? []).filter((w) => !NOT_NAMES.test(w));
}
function hasKnownName(text: string, names: string[] | undefined): number {
  const t = text.toLowerCase();
  let n = 0;
  for (const nm of names ?? []) if (nm && nm.length > 2 && t.includes(nm.toLowerCase())) n++;
  // Unknown proper nouns count too (an NPC named before the journal caught them).
  if (!n) n = properNouns(text).length ? 1 : 0;
  return n;
}

export function rememberRules(text: string, knownNames?: string[]): RouteDecision["remember"] {
  const t = text.trim();
  if (!t) return { tag: "smalltalk", importance: 0, keep: false };
  const named = hasKnownName(t, knownNames) + (t.match(/\b[A-Z][a-z]{2,}(?:\s[A-Z][a-z]{2,})?\b/g)?.filter((w, i) => i > 0 || !/^(I|We|The|A|An|Let|Ok|Okay|So|And|But|Yes|No|What|Who|Where|When|Why|How|Do|Does|Did|Can)$/.test(w)).length ?? 0);
  const short = t.length < 18;
  if (RX.smalltalk.test(t) && !RX.decision.test(t) && !RX.quest.test(t) && named === 0) return { tag: "smalltalk", importance: 0.05, keep: false };
  // Questions ask memory; they aren't new facts (and would crowd out the answer on later recalls).
  if (/\?\s*$/.test(t) && !RX.decision.test(t) && !RX.quest.test(t)) return { tag: "reference", importance: 0.1, keep: false };
  if (RX.decision.test(t)) return { tag: "decision", importance: Math.min(1, 0.7 + 0.05 * named), keep: true };
  if (RX.quest.test(t)) return { tag: "quest", importance: Math.min(1, 0.65 + 0.05 * named), keep: true };
  if (named > 0 || RX.number.test(t)) return { tag: "reference", importance: Math.min(0.9, 0.4 + 0.1 * named + (RX.number.test(t) ? 0.1 : 0)), keep: true };
  if (short) return { tag: "smalltalk", importance: 0.1, keep: false };
  return { tag: "reference", importance: 0.25, keep: true };
}

export function recallRules(text: string, knownNames?: string[]): RecallLevel {
  if (RX.recallDeep.test(text)) return "deep";
  const named = hasKnownName(text, knownNames);
  if (RX.recallNormal.test(text)) return named >= 2 ? "deep" : "normal";
  if (named > 0 && RX.question.test(text.trim())) return "normal";
  return "none";
}

export function groupsRules(input: RouteInput): ToolGroup[] {
  const t = input.text;
  const g = new Set<ToolGroup>(["core"]);
  if (input.inCombat || RX.combat.test(t)) (g.add("combat"), g.add("map"));
  if (RX.map.test(t)) g.add("map");
  if (RX.world.test(t)) (g.add("world"), g.add("map"));
  if (RX.social.test(t)) g.add("social");
  if (RX.economy.test(t)) g.add("economy");
  if (RX.rest.test(t)) g.add("rest");
  if (RX.art.test(t)) g.add("art");
  if (input.hasAdventure) g.add("adventure");
  if (input.dmMode === "human_copilot") g.add("confirm");
  // Cues from the table (monster turns, resolved rolls) keep the whole combat kit.
  if (input.quiet) (g.add("combat"), g.add("map"), g.add("social"), g.add("world"));
  return [...g];
}

export class RulesRouter implements TurnRouter {
  readonly name = "rules";
  async route(input: RouteInput): Promise<RouteDecision> {
    const t0 = performance.now();
    const text = input.quiet ? "" : input.text;
    const out: RouteDecision = {
      groups: groupsRules(input),
      needsRoll: !input.quiet && RX.roll.test(text),
      recall: input.quiet ? "none" : recallRules(text, input.knownNames),
      remember: input.quiet ? { tag: "reference", importance: 0.3, keep: false } : rememberRules(text, input.knownNames),
      backend: this.name,
      ms: 0,
    };
    out.groups.push("memory");
    out.ms = performance.now() - t0;
    return out;
  }
}

/** Laya sidecar client (Jev-compatible /v1/systemone). CPU only, localhost only. */
export class LayaRouter implements TurnRouter {
  readonly name = "laya";
  private fallback = new RulesRouter();
  constructor(private opts: { baseUrl: string; timeoutMs?: number; fetchImpl?: typeof fetch } = { baseUrl: "http://127.0.0.1:8765" }) {}

  static questions() {
    return {
      intent: {
        type: "choice",
        instructions: "What is the player trying to do in this tabletop RPG turn?",
        criteria: {
          combat: "attacking, fighting, casting at an enemy",
          map: "moving, positioning, exploring the room, light and darkness",
          world: "breaking, burning or using objects and hazards in the environment",
          social: "talking, persuading, threatening or asking an NPC",
          economy: "buying, selling, loot, money, rewards",
          rest: "resting, sleeping, camping",
          other: "anything else, out of character chatter, describing or roleplay",
        },
      },
      roll: { type: "noul", instructions: "Does this action have an uncertain outcome that needs a dice roll or ability check?" },
      recall: {
        type: "choice",
        instructions: "How much of the earlier story does the game master need to remember to answer this?",
        criteria: { none: "nothing earlier, a simple action", normal: "one earlier fact, name or event", deep: "several earlier events, people and places together" },
      },
      remember: {
        type: "choice",
        instructions: "What kind of message is this for the campaign record?",
        criteria: { decision: "a choice, promise or agreement", reference: "a name, number, place or fact to remember", quest: "a goal, job or task", smalltalk: "chatter, jokes, out of character talk" },
      },
      importance: { type: "score", instructions: "How important is this message to remember for the rest of the campaign?", criteria: ["trivial chatter", "minor detail", "useful detail", "important fact, promise or decision"] },
    };
  }

  async route(input: RouteInput): Promise<RouteDecision> {
    const t0 = performance.now();
    if (input.quiet) return this.fallback.route(input);
    const f = this.opts.fetchImpl ?? fetch;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 1500);
    try {
      const res = await f(`${this.opts.baseUrl.replace(/\/$/, "")}/v1/systemone`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "english", state: { body: input.text }, questions: LayaRouter.questions() }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`laya ${res.status}`);
      const j: any = await res.json();
      const a = j.answers ?? j.result?.answers ?? j;
      const pick = (k: string) => a?.[k]?.choice ?? a?.[k]?.answer ?? a?.[k]?.value;
      const intent = String(pick("intent") ?? "other");
      const groups = new Set<ToolGroup>(["core", "memory"]);
      if (["combat", "map", "world", "social", "economy", "rest"].includes(intent)) groups.add(intent as ToolGroup);
      if (intent === "combat" || intent === "world") groups.add("map");
      if (input.inCombat) (groups.add("combat"), groups.add("map"));
      if (input.hasAdventure) groups.add("adventure");
      if (input.dmMode === "human_copilot") groups.add("confirm");
      const rollAns = a?.roll;
      // laya-serve: noul = P(true). (Older/Jev shapes: probability / answer.)
      const rollP = typeof rollAns?.noul === "number" ? rollAns.noul : typeof rollAns?.probability === "number" ? rollAns.probability : rollAns?.answer === "yes" || rollAns?.answer === true ? 1 : 0;
      const tag = (String(pick("remember") ?? "reference") as RememberTag);
      // score = expected ordinal level 0..3 → 0..1.
      const imp = Math.max(0, Math.min(1, Number(a?.importance?.score ?? 1.5) / 3));
      return {
        groups: [...groups],
        needsRoll: rollP >= 0.5,
        recall: (["none", "normal", "deep"].includes(String(pick("recall"))) ? pick("recall") : "none") as RecallLevel,
        remember: { tag, importance: Number.isFinite(imp) ? imp : 0.5, keep: tag !== "smalltalk" },
        backend: this.name,
        ms: performance.now() - t0,
      };
    } catch {
      const r = await this.fallback.route(input);
      return { ...r, backend: "laya→rules", ms: performance.now() - t0 };
    } finally {
      clearTimeout(timer);
    }
  }
}

let current: TurnRouter | null = null;
export function routerFromEnv(): TurnRouter {
  if (current) return current;
  const kind = (process.env.TF_ROUTER ?? "rules").toLowerCase();
  current = kind === "laya" ? new LayaRouter({ baseUrl: process.env.TF_LAYA_URL?.trim() || "http://127.0.0.1:8765", timeoutMs: Number(process.env.TF_LAYA_TIMEOUT_MS) || 1500 }) : new RulesRouter();
  return current;
}
export function setRouterForTests(r: TurnRouter | null) {
  current = r;
}

/**
 * Round 9: the tools offered on every turn of a mode, in the full list's order — the cacheable prefix. Outside a
 * fight the core set; in a fight also the combat and map tools (the router always adds those in a fight).
 */
export function baseTools<T extends { function?: { name?: string } }>(all: T[], inCombat: boolean): T[] {
  const g = new Set<ToolGroup>(inCombat ? ["core", "combat", "map"] : ["core"]);
  return all.filter((t) => g.has(TOOL_GROUPS[t.function?.name ?? ""] ?? "core"));
}

/** Filter a full tool list to the routed groups. A tool the model calls anyway is still accepted by the loop. */
export function selectTools<T extends { function?: { name?: string } }>(all: T[], groups: ToolGroup[]): T[] {
  const g = new Set(groups);
  return all.filter((t) => g.has(TOOL_GROUPS[t.function?.name ?? ""] ?? "core"));
}
