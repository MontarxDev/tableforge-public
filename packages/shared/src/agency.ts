/**
 * Player agency guard (Phase 3.2). The DM narrates the world; the players decide what their own
 * characters say, do, think and feel. After every DM reply the host runs `scrubPcPuppeting`: it
 * drops sentences where the narrator voices a player character (dialogue tags, `<npc>` lines with
 * a PC's name, first-person "Let's…" lines), decides for them ("Rhea decides to…") or dictates an
 * emotion ("you feel terrified"). Lines the acting player actually declared this turn are kept.
 */

export type AgencyHit = { sentence: string; who: string; why: "voice" | "decision" | "feeling" | "first_person" };
export type AgencyResult = { text: string; removed: AgencyHit[] };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SPEECH = "says|said|say|replies|replied|reply|shouts|shouted|whispers|whispered|asks|asked|answers|answered|exclaims|exclaimed|mutters|muttered|murmurs|murmured|calls out|called out|cries|cried|yells|yelled|snaps|snapped|growls|growled|declares|declared|insists|insisted|agrees|agreed|tells|told|adds|added|offers to|promises|promised";
const DECIDE = "(?:decides?|decided|chooses?|chose|resolves?|resolved|elects?|elected|opts?|opted|vows?|vowed) to|makes up (?:his|her|their) mind";
const FEEL_EMOTION =
  "afraid|scared|terrified|frightened|angry|furious|enraged|sad|happy|joyful|relieved|guilty|ashamed|brave|confident|determined|hopeful|nervous|anxious|uneasy|reassured|compelled|a surge of (?:courage|anger|fear|hope|dread|determination|pride|rage|guilt|shame|resolve)|a pang of (?:guilt|fear|regret|sorrow|doubt)|your resolve|your heart (?:soar|sink|swell)";
const THINK = "thinks|thought|realizes|realized|wonders|wondered|knows in (?:his|her|their) heart|feels|felt";

