/**
 * Engine-owned numbers in narration (Phase 3 smoke fixes). The LLM narrates; the engine rolls.
 * Two leaks seen live on gemma4:12b:
 *  - right after a roll card goes up, the narrator "taps Roll" for the player and invents the result
 *    ("*Tomas taps the roll button.* **Roll result: 18 (Success)**") — the real roll was a 4;
 *  - after start_encounter it re-rolls initiative itself and prints a made-up order.
 * These scrubs drop exactly those sentences / lines; everything else is left alone.
 */

export type GuardHit = { sentence: string; why: "roll_outcome" | "initiative" };

const NUMBER_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17",
  eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60",
  seventy: "70", eighty: "80", ninety: "90", hundred: "100",
};

/** Ordinary words a montage may capitalise. A capitalised token that is neither one of these nor a name from the log is an invented person. */
const COMMON = new Set(
  `a an the this that these those then there their they them he she her his hers its it we you your our and or but if so as at by for from in into of on onto to with without over under again still just not no nor too very also when while after before until about across against around between during within upon up down out off back away here now both each few more most other some such only own same than can will should could would may might must shall did does has have had was were been being are is i me my him us let lets
  hit hits hitting miss misses missed damage damages damaged force fire cold acid poison thunder lightning necrotic psychic radiant slashing piercing bludgeoning
  blood steel blade blades sword swords spell spells dart darts arrow arrows missile missiles round rounds critical crit down standing bloodied
  magic shortsword scimitar dagger staff bolt flame wound wounds crew
  through behind beside near next last first second third another every all none never always even already
  what which who whose whom how why where
  strikes strike struck slam slams cuts cut follows follow reel reels staggers stagger finds find lands land`.split(/\s+/).filter(Boolean),
);

