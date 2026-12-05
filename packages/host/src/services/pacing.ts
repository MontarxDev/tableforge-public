/**
 * Outline pacing (playtest 2026-11-15): with an AI-run outline the party spent 50+ turns in the hook and exploration
 * beats, the "2 giant rats" encounter never started and nobody earned XP. The engine now tracks which outline beat
 * the table is in, nudges the DM when a beat overstays its planned turns, and — when the encounter beat stalls —
 * starts the fight itself through the normal start_encounter path (initiative rolled by the engine).
 *
 * Beat detection is deterministic: numbered outline lines "N. Title (a-b turns): text", SRD monster names in a beat's
 * text become its encounter, and capitalised names that first appear in a beat are its NPCs. A later beat starts when
 * the narration or a player mentions one of its NPCs or monsters.
 */
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";

export type BeatMonster = { monster: string; name: string; count: number };
export type Beat = { n: number; title: string; min: number; max: number; text: string; monsters: BeatMonster[]; npcs: string[]; keys: string[] };

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, a_pair: 2, pair: 2, several: 3, some: 2 };
const STOP = new Set(["The", "A", "An", "He", "She", "They", "It", "In", "On", "At", "Total", "Four", "Keep", "Let", "Reward", "Use", "Never", "Don't", "Give", "These", "Run", "SRD", "DM", "HP", "AC", "XP", "One", "Two", "Three", "Hook", "Exploration", "Roleplay", "Encounter", "Wrap", "Persuasion", "Insight", "Perception", "Investigation", "Athletics", "Stealth", "Wisdom", "Strength", "Dexterity", "Charisma", "Intelligence", "Constitution", "If", "When", "Then", "This", "That", "There", "Their", "His", "Her", "Its"]);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** SRD monster names in the catalog, longest first ("Giant Rat" before "Rat"). */
export function monsterNames(registry: CatalogRegistry | undefined, catalogId: string | undefined): { slug: string; name: string }[] {
  if (!registry || !catalogId) return [];
  try {
    const { index } = registry.get(catalogId);
    const out: { slug: string; name: string }[] = [];
    for (const [k, v] of index as Map<string, any>) if (k.startsWith("monster:") && v?.name) out.push({ slug: v.slug ?? k.slice(8), name: String(v.name) });
    return out.sort((a, b) => b.name.length - a.name.length);
  } catch {
    return [];
  }
}

/** Monsters a beat's text names, with counts ("2 giant rats", "a goblin boss"). */
export function beatMonsters(text: string, monsters: { slug: string; name: string }[]): BeatMonster[] {
  const out: BeatMonster[] = [];
  let rest = text;
  for (const m of monsters) {
    if (m.name.length < 3) continue;
    const re = new RegExp(`\\b(?:(\\d+|an?|one|two|three|four|five|six|seven|eight|several|some|pair of)\\s+)?${esc(m.name)}(?:e?s)?\\b`, "i");
    const hit = rest.match(re);
    if (!hit) continue;
    const w = (hit[1] ?? "").toLowerCase().replace("pair of", "pair");
    const count = /^\d+$/.test(w) ? Number(w) : NUM[w] ?? 1;
    out.push({ monster: m.slug, name: m.name, count: Math.max(1, Math.min(8, count)) });
    rest = rest.replace(hit[0], " ");
  }
  return out;
}

export function parseOutline(md: string | null | undefined, monsters: { slug: string; name: string }[] = []): Beat[] {
  const beats: Beat[] = [];
  for (const line of String(md ?? "").split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)[.)]\s+([^():]+?)\s*(?:\((\d+)\s*[-–]\s*(\d+)\s*turns?\))?\s*:\s*(.+)$/i);
    if (!m) continue;
    const text = m[5].trim();
    const title = m[2].trim();
    // A fight beat: titled as one, or naming a counted group ("2 giant rats"). Quoted rumours ("the hungry rats") don't count.
    const unquoted = text.replace(/"[^"]*"|“[^”]*”/g, " ");
    const found = beatMonsters(unquoted, monsters);
    const fightBeat = /\b(encounter|fight|combat|battle|ambush|boss|showdown)\b/i.test(title) || /\b\d+\s+[a-z]/i.test(unquoted) && found.length > 0;
    beats.push({ n: Number(m[1]), title, min: Number(m[3] ?? 1), max: Number(m[4] ?? 6), text, monsters: fightBeat ? found : [], npcs: [], keys: [] });
  }
  // NPCs: capitalised words a beat introduces (not seen in an earlier beat, not sentence-start filler).
  const seen = new Set<string>();
  for (const b of beats) {
    const names = [...b.text.matchAll(/\b([A-Z][a-z]{2,})\b/g)].map((x) => x[1]).filter((w) => !STOP.has(w));
    b.npcs = [...new Set(names.filter((w) => !seen.has(w)))];
    for (const w of names) seen.add(w);
    b.keys = [...b.npcs, ...b.monsters.map((x) => x.name)];
  }
  return beats;
}

export type PacingState = { beat: number; turnsInBeat: number; nudges: number; fought: boolean; forced: boolean };
export const freshPacing = (): PacingState => ({ beat: 0, turnsInBeat: 0, nudges: 0, fought: false, forced: false });

