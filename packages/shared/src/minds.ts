/**
 * Smarter enemies: goals, morale, memory of the party's tricks, out-of-combat reactions to
 * stimuli, and a deterministic seeded tactical planner. Everything here runs without the LLM —
 * the planner decides, the AI DM narrates.
 *
 * Morale is SRD-flavoured: creatures start with nerve by temperament (goblinoids skittish,
 * undead and constructs fearless), lose it on triggers (bloodied, an ally or the leader falls,
 * outnumbered, frightening magic, fire), and when it runs low make a Wisdom saving throw
 * (DC 10, 15 when nearly broken). Failing breaks them: they flee, or surrender if cornered and
 * smart enough to bargain, or offer parley.
 */
import { distance3dFt, enterCostFt, moveField, footprint, gridDistanceFt, hasLineOfSight3d, hpStatus, isDifficult, isPassable, mulberry32, terrainAt, type BattleMap, type MapToken } from "./battlemap";
import type { Stimulus, WorldState } from "./world";
import { COVER_AC, propAt } from "./world";
import { clearSight3d, obscuredMask } from "./vision";

export type Goal = "guard" | "patrol" | "ambush" | "flee_to" | "hunt" | "idle";
export type Alert = "calm" | "suspicious" | "investigating" | "distracted" | "alerted" | "fleeing" | "surrendered" | "bribed" | "friendly";
export type Trick = { kind: string; round: number; seenThrough: boolean; text: string };

export type CreatureMind = {
  goal: Goal;
  post?: { x: number; y: number } | null;
  patrol?: { x: number; y: number }[];
  patrolIdx?: number;
  fleeTo?: { x: number; y: number } | null;
  quarry?: string | null;
  alert: Alert;
  /** Where it is heading / looking (investigating a noise, following a smell). */
  target?: { x: number; y: number } | null;
  until?: number | null;
  morale: number;
  broken?: boolean;
  triggers: string[];
  memory: Trick[];
  int: number;
  wisMod: number;
  insight: number;
  fearless?: boolean;
  leader?: boolean;
  group?: string | null;
  lastHitBy?: string | null;
  parleyOffered?: boolean;
};

const mod = (score: number) => Math.floor((score - 10) / 2);

/** A mind for a creature from its stat block (SRD monster data shape: intelligence, wisdom, type, skills). */
export function mindFor(t: MapToken, data: any = {}, goal: Goal = "guard"): CreatureMind {
  const ab = data?.abilities ?? {};
  const int = Number(ab.int ?? data?.intelligence ?? data?.int ?? 8) || 8;
  const wis = Number(ab.wis ?? data?.wisdom ?? data?.wis ?? 10) || 10;
  const type = String(data?.type ?? t.creatureType ?? "").toLowerCase();
  const name = t.name.toLowerCase();
  const immFear = /frightened/i.test(JSON.stringify(data?.condition_immunities ?? data?.conditionImmunities ?? ""));
  const fearless = immFear || /undead|construct|ooze/.test(type) || int <= 3;
  const skittish = /goblin|kobold|bandit|cultist|bullywug|thug|wolf|rat|bat/.test(name + " " + type);
  const leader = /boss|captain|chief|leader|priest|king|queen|lieutenant|veteran|mage|warlord/.test(name);
  const insightSkill = Number(data?.skills?.Insight ?? data?.skills?.insight ?? NaN);
  return {
    goal,
    post: { x: t.x, y: t.y },
    alert: "calm",
    morale: fearless ? 100 : leader ? 70 : skittish ? 45 : 60,
    triggers: [],
    memory: [],
    int,
    wisMod: mod(wis),
    insight: Number.isFinite(insightSkill) ? insightSkill : mod(wis),
    fearless,
    leader,
    group: null,
  };
}

// ───────────────────────────── stimuli → reactions ─────────────────────────────

