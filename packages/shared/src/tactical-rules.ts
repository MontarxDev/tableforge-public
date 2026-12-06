/**
 * tactical-RPG-inspired table features on 5e 2014 RAW (PHB/SRD 5.1). RAW is always the default; tactical-mode
 * behaviours are opt-in house rules (see HouseRules). Pure functions, offline, unit-tested.
 * Design notes: workspace tableforge-tactical/study-mechanics.md, study-vs-5e2014.md.
 */
const mod = (score: number) => Math.floor(((Number(score) || 10) - 10) / 2);

// ── House rules ──────────────────────────────────────────────────────────────
export type HouseRules = {
  /** tactical-mode: adjacent PCs in the order share a turn. RAW: off. */
  sharedPartyTurns: boolean;
  /** tactical-mode: +2 / -2 on all attack rolls with a height difference of 2.5 m (≈8 ft) or more. RAW: off. */
  highGroundBonus: boolean;
  /** tactical-mode: nat 1 auto-fails and nat 20 auto-succeeds on ability checks too (RAW: attacks only). */
  natExtremesOnChecks: boolean;
  /** tactical-mode: shared party inspiration pool, capped at 4 (RAW: per character, have it or not). */
  sharedInspiration: boolean;
  /** tactical-mode: shove rolls against the target's passive Athletics/Acrobatics (RAW: contested check). */
  shoveVsPassive: boolean;
  /** tactical-mode: jump is a bonus action plus 10 ft (3 m) of movement (RAW: jumping costs only movement). */
  jumpBonusAction: boolean;
  /** tactical-mode: surfaces (grease/fire/ice…) as persistent map effects. RAW spells still apply when off. */
  surfaces: boolean;
  /** tactical-mode: the Help action on a downed (0 HP) ally gets them up at 1 HP. RAW: stabilise only (Medicine DC 10 or a healer's kit). */
  helpRevives: boolean;
  /** tactical-mode: falling prone ends concentration. RAW: prone alone does not. */
  proneBreaksConcentration: boolean;
  /** tactical-mode: an off-hand attack does not need the Attack action first. RAW: it does. */
  offHandWithoutAttack: boolean;
};
export const HOUSE_RULE_LABELS: Record<keyof HouseRules, string> = {
  sharedPartyTurns: "Shared party turns (adjacent PCs in the order act together)",
  highGroundBonus: "High ground: +2 attacking down / −2 attacking up (8 ft+)",
  surfaces: "Surfaces on the map (grease, ice, fire, water…)",
  natExtremesOnChecks: "Nat 20 / nat 1 also auto-succeed / fail ability checks",
  sharedInspiration: "Shared party Inspiration pool (max 4)",
  shoveVsPassive: "Shove vs. the target's passive Athletics/Acrobatics",
  jumpBonusAction: "Jump is a bonus action (+10 ft)",
  helpRevives: "Help action revives a downed ally at 1 HP",
  proneBreaksConcentration: "Falling prone ends concentration",
  offHandWithoutAttack: "Off-hand attack without taking the Attack action first",
};
export const DEFAULT_HOUSE_RULES: HouseRules = { helpRevives: false, sharedPartyTurns: false, highGroundBonus: false, surfaces: true, natExtremesOnChecks: false, sharedInspiration: false, shoveVsPassive: false, jumpBonusAction: false, proneBreaksConcentration: false, offHandWithoutAttack: false };
export function normalizeHouseRules(raw: any): HouseRules {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    sharedPartyTurns: r.sharedPartyTurns === true, highGroundBonus: r.highGroundBonus === true, surfaces: r.surfaces !== false,
    natExtremesOnChecks: r.natExtremesOnChecks === true, sharedInspiration: r.sharedInspiration === true, shoveVsPassive: r.shoveVsPassive === true, jumpBonusAction: r.jumpBonusAction === true,
    helpRevives: r.helpRevives === true,
    proneBreaksConcentration: r.proneBreaksConcentration === true,
    offHandWithoutAttack: r.offHandWithoutAttack === true,
  };
}

