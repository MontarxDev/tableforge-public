import type { Db } from "../../db/client.js";
import { listEvents } from "../../services/event-log.js";
import { listCharactersForCampaign } from "../../services/characters.js";
import { listCanon } from "../../services/canon.js";
import { clockLine, listClocks, listItems, visibleOnTurn } from "./store.js";
import { estimateTokens, memoryBudget } from "./tokens.js";

/**
 * Long-session memory M2: the per-turn memory block. Stable section headers (the v7 fine-tune learns them):
 *   ## SCENE CARD · ## PRESENT · ## PARTY · ## ACTIVE QUESTS · ## SESSION SO FAR · ## RECALLED · ## RECENT TABLE
 * RECENT TABLE is verbatim lines from ALL players (not just the speaker), newest kept first under budget.
 * Privacy (approved default): a DM whisper is only ever shown on its recipient's own turns.
 */
export type PartyMember = { id: string; name: string; ownerUserId: string; sheet: any };
export type WindowLine = { seq: number; who: string; text: string; userId: string | null; private: boolean };

export function recentLines(db: Db, sessionId: string, campaignId: string, viewerUserId: string | null, opts: { maxEvents?: number } = {}): WindowLine[] {
  let pcs: PartyMember[] = [];
  try {
    pcs = listCharactersForCampaign(db, campaignId) as any;
  } catch {
    pcs = [];
  }
  const byUser = new Map<string, string>();
  for (const p of pcs) if (!byUser.has(p.ownerUserId)) byUser.set(p.ownerUserId, p.name);
  const evs = tailEvents(db, sessionId, opts.maxEvents ?? 400);
  const out: WindowLine[] = [];
  for (const e of evs) {
    const p: any = e.payload ?? {};
    if (e.kind === "player_message" && typeof p.text === "string") {
      out.push({ seq: e.seq, who: byUser.get(p.userId) ?? "Player", text: p.text, userId: p.userId ?? null, private: false });
    } else if (e.kind === "assistant_message" && typeof p.text === "string") {
      // A DM reply that drew on one player's private memory is scoped to that player (privacy fix).
      if (p.privateTo) {
        if (viewerUserId && p.privateTo === viewerUserId) out.push({ seq: e.seq, who: "DM (to you, private)", text: p.text, userId: p.privateTo, private: true });
      } else out.push({ seq: e.seq, who: "DM", text: p.text, userId: null, private: false });
    } else if (e.kind === "dm_whisper" && typeof p.text === "string") {
      if (viewerUserId && p.toUserId === viewerUserId) out.push({ seq: e.seq, who: `DM (whisper to ${byUser.get(p.toUserId) ?? "you"})`, text: p.text, userId: p.toUserId, private: true });
    }
  }
  return out;
}

/** Newest-first under a token budget, then back in order. Long DM replies are clipped, player lines kept whole. */
/** A DM reply that parrots the engine's note instructions (then gets copied by the next answer). */
const ECHO = /MEMORY NOTES|answer is in these notes|state it plainly|engine-kept/i;
const ABSTAINED = /\b(?:don'?t|do not|can'?t|cannot) (?:remember|recall)\b|\b(?:don'?t|do not) know (?:any|of any|anything)\b|\bno secrets?\b|no memory of|notes[^.]{0,40}\b(?:silent|do not contain|don't contain)/i;
export function recentSection(lines: WindowLine[], budgetTokens: number, skipLastPlayerText?: string): string {
  const picked: string[] = [];
  let used = 0;
  let skipped = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    // The current player message is pinned separately (the user message); don't double it.
    if (!skipped && skipLastPlayerText && l.who !== "DM" && l.text === skipLastPlayerText) {
      skipped = true;
      continue;
    }
    // A DM "I don't remember that" carries no facts, and the small DM copies it into the next answer
    // (back-to-back memory questions all came back "the notes are silent on that name"). Leave it out.
    if (l.who.startsWith("DM") && (ABSTAINED.test(l.text) || ECHO.test(l.text))) continue;
    const text = l.who.startsWith("DM") ? clip(l.text, 600) : clip(l.text, 1200);
    const line = `${l.who}: ${text.replace(/\s+/g, " ")}`;
    const t = estimateTokens(line) + 2;
    if (used + t > budgetTokens) break;
    used += t;
    picked.push(line);
  }
  if (!picked.length) return "";
  return ["## RECENT TABLE (verbatim, oldest first; every player, not only the speaker)", ...picked.reverse()].join("\n");
}

/** Last N events without loading a six-hour log every turn. */
function tailEvents(db: Db, sessionId: string, n: number): Array<{ seq: number; kind: string; payload: any }> {
  try {
    const rows = db.$client.prepare(`SELECT seq, kind, payload_json FROM event_log WHERE session_id = ? AND kind IN ('player_message','assistant_message','dm_whisper') ORDER BY seq DESC LIMIT ?`).all(sessionId, n) as any[];
    return rows.reverse().map((r) => ({ seq: r.seq, kind: r.kind, payload: JSON.parse(r.payload_json) }));
  } catch {
    return listEvents(db, sessionId).slice(-n) as any;
  }
}

export function partySection(db: Db, campaignId: string, speakerCharacterId: string | null): string {
  let pcs: PartyMember[] = [];
  try {
    pcs = listCharactersForCampaign(db, campaignId) as any;
  } catch {
    return "";
  }
  if (!pcs.length) return "";
  return [
    "## PARTY (one line per PC; the speaker's full sheet is under Active player character)",
    ...pcs.map((p) => {
      const s = p.sheet ?? {};
      const cls = [s.classSlug, s.level ? `L${s.level}` : ""].filter(Boolean).join(" ");
      const cond = s.conditions?.length ? `, ${s.conditions.join("/")}` : "";
      return `- ${p.name}${p.id === speakerCharacterId ? " (speaking now)" : ""}: ${cls || "adventurer"}, HP ${s.currentHp ?? "?"}/${s.maxHp ?? "?"}, AC ${s.ac ?? "?"}${cond}`;
    }),
  ].join("\n");
}

