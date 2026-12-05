/**
 * Combat punch (Phase 3.4): short visual beats the table screen, phones and DM map play on top of
 * tokens — hit / miss / crit pop-ups, floating damage and healing numbers, knock-out and death
 * marks — plus one-line monster "barks". The engine emits them; nothing here decides an outcome.
 */

export type CombatFxKind = "hit" | "miss" | "crit" | "damage" | "heal" | "down" | "death" | "bark" | "round";

export type CombatFx = {
  id: string;
  kind: CombatFxKind;
  /** Combatant id (also a character id for PCs). */
  targetId?: string | null;
  targetName?: string | null;
  attackerId?: string | null;
  attackerName?: string | null;
  amount?: number | null;
  /** Pop-up / bark text ("CRIT!", "Stab 'em!"). */
  text?: string | null;
  isPc?: boolean;
  at: string;
};

type CombatantLike = { id: string; name: string; hp: number; maxHp?: number; isPc?: boolean; monsterSlug?: string | null };
type StateLike = { id?: string; status?: string; round?: number; combatants?: CombatantLike[] } | null | undefined;

let seq = 0;
const fxId = () => `fx-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** Damage / healing / knock-outs / deaths implied by two consecutive tracker states. */
export function fxFromCombatDiff(prev: StateLike, next: StateLike, now = new Date()): CombatFx[] {
  if (!prev || !next || !prev.combatants || !next.combatants) return [];
  if (prev.id && next.id && prev.id !== next.id) return [];
  const at = now.toISOString();
  const out: CombatFx[] = [];
  for (const c of next.combatants) {
    const b = prev.combatants.find((x) => x.id === c.id);
    if (!b || typeof b.hp !== "number" || typeof c.hp !== "number" || b.hp === c.hp) continue;
    const base = { targetId: c.id, targetName: c.name, isPc: Boolean(c.isPc), at };
    if (c.hp < b.hp) out.push({ id: fxId(), kind: "damage", amount: b.hp - c.hp, ...base });
    else out.push({ id: fxId(), kind: "heal", amount: c.hp - b.hp, ...base });
    if (b.hp > 0 && c.hp <= 0) out.push({ id: fxId(), kind: c.isPc ? "down" : "death", text: c.isPc ? "Down!" : "Slain", ...base });
  }
  if (typeof prev.round === "number" && typeof next.round === "number" && next.round > prev.round && next.status !== "ended") {
    out.push({ id: fxId(), kind: "round", text: `Round ${next.round}`, at });
  }
  return out;
}

/** Hit / miss / crit pop-up for one attack roll. */
export function attackFx(opts: { attackerId?: string | null; attackerName?: string | null; targetId?: string | null; targetName?: string | null; hit: boolean; crit?: boolean; isPc?: boolean }, now = new Date()): CombatFx {
  const kind: CombatFxKind = opts.crit && opts.hit ? "crit" : opts.hit ? "hit" : "miss";
  return {
    id: fxId(),
    kind,
    text: kind === "crit" ? "CRIT!" : kind === "hit" ? "Hit" : "Miss",
    attackerId: opts.attackerId ?? null,
    attackerName: opts.attackerName ?? null,
    targetId: opts.targetId ?? null,
    targetName: opts.targetName ?? null,
    isPc: opts.isPc,
    at: now.toISOString(),
  };
}

/** Monster family by slug / name, for bark lines. */
function family(slugOrName: string): string {
  const s = slugOrName.toLowerCase();
  for (const f of ["goblin", "hobgoblin", "bugbear", "kobold", "orc", "gnoll", "skeleton", "zombie", "ghoul", "specter", "ghost", "wraith", "wolf", "rat", "spider", "bandit", "cultist", "guard", "thug", "ogre", "troll", "dragon", "giant", "lizardfolk", "harpy", "imp", "demon", "devil"]) {
    if (s.includes(f)) return f;
  }
  return "default";
}

const BARKS: Record<string, { attack: string[]; hurt: string[]; death: string[] }> = {
  goblin: { attack: ["Stab 'em! Stab 'em!", "Shinies for me!", "Hee hee — gotcha!"], hurt: ["Ow! Not fair!", "That hurt, you oaf!"], death: ["Nooo—!", "Tell boss... I tried..."] },
  hobgoblin: { attack: ["Hold the line!", "For the legion!"], hurt: ["A scratch."], death: ["The legion... remembers..."] },
  kobold: { attack: ["For the dragon!", "Trap! Trap!"], hurt: ["Yip! Yip!"], death: ["Dragon... avenge..."] },
  orc: { attack: ["Blood and fire!", "Die, little thing!"], hurt: ["Is that all?"], death: ["Gruumsh... sees..."] },
  gnoll: { attack: ["*cackling laughter*", "Meat! Fresh meat!"], hurt: ["*snarls*"], death: ["*a last wheezing laugh*"] },
  skeleton: { attack: ["*bones rattle*", "*a dry clatter*"], hurt: ["*cracking bone*"], death: ["*collapses in a heap*"] },
  zombie: { attack: ["Uuunnhh...", "*a wet groan*"], hurt: ["*shambles on*"], death: ["*falls still at last*"] },
  ghoul: { attack: ["*hungry hiss*", "Warm... flesh..."], hurt: ["*shrieks*"], death: ["*crumbles to grave dust*"] },
  specter: { attack: ["Cold... so cold...", "Join me in the dark..."], hurt: ["*a keening wail*"], death: ["At last... the light..."] },
  ghost: { attack: ["Leave this place!", "You should not be here..."], hurt: ["*a mournful wail*"], death: ["Free... at last..."] },
  wraith: { attack: ["Your life is mine.", "Darkness takes all."], hurt: ["*hisses*"], death: ["*unravels into shadow*"] },
  wolf: { attack: ["*snarls*", "*a savage growl*"], hurt: ["*yelps*"], death: ["*a last whimper*"] },
  rat: { attack: ["*squeak!*", "*chittering*"], hurt: ["*squeals*"], death: ["*goes still*"] },
  spider: { attack: ["*clicking mandibles*", "*hisses*"], hurt: ["*screeches*"], death: ["*curls up its legs*"] },
  bandit: { attack: ["Your coin or your life!", "Nothing personal, friend."], hurt: ["You'll pay for that!"], death: ["Should've... stayed home..."] },
  cultist: { attack: ["For the dark one!", "Your blood for the altar!"], hurt: ["Pain is a gift!"], death: ["My master... awaits..."] },
  guard: { attack: ["Halt! In the name of the law!", "Drop your weapon!"], hurt: ["Call for help!"], death: ["Tell my... family..."] },
  thug: { attack: ["Wrong alley, friend.", "Hold still!"], hurt: ["That's it, now you're dead!"], death: ["Ugh..."] },
  ogre: { attack: ["SMASH!", "Ogre hungry!"], hurt: ["OW! Ogre angry now!"], death: ["Ogre... sleepy..."] },
  troll: { attack: ["*a guttural roar*", "Crunch your bones!"], hurt: ["*flesh knits back*"], death: ["*crashes down*"] },
  dragon: { attack: ["Kneel, morsels.", "Burn!"], hurt: ["You dare?!"], death: ["Impossible..."] },
  giant: { attack: ["Puny!", "Squash!"], hurt: ["Grr!"], death: ["*falls like a toppled tower*"] },
  default: { attack: ["*attacks with a snarl*", "Die!"], hurt: ["*grunts in pain*"], death: ["*falls*"] },
};

/** Deterministic-ish pick so repeated hits don't repeat the same line back to back. */
export function barkFor(opts: { name: string; slug?: string | null; moment: "attack" | "hurt" | "death"; seed?: number }): string {
  const set = BARKS[family(opts.slug || opts.name)] ?? BARKS.default;
  const list = set[opts.moment];
  const i = Math.abs(Math.floor(opts.seed ?? Date.now() / 1000)) % list.length;
  return list[i];
}

/** "hissing goblin"-style voice traits for a bark (used to cast a TTS voice). */
export function barkTraits(slugOrName: string): string {
  const f = family(slugOrName);
  const t: Record<string, string> = {
    goblin: "hissing goblin",
    hobgoblin: "harsh hobgoblin soldier",
    kobold: "yapping kobold",
    orc: "brutal orc warrior",
    gnoll: "cackling gnoll",
    skeleton: "rattling skeleton",
    zombie: "groaning zombie",
    ghoul: "rasping ghoul",
    specter: "whispering ghostly woman",
    ghost: "mournful ghost",
    wraith: "hollow wraith",
    wolf: "snarling wolf",
    bandit: "rough middle-aged man, bandit",
    cultist: "fanatical young man, cultist",
    guard: "gruff middle-aged man, guard",
    thug: "rough man, thug",
    ogre: "booming ogre",
    troll: "guttural troll",
    dragon: "ancient dragon",
    giant: "booming giant",
  };
  return t[f] ?? "snarling monster";
}
