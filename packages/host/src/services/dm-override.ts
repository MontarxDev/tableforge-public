import {
  formatOverrideText,
  isOverrideAction,
  isOverrideKind,
  type OverrideKind,
  type OverrideRequest,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCampaign } from "./campaigns.js";
import {
  characterApplyCondition,
  characterGrantItem,
  characterRemoveCondition,
  getCharacter,
  isCampaignDm,
  saveSheet,
  updateCharacterHp,
} from "./characters.js";
import { appendEvent, listEvents } from "./event-log.js";
import { latestSessionId, takeRest, endConcentration, castFromSpellbook } from "./spellbook.js";
import { completeLevelUp } from "./progression.js";
import { publish } from "./realtime.js";
import { sessions } from "../db/schema.js";
import { eq } from "drizzle-orm";
import * as combatSvc from "./combat.js";
import { activeCombat, recordCombat } from "../routes/table.js";
import { normalizeSpellbook, type EconomySlot } from "@tableforge/shared";

export class OverrideError extends Error {
  constructor(
    message: string,
    public status: number = 400,
  ) {
    super(message);
  }
}

export type OverrideActor = "dm" | "ai_dm";

export type ApplyOverrideInput = OverrideRequest & {
  campaignId: string;
  userId: string;
  actor: OverrideActor;
};

function sessionIdOf(db: Db, campaignId: string, sessionId?: string | null): string | null {
  const sid = sessionId || latestSessionId(db, campaignId);
  if (!sid) return null;
  const s = db.select().from(sessions).where(eq(sessions.id, sid)).get();
  if (!s || s.campaignId !== campaignId) return null;
  return sid;
}

function logOverride(db: Db, campaignId: string, sessionId: string | null, payload: Record<string, unknown>) {
  if (!sessionId) return null;
  const ev = appendEvent(db, sessionId, "dm_override", payload);
  publish(campaignId, { type: "override", entryId: ev.id, action: "logged" });
  return ev;
}

function needCharacter(db: Db, campaignId: string, characterId?: string | null) {
  if (!characterId) throw new OverrideError("characterId required");
  const ch = getCharacter(db, characterId);
  if (!ch || ch.campaignId !== campaignId) throw new OverrideError("Character not found", 404);
  return ch;
}

const SLOTS: EconomySlot[] = ["action", "bonus", "reaction"];
function slotOf(v: unknown): EconomySlot {
  const s = String(v ?? "action");
  if ((SLOTS as string[]).includes(s)) return s as EconomySlot;
  throw new OverrideError("slot must be action, bonus, or reaction");
}

function syncCombatHp(db: Db, campaignId: string, characterId: string, hp: number) {
  try {
    const live = activeCombat(campaignId);
    if (live?.combatants.some((c: any) => c.id === characterId)) {
      const st = combatSvc.combatSetHp(live.id, characterId, hp);
      recordCombat(db, campaignId, st);
    }
  } catch {
    /* tracker is best-effort */
  }
}

/**
 * Apply a DM ruling that bypasses a table rule. Caller must already be the campaign DM
 * (or the AI DM tool, which runs in the DM's context). Players must never reach this.
 */