function stemsOf(word: string): string[] {
  const low = word.toLowerCase().replace(/['’]s$/, "");
  const out = [low];
  if (low.endsWith("es") && low.length > 4) out.push(low.slice(0, -2));
  if (low.endsWith("s") && !low.endsWith("ss") && low.length > 3) out.push(low.slice(0, -1));
  return out;
}

function allowedNames(log: string): Set<string> {
  const set = new Set<string>();
  for (const m of log.matchAll(/[A-Za-z][A-Za-z'’]*/g)) for (const s of stemsOf(m[0])) set.add(s);
  return set;
}

/**
 * After a simultaneous round, narration may only use names and damage numbers from the engine beats.
 * Case, possessives, simple plurals, and number words ("eight damage") count as the log's own facts.
 * Prose with no damage figure is fine. An invented name, or a damage figure the log doesn't have, is replaced
 * with the beats.
 */
export function alignRoundNarration(beats: string[], prose: string): { ok: boolean; text: string } {
  const log = beats.join("\n");
  const allowed = allowedNames(log);
  const numbers = new Set([...log.matchAll(/\b(\d+)\b/g)].map((m) => m[1]));
  const factual = beats.map((b) => b.replace(/^\d+\.\s*/, "").trim()).filter(Boolean).join(" ");
  const text = String(prose ?? "");
  const names = [...text.matchAll(/\b[A-Z][A-Za-z'’]*/g)].map((m) => m[0]);
  const badName = names.some((n) => !stemsOf(n).some((s) => COMMON.has(s) || allowed.has(s) || NUMBER_WORDS[s]));
  const numberWord = Object.keys(NUMBER_WORDS).join("|");
  const badDamage = [...text.matchAll(new RegExp(`\\b(\\d+|${numberWord})\\s+(?:[a-z]+\\s+)?damage\\b`, "gi"))].some((m) => {
    const raw = m[1].toLowerCase();
    const n = /^\d+$/.test(raw) ? raw : NUMBER_WORDS[raw];
    return Boolean(n) && !numbers.has(n);
  });
  if (!text.trim() || badName || badDamage) return { ok: false, text: factual || "The round resolves as the engine recorded it." };
  return { ok: true, text: prose };
}

/** A clean getaway, not an attempt ("tries to flee") and not a failure ("can't escape"). */
export function claimsCleanEscape(text: string): boolean {
  const s = String(text ?? "");
  if (/\b(?:can't|cannot|couldn't|unable to|fail(?:s|ed)? to|tries to|try to|trying to|if (?:they|you|we))\b/i.test(s)) return false;
  return /\b(?:get(?:s)? away|got away|escape[sd] (?:into|through|the|down|out)|make(?:s)? (?:their|it) (?:escape|away)|the fight is over|break(?:s)? free and (?:run|flee))\b/i.test(s);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function sentences(text: string): string[] {
  return text.match(/[^.!?\n]+(?:[.!?]+["”’)*_]*|\n+|$)/g) ?? [text];
}

/**
 * A roll card is waiting on `pcName`'s phone: no sentence may roll for them, show a result, or
 * decide success / failure. The setup line ("The stones are slick — one slip and you fall.") stays.
 */
export function scrubPendingRollOutcome(raw: string, pcName: string): { text: string; removed: GuardHit[] } {
  const removed: GuardHit[] = [];
  const name = String(pcName ?? "").trim();
  const first = name.split(/\s+/)[0] ?? name;
  const who = name ? `(?:${esc(name)}|${esc(first)}|you)` : "you";
  const bad = [
    new RegExp(`\\b${who}\\b[^.!?\\n]{0,30}\\b(?:taps?|tapped|hits?|presses?|pressed)\\b[^.!?\\n]{0,20}\\b(?:roll|button|phone|die|dice)\\b`, "i"),
    new RegExp(`\\b${who}\\b[^.!?\\n]{0,20}\\b(?:rolls?|rolled)\\b[^.!?\\n]{0,20}(?:\\d|a natural|the (?:die|dice|d20))`, "i"),
    /\broll(?:ed)?\s*(?:result|total)\b|\bresult\s*:\s*\*{0,2}\s*\d/i,
    /\b(?:natural|nat)\s*(?:20|1|one|twenty)\b/i,
    /\*\*\s*(?:success|failure|critical(?: success| failure| hit)?|fail(?:ed)?)\s*!?\s*\*\*/i,
    /\(\s*(?:success|failure|fail(?:ed)?|passed)\s*\)/i,
  ];
  // "succeeds / fails" only when stated as fact (not "if you fail, you fall").
  const verdict = new RegExp(`\\b${who}\\b[^.!?\\n]{0,40}\\b(?:succeeds?|succeeded|fails?|failed|passes|passed)\\b`, "i");
  const conditional = /\b(?:if|should|could|might|would|unless|whether|or)\b/i;
  const out: string[] = [];
  for (const s of sentences(String(raw ?? ""))) {
    if (s.trim() && (bad.some((re) => re.test(s)) || (verdict.test(s) && !conditional.test(s)))) removed.push({ sentence: s.trim().slice(0, 200), why: "roll_outcome" });
    else out.push(s);
  }
  return { text: out.join("").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim(), removed };
}

/** Narrated initiative orders / numbers (the tracker on every screen is the truth). */
export function scrubInitiativeList(raw: string): { text: string; removed: GuardHit[] } {
  const removed: GuardHit[] = [];
  const lines = String(raw ?? "").split("\n");
  const keep: string[] = [];
  let inList = false;
  for (const line of lines) {
    const t = line.trim();
    const header = /initiative/i.test(t) && (/:\s*\**\s*$/.test(t) || /^\W*initiative(?: order)?\W*$/i.test(t));
    if (header) {
      inList = true;
      removed.push({ sentence: t.slice(0, 200), why: "initiative" });
      // "Three goblins burst out. **Initiative:**" keeps the story part of the line.
      const pre = line.replace(/[*_\s]*(?:roll(?:ing)? for )?initiative(?: order)?[*_\s]*:?[*_\s]*$/i, "").trimEnd();
      if (pre.trim()) keep.push(pre);
      continue;
    }
    if (inList && /^\s*(?:\d+[.)]|[-*•])\s+/.test(line) && /\d/.test(t.replace(/^\s*\d+[.)]/, ""))) {
      removed.push({ sentence: t.slice(0, 200), why: "initiative" });
      continue;
    }
    if (inList && !t) continue;
    inList = false;
    // Inline: "Initiative: Goblin 22, Tomas 21, …" or "(initiative 17)".
    if (/initiative/i.test(t) && (t.match(/\d+/g)?.length ?? 0) >= 2) {
      const kept = sentences(line).filter((s) => {
        const hit = /initiative/i.test(s) && (s.match(/\d+/g)?.length ?? 0) >= 1;
        if (hit) removed.push({ sentence: s.trim().slice(0, 200), why: "initiative" });
        return !hit;
      });
      keep.push(kept.join(""));
      continue;
    }
    keep.push(line);
  }
  return { text: keep.map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}
