import { normalizeSpellbook } from "@tableforge/shared";

/**
 * Beginner healing questions (round 4: "heal someone with a spell?" came back as a Medicine check). A question
 * about how to heal is answered with the character's own healing options — no roll. Declared casts ("I cast Healing
 * Word on Bram") are not questions and go to the spell engine as before.
 */
const HEAL_WORD = /\b(?:heal|heals|healing|cure|patch (?:him|her|them|someone|up)|bring (?:him|her|them) back|wake (?:him|her|them) up|unconscious|bleeding|dying)\b/i;
const ASKS = /\?|\b(?:how (?:do|can|would) i|can i|could i|what (?:can|should) i|is there a way|not sure how|i don'?t know how)\b/i;
const NAMED_SPELL = /\b(?:healing[-_ ]word|cure[-_ ]wounds|spare[-_ ]the[-_ ]dying|prayer[-_ ]of[-_ ]healing|mass[-_ ](?:healing[-_ ]word|cure[-_ ]wounds)|goodberry)\b/i;
const DECLARED = /\bi (?:cast|use|channel|pray|say)\b(?![^.!?]*\?)/i;

export function isHealQuestion(action: string): boolean {
  const a = String(action ?? "").replace(/^[A-Z][\w']*(?:\s[A-Z][\w']*)?:\s*/, "");
  if (!HEAL_WORD.test(a) || !ASKS.test(a)) return false;
  if (NAMED_SPELL.test(a)) return false;
  if (DECLARED.test(a) && !/\?/.test(a)) return false;
  return true;
}

const HEAL_SPELLS: Record<string, (mod: string) => string> = {
  "healing-word": (m) => `Healing Word — a bonus action, range 60 ft: one creature you can see regains 1d4${m} hit points (1st-level slot). Say "I cast Healing Word on <name>".`,
  "cure-wounds": (m) => `Cure Wounds — an action, touch: a creature regains 1d8${m} hit points (1st-level slot). Say "I cast Cure Wounds on <name>".`,
  "spare-the-dying": () => `Spare the Dying — a cantrip (no slot), touch: a creature at 0 hit points becomes stable (stops making death saves). It doesn't restore hit points.`,
  "prayer-of-healing": (m) => `Prayer of Healing — 10 minutes, out of combat: up to six creatures regain 2d8${m} hit points (2nd-level slot).`,
  "mass-healing-word": (m) => `Mass Healing Word — a bonus action: up to six creatures regain 1d4${m} hit points (3rd-level slot).`,
  goodberry: () => `Goodberry — makes ten berries; eating one (an action) restores 1 hit point.`,
};

export type HealHelpCtx = { name: string; sheet: any; spellMod?: number | null; /** Spell slots of level 1+ left (null = unknown). */ slotsLeft?: number | null; /** Always-prepared spells (domain spells…). */ extraSpells?: string[] };

/** The answer card: this character's healing options, in plain words. */
export function healOptions(ctx: HealHelpCtx): string {
  const book = normalizeSpellbook(ctx.sheet?.spellbook);
  const have = new Set([...book.cantrips, ...book.prepared, ...book.known, ...Object.values(book.picks ?? {}).flat(), ...(ctx.extraSpells ?? [])]);
  const noSlots = ctx.slotsLeft === 0;
  const m = ctx.spellMod != null && Number.isFinite(Number(ctx.spellMod)) && Number(ctx.spellMod) !== 0 ? (Number(ctx.spellMod) > 0 ? ` + ${ctx.spellMod}` : ` − ${Math.abs(Number(ctx.spellMod))}`) : "";
  const lines = Object.keys(HEAL_SPELLS).filter((s) => have.has(s)).map((s) => {
    const t = HEAL_SPELLS[s](m);
    // Slot spells with every slot spent: say so instead of offering a cast that will be refused.
    return `• ${noSlots && /level slot/.test(t) ? `${t.replace(/ Say "I cast [^"]+"\.$/, "")} — no spell slots left right now (a Long Rest restores them).` : t}`;
  });
  const inv: string[] = (ctx.sheet?.inventory ?? []).map((i: any) => String(i?.slug ?? i?.name ?? "").toLowerCase());
  if (inv.some((s) => /potion-of-healing|potion of healing/.test(s))) lines.push("• Potion of Healing — an action to drink or feed it to a creature: it regains 2d4 + 2 hit points.");
  if (inv.some((s) => /healer'?s?-?\s?kit/.test(s))) lines.push("• Healer's kit — an action: stabilize a creature at 0 hit points with no check (it doesn't restore hit points).");
  lines.push("• Anyone can stabilize a dying ally (0 hit points) with an action and a DC 10 Wisdom (Medicine) check.");
  const head = lines.length > 1 ? `${ctx.name}, here's how you can heal — no roll needed to choose:` : `${ctx.name} has no healing spells right now. Here's what still works:`;
  return `${head}\n${lines.join("\n")}\nTell me who and how, and it happens (healing restores hit points; it isn't a check). [SRD 5.1 — Healing; Spellcasting]`;
}

const INSIST = /\b(?:anyway|any way|even (?:so|though|if)|regardless|i insist|insist|just (?:do|cast) it|still cast)\b/i;

/**
 * A heal aimed at a character already at full hit points (playtest run-E: the cleric spent both slots topping up
 * full-HP allies). Returns the DM's explanation (with better options) unless the caster insists; else null.
 */
export function fullHpWaste(party: { name: string; sheet: any }[], target: string, spell: string, action: string, inFight: boolean): string | null {
  if (INSIST.test(String(action ?? ""))) return null;
  const t = party.find((p) => p.name === target);
  const cur = Number(t?.sheet?.currentHp);
  const max = Number(t?.sheet?.maxHp);
  if (!t || !Number.isFinite(cur) || !Number.isFinite(max) || max <= 0 || cur < max) return null;
  const hurt = party.filter((p) => p.name !== target && Number(p.sheet?.currentHp) < Number(p.sheet?.maxHp)).map((p) => `${p.name} (${p.sheet.currentHp}/${p.sheet.maxHp} HP)`);
  const better = hurt.length
    ? `${hurt.join(", ")} ${hurt.length === 1 ? "is" : "are"} hurt — heal them instead.`
    : inFight
      ? "Better this turn: attack (a cantrip like Sacred Flame, or a weapon), Dodge, or Help an ally — and keep the slot for when someone is hurt."
      : "Keep the slot for when someone is hurt.";
  return `${target} is already at full hit points (${cur}/${max}), so ${spell} would waste a spell slot — it only restores hit points. ${better} Not cast; the slot is kept. (Say "cast it anyway" to cast it regardless.)`;
}