// ── 2. Reaction prompts ──────────────────────────────────────────────────────
export type ReactionPref = "ask" | "always" | "never";
export const REACTIONS = ["opportunity-attack", "shield", "counterspell", "hellish-rebuke", "uncanny-dodge", "sentinel", "protection", "absorb-elements"] as const;
/** What happens when a reaction trigger fires: show the prompt, use it automatically, or skip. */
export function resolveReaction(prefs: Record<string, ReactionPref> | undefined, reaction: string, opts: { reactionAvailable: boolean; slotAvailable?: boolean }): "prompt" | "auto" | "skip" {
  if (!opts.reactionAvailable || opts.slotAvailable === false) return "skip";
  const p = prefs?.[reaction] ?? "ask";
  return p === "always" ? "auto" : p === "never" ? "skip" : "prompt";
}

// ── 3. Movement bar ──────────────────────────────────────────────────────────
export function movementBar(speedFt: number, movedFt: number, dashFt = 0) {
  const total = Math.max(0, speedFt + dashFt);
  const left = Math.max(0, total - movedFt);
  return { totalFt: total, leftFt: left, pct: total ? Math.round((100 * left) / total) : 0, squares: Math.floor(left / 5) };
}

// ── 5. Advantage / disadvantage sources ─────────────────────────────────────
export type AdvSource = { label: string; kind: "adv" | "dis" };
/** RAW (PHB p.173): any advantage + any disadvantage cancel to a straight roll, however many of each. */
export function advantageSummary(sources: AdvSource[]) {
  const adv = sources.filter((s) => s.kind === "adv").map((s) => s.label);
  const dis = sources.filter((s) => s.kind === "dis").map((s) => s.label);
  const cancelled = adv.length > 0 && dis.length > 0;
  const mode: "advantage" | "disadvantage" | "normal" = cancelled ? "normal" : adv.length ? "advantage" : dis.length ? "disadvantage" : "normal";
  const line = cancelled ? `Advantage (${adv.join(", ")}) and disadvantage (${dis.join(", ")}) cancel: roll one d20.` : adv.length ? `Advantage: ${adv.join(", ")}.` : dis.length ? `Disadvantage: ${dis.join(", ")}.` : "Straight roll.";
  return { mode, adv, dis, cancelled, line };
}

// ── 4. Skill-check roll moment ──────────────────────────────────────────────
export type RollPartIn = { label: string; value: number };
export function checkRollMoment(input: { d20s: number[]; mode: "advantage" | "disadvantage" | "normal"; parts: RollPartIn[]; dc?: number | null; showDc?: boolean }) {
  const [a, b] = input.d20s;
  const kept = input.mode === "advantage" ? Math.max(a, b ?? a) : input.mode === "disadvantage" ? Math.min(a, b ?? a) : a;
  const bonus = input.parts.reduce((n, p) => n + p.value, 0);
  const total = kept + bonus;
  const success = input.dc != null ? total >= input.dc : null;
  return {
    kept, dropped: input.mode === "normal" ? null : kept === a ? (b ?? null) : a, bonus, total, success,
    nat: kept === 20 ? 20 : kept === 1 ? 1 : null,
    dcLabel: input.dc == null ? null : input.showDc ? `DC ${input.dc}` : "DC ?",
    breakdown: [`d20 ${kept}`, ...input.parts.map((p) => `${p.value >= 0 ? "+" : "−"}${Math.abs(p.value)} ${p.label}`)].join(" "),
  };
}