export type ReactionKind = "investigate" | "follow_smell" | "alarm" | "take_bait" | "see_through" | "avoid" | "hold" | "ignore" | "alerted";
export type Reaction = {
  tokenId: string;
  name: string;
  reaction: ReactionKind;
  moveTo?: { x: number; y: number } | null;
  /** Insight (Wis) vs the trick DC, when the stimulus is a trick. */
  insight?: { total: number; dc: number; success: boolean; advantage: boolean } | null;
  text: string;
};

const FOOD = /\b(pie|meat|food|bread|cheese|stew|sausage|ham|roast|bacon|fish|treat|cake|ale|wine|beer|bait)\b/i;
const STINK = /\b(stink|stench|rot|reek|sulfur|dung|fart|skunk|smell(?:s|y)? (?:bad|awful))\b/i;

/** Square to head for: the stimulus spot, or the nearest open square next to it. */
function approach(m: BattleMap, to: { x: number; y: number }) {
  if (isPassable(terrainAt(m, to.x, to.y))) return { x: to.x, y: to.y };
  let best: { x: number; y: number } | null = null;
  let bd = Infinity;
  for (let r = 1; r <= 3 && !best; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = to.x + dx,
          y = to.y + dy;
        if (!isPassable(terrainAt(m, x, y))) continue;
        const d = Math.abs(dx) + Math.abs(dy);
        if (d < bd) (bd = d), (best = { x, y });
      }
  return best;
}

/**
 * How a creature that perceived a stimulus responds (out of combat). A trick (stimulus with a
 * trickDc) gets an Insight check — advantage if it has fallen for this kind of trick before,
 * automatic once it has seen through it. Otherwise: guards investigate noises (loud ones raise
 * the alarm when it has friends), anything follows a food smell (taking the bait), recoils
 * from a stench, and ambushers hold still. Mutates the mind (memory, alert, target).
 */
export function reactToStimulus(m: BattleMap, w: WorldState, t: MapToken, s: Stimulus, rng: () => number): Reaction {
  const r = reactInner(m, w, t, s, rng);
  return { ...r, text: withAlert(t.name, w.minds[t.id]?.alert ?? "calm", r.text) };
}

/** What the DM's map chip says for each state; reaction lines lead with the same word so they always agree. */
export const ALERT_LABEL: Record<Alert, string> = {
  calm: "Calm",
  suspicious: "Suspicious",
  investigating: "Investigating",
  distracted: "Distracted",
  alerted: "Alerted",
  fleeing: "Fleeing",
  surrendered: "Surrendered",
  bribed: "Bribed",
  friendly: "Friendly",
};
/** "Goblin 1 goes to look." + distracted → "Goblin 1 is distracted: it goes to look." (calm lines stay as they are). */
export function withAlert(name: string, alert: Alert, text: string): string {
  if (alert === "calm" || !text.startsWith(`${name} `)) return text;
  return `${name} is ${ALERT_LABEL[alert].toLowerCase()}: it ${text.slice(name.length + 1)}`;
}

