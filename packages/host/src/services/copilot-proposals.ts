import { parseLooseJson } from "../ai/loose-json.js";
/**
 * Phase 5.3 — human-DM co-pilot. At a `human_copilot` table the AI never speaks to the table or
 * touches state on its own: each player action becomes a *proposal* (narration + optional check
 * + optional damage) that the human DM approves as-is, edits, or vetoes. Only an approval commits,
 * and damage is applied by the engine (sheets / tracker), never by the model.
 */
import { randomUUID } from "node:crypto";
import type { Db } from "../db/client.js";
import type { OllamaClient } from "../ai/ollama.js";
import { stripReasoning } from "../ai/ollama.js";
import { appendEvent } from "./event-log.js";
import { listCharactersForCampaign, updateCharacterHp, getCharacter } from "./characters.js";
import { describeCharacter, recentTableLog } from "../ai/character-summary.js";
import { afterTurn, buildMemoryBlock, memoryEnabled, type MemoryBlock } from "../ai/memory/service.js";
import { rememberRules } from "../ai/memory/router.js";
import { scrubPcPuppeting, rollDice } from "@tableforge/shared";
import { inspectPlayerTurn, sheetGatePrompt, narrationViolations, applySheetGateFallback } from "../ai/sheet-gate.js";

/** Engine resolution attached to every AI-drafted damage line (attack roll vs AC, or a saving throw). */
export type DamageResolution =
  | { kind: "attack"; d20: number; bonus: number; total: number; vsAc: number; hit: boolean; crit: boolean; dice: string; rolls: number[] }
  | { kind: "save"; ability: string; dc: number; d20: number; mod: number; total: number; saved: boolean; half: boolean; dice: string; rolls: number[] };
export type ProposalDamage = { target: string; amount: number; type?: string; resolution?: DamageResolution };
export type RejectedDamage = { target: string; reason: string };
export type TargetLookup = (name: string) => { name: string; ac: number | null; saveMods?: Record<string, number> } | null;

const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const clampInt = (n: any, lo: number, hi: number, d: number) => { const v = Math.round(Number(n)); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };

/**
 * The model may only *request* damage: target + damage dice + either an attack bonus or a save.
 * The engine rolls the attack vs the target's AC (or the target's save vs DC) and the damage dice.
 * Any line without a roll the engine can resolve is rejected — the model's own "amount" is never used.
 */
export function resolveDraftDamage(raw: any[], lookup: TargetLookup, rng: () => number = Math.random): { damage: ProposalDamage[]; rejected: RejectedDamage[] } {
  const damage: ProposalDamage[] = [];
  const rejected: RejectedDamage[] = [];
  const d20 = () => 1 + Math.floor(rng() * 20);
  for (const d of (Array.isArray(raw) ? raw : []).slice(0, 6)) {
    const target = String(d?.target ?? "").trim();
    if (!target) continue;
    const t = lookup(target);
    if (!t) { rejected.push({ target, reason: "unknown target" }); continue; }
    const dice = String(d?.dice ?? "").replace(/\s+/g, "");
    if (!/^\d{1,2}d\d{1,3}([+-]\d{1,2})?$/i.test(dice)) { rejected.push({ target: t.name, reason: "no damage dice — engine rolls damage, not the model" }); continue; }
    const type = d?.type ? String(d.type).slice(0, 20) : undefined;
    if (d?.save && ABIL.includes(String(d.save.ability ?? "").toLowerCase().slice(0, 3))) {
      const ability = String(d.save.ability).toLowerCase().slice(0, 3);
      const dc = clampInt(d.save.dc, 5, 30, 13);
      const mod = t.saveMods?.[ability] ?? 0;
      const r = d20();
      const total = r + mod;
      const saved = r !== 1 && (r === 20 || total >= dc);
      const half = d.save.half !== false;
      const roll = rollDice(dice, rng);
      const amount = saved ? (half ? Math.floor(roll.total / 2) : 0) : roll.total;
      damage.push({ target: t.name, amount: Math.max(0, amount), type, resolution: { kind: "save", ability, dc, d20: r, mod, total, saved, half, dice, rolls: roll.rolls } });
      continue;
    }
    if (d?.attackBonus != null && Number.isFinite(Number(d.attackBonus))) {
      if (t.ac == null) { rejected.push({ target: t.name, reason: "target AC unknown" }); continue; }
      const bonus = clampInt(d.attackBonus, -5, 20, 0);
      const r = d20();
      const crit = r === 20;
      const hit = crit || (r !== 1 && r + bonus >= t.ac);
      let amount = 0; let rolls: number[] = [];
      if (hit) {
        const m = dice.match(/^(\d+)d(\d+)(.*)$/i)!;
        const roll = rollDice(crit ? `${Number(m[1]) * 2}d${m[2]}${m[3]}` : dice, rng);
        amount = Math.max(1, roll.total); rolls = roll.rolls;
      }
      damage.push({ target: t.name, amount, type, resolution: { kind: "attack", d20: r, bonus, total: r + bonus, vsAc: t.ac, hit, crit, dice, rolls } });
      continue;
    }
    rejected.push({ target: t.name, reason: "damage with no attack roll or saving throw" });
  }
  return { damage, rejected };
}