/** Words of a quote that also appear in the player's own line (≥ 60% → they said it). */
function playerSaidIt(quote: string, playerText: string): boolean {
  const words = quote.toLowerCase().match(/[a-z']{3,}/g) ?? [];
  if (!words.length) return true;
  const said = new Set(playerText.toLowerCase().match(/[a-z']{3,}/g) ?? []);
  return words.filter((w) => said.has(w)).length / words.length >= 0.6;
}

/**
 * Strip PC-puppeting from a DM reply (raw text, `<npc>` markup allowed).
 * `pcNames` are the table's player characters; `acting` is the character whose player just spoke
 * (their own declared words/actions may be restated); `playerText` is what that player wrote.
 */
export function scrubPcPuppeting(raw: string, pcNames: string[], opts: { acting?: string | null; playerText?: string } = {}): AgencyResult {
  const removed: AgencyHit[] = [];
  let text = String(raw ?? "");
  const names = [...new Set(pcNames.filter((n) => n && n.trim().length >= 2))];
  const firsts = new Map<string, string>(); // alias (full or first name) → full name
  for (const n of names) {
    firsts.set(n.toLowerCase(), n);
    const first = n.split(/\s+/)[0];
    if (first.length >= 3) firsts.set(first.toLowerCase(), n);
  }
  const alias = [...firsts.keys()].sort((a, b) => b.length - a.length).map(esc);
  const playerText = opts.playerText ?? "";
  const acting = opts.acting ? opts.acting.toLowerCase() : null;

  // 1) <npc name="Rhea">…</npc>: the narrator voicing a PC.
  text = text.replace(/<npc\b[^>]*\bname\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/npc>/gi, (all, nm: string, inner: string) => {
    const full = firsts.get(String(nm).toLowerCase().trim()) ?? firsts.get(String(nm).toLowerCase().trim().split(/\s+/)[0]);
    if (!full) return all;
    if (acting && full.toLowerCase() === acting && playerSaidIt(inner, playerText)) return inner; // their own words, unvoiced
    removed.push({ sentence: inner.trim().slice(0, 200), who: full, why: "voice" });
    return "";
  });
  if (!alias.length) return { text: text.replace(/[ \t]{2,}/g, " ").trim(), removed };

  // Protect the remaining NPC lines: they never count as PC speech.
  const kept: string[] = [];
  text = text.replace(/<npc\b[^>]*>[\s\S]*?<\/npc>/gi, (m) => `\u0000${kept.push(m) - 1}\u0000`);

  const nameRe = `(?:${alias.join("|")})`;
  const speechRe = new RegExp(`^[^.!?"“”]{0,40}?\\b(?:${SPEECH})\\b`, "i");
  const speechWords = new RegExp(`\\b(?:${SPEECH})\\b`, "gi");
  const nameGlobal = new RegExp(`\\b(${nameRe})\\b`, "gi");
  const OBJECT_BEFORE = /\b(?:at|to|toward|towards|with|for|from|on|over|behind|beside|past|near|tells|asks|hands|gives|offers|shows|warns|thanks|greets|eyes|watches|studies|ignores|answers|and|of|about)\s+$/i;
  /** A PC as the subject of a speech verb ("Tomas grins and says…"), not its object ("Marta looks at Tomas and says…"). */
  const voiceMatch = (narration: string): RegExpMatchArray | null => {
    for (const m of narration.matchAll(nameGlobal)) {
      const before = narration.slice(Math.max(0, (m.index ?? 0) - 16), m.index ?? 0);
      if (OBJECT_BEFORE.test(before)) continue;
      const after = narration.slice((m.index ?? 0) + m[0].length);
      const sp = after.match(speechRe);
      // Another named subject between the PC and the verb ("Tomas watches as Marta says") → not the PC.
      if (sp && !/\b(?:as|while|when|who|whom|whose)\b|\b[A-Z][a-z]{2,}\b/.test(after.slice(0, sp[0].length).replace(speechWords, ""))) return m;
    }
    return null;
  };
  const quoteAfterRe = new RegExp(`["“][^"”]{2,}["”]\\s*,?\\s*(${nameRe})\\b\\s+(?:${SPEECH})\\b`, "i");
  const decideRe = new RegExp(`\\b(${nameRe}|you)\\s+(?:(?:suddenly|quickly|finally|then|now|silently)\\s+)?(?:${DECIDE})\\b`, "i");
  const feelRe = new RegExp(`\\b(${nameRe}|you)\\s+(?:(?:suddenly|now|still|already)\\s+)?(?:feels?|felt|are|grows?|becomes?|is)\\s+(?:suddenly\\s+|very\\s+|deeply\\s+|strangely\\s+|utterly\\s+|oddly\\s+)?(?:${FEEL_EMOTION})\\b`, "i");
  const thinkRe = new RegExp(`\\b(${nameRe})\\s+(?:(?:suddenly|briefly|silently)\\s+)?(?:${THINK})\\s+(?:that|of|about|how|it|this)\\b`, "i");
  const firstPersonRe = /^\s*(?:let'?s\b|let us\b|we(?:\s+(?:should|could|need|must|will|can)\b|'ll\b)|i(?:\s+(?:will|think|want|say|agree|suggest)\b|'ll\b))/i;

  const who = (m: RegExpMatchArray | null) => {
    const k = String(m?.[1] ?? "").toLowerCase();
    return k === "you" ? "you" : firsts.get(k) ?? k;
  };
  const isActing = (w: string) => Boolean(acting) && w.toLowerCase() === acting;

  const parts = text.split(/(?<=[.!?…]["”’']?)(\s+)/);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (i % 2 === 1) {
      out.push(seg);
      continue;
    }
    const narration = seg.replace(/\u0000\d+\u0000/g, " ");
    let hit: AgencyHit | null = null;
    const quotes = [...narration.matchAll(/["“]([^"”]{2,})["”]/g)].map((m) => m[1]);
    let m = (/\u0000/.test(seg) && !quotes.length ? null : voiceMatch(narration)) ?? narration.match(quoteAfterRe);
    if (m) {
      const w = who(m);
      // The acting player's own declared line may be restated ("Tomas asks Marta about Wendel").
      const ownLine = isActing(w) && (quotes.length ? quotes.every((q) => playerSaidIt(q, playerText)) : true);
      if (!ownLine) hit = { sentence: seg.trim(), who: w, why: "voice" };
    }
    if (!hit && (m = narration.match(decideRe))) {
      const w = who(m);
      if (!(isActing(w) && playerSaidIt(narration, playerText))) hit = { sentence: seg.trim(), who: w, why: "decision" };
    }
    if (!hit && (m = narration.match(feelRe))) hit = { sentence: seg.trim(), who: who(m), why: "feeling" };
    if (!hit && (m = narration.match(thinkRe))) hit = { sentence: seg.trim(), who: who(m), why: "feeling" };
    if (!hit && firstPersonRe.test(narration.replace(/^\s+/, "")) && !/\u0000/.test(seg)) hit = { sentence: seg.trim(), who: "narrator", why: "first_person" };
    if (hit) {
      removed.push({ ...hit, sentence: hit.sentence.replace(/\u0000\d+\u0000/g, "…").slice(0, 200) });
      // Keep any NPC line that rode in the same sentence.
      const npcs = [...seg.matchAll(/\u0000\d+\u0000/g)].map((x) => x[0]).join(" ");
      out.push(npcs);
      continue;
    }
    out.push(seg);
  }
  let result = out.join("").replace(/\u0000(\d+)\u0000/g, (_m, n) => kept[Number(n)] ?? "");
  result = result.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").replace(/^\s+|\s+$/g, "");
  return { text: result, removed };
}

/** Prompt rules the DM gets every turn (kept short for small local models). */
export const AGENCY_RULES = [
  "PLAYER AGENCY (hard rule): the players alone decide what their characters say, do, think and feel.",
  "Never write a player character's dialogue (no quotes in their mouth, no npc tags with their names), never decide their next action, never tell them how they feel inside.",
  "Narrate the world, the NPCs and the results of what the players already declared; then stop and hand the choice back.",
  "Address the table in second person for what they perceive (\"the cold bites your fingers\"), never for choices (\"you decide to…\").",
].join(" ");