// ── 6. Surprise, per creature (PHB p.189) ───────────────────────────────────
export type Observer = { id: string; name: string; passivePerception: number; alert?: boolean; sawThreat?: boolean };
/** Each observer compares its passive Perception against EVERY hidden attacker's Stealth: surprised only if it noticed none. */
export function surpriseFor(observers: Observer[], stealthTotals: number[]) {
  return observers.map((o) => {
    const noticed = o.sawThreat || stealthTotals.some((s) => o.passivePerception >= s);
    const surprised = !o.alert && !noticed && stealthTotals.length > 0;
    const reason = o.alert ? "Alert feat: can't be surprised" : o.sawThreat ? "already saw a threat" : noticed ? `passive Perception ${o.passivePerception} beat the lowest Stealth ${Math.min(...stealthTotals)}` : `passive Perception ${o.passivePerception} under every Stealth (${stealthTotals.join(", ")})`;
    return { id: o.id, name: o.name, surprised, reason };
  });
}

// ── 7. Rests ─────────────────────────────────────────────────────────────────
/** Short rest: spend Hit Dice one at a time, each die + CON (min 0 per die), PHB p.186. */
export function shortRestSpend(input: { hitDiceLeft: number; hitDie: number; conMod: number; rolls: number[]; hp: number; maxHp: number }) {
  const n = Math.min(input.hitDiceLeft, input.rolls.length);
  let healed = 0;
  for (let i = 0; i < n; i++) healed += Math.max(0, Math.min(input.hitDie, Math.max(1, input.rolls[i])) + input.conMod);
  const hp = Math.min(input.maxHp, input.hp + healed);
  return { spent: n, hitDiceLeft: input.hitDiceLeft - n, healed: hp - input.hp, hp };
}
/** Long rest: at most one per 24 hours; regain all HP and half your total Hit Dice (min 1), PHB p.186. */
export function longRestCheck(lastLongRestAtMs: number | null | undefined, nowMs: number) {
  if (lastLongRestAtMs == null) return { ok: true as const, waitHours: 0 };
  const h = (nowMs - lastLongRestAtMs) / 3_600_000;
  return h >= 24 ? { ok: true as const, waitHours: 0 } : { ok: false as const, waitHours: Math.ceil(24 - h) };
}
export function longRestHitDice(level: number, hitDiceLeft: number) {
  return Math.min(level, hitDiceLeft + Math.max(1, Math.floor(level / 2)));
}

// ── 8. Shove, jump (throw lives in throw.ts) ────────────────────────────────
const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
/** Shove (PHB p.195): Athletics vs target's Athletics or Acrobatics; target at most one size larger; push 5 ft or knock prone. */
/** With the tactical house rule, pass the target's passive skill (10 + mod) as targetTotal instead of a roll. */
export function shove(input: { attackerSize: string; targetSize: string; attackerTotal: number; targetTotal: number; choice: "push" | "prone" }) {
  const gap = SIZES.indexOf(input.targetSize) - SIZES.indexOf(input.attackerSize);
  if (gap > 1) return { ok: false as const, reason: "Target is more than one size larger" };
  const win = input.attackerTotal > input.targetTotal; // ties go to the defender
  return { ok: true as const, success: win, effect: win ? (input.choice === "prone" ? "prone" : "pushed 5 ft") : "resisted" };
}
/** Jumps (PHB p.182): long = STR score ft with a 10 ft run-up (half standing); high = 3 + STR mod ft (half standing). Costs movement. */
export function jumpDistance(str: number, opts: { running: boolean; rules?: Pick<HouseRules, "jumpBonusAction">; overrideFt?: number }) {
  const long = opts.overrideFt != null && Number.isFinite(opts.overrideFt) ? Number(opts.overrideFt) : opts.running ? str : Math.floor(str / 2);
  const high = Math.max(0, opts.running ? 3 + mod(str) : Math.floor((3 + mod(str)) / 2));
  const cost = opts.rules?.jumpBonusAction ? "bonus action + 10 ft (3 m) of movement (house rule)" : "the distance in movement (RAW)";
  return { longFt: long, highFt: high, cost, overridden: opts.overrideFt != null };
}