export function resolutionLine(d: ProposalDamage): string {
  const r = d.resolution;
  if (!r) return `${d.target} -${d.amount}`;
  if (r.kind === "attack") return `${d.target}: d20 ${r.d20}${r.bonus >= 0 ? "+" : ""}${r.bonus}=${r.total} vs AC ${r.vsAc} → ${r.crit ? "CRIT " : ""}${r.hit ? `hit, ${r.dice} → ${d.amount}` : "miss"}`;
  return `${d.target}: ${r.ability.toUpperCase()} save d20 ${r.d20}${r.mod >= 0 ? "+" : ""}${r.mod}=${r.total} vs DC ${r.dc} → ${r.saved ? (r.half ? `saved, half → ${d.amount}` : "saved, no damage") : `failed, ${r.dice} → ${d.amount}`}`;
}
export type Proposal = {
  id: string;
  sessionId: string;
  campaignId: string;
  userId: string;
  playerText: string;
  status: "drafting" | "pending" | "approved" | "edited" | "vetoed" | "failed";
  narration: string;
  check: { skill: string; dc: number; who: string } | null;
  /** Set when the DM approves a proposal that named a check: the roll card is now on the player's phone. */
  checkResolution?: CheckResolution | null;
  damage: ProposalDamage[];
  rejectedDamage?: RejectedDamage[];
  reason?: string | null;
  createdAt: string;
  decidedAt?: string | null;
};

export type CheckResolution = {
  skill: string;
  dc: number;
  who: string;
  requested: boolean;
  rulingId?: string;
  card?: string;
  error?: string;
};

export const COPILOT_PENDING_LINE = "The DM is deciding…";
/** Shown to the table when the co-pilot's model is unreachable (the human DM answers instead). */
export const COPILOT_OFFLINE_LINE = "The AI helper is offline — the DM will answer you directly.";

export function checkWaitLine(check: { skill: string; dc: number; who: string }): string {
  return `The outcome waits on ${check.who}'s ${check.skill} check (DC ${check.dc}) — roll it on your phone.`;
}

export function withCheckWait(narration: string, check: { skill: string; dc: number; who: string } | null): string {
  if (!check) return narration;
  if (/outcome waits on/i.test(narration)) return narration;
  const pad = narration && !narration.endsWith("\n") ? "\n\n" : "";
  return `${narration}${pad}${checkWaitLine(check)}`;
}