function reactInner(m: BattleMap, w: WorldState, t: MapToken, s: Stimulus, rng: () => number): Reaction {
  const mind = (w.minds[t.id] ??= mindFor(t));
  const base = { tokenId: t.id, name: t.name };
  if (mind.alert === "fleeing" || mind.alert === "surrendered" || mind.alert === "friendly") return { ...base, reaction: "ignore", text: `${t.name} pays it no mind.` };
  const kind = trickKind(s);
  let insight: Reaction["insight"] = null;
  if (s.trickDc) {
    const prior = mind.memory.filter((k) => k.kind === kind);
    const auto = prior.some((k) => k.seenThrough);
    const adv = prior.length > 0;
    const d1 = 1 + Math.floor(rng() * 20),
      d2 = 1 + Math.floor(rng() * 20);
    const total = (adv ? Math.max(d1, d2) : d1) + mind.insight;
    const success = auto || total >= s.trickDc;
    insight = { total, dc: s.trickDc, success, advantage: adv };
    mind.memory.push({ kind, round: w.round, seenThrough: success, text: s.text.slice(0, 80) });
    if (mind.memory.length > 12) mind.memory.splice(0, mind.memory.length - 12);
    if (success) {
      mind.alert = "suspicious";
      mind.target = null;
      return { ...base, reaction: "see_through", insight, text: auto ? `${t.name} has seen this trick before and isn't fooled.` : `${t.name} narrows its eyes — it smells a trick (Insight ${total} vs DC ${s.trickDc}).` };
    }
  }
  const to = approach(m, s);
  if (s.kind === "smell" && STINK.test(s.text)) {
    mind.alert = "distracted";
    return { ...base, reaction: "avoid", insight, moveTo: retreatFrom(m, t, s), text: `${t.name} gags and backs away from the stench.` };
  }
  if (s.kind === "smell" && FOOD.test(s.text)) {
    mind.alert = "distracted";
    mind.target = to;
    mind.until = w.round + 3;
    return { ...base, reaction: "take_bait", insight, moveTo: to, text: `${t.name} sniffs the air and goes after the smell.` };
  }
  if (mind.goal === "ambush") return { ...base, reaction: "hold", insight, text: `${t.name} stays hidden, watching.` };
  const friends = m.tokens.filter((o) => o.id !== t.id && o.kind === t.kind && gridDistanceFt(o, t) <= 60 && hpStatus(o.hp, o.maxHp) !== "down").length;
  if (s.kind === "noise" && (s.loudness === "loud" || s.loudness === "very_loud") && friends > 0 && mind.goal === "guard" && !s.trickDc) {
    mind.alert = "alerted";
    mind.target = to;
    return { ...base, reaction: "alarm", insight, moveTo: to, text: `${t.name} shouts an alarm and moves toward the noise.` };
  }
  mind.alert = s.trickDc ? "distracted" : "investigating";
  mind.target = to;
  mind.until = w.round + 3;
  return { ...base, reaction: s.kind === "smell" ? "follow_smell" : "investigate", insight, moveTo: to, text: s.trickDc
      ? s.kind === "smell"
        ? `${t.name} turns to follow the smell, away from you.`
        : `${t.name} turns toward the ${s.kind === "noise" ? "sound" : s.kind} and goes to look, away from you.`
      : s.kind === "smell"
        ? `${t.name} follows the smell.`
        : `${t.name} goes to check out the ${s.kind === "noise" ? "noise" : s.kind}.` };
}

export function trickKind(s: Pick<Stimulus, "kind" | "text">) {
  const t = s.text.toLowerCase();
  if (FOOD.test(t)) return "bait";
  if (/coin|gold|bribe/.test(t)) return "coin";
  if (/voice|call|whistle|shout|giggl|laugh/.test(t)) return `voice-${s.kind}`;
  return s.kind;
}

/** Move a creature along its way toward its target (out of combat), up to its speed. */
export function stepToward(m: BattleMap, t: MapToken, to: { x: number; y: number }, speedFt = t.speedFt ?? 30): { x: number; y: number } {
  const reach = reachable(m, t, speedFt);
  let best = { x: t.x, y: t.y };
  let bd = gridDistanceFt(t, to);
  for (const [k] of reach) {
    const c = { x: k % m.cols, y: Math.floor(k / m.cols) };
    const d = gridDistanceFt(c, to);
    if (d < bd) (bd = d), (best = c);
  }
  return best;
}

function retreatFrom(m: BattleMap, t: MapToken, from: { x: number; y: number }) {
  const reach = reachable(m, t, t.speedFt ?? 30);
  let best = { x: t.x, y: t.y };
  let bd = gridDistanceFt(t, from);
  for (const [k] of reach) {
    const c = { x: k % m.cols, y: Math.floor(k / m.cols) };
    const d = gridDistanceFt(c, from);
    if (d > bd) (bd = d), (best = c);
  }
  return best;
}

// ───────────────────────────── morale ─────────────────────────────

export type MoraleTrigger = "bloodied" | "ally_down" | "leader_down" | "outnumbered" | "frightening_magic" | "fire" | "half_down" | "rallied";
export const MORALE_HIT: Record<MoraleTrigger, number> = { bloodied: 15, ally_down: 10, leader_down: 25, outnumbered: 10, frightening_magic: 15, fire: 10, half_down: 15, rallied: -15 };