/** Real scene card (replaces "last DM reply cut to 500 chars"): place, mood, present NPCs, last beat. */
export function sceneCardSections(db: Db, campaignId: string, sessionId: string, opts: { mood?: string | null; lines: WindowLine[]; lastBeat?: string }): { card: string; present: string; npcNames: string[] } {
  let canon: ReturnType<typeof listCanon> = [];
  try {
    canon = listCanon(db, campaignId);
  } catch {
    canon = [];
  }
  const place = [...canon].reverse().find((e) => e.kind === "place" && e.status === "current");
  // Last set_scene title in this session wins if newer than the ledger.
  let sceneTitle: string | null = null;
  let sceneDesc = "";
  try {
    const rows = db.$client.prepare(`SELECT seq, kind, payload_json FROM event_log WHERE session_id = ? AND kind = 'tool_result' AND (payload_json LIKE '%"set_scene"%' OR payload_json LIKE '%"adventure_scene"%') ORDER BY seq DESC LIMIT 1`).all(sessionId) as any[];
    for (const e of rows.map((r) => ({ kind: r.kind, payload: JSON.parse(r.payload_json) }))) {
      const p: any = e.payload;
      if (e.kind === "tool_result" && (p?.name === "set_scene" || p?.name === "adventure_scene") && p?.args) {
        sceneTitle = String(p.args.title ?? p.result?.title ?? sceneTitle ?? "");
        sceneDesc = String(p.args.description ?? "");
      }
    }
  } catch {
    /* no events */
  }
  const npcs = canon.filter((e) => e.kind === "npc").map((e) => ({ name: String((e.data as any)?.name ?? ""), text: e.text, status: e.status })).filter((n) => n.name);
  const recentText = opts.lines.slice(-12).map((l) => l.text).join(" ").toLowerCase();
  const present = npcs.filter((n) => recentText.includes(n.name.toLowerCase())).slice(0, 10);
  const where = sceneTitle || (place ? place.text.replace(/^The party is at /, "").replace(/\.$/, "") : "");
  const card = [
    "## SCENE CARD (where the party is right now — keep narration here, with these people)",
    `- Place: ${where || "not set yet"}${sceneDesc ? ` — ${clip(sceneDesc, 200)}` : ""}`,
    opts.mood ? `- Mood: ${opts.mood}` : "",
    opts.lastBeat ? `- Last beat: ${clip(opts.lastBeat.replace(/\s+/g, " "), 360)}` : "",
  ].filter(Boolean).join("\n");
  const presentTxt = present.length
    ? ["## PRESENT (NPCs in this scene; only they answer — anyone else is a new, unnamed stranger)", ...present.map((n) => `- ${n.name}: ${clip(n.text, 140)}${n.status ? ` [${n.status}]` : ""}`)].join("\n")
    : "## PRESENT\n- No named NPC is in this scene. A stranger who speaks is someone new — not anyone from elsewhere.";
  return { card, present: presentTxt, npcNames: npcs.map((n) => n.name) };
}

export function questsSection(db: Db, campaignId: string, viewerUserId: string | null): string {
  let canon: ReturnType<typeof listCanon> = [];
  try {
    canon = listCanon(db, campaignId);
  } catch {
    canon = [];
  }
  const quests = canon.filter((e) => e.kind === "quest" && (e.status ?? "active") === "active");
  const clocks = listClocks(db, campaignId, viewerUserId);
  if (!quests.length && !clocks.length) return "";
  return ["## ACTIVE QUESTS & CLOCKS", ...quests.slice(-12).map((q) => `- ${clip(q.text, 180)}`), ...clocks.map(clockLine)].join("\n");
}

export function synopsisSection(db: Db, campaignId: string, viewerUserId: string | null): string {
  const items = listItems(db, campaignId, { kinds: ["synopsis", "summary"] }).filter((i) => visibleOnTurn(i.visibility, viewerUserId));
  const syn = [...items].reverse().find((i) => i.kind === "synopsis");
  const lastScene = [...items].reverse().find((i) => i.kind === "summary");
  if (!syn && !lastScene) return "";
  return ["## SESSION SO FAR", syn ? `- Story so far: ${syn.text}` : "", lastScene ? `- Previous scene: ${lastScene.text}` : ""].filter(Boolean).join("\n");
}

/** Bible/outline digest: capped so a long bible can't eat the window (the full text stays in the DM panel). */
export function digest(markdown: string, budgetTokens: number): string {
  if (!markdown) return "";
  const max = Math.floor(budgetTokens * 3.6);
  if (markdown.length <= max) return markdown;
  // Keep headings + first lines of each section, then cut.
  const lines = markdown.split("\n");
  const keep: string[] = [];
  let used = 0;
  let sinceHeading = 0;
  for (const l of lines) {
    const isH = /^#{1,4}\s/.test(l);
    sinceHeading = isH ? 0 : sinceHeading + 1;
    if (!isH && sinceHeading > 3) continue;
    if (used + l.length + 1 > max) break;
    keep.push(l);
    used += l.length + 1;
  }
  return keep.join("\n") + "\n(…digest; ask the human DM or use recall for details not shown.)";
}

export function clip(s: string, n: number) {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

export { memoryBudget };
