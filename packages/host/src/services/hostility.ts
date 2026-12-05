/**
 * NPC attitude is separate from fight side. A friendly or neutral NPC turns hostile
 * only when the party attacks it, aims a harmful spell at it, actually harms it,
 * or the DM calls set_disposition. Area spillover without harm does not.
 */
import { appendEvent } from "./event-log.js";
import { getActiveMap, saveMap } from "./battlemap.js";
import { combatAddCombatant, getCombat, mutateCombat } from "./combat.js";
import { getTableSettings } from "./table-settings.js";
import type { Db } from "../db/client.js";

export type NpcDisposition = "friendly" | "neutral" | "hostile";

export function aggressionTurnsHostile(input: {
  disposition: NpcDisposition | null;
  kind?: string | null;
  /** The party named this creature (an attack, or a chosen spell target). */
  targeted: boolean;
  harmful: boolean;
  /** Hit points were lost or a harmful condition landed. */
  harmed: boolean;
}): boolean {
  if (input.kind === "pc") return false;
  if (input.disposition === "hostile") return false;
  // A monster already in the fight with no attitude is an enemy, not a neutral bystander.
  if (input.disposition == null && input.kind === "monster") return false;
  if (input.targeted && input.harmful) return true;
  if (!input.targeted && input.harmed) return true;
  return false;
}

function logLine(db: Db, sessionId: string | null | undefined, text: string) {
  if (!sessionId) return;
  try { appendEvent(db, sessionId, "disposition", { text }); } catch { /* log is best-effort */ }
}

/** Flip one token and its combatant. Joins the fight on the enemy side when it becomes hostile. */
export function applyDisposition(
  db: Db,
  campaignId: string,
  combatId: string | null,
  sessionId: string | null | undefined,
  tokenId: string,
  disposition: NpcDisposition,
): { name: string; turned: boolean } | null {
  const map = getActiveMap(db, campaignId);
  const tok = map?.tokens.find((t) => t.id === tokenId || t.combatantId === tokenId || t.name === tokenId);
  if (!map || !tok || tok.kind === "pc") return null;
  const prev = tok.disposition ?? (tok.kind === "npc" ? "neutral" : null);
  const turned = disposition === "hostile" && prev !== "hostile";
  const side = disposition === "hostile" ? "enemy" as const : disposition === "friendly" ? "ally" as const : tok.side;
  saveMap(db, {
    ...map,
    tokens: map.tokens.map((t) => (t.id === tok.id ? { ...t, disposition, ...(side ? { side } : {}) } : t)),
  }, "disposition");
  if (combatId && getCombat(combatId)) {
    const cid = tok.combatantId;
    const existing = cid ? getCombat(combatId)!.combatants.find((c) => c.id === cid) : getCombat(combatId)!.combatants.find((c) => c.name === tok.name);
    if (existing) {
      mutateCombat(combatId, (s) => ({
        ...s,
        combatants: s.combatants.map((c) => (c.id === existing.id ? { ...c, disposition, side: side ?? c.side } : c)),
      }));
    } else if (disposition === "hostile") {
      const id = tok.combatantId || tok.id;
      combatAddCombatant(combatId, {
        id, name: tok.name, initiative: 10, hp: tok.hp ?? tok.maxHp ?? 10, maxHp: tok.maxHp ?? tok.hp ?? 10,
        isPc: false, monsterSlug: tok.monsterSlug ?? null, side: "enemy", disposition: "hostile", group: tok.group ?? null,
      });
      const fresh = getActiveMap(db, campaignId);
      if (fresh) saveMap(db, { ...fresh, tokens: fresh.tokens.map((t) => (t.id === tok.id ? { ...t, combatantId: id, side: "enemy", disposition: "hostile" } : t)) }, "disposition");
    }
  }
  if (turned) logLine(db, sessionId, `${tok.name} turns hostile`);
  else if (prev !== disposition) logLine(db, sessionId, `${tok.name} is now ${disposition}`);
  if (turned && tok.group && combatId) {
    let react = true;
    try { react = getTableSettings(db, campaignId).npcAlliesReact !== false; } catch { react = true; }
    if (react) {
      const again = getActiveMap(db, campaignId);
      for (const ally of again?.tokens ?? []) {
        if (ally.id === tok.id || ally.group !== tok.group) continue;
        if (ally.disposition === "hostile" || ally.kind === "pc") continue;
        applyDisposition(db, campaignId, combatId, sessionId, ally.id, "hostile");
      }
    }
  }
  return { name: tok.name, turned };
}

export function noteAggression(
  db: Db,
  campaignId: string,
  combatId: string,
  sessionId: string | null | undefined,
  targetId: string,
  input: { targeted: boolean; harmful: boolean; harmed: boolean; fromParty: boolean },
): string | null {
  if (!input.fromParty) return null;
  const map = getActiveMap(db, campaignId);
  const combat = getCombat(combatId);
  const who = combat?.combatants.find((c) => c.id === targetId);
  const tok = map?.tokens.find((t) => t.combatantId === targetId || t.id === targetId) ?? null;
  const disposition = (who?.disposition ?? tok?.disposition ?? (tok?.kind === "npc" ? "neutral" : null)) as NpcDisposition | null;
  const kind = who?.isPc ? "pc" : tok?.kind ?? (who ? "monster" : "npc");
  if (!aggressionTurnsHostile({ disposition, kind, targeted: input.targeted, harmful: input.harmful, harmed: input.harmed })) return null;
  const id = tok?.id ?? targetId;
  const out = applyDisposition(db, campaignId, combatId, sessionId, id, "hostile");
  return out?.turned ? `${out.name} turns hostile` : null;
}