export type MoraleResult = { tokenId: string; name: string; morale: number; save?: { roll: number; total: number; dc: number; success: boolean }; outcome: "steady" | "flee" | "surrender" | "parley" | "fearless"; text: string };

/**
 * Apply morale triggers (each once per creature, except "ally_down" which stacks) and, if nerve
 * has dropped under 35, make the Wisdom save. A failed save breaks the creature.
 */
export function moraleCheck(m: BattleMap, w: WorldState, t: MapToken, triggers: MoraleTrigger[], rng: () => number): MoraleResult {
  const mind = (w.minds[t.id] ??= mindFor(t));
  const base = { tokenId: t.id, name: t.name };
  if (mind.fearless) return { ...base, morale: mind.morale, outcome: "fearless", text: `${t.name} knows no fear.` };
  for (const tr of triggers) {
    if (tr !== "ally_down" && tr !== "rallied" && mind.triggers.includes(tr)) continue;
    mind.triggers.push(tr);
    mind.morale = Math.max(0, Math.min(100, mind.morale - MORALE_HIT[tr]));
  }
  if (mind.broken) return { ...base, morale: mind.morale, outcome: mind.alert === "surrendered" ? "surrender" : "flee", text: `${t.name} has already broken.` };
  if (mind.morale >= 35) return { ...base, morale: mind.morale, outcome: "steady", text: `${t.name} holds its ground.` };
  const dc = mind.morale < 20 ? 15 : 10;
  const roll = 1 + Math.floor(rng() * 20);
  const total = roll + mind.wisMod;
  const success = total >= dc;
  const save = { roll, total, dc, success };
  if (success) return { ...base, morale: mind.morale, save, outcome: "steady", text: `${t.name} wavers but steadies itself (Wis save ${total} vs DC ${dc}).` };
  mind.broken = true;
  const escape = canEscape(m, t);
  if (!escape && mind.int >= 6) {
    mind.alert = "surrendered";
    return { ...base, morale: mind.morale, save, outcome: "surrender", text: `${t.name} is cornered and throws down its weapon (Wis save ${total} vs DC ${dc}).` };
  }
  if (mind.int >= 8 && !mind.parleyOffered && mind.morale >= 15) {
    mind.parleyOffered = true;
    mind.broken = false;
    return { ...base, morale: mind.morale, save, outcome: "parley", text: `${t.name} calls for a truce (Wis save ${total} vs DC ${dc}).` };
  }
  mind.alert = "fleeing";
  return { ...base, morale: mind.morale, save, outcome: "flee", text: `${t.name}'s nerve breaks — it runs (Wis save ${total} vs DC ${dc}).` };
}

/** Morale triggers for a creature in the current fight. */
export function moraleTriggers(m: BattleMap, t: MapToken, opts: { downed?: string[]; magic?: boolean; fire?: boolean } = {}): MoraleTrigger[] {
  const out: MoraleTrigger[] = [];
  const friends = m.tokens.filter((o) => o.kind === t.kind);
  const foes = m.tokens.filter((o) => (t.kind === "monster" ? o.kind === "pc" || o.kind === "npc" : o.kind === "monster"));
  const up = (o: MapToken) => hpStatus(o.hp, o.maxHp) !== "down";
  if (hpStatus(t.hp, t.maxHp) === "bloodied") out.push("bloodied");
  for (const id of opts.downed ?? []) {
    const o = m.tokens.find((x) => x.id === id);
    if (!o || o.kind !== t.kind || o.id === t.id) continue;
    out.push(/boss|captain|chief|leader|priest|king|queen|lieutenant|veteran|warlord/i.test(o.name) ? "leader_down" : "ally_down");
  }
  const friendsUp = friends.filter(up).length;
  if (friends.length >= 2 && friendsUp * 2 <= friends.length) out.push("half_down");
  if (foes.filter(up).length > friendsUp) out.push("outnumbered");
  if (opts.magic) out.push("frightening_magic");
  if (opts.fire) out.push("fire");
  return out;
}

