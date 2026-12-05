/**
 * Flavour actions need no roll (playtest round 2: DC 15 Athletics to bang a shield on the floor,
 * Sleight of Hand to tuck a locket away). SRD: an ability check is for a task with a meaningful
 * chance of failure — when failing changes nothing, the character just does it. Deterministic and
 * conservative: anything with a risk, a rival, a creature or a spell keeps its check. The DM can
 * always ask for a roll themself (check-requests / request_check by the DM).
 */

/** Things that are just done: noise, talk to the party, putting gear away, readying gear. */
const FLAVOUR: RegExp[] = [
  /\b(?:shout|shouts|shouting|yell|yells|yelling|scream|screams|screaming|holler|cheer|cheers|clap|claps|whistle|whistles|stomp|stomps)\b/i,
  /\b(?:make|making|create|creating)\s+(?:a\s+)?(?:loud\s+|big\s+|lot of\s+)?(?:noise|racket|ruckus|din|clatter)\b/i,
  /\b(?:tuck|tucks|tucking|pocket|pockets|pocketing|stash|stashes|stashing|stow|stows|stowing)\b/i,
  /\bput(?:s|ting)?\s+(?:it|them|the\s+\w+|my\s+\w+)\s+(?:away|back|in(?:to)?\s+my)\b/i,
  /\b(?:shove|shoves|shoving|slip|slips|slipping|drop|drops|dropping)\s+(?:it|them|the\s+\w+(?:\s+\w+)?)\s+(?:deep\s+)?in(?:to)?\s+(?:my|his|her)\s+(?:pouch|pack|bag|pocket|belt|satchel|backpack)\b/i,
  /\b(?:light|lights|lighting)\s+(?:a|my|the)\s+(?:torch|lantern|candle)\b/i,
  /\b(?:draw|draws|drawing|ready|readies|readying|unsheathe|unsheathes)\s+(?:my|his|her)\s+(?:sword|blade|axe|mace|bow|crossbow|dagger|weapon|staff|shield)\b/i,
];

/** Anything here keeps the check: a rival, a risk, a hidden/contested outcome or a creature. */
const RISK =
  /\b(?:steal|swipe|pickpocket|sneak|sneaking|hide|hiding|unnoticed|unseen|without (?:being |anyone )?(?:seen|noticed|noticing|hearing)|quietly|silently|lock|locks|trap|climb|jump|leap|balance|persuade|convince|lie|bluff|deceive|intimidate|scare|frighten|threaten|push|pull|wrestle|grapple|resist|dodge|catch|break|force|pry|attack|hit|stab|swing|shoot|cast|spell|magic|distract|lure|signal|warn|before (?:it|they|he|she|the)|while (?:it|they|he|she|the)|rat|rats|creature|monster|beast|kobold|goblin|guard|guards|wolf|spider|bandit|thug|enemy|enemies|foe|foes)\b/i;

export type FlavourCtx = { foeNames?: string[] };

/** The no-roll reason when the action is pure flavour and the ruling still asked for a check; else null. */
export function flavourNoRoll(action: string, ruling: { verdict?: string; check?: { type?: string; dc?: number } | null; attack?: unknown }, ctx: FlavourCtx = {}): string | null {
  if (ruling.verdict !== "check" || !ruling.check || ruling.attack) return null;
  if (ruling.check.type === "save") return null;
  if ((Number(ruling.check.dc) || 0) > 15) return null;
  return isFlavourAction(action, ctx) ? "No roll needed: nothing rides on failing this, so it just happens (SRD: ability checks are for tasks with a meaningful chance of failure)." : null;
}

export function isFlavourAction(action: string, ctx: FlavourCtx = {}): boolean {
  const a = String(action ?? "");
  if (!FLAVOUR.some((re) => re.test(a))) return false;
  if (RISK.test(a)) return false;
  for (const n of ctx.foeNames ?? []) {
    const first = n.replace(/\s+(?:[A-Z]|\d+)$/, "").trim();
    if (first && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(a)) return false;
  }
  return true;
}
