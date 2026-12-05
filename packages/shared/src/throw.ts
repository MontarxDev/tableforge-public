/**
 * Throwing a creature ("I hurl the goblin into the archer"). The SRD has no throw rule, so the
 * referee's call is a Strength (Athletics) check after a grip (SRD Grappling). This module pins the
 * ruling to the map: the creature thrown is the named one next to you, and the target is the one the
 * player chose ("goblin 3", "the archer", "another one" = the nearest other foe), checked against a
 * plausible range. The model's generic "goblin" targets are replaced with those exact tokens.
 *
 * Range (house rule, stated on the card): a Tiny / Small creature flies 5 ft × your Strength modifier
 * (at least 5 ft); a Medium one half that (at least 5 ft); Large or bigger can't be thrown.
 */
import { gridDistanceFt, type BattleMap, type MapToken } from "./battlemap";
import type { Ruling, Target, WorldEffect } from "./referee";

export type ThrowSize = "tiny" | "small" | "medium" | "large" | "huge" | "gargantuan";
export type ThrowCtx = {
  map: BattleMap;
  actorTokenId: string;
  /** The thrower's Strength score. */
  str: number;
  /** A token's size (from its stat block / sheet); default medium. */
  sizeOf?: (t: MapToken) => ThrowSize | string | null | undefined;
  /** Can the actor see this token? Unseen tokens can't be picked (and aren't named back). */
  canSee?: (t: MapToken) => boolean;
};
export type ThrowPlan = { thrownId: string; targetId: string | null; distanceFt: number | null; rangeFt: number };