function canEscape(m: BattleMap, t: MapToken) {
  const foes = m.tokens.filter((o) => (o.kind === "pc" || o.kind === "npc") && hpStatus(o.hp, o.maxHp) !== "down");
  if (!foes.length) return true;
  const near = (c: { x: number; y: number }) => Math.min(...foes.map((f) => gridDistanceFt(c, f)));
  const now = near(t);
  for (const [k] of reachable(m, t, t.speedFt ?? 30)) if (near({ x: k % m.cols, y: Math.floor(k / m.cols) }) >= now + 15) return true;
  return false;
}

// ───────────────────────────── movement helper ─────────────────────────────

/** Squares a token can reach this turn (Dijkstra; enemies block, allies can be passed, nobody ends on an occupied square). Key = y*cols+x → cost. */
export function reachable(m: BattleMap, t: MapToken, budgetFt: number): Map<number, number> {
  const size = t.size || 1;
  const hostile = (o: MapToken) => (t.kind === "monster" ? o.kind === "pc" || o.kind === "npc" : o.kind === "monster");
  const occ = new Map<number, MapToken>();
  for (const o of m.tokens) if (o.id !== t.id && hpStatus(o.hp, o.maxHp) !== "down" && o.kind !== "object") for (const c of footprint(o)) occ.set(c.y * m.cols + c.x, o);
  const fire = new Set(Object.keys(m.world?.fire ?? {}));
  const field = moveField(m);
  const ok = (x: number, y: number) => footprint({ x, y, size }).every((c) => c.x >= 0 && c.y >= 0 && c.x < m.cols && c.y < m.rows && isPassable(terrainAt(m, c.x, c.y)) && !(occ.get(c.y * m.cols + c.x) && hostile(occ.get(c.y * m.cols + c.x)!)) && !fire.has(`${c.x},${c.y}`));
  const free = (k: number) => !occ.has(k);
  const dist = new Map<number, number>([[t.y * m.cols + t.x, 0]]);
  const q: [number, number][] = [[0, t.y * m.cols + t.x]];
  while (q.length) {
    q.sort((a, b) => a[0] - b[0]);
    const [d, k] = q.shift()!;
    if (d > (dist.get(k) ?? Infinity)) continue;
    const x = k % m.cols,
      y = Math.floor(k / m.cols);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx,
          ny = y + dy;
        if (!ok(nx, ny)) continue;
        const nd = d + enterCostFt(m, field, footprint({ x: nx, y: ny, size }));
        const nk = ny * m.cols + nx;
        if (nd > budgetFt || nd >= (dist.get(nk) ?? Infinity)) continue;
        dist.set(nk, nd);
        q.push([nd, nk]);
      }
  }
  for (const k of [...dist.keys()]) if (k !== t.y * m.cols + t.x && !free(k)) dist.delete(k);
  return dist;
}

// ───────────────────────────── tactical planner ─────────────────────────────

export type CombatProfile = { reachFt: number; rangedFt?: number | null; meleeName?: string; rangedName?: string; speedFt: number; ac?: number };
export type PlanIntent = "attack" | "ranged" | "dash" | "flee" | "surrender" | "parley" | "hold" | "take_cover";
export type Plan = {
  tokenId: string;
  name: string;
  intent: PlanIntent;
  moveTo: { x: number; y: number };
  moved: boolean;
  costFt: number;
  target?: { id: string; name: string } | null;
  attack?: string | null;
  reasons: string[];
  text: string;
};

export type PlannerInput = {
  /** Morale outcome already decided this turn (from moraleCheck). */
  morale?: MoraleResult["outcome"];
  profile: (t: MapToken) => CombatProfile;
  /** Who is concentrating (ids) — juicy targets. */
  concentrating?: string[];
  seed?: number;
  /**
   * When set (e.g. live combat tracker), only these map token ids count as foes.
   * Scene NPCs / friendly bystanders not in the encounter are ignored.
   */
  foeTokenIds?: readonly string[];
};