// ── 9. Surfaces & elevation ─────────────────────────────────────────────────
export type MapSurface = "grease" | "ice" | "water" | "fire" | "web" | "difficult" | "darkness" | "acid";
export const SURFACES: Record<MapSurface, { label: string; difficult: boolean; save?: { ability: "dex" | "con" | "str"; dc: number; fail: string }; damage?: string; source: string }> = {
  grease: { label: "Grease", difficult: true, save: { ability: "dex", dc: 10, fail: "prone" }, source: "Grease spell (DC = caster's); not flammable — fire does not ignite it" },
  ice: { label: "Ice", difficult: true, save: { ability: "dex", dc: 10, fail: "prone" }, source: "DMG slippery ice" },
  water: { label: "Shallow water", difficult: true, source: "difficult terrain" },
  fire: { label: "Fire", difficult: false, damage: "1d10 fire on entering or starting turn there", source: "DMG/tactical burning surface (DM sets damage)" },
  web: { label: "Web", difficult: true, save: { ability: "dex", dc: 12, fail: "restrained" }, source: "Web spell" },
  difficult: { label: "Rubble", difficult: true, source: "difficult terrain" },
  darkness: { label: "Darkness", difficult: false, source: "heavily obscured" },
  acid: { label: "Acid", difficult: false, damage: "2d4 acid", source: "DM hazard" },
};
/** Moving through difficult terrain costs 2 ft per ft (PHB p.182). */
export const moveCostFt = (ft: number, difficult: boolean) => (difficult ? ft * 2 : ft);
/** Attack modifier from elevation: +2 / -2 on ALL attacks at a 2.5 m (≈8 ft) height difference, only under the house rule (tactical-mode); RAW 0. */
export const HIGH_GROUND_FT = 8;
export function highGroundMod(attackerElevFt: number, targetElevFt: number, rules: Pick<HouseRules, "highGroundBonus">) {
  if (!rules.highGroundBonus) return 0;
  const d = attackerElevFt - targetElevFt;
  return d >= HIGH_GROUND_FT ? 2 : d <= -HIGH_GROUND_FT ? -2 : 0;
}

/** Natural 1 / 20: RAW auto miss/hit on attacks only; the tactical house rule extends it to ability checks. */
export function natOutcome(kind: "attack" | "check" | "save", nat: number, rules: Pick<HouseRules, "natExtremesOnChecks">): "auto-success" | "auto-fail" | null {
  const applies = kind === "attack" || (kind === "check" && rules.natExtremesOnChecks);
  if (!applies) return null;
  return nat === 20 ? "auto-success" : nat === 1 ? "auto-fail" : null;
}
/** DC difficulty labels (DMG p.238; tactical-mode uses the same words). */
export function dcDifficulty(dc: number) {
  return dc <= 5 ? "Very easy" : dc <= 10 ? "Easy" : dc <= 15 ? "Medium" : dc <= 20 ? "Hard" : dc <= 25 ? "Very hard" : "Nearly impossible";
}
/** Shared inspiration pool (tactical house rule) caps at 4. */
export const INSPIRATION_CAP = 4;
export const addInspiration = (pool: number, n = 1) => Math.max(0, Math.min(INSPIRATION_CAP, pool + n));
/** Actions worth surfacing as buttons. Help and Disengage are actions; Help also gets a downed ally up only under the tactical house rule. */
export const COMMON_ACTIONS = [
  { id: "shove", cost: "action", raw: "Special melee attack: Athletics vs Athletics or Acrobatics; push 5 ft or knock prone (PHB p.195). 2024: the target makes a Strength or Dexterity save vs DC 8 + STR + PB.", tactical: "Optional house rule: roll vs the target's passive skill instead of a contest" },
  { id: "help", cost: "action", raw: "Give an ally advantage on their next check or attack, or distract a foe so the next attack against them has advantage (PHB p.192)", tactical: "Also revives a downed ally to 1 HP" },
  { id: "disengage", cost: "action", raw: "Your movement provokes no opportunity attacks this turn (PHB p.192)", tactical: null },
  { id: "dash", cost: "action", raw: "Extra movement equal to your speed", tactical: null },
  { id: "dodge", cost: "action", raw: "Attacks against you have disadvantage; DEX saves with advantage", tactical: null },
] as const;