export function applyDmOverride(db: Db, registry: CatalogRegistry, input: ApplyOverrideInput) {
  if (!isOverrideKind(input.kind)) throw new OverrideError("Unknown override kind");
  if (!isOverrideAction(input.kind, input.action)) throw new OverrideError(`Unknown action ${input.action} for ${input.kind}`);
  const campaign = getCampaign(db, input.campaignId);
  if (!campaign) throw new OverrideError("Campaign not found", 404);
  if (input.actor !== "ai_dm" && !isCampaignDm(db, input.campaignId, input.userId)) {
    throw new OverrideError("DM only", 403);
  }
  const sid = sessionIdOf(db, input.campaignId, input.sessionId);
  const p = (input.payload ?? {}) as Record<string, any>;
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 400) : "";
  let characterName: string | null = null;
  let detail = "";
  let sheet: any = null;
  let extra: Record<string, unknown> = {};

  switch (`${input.kind}.${input.action}`) {
    case "rest.force_long":
    case "rest.allow_short":
    case "rest.partial": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const type = input.action === "allow_short" ? "short" : "long";
      const rolls = Array.isArray(p.hitDiceRolls) ? p.hitDiceRolls.map(Number).slice(0, 20) : undefined;
      const out = takeRest(db, registry, ch.id, type, sid, {
        force: true,
        hitDiceRolls: rolls,
        partial: input.action === "partial" ? String(p.what ?? "full") : undefined,
      });
      sheet = out.sheet;
      detail = input.action === "partial" ? `partial ${type} rest (${p.what ?? "full"})` : `${type} rest`;
      extra = { rest: type, event: out.event };
      break;
    }
    case "rest.deny": {
      const ch = input.characterId ? needCharacter(db, input.campaignId, input.characterId) : null;
      characterName = ch?.name ?? null;
      detail = "rest not allowed at this table right now";
      break;
    }
    case "rest.set_hit_dice": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const level = Math.max(1, ch.sheet.level || 1);
      const used = Math.max(0, Math.min(level, Math.floor(Number(p.hitDiceUsed ?? p.used ?? 0))));
      sheet = saveSheet(db, ch.id, { ...ch.sheet, hitDiceUsed: used } as any);
      detail = `${level - used}/${level} Hit Dice remaining`;
      break;
    }
    case "hp.set":
    case "hp.heal": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const cur = Number(ch.sheet.currentHp ?? 0);
      if (input.action === "heal") {
        const amount = Number(p.amount ?? p.delta ?? 0);
        if (!Number.isFinite(amount)) throw new OverrideError("amount required");
        sheet = updateCharacterHp(db, ch.id, amount);
      } else {
        const hp = Number(p.hp ?? p.currentHp ?? p.amount);
        if (!Number.isFinite(hp) || hp < 0) throw new OverrideError("hp required");
        const maxHp = p.maxHp != null ? Math.max(1, Number(p.maxHp)) : Number(ch.sheet.maxHp ?? hp);
        sheet = saveSheet(db, ch.id, { ...ch.sheet, maxHp, currentHp: Math.min(Math.max(0, hp), maxHp) });
      }
      syncCombatHp(db, input.campaignId, ch.id, sheet.currentHp);
      detail = `${sheet.currentHp}/${sheet.maxHp} HP`;
      break;
    }
    case "condition.add":
    case "condition.remove": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const slug = String(p.slug ?? p.condition ?? "").trim();
      if (!slug) throw new OverrideError("condition slug required");
      sheet = input.action === "add" ? characterApplyCondition(db, registry, ch.id, slug) : characterRemoveCondition(db, ch.id, slug);
      detail = `${input.action === "add" ? "applied" : "cleared"} ${slug}`;
      try {
        const live = activeCombat(input.campaignId);
        if (live?.combatants.some((c: any) => c.id === ch.id)) {
          const st = input.action === "add" ? combatSvc.combatAddCondition(live.id, ch.id, slug) : combatSvc.combatRemoveCondition(live.id, ch.id, slug);
          recordCombat(db, input.campaignId, st);
        }
      } catch { /* */ }
      break;
    }
    case "death_saves.set": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const cur = (ch.sheet as any).deathSaves ?? { success: 0, fail: 0 };
      const ds = {
        success: Math.max(0, Math.min(3, Math.floor(Number(p.success ?? cur.success ?? 0)))),
        fail: Math.max(0, Math.min(3, Math.floor(Number(p.fail ?? cur.fail ?? 0)))),
        stable: Boolean(p.stable ?? false),
        dead: Boolean(p.dead ?? false),
      };
      if (ds.success >= 3) ds.stable = true;
      if (ds.fail >= 3) ds.dead = true;
      if (ds.dead) { ds.stable = false; }
      sheet = saveSheet(db, ch.id, { ...ch.sheet, deathSaves: ds } as any);
      detail = ds.dead ? "dead" : ds.stable ? "stable" : `${ds.success} success / ${ds.fail} fail`;
      break;
    }
    case "spell.grant_slot":
    case "spell.restore_slots": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const state = normalizeSpellbook(ch.sheet.spellbook);
      if (input.action === "restore_slots") {
        state.slotsUsed = {};
        state.pactUsed = 0;
        detail = "all slots restored";
      } else {
        const level = String(Math.max(1, Math.min(9, Math.floor(Number(p.level ?? 1)))));
        const n = Math.max(1, Math.floor(Number(p.count ?? 1)));
        state.slotsUsed = { ...state.slotsUsed, [level]: Math.max(0, (state.slotsUsed[level] ?? 0) - n) };
        detail = `level ${level} ×${n}`;
      }
      sheet = saveSheet(db, ch.id, { ...ch.sheet, spellbook: state });
      break;
    }
    case "spell.allow_cast": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const slug = String(p.slug ?? p.spell ?? "").trim();
      if (!slug) throw new OverrideError("spell slug required");
      const out = castFromSpellbook(db, registry, ch.id, {
        slug,
        slotLevel: p.slotLevel != null ? Number(p.slotLevel) : undefined,
        ritual: Boolean(p.ritual),
        free: true,
        sessionId: sid,
      });
      sheet = (out as any).sheet ?? getCharacter(db, ch.id)?.sheet;
      detail = `cast ${slug} anyway`;
      extra = { cast: (out as any).cast };
      break;
    }
    case "spell.end_concentration": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const out = endConcentration(db, registry, ch.id, sid, { force: true });
      sheet = getCharacter(db, ch.id)?.sheet;
      detail = "concentration ended";
      extra = { event: out.event };
      break;
    }
    case "spell.keep_concentration": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      // Flag so a failed save or damage doesn't auto-drop it until the DM says so.
      sheet = saveSheet(db, ch.id, { ...ch.sheet, dmKeepConcentration: true } as any);
      detail = "concentration held by DM ruling";
      break;
    }
    case "item.grant":
    case "item.allow":
    case "sheet.allow": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const slug = String(p.slug ?? p.item ?? "").trim();
      if (!slug) throw new OverrideError("item slug required");
      sheet = characterGrantItem(db, registry, ch.id, { slug, qty: p.qty != null ? Number(p.qty) : 1, name: p.name, category: p.category });
      detail = slug;
      break;
    }
    case "attunement.allow_extra": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const slug = String(p.slug ?? "").trim();
      const inv = [...((ch.sheet as any).inventory ?? [])];
      const i = slug ? inv.findIndex((it: any) => it.slug === slug || it.name === slug) : inv.findIndex((it: any) => it.requiresAttunement && !it.attuned);
      if (i < 0) throw new OverrideError(slug ? `No item ${slug} on the sheet` : "No attunable item found");
      inv[i] = { ...inv[i], attuned: true, requiresAttunement: inv[i].requiresAttunement ?? true };
      sheet = saveSheet(db, ch.id, { ...ch.sheet, inventory: inv, dmAllowExtraAttunement: true } as any);
      detail = inv[i].name ?? inv[i].slug;
      break;
    }
    case "encumbrance.ignore":
    case "encumbrance.enforce": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const on = input.action === "ignore";
      sheet = saveSheet(db, ch.id, { ...ch.sheet, dmIgnoreEncumbrance: on } as any);
      detail = on ? "carrying limits waived" : "carrying limits back on";
      break;
    }
    case "jump.allow": {
      const ch = input.characterId ? needCharacter(db, input.campaignId, input.characterId) : null;
      characterName = ch?.name ?? null;
      const ft = p.feet != null ? Number(p.feet) : p.longFt != null ? Number(p.longFt) : null;
      if (ch && ft != null) sheet = saveSheet(db, ch.id, { ...ch.sheet, dmJumpFt: ft } as any);
      detail = ft != null ? `${ft} feet` : "jump allowed";
      break;
    }
    case "range.allow": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      sheet = saveSheet(db, ch.id, { ...ch.sheet, dmIgnoreRange: true } as any);
      detail = "range limits waived";
      break;
    }
    case "line_of_sight.allow": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      sheet = saveSheet(db, ch.id, { ...ch.sheet, dmIgnoreLos: true } as any);
      detail = "line of sight waived";
      break;
    }
    case "action.restore":
    case "action.extra":
    case "action.spend": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const slot = slotOf(p.slot);
      const live = activeCombat(input.campaignId);
      if (!live) throw new OverrideError("No fight is running");
      const st =
        input.action === "spend"
          ? combatSvc.combatSpend(live.id, ch.id, slot, reason || "DM override")
          : combatSvc.combatRestore(live.id, ch.id, slot, input.action === "extra");
      recordCombat(db, input.campaignId, st);
      detail = `${input.action} ${slot}`;
      extra = { combatId: live.id, slot };
      break;
    }
    case "level_up.allow": {
      const ch = needCharacter(db, input.campaignId, input.characterId);
      characterName = ch.name;
      const out = completeLevelUp(
        db,
        registry,
        ch.id,
        {
          classSlug: String(p.classSlug ?? ""),
          hp: p.hp ?? { method: "average" },
          subclassSlug: p.subclassSlug,
          asi: p.asi,
          spellbook: p.spellbook,
        } as any,
        { isDm: true, userId: input.userId, sessionId: sid, override: true, quick: Boolean(p.quick) },
      );
      sheet = out.sheet;
      detail = out.line;
      extra = { line: out.line, gain: out.gain };
      break;
    }
    case "creation.allow_partial_class":
    case "general.allow": {
      const ch = input.characterId ? needCharacter(db, input.campaignId, input.characterId) : null;
      characterName = ch?.name ?? null;
      detail = String(p.detail ?? p.rule ?? input.action);
      if (ch && p.flag) {
        sheet = saveSheet(db, ch.id, { ...ch.sheet, [`dmAllow_${String(p.flag)}`]: true } as any);
      }
      break;
    }
    default:
      throw new OverrideError(`Unhandled ${input.kind}.${input.action}`);
  }

  const text = formatOverrideText({
    kind: input.kind,
    action: input.action,
    characterName,
    reason,
    detail,
    actor: input.actor,
  });
  const payload = {
    kind: input.kind,
    action: input.action,
    characterId: input.characterId ?? null,
    characterName,
    reason,
    detail,
    actor: input.actor,
    byUserId: input.userId,
    text,
    ...extra,
  };
  const event = logOverride(db, input.campaignId, sid, payload);
  return { ok: true, text, event, sheet, characterName };
}

export function listOverrides(db: Db, campaignId: string, limit = 50) {
  const sid = latestSessionId(db, campaignId);
  if (!sid) return [];
  return listEvents(db, sid)
    .filter((e) => e.kind === "dm_override")
    .reverse()
    .slice(0, limit);
}

/** Attach a waived-rule flag the rest of the engine can consult (creation, attunement, encumbrance). */
export function sheetOverrideFlag(sheet: any, flag: string): boolean {
  if (!sheet || typeof sheet !== "object") return false;
  return Boolean(sheet[flag] || sheet.flags?.[flag]);
}