/**
 * Plan one creature's turn, deterministically (seeded tie-breaks). Broken morale → flee (or
 * surrender when cornered); otherwise pick a target by focus fire (wounded first, then whoever
 * hurt it, casters keeping a spell up, reachable ones), then a square: melee creatures go where
 * they reach the target, preferring flanking (an ally on the far side) and squares next to fewer
 * foes; ranged creatures keep distance, use cover between them and the target, and avoid melee.
 * Elevation counts: a foe 15 ft up a roof is out of a 5-ft reach.
 */
export function planTurn(m: BattleMap, w: WorldState | null | undefined, tokenId: string, input: PlannerInput): Plan {
  const t = m.tokens.find((x) => x.id === tokenId);
  if (!t) throw new Error("No such token");
  const rng = mulberry32(((input.seed ?? m.seed ?? 1) ^ Math.imul((w?.round ?? 0) + 7, 40503) ^ hash(tokenId)) >>> 0);
  const prof = input.profile(t);
  const mind = w?.minds?.[t.id];
  const base = { tokenId: t.id, name: t.name, moveTo: { x: t.x, y: t.y }, moved: false, costFt: 0, reasons: [] as string[] };
  const allowFoes = input.foeTokenIds ? new Set(input.foeTokenIds) : null;
  const foes = m.tokens.filter((o) => {
    if (o.hidden || hpStatus(o.hp, o.maxHp) === "down") return false;
    if (allowFoes) return allowFoes.has(o.id);
    // Outside a tracked fight: monsters still treat PCs as foes; NPCs are not auto-hostile.
    return t.kind === "monster" ? o.kind === "pc" : o.kind === "monster";
  });
  const allies = m.tokens.filter((o) => o.id !== t.id && o.kind === t.kind && hpStatus(o.hp, o.maxHp) !== "down");
  const reach = reachable(m, t, prof.speedFt);
  const cells = [...reach.entries()].map(([k, cost]) => ({ x: k % m.cols, y: Math.floor(k / m.cols), cost }));
  const z = (o: MapToken) => o.elevationFt ?? 0;
  const at = (c: { x: number; y: number }) => ({ ...c, z: z(t) });

  if (mind?.alert === "surrendered" || input.morale === "surrender") return { ...base, intent: "surrender", reasons: ["morale broke while cornered"], text: `${t.name} drops its weapon and begs for mercy.` };
  if (input.morale === "parley") return { ...base, intent: "parley", reasons: ["morale wavering"], text: `${t.name} backs off a step and calls for a truce.` };
  if (mind?.alert === "fleeing" || input.morale === "flee") {
    const goal = mind?.fleeTo ?? null;
    let best = { x: t.x, y: t.y, cost: 0 };
    let bs = -Infinity;
    for (const c of cells) {
      const away = foes.length ? Math.min(...foes.map((f) => gridDistanceFt(c, f))) : 0;
      const s = away + (goal ? -gridDistanceFt(c, goal) * 0.5 : 0) - c.cost * 0.05 + rng() * 0.5;
      if (s > bs) (bs = s), (best = c);
    }
    const moved = best.x !== t.x || best.y !== t.y;
    return { ...base, intent: "flee", moveTo: { x: best.x, y: best.y }, moved, costFt: best.cost, reasons: ["morale broke", goal ? "heading for its bolt-hole" : "away from the party", "Disengage"], text: moved ? `${t.name} disengages and flees ${goal ? "toward safety" : "away from the party"}.` : `${t.name} tries to flee but is boxed in.` };
  }
  if (!foes.length) return { ...base, intent: "hold", reasons: ["no foes in sight"], text: `${t.name} holds its position.` };

  // Target choice (focus fire).
  const conc = new Set(input.concentrating ?? []);
  const ranged = !!prof.rangedFt;
  const scored = foes
    .map((f) => {
      const ratio = f.hp != null && f.maxHp ? f.hp / f.maxHp : 1;
      const reasons: string[] = [];
      let s = 30 * (1 - ratio);
      if (ratio <= 0.5) reasons.push(`${f.name} is bloodied`);
      if (mind?.lastHitBy === f.id) (s += 20), reasons.push(`${f.name} hurt it`);
      if (conc.has(f.id)) (s += 15), reasons.push(`${f.name} is concentrating on a spell`);
      const bestReach = Math.min(...cells.map((c) => distance3dFt(at(c), { x: f.x, y: f.y, z: z(f) })));
      const meleeOk = bestReach <= prof.reachFt;
      if (!meleeOk && !ranged) s -= 25 + bestReach / 5;
      if (z(f) > prof.reachFt && !ranged) reasons.push(`${f.name} is out of reach ${z(f)} ft up`);
      s -= gridDistanceFt(t, f) / 10;
      s += rng() * 3;
      return { f, s, reasons, meleeOk };
    })
    .sort((a, b) => b.s - a.s);
  const pick = scored[0];
  const tgt = pick.f;
  const tz = { x: tgt.x, y: tgt.y, z: z(tgt) };
  const foeAdj = (c: { x: number; y: number }) => foes.filter((f) => f.id !== tgt.id && gridDistanceFt(c, f) <= 5).length;
  const coverFrom = (c: { x: number; y: number }, from: { x: number; y: number }) => {
    if (!w) return 0;
    const dx = Math.sign(from.x - c.x),
      dy = Math.sign(from.y - c.y);
    const p = propAt(w, c.x + dx, c.y + dy);
    return p && p.cover && p.state !== "burnt" && p.state !== "broken" ? COVER_AC[p.cover] || 5 : 0;
  };

  if (pick.meleeOk && (!ranged || gridDistanceFt(t, tgt) <= 10 || prof.reachFt >= 10)) {
    let best: (typeof cells)[number] | null = null;
    let bs = -Infinity;
    let flank = false;
    for (const c of cells) {
      if (distance3dFt(at(c), tz) > prof.reachFt) continue;
      // Flanking-ish: an ally on the opposite side of the target.
      const ox = 2 * tgt.x - c.x,
        oy = 2 * tgt.y - c.y;
      const fl = allies.some((a) => Math.abs(a.x - ox) <= 0 && Math.abs(a.y - oy) <= 0) || allies.some((a) => gridDistanceFt(a, tgt) <= 5 && Math.sign(a.x - tgt.x) === -Math.sign(c.x - tgt.x) && Math.sign(a.y - tgt.y) === -Math.sign(c.y - tgt.y));
      const s = (fl ? 8 : 0) - foeAdj(c) * 3 - c.cost * 0.1 + (prof.reachFt >= 10 && gridDistanceFt(c, tgt) >= 10 ? 4 : 0) + rng();
      if (s > bs) (bs = s), (best = c), (flank = fl);
    }
    if (best) {
      const moved = best.x !== t.x || best.y !== t.y;
      const reasons = [...pick.reasons, ...(flank ? [`flanking ${tgt.name} with an ally`] : []), ...(prof.reachFt >= 10 && gridDistanceFt(best, tgt) >= 10 ? ["keeps its reach"] : [])];
      return { ...base, intent: "attack", moveTo: { x: best.x, y: best.y }, moved, costFt: best.cost, target: { id: tgt.id, name: tgt.name }, attack: prof.meleeName ?? "melee attack", reasons, text: `${t.name} ${moved ? (flank ? "slips around to flank" : "closes on") : "presses"} ${tgt.name} and attacks with its ${prof.meleeName ?? "weapon"}${reasons.length ? ` (${reasons.join("; ")})` : ""}.` };
    }
  }
  if (ranged) {
    const fogMask = obscuredMask(m);
    let best: (typeof cells)[number] | null = null;
    let bs = -Infinity;
    let cov = 0;
    for (const c of cells) {
      const d = distance3dFt(at(c), tz);
      if (d > (prof.rangedFt ?? 80)) continue;
      if (!hasLineOfSight3d(m, at(c), tz)) continue;
      const cv = coverFrom(c, tgt);
      const near = foes.filter((f) => gridDistanceFt(c, f) <= 5).length;
      // Smoke or fog between: it can't see the target (Disadvantage), so it looks for a clear lane.
      const blindShot = fogMask && !clearSight3d(m, at(c), tz, fogMask) ? 12 : 0;
      const s = cv * 2 - near * 15 + Math.min(d, 30) / 5 - c.cost * 0.05 - blindShot + rng();
      if (s > bs) (bs = s), (best = c), (cov = cv);
    }
    if (best) {
      const moved = best.x !== t.x || best.y !== t.y;
      const reasons = [...pick.reasons, ...(cov ? ["fires from behind cover"] : []), ...(foeAdj(best) === 0 ? ["keeps out of melee"] : [])];
      return { ...base, intent: "ranged", moveTo: { x: best.x, y: best.y }, moved, costFt: best.cost, target: { id: tgt.id, name: tgt.name }, attack: prof.rangedName ?? "ranged attack", reasons, text: `${t.name} ${moved ? "shifts position and" : ""} looses its ${prof.rangedName ?? "shot"} at ${tgt.name}${reasons.length ? ` (${reasons.join("; ")})` : ""}.`.replace("  ", " ") };
    }
  }
  // Can't reach anyone this turn: Dash toward the target (or take cover if it's up out of reach).
  if (z(tgt) > prof.reachFt && !ranged) {
    let best = { x: t.x, y: t.y, cost: 0 };
    let bs = -Infinity;
    for (const c of cells) {
      const cv = coverFrom(c, tgt);
      const s = cv * 2 - gridDistanceFt(c, tgt) / 10 + rng();
      if (s > bs) (bs = s), (best = c);
    }
    return { ...base, intent: "take_cover", moveTo: { x: best.x, y: best.y }, moved: best.x !== t.x || best.y !== t.y, costFt: best.cost, target: { id: tgt.id, name: tgt.name }, reasons: [`${tgt.name} is ${z(tgt)} ft up, out of reach`], text: `${t.name} can't reach ${tgt.name} up there and ducks behind cover, waiting.` };
  }
  const dash = reachable(m, t, prof.speedFt * 2);
  let best = { x: t.x, y: t.y, cost: 0 };
  let bd = Infinity;
  for (const [k, cost] of dash) {
    const c = { x: k % m.cols, y: Math.floor(k / m.cols) };
    const d = gridDistanceFt(c, tgt) + rng();
    if (d < bd) (bd = d), (best = { ...c, cost });
  }
  return { ...base, intent: "dash", moveTo: { x: best.x, y: best.y }, moved: best.x !== t.x || best.y !== t.y, costFt: best.cost, target: { id: tgt.id, name: tgt.name }, reasons: [...pick.reasons, "too far to attack this turn"], text: `${t.name} dashes toward ${tgt.name}.` };
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Combat profile from SRD monster data (actions with "reach N ft." / "range N/M ft."). */
export function combatProfile(t: MapToken, data: any = {}): CombatProfile {
  const actions: any[] = Array.isArray(data?.actions) ? data.actions : [];
  let reachFt = 5,
    rangedFt: number | null = null,
    meleeName: string | undefined,
    rangedName: string | undefined;
  for (const a of actions) {
    const desc = String(a?.desc ?? a?.description ?? a?.text ?? "");
    const name = String(a?.name ?? "");
    const r = desc.match(/reach (\d+) f(?:ee)?t/i);
    const rg = desc.match(/range (\d+)(?:\/(\d+))? f(?:ee)?t/i);
    if (r && !meleeName) (reachFt = Number(r[1])), (meleeName = name);
    if (rg && !rangedName) (rangedFt = Number(rg[1])), (rangedName = name);
  }
  const speedRaw = data?.speed?.walk ?? data?.speed;
  const speedFt = t.speedFt ?? (Number(String(speedRaw ?? "30").match(/\d+/)?.[0]) || 30);
  return { reachFt, rangedFt, meleeName, rangedName, speedFt, ac: Number(data?.armor_class?.[0]?.value ?? data?.ac ?? NaN) || undefined };
}