/** 2024 Unarmed Strike (Shove): the target's save DC is 8 + Strength modifier + proficiency bonus. */
export const shoveSaveDc = (strMod: number, proficiencyBonus: number) => 8 + strMod + proficiencyBonus;

/** The square the target is pushed into (5 ft away from the shover). */
export function shovePushCell(attacker: { x: number; y: number; size?: number }, target: { x: number; y: number; size?: number }): { x: number; y: number } {
  const ax = attacker.x + (attacker.size || 1) / 2;
  const ay = attacker.y + (attacker.size || 1) / 2;
  const tx = target.x + (target.size || 1) / 2;
  const ty = target.y + (target.size || 1) / 2;
  const dx = Math.sign(tx - ax) || 0;
  const dy = Math.sign(ty - ay) || 0;
  return { x: target.x + (dx || (dy ? 0 : 1)), y: target.y + dy };
}

// ── 10. Loot: rarity, carrying, identification ─────────────────────────────
export const RARITY_COLOR: Record<string, string> = { common: "#9a9a9a", uncommon: "#3fae4a", rare: "#3b7dd8", "very rare": "#9b4fd1", legendary: "#e08a1e", artifact: "#d8433b" };
/** Carrying capacity (PHB p.176): STR × 15 lb, doubled per size above Medium, halved for Tiny. */
export function carryCapacity(str: number, size: string = "medium") {
  const mult = size === "tiny" ? 0.5 : size === "large" ? 2 : size === "huge" ? 4 : size === "gargantuan" ? 8 : 1;
  return Math.floor(str * 15 * mult);
}
export function carryState(weightLb: number, str: number, size?: string) {
  const cap = carryCapacity(str, size);
  return { capacityLb: cap, weightLb, over: weightLb > cap, pct: cap ? Math.min(100, Math.round((100 * weightLb) / cap)) : 100, line: weightLb > cap ? `Over capacity (${weightLb}/${cap} lb): can't move faster than 5 ft (push/drag/lift up to ${cap * 2} lb).` : `${weightLb}/${cap} lb` };
}
/** Magic items start unidentified; a short rest handling it (DMG p.136) or Identify reveals it. */
export function identifyItem(item: { magic?: boolean; identified?: boolean }, via: "short-rest" | "identify" | "attune" | null) {
  if (!item.magic || item.identified) return { identified: true, how: null as string | null };
  if (via) return { identified: true, how: via === "short-rest" ? "focused on it during a short rest" : via === "identify" ? "Identify spell" : "attuned" };
  return { identified: false, how: null };
}

// ── 2b. Which reactions a character actually has (2014) ─────────────────────
export type ReactionTrigger = "hit" | "damaged" | "leaves-reach" | "spell-cast";
/** Reactions this sheet can take for a trigger. Opportunity attacks are universal. */
export function reactionsFor(sheet: { classSlug?: string; level?: number; speciesSlug?: string; raceSlug?: string; spells?: string[]; spellbook?: { prepared?: string[]; known?: string[]; cantrips?: string[] }; classes?: { slug: string; level: number }[] }, trigger: ReactionTrigger): string[] {
  const spells = new Set([...(sheet.spells ?? []), ...(sheet.spellbook?.prepared ?? []), ...(sheet.spellbook?.known ?? [])]);
  const lvl = (slug: string) => (sheet.classes?.find((c) => c.slug === slug)?.level ?? (sheet.classSlug === slug ? sheet.level ?? 1 : 0));
  const species = sheet.speciesSlug ?? sheet.raceSlug ?? "";
  const out: string[] = [];
  if (trigger === "leaves-reach") out.push("opportunity-attack");
  if (trigger === "hit" && spells.has("shield")) out.push("shield");
  if (trigger === "hit" && lvl("rogue") >= 5) out.push("uncanny-dodge");
  if (trigger === "damaged" && (spells.has("hellish-rebuke") || (species === "tiefling" && (sheet.level ?? 1) >= 3))) out.push("hellish-rebuke");
  if (trigger === "damaged" && spells.has("absorb-elements")) out.push("absorb-elements");
  if (trigger === "spell-cast" && spells.has("counterspell")) out.push("counterspell");
  return out;
}