function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS copilot_proposals (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, campaign_id TEXT NOT NULL, json TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL)`);
}
function save(db: Db, p: Proposal) {
  ensure(db);
  db.$client.prepare(`INSERT INTO copilot_proposals (id, session_id, campaign_id, json, status, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, status = excluded.status`).run(p.id, p.sessionId, p.campaignId, JSON.stringify(p), p.status, p.createdAt);
  return p;
}
export function getProposal(db: Db, id: string): Proposal | null {
  ensure(db);
  const r = db.$client.prepare(`SELECT json FROM copilot_proposals WHERE id = ?`).get(id) as any;
  return r ? JSON.parse(r.json) : null;
}
export function listProposals(db: Db, sessionId: string, all = false): Proposal[] {
  ensure(db);
  const rows = db.$client.prepare(`SELECT json FROM copilot_proposals WHERE session_id = ? ${all ? "" : "AND status IN ('drafting','pending','failed')"} ORDER BY created_at DESC LIMIT 30`).all(sessionId) as any[];
  return rows.map((r) => JSON.parse(r.json));
}

const SCHEMA = {
  type: "object",
  properties: {
    narration: { type: "string" },
    check: { type: ["object", "null"], properties: { skill: { type: "string" }, dc: { type: "integer" }, who: { type: "string" } } },
    damage: { type: "array", items: { type: "object", properties: { target: { type: "string" }, dice: { type: "string" }, type: { type: "string" }, attackBonus: { type: ["integer", "null"] }, save: { type: ["object", "null"], properties: { ability: { type: "string" }, dc: { type: "integer" }, half: { type: "boolean" } } } }, required: ["target", "dice"] } },
  },
  required: ["narration", "damage"],
};

/** Draft a proposal for a player's action (async; the DM sees "drafting…" until it lands). */
export async function draftProposal(db: Db, ollama: OllamaClient, args: { sessionId: string; campaignId: string; userId: string; playerText: string; campaignName: string; guidance?: string; lookupTarget?: TargetLookup; rng?: () => number }) {
  const p: Proposal = save(db, { id: randomUUID(), sessionId: args.sessionId, campaignId: args.campaignId, userId: args.userId, playerText: args.playerText, status: "drafting", narration: "", check: null, damage: [], createdAt: new Date().toISOString() });
  const party = listCharactersForCampaign(db, args.campaignId);
  const actor = party.find((c) => c.ownerUserId === args.userId);
  const names = party.map((c) => c.name);
  const sys = [
    `You are the CO-PILOT for a human Dungeon Master running "${args.campaignName}" (D&D 5e SRD). You never address the table yourself: you draft a suggestion the human DM will approve, edit or veto.`,
    "Return JSON only: narration (2-4 vivid sentences the DM could read aloud, second person to the party, never deciding what player characters say, think or feel), check (skill + DC + who, only if the outcome is uncertain, else null), damage (attacks/hazards only: each entry is target + damage dice like \"1d8+3\" + EITHER attackBonus (the engine rolls d20+bonus vs the target's AC) OR save {ability, dc, half} (the engine rolls the target's save); never give a damage number — the engine rolls everything; empty array if nobody is attacked).",
    "Never invent dice results. Narrate the attempt, not whether it hits or what they find — when a check is present the player rolls it after the DM approves, and the outcome is narrated then. Never reveal DM secrets. Damage targets must be exact names from the table.",
    `Party: ${names.join(", ") || "none"}. Acting: ${actor?.name ?? "a player"}.`,
    actor ? `Acting character sheet (authoritative): ${describeCharacter(actor as any)}` : "",
    args.guidance ? `Table guidance: ${args.guidance}` : "",
  ].filter(Boolean).join("\n");
  const copilotFindings = inspectPlayerTurn({
    playerText: args.playerText,
    character: actor as any,
    characterName: actor?.name,
    establishedText: recentTableLog(db, args.sessionId, 10),
  });
  const gate = sheetGatePrompt(copilotFindings);
  const sysWithGate = gate ? `${sys}\n\n${gate}` : sys;
  // Long-session memory: the co-pilot drafts from the same memory block the AI DM gets (whispers stay scoped to the actor).
  let mem: MemoryBlock | null = null;
  if (memoryEnabled()) {
    try {
      mem = await buildMemoryBlock(db, { campaignId: args.campaignId, sessionId: args.sessionId, userId: args.userId, characterId: actor?.id ?? null, playerText: args.playerText, dmMode: "human_copilot" });
    } catch {
      mem = null;
    }
  }
  try {
    const res = await ollama.chatCompletion({
      messages: [
        { role: "system", content: sysWithGate },
        ...(mem ? [{ role: "system" as const, content: mem.text }] : []),
        { role: "user", content: `Recent table:\n${recentTableLog(db, args.sessionId, 10)}\n\nPlayer (${actor?.name ?? "player"}): ${args.playerText}` },
      ],
      responseFormat: { type: "json_schema", json_schema: { name: "copilot_proposal", schema: SCHEMA } },
    } as any);
    const raw = stripReasoning(String(res.choices?.[0]?.message?.content ?? ""));
    let j: any;
    try {
      j = parseLooseJson(raw.replace(/^```(json)?|```$/g, "").trim());
      if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("not an object");
    } catch {
      j = { narration: raw, damage: [] };
    }
    let narration = scrubPcPuppeting(String(j.narration ?? "").trim(), names).text.slice(0, 2000);
    if (copilotFindings.length) {
      const v = narrationViolations(narration, copilotFindings);
      if (v.length) narration = applySheetGateFallback(narration, v).slice(0, 2000);
    }
    const check = j.check && j.check.skill ? { skill: String(j.check.skill).slice(0, 40), dc: Math.max(5, Math.min(30, Number(j.check.dc) || 12)), who: String(j.check.who ?? actor?.name ?? "") } : null;
    const lookup: TargetLookup = args.lookupTarget ?? ((name) => {
      const pc = party.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (!pc) return null;
      const s: any = pc.sheet;
      const mods: Record<string, number> = {};
      for (const a of ABIL) mods[a] = Math.floor(((Number(s.abilities?.[a]) || 10) - 10) / 2);
      return { name: pc.name, ac: s.ac != null ? Number(s.ac) : null, saveMods: mods };
    });
    const { damage, rejected } = resolveDraftDamage(j.damage, lookup, args.rng);
    return save(db, { ...p, status: "pending", narration, check, damage, rejectedDamage: rejected });
  } catch (e: any) {
    return save(db, { ...p, status: "failed", reason: String(e?.message ?? e).slice(0, 200) });
  }
}

export type RequestCheckFn = (args: { character: string; check: string; dc: number; reason?: string }) => { ok: true; rulingId?: string; card?: string } | { ok: false; error: string };
export type ApplyHooks = {
  damageCombatant: (campaignId: string, name: string, amount: number) => boolean;
  /** When a proposal names a skill check, put the roll card on the player's phone. Players roll their own checks. */
  requestCheck?: RequestCheckFn;
};

/** The DM's decision. Approve/edit commits narration + engine damage; a named check becomes a roll card; veto commits nothing. */
export function decideProposal(db: Db, id: string, decision: { action: "approve" | "veto"; narration?: string; damage?: ProposalDamage[]; reason?: string; userId: string }, hooks: ApplyHooks) {
  const p = getProposal(db, id);
  if (!p) throw new Error("Proposal not found");
  const at = new Date().toISOString();
  if (decision.action === "veto") {
    if (p.status !== "pending" && p.status !== "failed") throw new Error(`Proposal is ${p.status}`);
    appendEvent(db, p.sessionId, "copilot_veto", { proposalId: p.id, reason: decision.reason ?? null, byUserId: decision.userId });
    return { proposal: save(db, { ...p, status: "vetoed", reason: decision.reason ?? null, decidedAt: at }), applied: [] as string[] };
  }
  if (p.status !== "pending") throw new Error(`Proposal is ${p.status}`);
  const damage = (decision.damage ?? p.damage).map((d) => ({ ...d, amount: Math.max(0, Math.round(Number(d.amount) || 0)) })).filter((d) => d.amount > 0);
  const edited = decision.narration != null && decision.narration.trim() !== p.narration.trim() || decision.damage != null && JSON.stringify(decision.damage) !== JSON.stringify(p.damage);
  let checkResolution: CheckResolution | null = null;
  if (p.check) {
    if (hooks.requestCheck) {
      const out = hooks.requestCheck({ character: p.check.who, check: p.check.skill, dc: p.check.dc, reason: p.playerText.slice(0, 80) });
      checkResolution = out.ok
        ? { ...p.check, requested: true, rulingId: out.rulingId, card: out.card }
        : { ...p.check, requested: false, error: out.error };
    } else {
      checkResolution = { ...p.check, requested: false, error: "no requestCheck hook" };
    }
  }
  const narration = withCheckWait((decision.narration ?? p.narration).trim(), checkResolution?.requested ? p.check : null);
  const applied: string[] = [];
  const party = listCharactersForCampaign(db, p.campaignId);
  for (const d of damage) {
    if (hooks.damageCombatant(p.campaignId, d.target, d.amount)) { applied.push(`${d.target} -${d.amount}`); continue; }
    const pc = party.find((c) => c.name.toLowerCase() === d.target.toLowerCase());
    if (pc) {
      updateCharacterHp(db, pc.id, -d.amount);
      applied.push(`${pc.name} -${d.amount} (now ${getCharacter(db, pc.id)?.sheet.currentHp})`);
    }
  }
  if (narration) appendEvent(db, p.sessionId, "assistant_message", { text: narration, copilot: true, approvedBy: decision.userId, edited });
  appendEvent(db, p.sessionId, "copilot_approved", { proposalId: p.id, edited, damage: applied, rolls: damage.filter((d) => d.resolution).map(resolutionLine), check: p.check, checkResolution });
  // Only what the human DM approved becomes memory (fact replacements that conflict are flagged to them).
  if (memoryEnabled()) {
    const speaker = party.find((c) => c.ownerUserId === p.userId)?.name ?? null;
    const remember = rememberRules(p.playerText, party.map((c) => c.name));
    void afterTurn(db, null, { campaignId: p.campaignId, sessionId: p.sessionId, userId: p.userId, speaker, playerText: p.playerText, assistantText: narration, toolNames: [], dmMode: "human_copilot", route: { groups: ["core"], needsRoll: false, recall: "none", remember, backend: "copilot", ms: 0 } }).catch(() => {});
  }
  return { proposal: save(db, { ...p, status: edited ? "edited" : "approved", narration, damage, checkResolution, decidedAt: at }), applied, checkResolution };
}