export type PacingStep = { state: PacingState; cue: string | null; startFight: BeatMonster[] | null };

const mentions = (text: string, keys: string[]) => keys.some((k) => new RegExp(`\\b${esc(k)}(?:e?s)?\\b`, "i").test(text));

/** A later beat whose NPC or monster the story just mentioned (narration or player). */
export function beatMentioned(beats: Beat[], from: number, text: string): number | null {
  for (let i = beats.length - 1; i > from; i--) if (beats[i].keys.length && mentions(text, beats[i].keys)) return i;
  return null;
}

/** Turns allowed past a beat's planned maximum before the engine steps in. */
export const GRACE_TURNS = 1;

/**
 * One player turn at an outline table (before the DM answers). Pure: returns the next state, a pacing cue for the DM
 * (or null) and — when the encounter beat has stalled — the monsters the engine should start the fight with.
 */
export function pacingStep(beats: Beat[], prev: PacingState, input: { playerText: string; inCombat: boolean }): PacingStep {
  if (!beats.length) return { state: prev, cue: null, startFight: null };
  let s: PacingState = { ...prev, turnsInBeat: prev.turnsInBeat + 1 };
  const jump = beatMentioned(beats, s.beat, input.playerText);
  if (jump != null) s = { ...s, beat: jump, turnsInBeat: 1, nudges: 0, fought: false, forced: false };
  if (input.inCombat) return { state: { ...s, fought: true }, cue: null, startFight: null };
  const cur = beats[s.beat];
  // The fight this beat was about is over: move on.
  if (cur.monsters.length && s.fought && s.beat < beats.length - 1) {
    s = { ...s, beat: s.beat + 1, turnsInBeat: 1, nudges: 0, fought: false, forced: false };
    const nb = beats[s.beat];
    return { state: s, cue: `[Pacing cue, not a player] The fight is over — the story moves to beat ${nb.n} "${nb.title}": ${nb.text}`, startFight: null };
  }
  if (cur.monsters.length && !s.fought && !s.forced && s.turnsInBeat > Math.min(3, cur.max)) {
    return { state: { ...s, forced: true }, cue: null, startFight: cur.monsters };
  }
  if (s.turnsInBeat <= cur.max) return { state: s, cue: null, startFight: null };
  const next = beats[s.beat + 1];
  if (!next) return { state: s, cue: null, startFight: null };
  if (s.turnsInBeat > cur.max + GRACE_TURNS) {
    // Overstayed: the engine moves the outline on; an encounter beat starts its fight next turn if still stalled.
    s = { ...s, beat: s.beat + 1, turnsInBeat: 1, nudges: 0, fought: false, forced: false };
    return {
      state: s,
      cue: `[Pacing cue, not a player] Beat ${cur.n} "${cur.title}" has run long — move the story to beat ${next.n} "${next.title}" NOW in this reply: ${next.text}${next.npcs.length ? ` (bring in ${next.npcs.join(", ")} by name)` : ""}`,
      startFight: null,
    };
  }
  return {
    state: { ...s, nudges: s.nudges + 1 },
    cue: `[Pacing cue, not a player] Beat ${cur.n} "${cur.title}" is past its planned ${cur.min}-${cur.max} turns. Wrap it up and steer toward beat ${next.n} "${next.title}": ${next.text.slice(0, 220)}${next.npcs.length ? ` (NPCs: ${next.npcs.join(", ")})` : ""}`,
    startFight: null,
  };
}

/** After the DM's reply: the narration may have moved the story into a later beat. */
export function pacingAfterReply(beats: Beat[], s: PacingState, narration: string, inCombat: boolean): PacingState {
  const jump = beatMentioned(beats, s.beat, narration);
  const next = jump != null ? { ...s, beat: jump, turnsInBeat: 0, nudges: 0, fought: false, forced: false } : s;
  return inCombat ? { ...next, fought: true } : next;
}

// Per-campaign state (in memory: a host restart starts pacing over at the current beat's turn count 0).
const states = new Map<string, { outline: string; beats: Beat[]; state: PacingState }>();

export function pacingFor(registry: CatalogRegistry | undefined, campaign: { id: string; catalogId?: string; dmDocs?: { outlineMarkdown?: string | null } }) {
  const outline = String(campaign.dmDocs?.outlineMarkdown ?? "");
  let got = states.get(campaign.id);
  if (!got || got.outline !== outline) {
    got = { outline, beats: parseOutline(outline, monsterNames(registry, campaign.catalogId)), state: freshPacing() };
    states.set(campaign.id, got);
  }
  return got;
}
export function savePacing(campaignId: string, state: PacingState) {
  const got = states.get(campaignId);
  if (got) got.state = state;
}
export function resetPacing() {
  states.clear();
}

/** The outline's next unfought encounter (attacking outside a fight starts it). */
export function encounterMonstersFor(_db: Db, registry: CatalogRegistry, campaign: any): { monster: string; count: number }[] {
  if (!campaign?.dmDocs?.outlineMarkdown) return [];
  const p = pacingFor(registry, campaign);
  const b = p.beats.slice(p.state.beat).find((x) => x.monsters.length) ?? null;
  return b ? b.monsters.map((m) => ({ monster: m.monster, count: m.count })) : [];
}