// ── Help a downed ally ───────────────────────────────────────────────────────
/**
 * The Help action on an ally at 0 HP. tactical house rule: they get up at 1 HP (death saves reset).
 * 5e 2014 RAW: Help doesn't heal — stabilising takes a DC 10 Wisdom (Medicine) check (or a healer's kit),
 * leaving them stable at 0 HP.
 */
export function helpDowned(rules: Pick<HouseRules, "helpRevives">, opts: { targetHp: number; medicineTotal?: number | null; healersKit?: boolean }):
  { ok: boolean; hp: number; stable: boolean; resetDeathSaves: boolean; text: string } {
  if (opts.targetHp > 0) return { ok: false, hp: opts.targetHp, stable: false, resetDeathSaves: false, text: "They aren't down — Help gives advantage instead." };
  if (rules.helpRevives) return { ok: true, hp: 1, stable: true, resetDeathSaves: true, text: "Help (tactical house rule): they're back up at 1 HP." };
  if (opts.healersKit) return { ok: true, hp: 0, stable: true, resetDeathSaves: true, text: "Healer's kit: stabilised at 0 HP (RAW)." };
  if (opts.medicineTotal == null) return { ok: false, hp: 0, stable: false, resetDeathSaves: false, text: "RAW: roll Wisdom (Medicine) DC 10 to stabilise (Help alone doesn't heal)." };
  return opts.medicineTotal >= 10
    ? { ok: true, hp: 0, stable: true, resetDeathSaves: true, text: `Medicine ${opts.medicineTotal} vs DC 10: stabilised at 0 HP (RAW).` }
    : { ok: false, hp: 0, stable: false, resetDeathSaves: false, text: `Medicine ${opts.medicineTotal} vs DC 10: not stabilised.` };
}


/** Temporary marks the Help action applies. They last until the next qualifying roll (or the fight ends). */
export const HELP_ALLY_MARK = "helped";
export const HELP_FOE_MARK = "distracted";

const hasMark = (list: readonly string[] | null | undefined, name: string) =>
  (list ?? []).some((c) => String(c).toLowerCase() === name);

/** Advantage from a Help mark on the actor (next attack or check) or the target (next attack against them). */
export function helpMarkEffects(input: {
  kind: "attack" | "check" | "save";
  actorConditions?: readonly string[] | null;
  targetConditions?: readonly string[] | null;
}): { adv: string[] } {
  const adv: string[] = [];
  if (input.kind === "attack" || input.kind === "check") {
    if (hasMark(input.actorConditions, HELP_ALLY_MARK)) adv.push("Helped: Advantage on the next attack or check");
  }
  if (input.kind === "attack" && hasMark(input.targetConditions, HELP_FOE_MARK)) {
    adv.push("Helped: Advantage on the next attack against them");
  }
  return { adv };
}

/** Marks this roll uses up. A save never consumes Help; a check only consumes the ally mark. */
export function helpMarksConsumed(input: {
  kind: "attack" | "check" | "save";
  actorId?: string | null;
  targetId?: string | null;
  actorConditions?: readonly string[] | null;
  targetConditions?: readonly string[] | null;
}): { id: string; condition: "helped" | "distracted" }[] {
  const out: { id: string; condition: "helped" | "distracted" }[] = [];
  if (input.kind === "save") return out;
  if ((input.kind === "attack" || input.kind === "check") && input.actorId && hasMark(input.actorConditions, HELP_ALLY_MARK)) {
    out.push({ id: input.actorId, condition: "helped" });
  }
  if (input.kind === "attack" && input.targetId && hasMark(input.targetConditions, HELP_FOE_MARK)) {
    out.push({ id: input.targetId, condition: "distracted" });
  }
  return out;
}