const VERB = /\b(?:throw|throws|throwing|hurl|hurls|hurling|toss|tosses|tossing|fling|flings|flinging|chuck|chucks|chucking|launch|launches|launching|heave|heaves|heaving)\b/i;
const AT = /\s+(?:at|into|onto|on to|toward|towards|against|across at|straight at|right at|over at)\s+/i;
const PRONOUN = /^(?:him|her|it|them|this one|that one|the one i(?:'m| am) (?:grappling|holding)|my captive|the creature)\b/i;
const ANOTHER = /^(?:another(?: one)?|the other(?: one)?|its (?:friend|buddy|ally|pal)|his (?:friend|buddy|ally|pal)|her (?:friend|buddy|ally|pal)|their (?:friend|buddy|ally)|the next one|someone else|another (\w+))\b/i;

const creature = (t: MapToken) => t.kind !== "object";
const stem = (name: string) => name.toLowerCase().replace(/\s*#?\d+$/, "").trim();
const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[.,!?;:].*$/, "")
    .replace(/^(?:the|a|an|one|that|this|my|nearest|closest)\s+/g, "")
    .trim();

/**
 * The tokens a phrase names, best match first: an exact name ("goblin 3") beats the most name words
 * ("goblin archer" → the archer, not any goblin), which beats a bare stem or slug ("the goblin").
 * Ties come back together (the caller picks by distance).
 */
function named(phrase: string, pool: MapToken[]): MapToken[] {
  const p = clean(phrase);
  if (!p) return [];
  const score = (t: MapToken) => {
    if (new RegExp(`\\b${escape(t.name.toLowerCase())}\\b`).test(p)) return 100;
    const words = stem(t.name).split(/\s+/).filter((w) => w.length > 2);
    const hit = words.filter((w) => new RegExp(`\\b${escape(w)}s?\\b`).test(p)).length;
    const slug = (t.monsterSlug ?? "").replace(/-/g, " ");
    return hit ? hit * 10 - (words.length - hit) : slug && new RegExp(`\\b${escape(slug)}s?\\b`).test(p) ? 5 : 0;
  };
  const scored = pool.map((t) => ({ t, s: score(t) })).filter((x) => x.s > 0);
  const best = Math.max(0, ...scored.map((x) => x.s));
  return scored.filter((x) => x.s === best).map((x) => x.t);
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const RANK: Record<string, number> = { tiny: 0, small: 1, medium: 2, large: 3, huge: 4, gargantuan: 5 };
export function throwRangeFt(str: number, size: ThrowSize | string | null | undefined): number {
  const mod = Math.floor(((Number.isFinite(str) ? str : 10) - 10) / 2);
  const r = RANK[String(size ?? "medium").toLowerCase()] ?? 2;
  if (r >= 3) return 0;
  const base = Math.max(5, 5 * mod);
  return r <= 1 ? base : Math.max(5, Math.floor(base / 10) * 5);
}

/** Split "hurl the goblin into the archer" → thrown "the goblin", target "the archer". Null if it isn't a throw. */
export function parseThrow(action: string): { thrown: string; target: string | null } | null {
  const text = String(action ?? "").replace(/["“][^"”]*["”]/g, " ");
  const v = VERB.exec(text);
  if (!v) return null;
  const rest = text.slice(v.index + v[0].length).trim();
  const at = AT.exec(rest);
  const thrown = (at ? rest.slice(0, at.index) : rest)
    .replace(/[.,!?;:].*$/, "")
    .replace(/\s+(?:past|to|over|across|through|behind|in|from|out|off|down|up|with|and|then|so|while|as|for|toward|towards)\b.*$/i, "")
    .trim();
  const target = at ? rest.slice(at.index + at[0].length).replace(/[.,!?;:].*$/, "").trim() : null;
  return thrown ? { thrown, target: target || null } : null;
}

/** Work out who is thrown at whom. `null` = not a creature throw; `{error}` = it can't be done as described. */
export function planThrow(action: string, ctx: ThrowCtx): ThrowPlan | { error: string } | null {
  const parsed = parseThrow(action);
  if (!parsed) return null;
  const me = ctx.map.tokens.find((t) => t.id === ctx.actorTokenId);
  if (!me) return null;
  const seen = (t: MapToken) => t.id !== me.id && creature(t) && !t.hidden && (ctx.canSee ? ctx.canSee(t) : true);
  const pool = ctx.map.tokens.filter(seen);
  const near = (a: MapToken, b: MapToken) => gridDistanceFt(me, a) - gridDistanceFt(me, b);

  // The creature thrown: named (or "him / it" = the one you're holding), and within reach.
  let candidates = PRONOUN.test(clean(parsed.thrown)) ? pool : named(parsed.thrown, pool);
  if (!candidates.length) return null; // a dagger, a rock, a bottle: not this rule
  candidates = [...candidates].sort((a, b) => Number(isHeldBy(b, me)) - Number(isHeldBy(a, me)) || near(a, b));
  const thrown = candidates[0];
  if (gridDistanceFt(me, thrown) > 5) return { error: `${thrown.name} is ${gridDistanceFt(me, thrown)} ft away. You need it in your grip (next to you, SRD Grappling) before you can throw it` };
  const size = ctx.sizeOf?.(thrown) ?? "medium";
  const rangeFt = throwRangeFt(ctx.str, size);
  if (rangeFt <= 0) return { error: `${thrown.name} is ${String(size).toLowerCase()}: far too big to throw` };

  if (!parsed.target) return { thrownId: thrown.id, targetId: null, distanceFt: null, rangeFt };
  const others = pool.filter((t) => t.id !== thrown.id);
  const tp = clean(parsed.target);
  const another = ANOTHER.exec(tp);
  let target: MapToken | undefined;
  if (another) {
    // "another one" / "its friend": the nearest other creature on the thrown one's side (same kind), in range if any.
    const same = (t: MapToken) => stem(t.name) === stem(thrown.name) || (Boolean(t.monsterSlug) && t.monsterSlug === thrown.monsterSlug);
    const kin = another[1] ? named(another[1], others) : others.filter(same);
    const list = (kin.length ? kin : others.filter((t) => t.kind === thrown.kind).length ? others.filter((t) => t.kind === thrown.kind) : others).sort(near);
    target = list.find((t) => gridDistanceFt(me, t) <= rangeFt) ?? list[0];
  } else {
    // Score against every creature: if the best match is one the actor can't see, say so (without naming it).
    const all = named(parsed.target, ctx.map.tokens.filter((t) => t.id !== me.id && t.id !== thrown.id && creature(t)));
    const hits = all.filter((t) => others.includes(t)).sort(near);
    if (all.length && !hits.length) return { error: `You can't see that target from where you stand` };
    target = hits.find((t) => gridDistanceFt(me, t) <= rangeFt) ?? hits[0];
  }
  if (!target) return { thrownId: thrown.id, targetId: null, distanceFt: null, rangeFt }; // a wall, the fire, a table: the model's effects stand
  const d = gridDistanceFt(me, target);
  if (d > rangeFt) return { error: `${target.name} is ${d} ft away. You can hurl ${articleSize(size)} creature about ${rangeFt} ft (5 ft × your Strength modifier${RANK[String(size).toLowerCase()] === 2 ? ", halved for Medium" : ""})` };
  return { thrownId: thrown.id, targetId: target.id, distanceFt: d, rangeFt };
}

const isHeldBy = (t: MapToken, me: MapToken) => (t.conditions ?? []).some((c) => /grappl/i.test(c)) && gridDistanceFt(me, t) <= 5;
const articleSize = (s: string) => (/^[aeiou]/i.test(s) ? `an ${s.toLowerCase()}` : `a ${s.toLowerCase()}`);

const isTokenEffect = (e: WorldEffect) => (e.type === "damage" || e.type === "condition" || e.type === "move") && !(e as any).target?.self;

/**
 * Pin a throw ruling to the map. Out of range / not in your grip → impossible with the reason; a chosen
 * creature target → success hits exactly those two (1d4 bludgeoning each, both prone, the thrown one
 * lands beside the target). Returns the ruling unchanged if the action isn't a creature throw.
 */
export function constrainThrow(ruling: Ruling, action: string, ctx: ThrowCtx): { ruling: Ruling; notes: string[]; plan: ThrowPlan | null } {
  if (ruling.verdict === "impossible") return { ruling, notes: [], plan: null };
  const plan = planThrow(action, ctx);
  if (!plan) return { ruling, notes: [], plan: null };
  const name = (id: string | null) => ctx.map.tokens.find((t) => t.id === id)?.name ?? "";
  if ("error" in plan) {
    return {
      ruling: { ...ruling, verdict: "impossible", reason: `${plan.error}.`, check: undefined, effects: { always: [], success: [], failure: [], failBy5: [] } },
      notes: [`Throw refused: ${plan.error}`],
      plan: null,
    };
  }
  const thrown: Target = { token: plan.thrownId };
  const thrownStem = stem(name(plan.thrownId));
  // The model's generic "goblin" targets mean the creature thrown (never "the nearest goblin").
  const retarget = (list: WorldEffect[]) =>
    list.map((e) => {
      if (!isTokenEffect(e)) return e;
      const t = String((e as any).target?.token ?? "").toLowerCase();
      if (t === plan.thrownId || t === plan.targetId) return e;
      return t && (stem(t) === thrownStem || thrownStem.includes(stem(t).replace(/s$/, ""))) ? { ...e, target: thrown } : e;
    });
  let effects = { always: retarget(ruling.effects.always), success: retarget(ruling.effects.success), failure: retarget(ruling.effects.failure), failBy5: retarget(ruling.effects.failBy5) };
  let summary = ruling.summary;
  let onSuccess = ruling.onSuccess;
  let reason = ruling.reason;
  if (plan.targetId) {
    const tgt: Target = { token: plan.targetId };
    const A = name(plan.thrownId);
    const B = name(plan.targetId);
    effects = {
      ...effects,
      success: [
        ...effects.success.filter((e) => !isTokenEffect(e)),
        { type: "move", target: thrown, to: tgt },
        { type: "damage", target: thrown, dice: "1d4", damageType: "bludgeoning" },
        { type: "damage", target: tgt, dice: "1d4", damageType: "bludgeoning" },
        { type: "condition", target: thrown, condition: "prone" },
        { type: "condition", target: tgt, condition: "prone" },
      ],
    };
    summary = `hurl ${A} into ${B}`;
    onSuccess = `${A} slams into ${B}; both go down in a tangle (1d4 Bludgeoning each, Prone).`;
    reason = `${reason.replace(/\s*\(.*?ft away.*?\)\s*$/, "")} (${B} is ${plan.distanceFt} ft away; you can throw it about ${plan.rangeFt} ft.)`.trim();
  }
  return { ruling: { ...ruling, summary, reason, onSuccess, effects }, notes: plan.targetId ? [`Throw: ${name(plan.thrownId)} → ${name(plan.targetId)} (${plan.distanceFt}/${plan.rangeFt} ft)`] : [], plan };
}
