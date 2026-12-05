import { eq } from "drizzle-orm";
import {
  applyLevelUp,
  autoChoices,
  primaryAbilitiesOf,
  recommendLevelUp,
  classLevels,
  featEligibility,
  levelForXp,
  levelUpPlan,
  normalizeSheet,
  normalizeSpellbook,
  rollDice,
  totalLevel,
  validateLevelUp,
  validateSpellbook,
  flatSpellList,
  castableSpells,
  xpForLevel,
  MOMENT_DEFAULTS,
  resolvePortraitUrl,
  type LevelUpChoices,
  type PlanInput,
  type SheetJson,
  type SpellbookState,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { characters } from "../db/schema.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCharacter, listCharactersForCampaign } from "./characters.js";
import { editionFor, spellbookContext, latestSessionId } from "./spellbook.js";
import { appendEvent } from "./event-log.js";
import { emitMoment } from "./moments.js";
import { getTableSettings } from "./table-settings.js";
import { getSession } from "./sessions.js";

export class LevelUpError extends Error {
  constructor(public errors: string[], public status = 400) {
    super(errors.join("; "));
  }
}

type Ch = NonNullable<ReturnType<typeof getCharacter>>;

function ents(registry: CatalogRegistry, catalogId: string, type: string) {
  const { index } = registry.get(catalogId);
  return [...index.values()].filter((e: any) => e.entityType === type && e.catalogId === catalogId) as any[];
}

function planInput(registry: CatalogRegistry, ch: Ch, classSlug: string): PlanInput {
  const { index } = registry.get(ch.catalogId);
  const subs = ents(registry, ch.catalogId, "subclass");
  return {
    edition: editionFor(ch.catalogId),
    sheet: ch.sheet as any,
    classSlug,
    getClass: (s) => index.get(`class:${s}`) as any,
    getSubclass: (s) => index.get(`subclass:${s}`) as any,
    subclassesFor: (c) => subs.filter((s) => s.data?.class === c),
  };
}

function save(db: Db, id: string, sheet: SheetJson) {
  const normalized = normalizeSheet(sheet);
  db.update(characters).set({ sheetJson: JSON.stringify(normalized), updatedAt: new Date().toISOString() }).where(eq(characters.id, id)).run();
  return normalized;
}

function sessionFor(db: Db, campaignId: string, sessionId?: string | null) {
  if (sessionId && getSession(db, sessionId)?.campaignId === campaignId) return sessionId;
  return latestSessionId(db, campaignId);
}

/** Everything the level-up wizard needs: class options (with multiclass prerequisites), the plan, feats and the spell picture after the level. */
export function levelUpView(registry: CatalogRegistry, ch: Ch, classSlug?: string) {
  const classes = classLevels(ch.sheet);
  const target = classSlug || classes[0].slug;
  const input = planInput(registry, ch, target);
  const plan = levelUpPlan(input);
  const edition = input.edition;
  const options = ents(registry, ch.catalogId, "class").map((c) => {
    const have = classes.find((x) => x.slug === c.slug);
    const p = levelUpPlan({ ...input, classSlug: c.slug });
    return { slug: c.slug, name: c.name, hitDie: c.data?.hitDie, current: have?.level ?? 0, ok: p.prereqs.ok, missing: p.prereqs.missing, primaryAbility: primaryAbilitiesOf(c.data), primaryAbilityText: c.data?.primaryAbilityText ?? null };
  });
  const feats = ents(registry, ch.catalogId, "feat").map((f) => ({
    ...featEligibility(edition, f, { totalLevel: plan.toLevel, abilities: ch.sheet.abilities, feats: ch.sheet.feats ?? [], slot: plan.asi?.kind === "epic" ? "epic" : "asi" }),
    text: String(f.textMarkdown ?? "").replace(/^## .*\n+/, "").replace(/\*\*([^*]+)\*\*/g, "$1").slice(0, 700),
    prerequisite: f.data?.prerequisite ?? null,
  }));
  const fsFeats = edition === "2024" ? ents(registry, ch.catalogId, "feat").filter((f) => f.data?.category === "fighting-style").map((f) => ({ slug: f.slug, name: f.name, text: String(f.textMarkdown ?? "").replace(/^## .*\n+/, "").slice(0, 500), taken: (ch.sheet.feats ?? []).includes(f.slug) })) : [];
  // Spell picture after this level (average HP, no ASI: lists depend on class levels, not HP).
  const before = spellbookContext(registry, ch);
  const preview = applyLevelUp(ch.sheet as any, plan, { ...autoChoices(plan, ch.sheet as any), asi: null }, []);
  let after: ReturnType<typeof spellbookContext> | null = null;
  try {
    after = spellbookContext(registry, { ...ch, sheet: preview as any });
  } catch {
    after = null;
  }
  return {
    characterId: ch.id,
    name: ch.name,
    edition,
    pendingLevels: Number(ch.sheet.pendingLevels ?? 0),
    abilities: ch.sheet.abilities,
    skills: ch.sheet.skills ?? [],
    xp: Number(ch.sheet.xp ?? 0),
    nextXp: xpForLevel(Math.min(20, totalLevel(classes) + 1)),
    classes,
    plan,
    classOptions: options,
    recommend: recommendLevelUp(plan, ch.sheet as any, primaryAbilitiesOf(ents(registry, ch.catalogId, "class").find((c) => c.slug === plan.classSlug)?.data)),
    feats,
    fightingStyleFeats: fsFeats,
    pendingRoll: (ch.sheet as any).levelUpRoll && (ch.sheet as any).levelUpRoll.toLevel === plan.toLevel ? (ch.sheet as any).levelUpRoll : null,
    spells: after
      ? {
          before: { slots: before.profile.slots, pact: before.profile.pact, cantripsMax: before.profile.cantripsMax, preparedMax: before.profile.preparedMax, knownMax: before.profile.knownMax, spellbookMax: before.profile.spellbookMax, maxSpellLevel: before.profile.maxSpellLevel, pools: before.profile.pools },
          after: after.profile,
          state: after.state,
          changed: JSON.stringify([before.profile.slots, before.profile.pact, before.profile.cantripsMax, before.profile.preparedMax, before.profile.knownMax, before.profile.spellbookMax, before.profile.pools]) !== JSON.stringify([after.profile.slots, after.profile.pact, after.profile.cantripsMax, after.profile.preparedMax, after.profile.knownMax, after.profile.spellbookMax, after.profile.pools]),
        }
      : null,
  };
}

/** Server-authoritative Hit Die roll for the next level (one per level; logged so the 3D dice play). */
export function rollLevelHitDie(db: Db, registry: CatalogRegistry, characterId: string, classSlug: string, userId: string, sessionId?: string | null) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new LevelUpError(["Character not found"], 404);
  const plan = levelUpPlan(planInput(registry, ch, classSlug));
  const prev = (ch.sheet as any).levelUpRoll;
  if (prev && prev.toLevel === plan.toLevel) return { roll: prev, event: null, reused: true };
  const r = rollDice(`1d${plan.hitDie}`);
  const roll = { toLevel: plan.toLevel, classSlug: plan.classSlug, die: plan.hitDie, value: r.total, at: new Date().toISOString() };
  save(db, ch.id, { ...ch.sheet, levelUpRoll: roll } as any);
  const sid = sessionFor(db, ch.campaignId, sessionId);
  const label = `${plan.className} Hit Die (level ${plan.toLevel})`;
  const event = sid
    ? appendEvent(db, sid, "roll", { userId, characterId: ch.id, characterName: ch.name, kind: "hit_die", label, expr: `1d${plan.hitDie}`, rolls: r.rolls, dice: r.rolls, total: r.total, nat20: false, nat1: false, text: `${ch.name} rolls ${label}: ${r.total} (d${plan.hitDie})` })
    : null;
  return { roll, event, reused: false };
}

export type ApplyInput = LevelUpChoices & { spellbook?: Partial<Pick<SpellbookState, "cantrips" | "known" | "prepared" | "picks" | "options">> | null };

/** Complete one level: validates every choice against the SRD data, then saves, logs and fires the cinematic. */
export function completeLevelUp(db: Db, registry: CatalogRegistry, characterId: string, input: ApplyInput, opts: { isDm: boolean; userId: string; sessionId?: string | null; quick?: boolean; override?: boolean }) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new LevelUpError(["Character not found"], 404);
  const pending = Number(ch.sheet.pendingLevels ?? 0);
  if (pending < 1 && !opts.isDm && !opts.override) throw new LevelUpError(["No level-up waiting — your DM grants levels (or you earn the XP)"], 403);
  const pin = planInput(registry, ch, input.classSlug || classLevels(ch.sheet)[0].slug);
  const plan = levelUpPlan(pin);
  const feats = ents(registry, ch.catalogId, "feat");
  const choices: LevelUpChoices = opts.quick ? autoChoices(plan, ch.sheet as any, primaryAbilitiesOf((registry.get(ch.catalogId).index.get(`class:${plan.classSlug}`) as any)?.data)) : { ...input, classSlug: plan.classSlug };
  if (choices.hp?.method === "roll") {
    const r = (ch.sheet as any).levelUpRoll;
    if (!r || r.toLevel !== plan.toLevel) throw new LevelUpError(["Roll your Hit Die first (or take the average)"]);
    if (r.classSlug !== plan.classSlug) throw new LevelUpError([`You rolled this level's Hit Die as ${r.classSlug} — finish the level in that class (or take the average)`]);
    choices.hp = { method: "roll", roll: r.value };
  }
  if (opts.override && !choices.hp) choices.hp = { method: "average" };
  const errors = validateLevelUp(pin, plan, choices, feats);
  if (errors.length && !opts.override) throw new LevelUpError(errors);
  let next: any = applyLevelUp(ch.sheet as any, plan, choices, feats);
  delete next.levelUpRoll;
  const fa = choices.asi;
  if (fa && fa.mode === "feat" && fa.feat === "magic-initiate" && fa.sub?.list) {
    next.spellbook = { ...(next.spellbook ?? {}), options: { ...(next.spellbook?.options ?? {}), magicInitiateList: fa.sub.list } };
  }
  next.pendingLevels = Math.max(0, pending - 1);
  // Spells: validate the new lists against the post-level profile.
  const ctx = spellbookContext(registry, { ...ch, sheet: next });
  if (input.spellbook && !opts.quick) {
    const prev = ctx.state;
    const st = normalizeSpellbook({ ...prev, ...input.spellbook, options: { ...prev.options, ...(input.spellbook.options ?? {}) } });
    const grantSet = new Set(ctx.profile.grants.filter((g) => g.kind !== "expanded").map((g) => g.slug));
    st.prepared = st.prepared.filter((s) => !grantSet.has(s));
    st.cantrips = st.cantrips.filter((s) => !grantSet.has(s));
    const spellErrors = validateSpellbook(ctx.profile, st, ctx.spells);
    if (spellErrors.length) throw new LevelUpError(spellErrors);
    next.spellbook = st;
    next.spells = flatSpellList(ctx.profile, st);
  } else {
    // Keep existing choices (all still legal: lists only grow); drop anything that no longer validates.
    const errs = validateSpellbook(ctx.profile, ctx.state, ctx.spells);
    if (!errs.length) next.spells = flatSpellList(ctx.profile, ctx.state);
  }
  const castable = castableSpells(ctx.profile, normalizeSpellbook(next.spellbook));
  if (next.spellbook?.favorites) next.spellbook.favorites = next.spellbook.favorites.filter((f: string) => castable.has(f));
  const sheet = save(db, ch.id, next);
  const gain = sheet.maxHp - ch.sheet.maxHp;
  const featureNames = plan.features.map((f) => f.name).filter((n) => !/^(Ability Score Improvement|Epic Boon)$/.test(n));
  const subName = choices.subclassSlug ? (registry.get(ch.catalogId).index.get(`subclass:${choices.subclassSlug}`) as any)?.name : null;
  const bits = [subName ? `becomes ${subName}` : "", featureNames.slice(0, 3).join(", ")].filter(Boolean).join(" · ");
  const classTxt = plan.isNewClass && plan.fromLevel > 0 ? `takes a first level of ${plan.className}` : `reaches ${plan.className} ${plan.classLevel}`;
  const line = `${ch.name} ${classTxt} — level ${plan.toLevel} (+${gain} HP)${bits ? `. ${bits}` : ""}.`;
  emitMoment(ch.campaignId, { kind: "level-up", title: MOMENT_DEFAULTS["level-up"].title, line, artUrl: MOMENT_DEFAULTS["level-up"].art, insetUrl: resolvePortraitUrl(sheet), characterId: ch.id });
  const sid = sessionFor(db, ch.campaignId, opts.sessionId);
  if (sid) appendEvent(db, sid, "level_up", { characterId: ch.id, level: plan.toLevel, classSlug: plan.classSlug, classLevel: plan.classLevel, gain, features: featureNames, text: line, byUserId: opts.userId });
  return { sheet, gain, plan, line };
}

/** DM grants levels (milestone); players finish them in the wizard. */
export function grantLevels(db: Db, characterId: string, levels: number, opts: { userId: string; sessionId?: string | null; reason?: string; override?: boolean }) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new LevelUpError(["Character not found"], 404);
  const total = totalLevel(classLevels(ch.sheet));
  const pending = Number(ch.sheet.pendingLevels ?? 0);
  const n = Math.max(1, Math.min(19, Math.floor(levels || 1)));
  const allowed = Math.max(0, 20 - total - pending);
  if (!allowed && !opts.override) throw new LevelUpError([`${ch.name} is already level 20`]);
  const add = opts.override && !allowed ? n : Math.min(n, Math.max(allowed, 0) || n);
  const sheet = save(db, ch.id, { ...ch.sheet, pendingLevels: pending + add });
  const sid = sessionFor(db, ch.campaignId, opts.sessionId);
  const text = `${ch.name} can level up${add > 1 ? ` ${add} times` : ""} — to level ${total + pending + add}${opts.reason ? ` (${opts.reason})` : ""}`;
  if (sid) appendEvent(db, sid, "level_ready", { characterId: ch.id, levels: add, toLevel: total + pending + add, text, byUserId: opts.userId });
  return { sheet, added: add, text };
}

/** XP award: each listed character (default: whole party) gains the amount; crossing a threshold queues level-ups. */
export function awardXp(db: Db, campaignId: string, input: { amount: number; characterIds?: string[]; split?: boolean; reason?: string; userId: string; sessionId?: string | null }) {
  const amount = Math.floor(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) throw new LevelUpError(["amount must be 1–1,000,000"]);
  const party = listCharactersForCampaign(db, campaignId).filter((c) => !input.characterIds?.length || input.characterIds.includes(c.id));
  if (!party.length) throw new LevelUpError(["No matching characters"]);
  const each = input.split ? Math.floor(amount / party.length) : amount;
  const xpMode = getTableSettings(db, campaignId).advancement === "xp";
  const out: Array<{ id: string; name: string; xp: number; pendingLevels: number }> = [];
  for (const ch of party) {
    const xp = Number(ch.sheet.xp ?? 0) + each;
    const total = totalLevel(classLevels(ch.sheet));
    const pending = Number(ch.sheet.pendingLevels ?? 0);
    const due = xpMode ? Math.max(pending, Math.min(20, levelForXp(xp)) - total) : pending;
    const sheet = save(db, ch.id, { ...ch.sheet, xp, pendingLevels: due });
    out.push({ id: ch.id, name: ch.name, xp, pendingLevels: Number(sheet.pendingLevels ?? 0) });
  }
  const sid = sessionFor(db, campaignId, input.sessionId);
  const ready = out.filter((o) => o.pendingLevels > 0).map((o) => o.name);
  const text = `${input.split ? `${amount} XP split — ${each} each` : `${each} XP each`} for ${party.map((p) => p.name).join(", ")}${input.reason ? ` (${input.reason})` : ""}${ready.length && xpMode ? `. Level up ready: ${ready.join(", ")}` : ""}`;
  if (sid) appendEvent(db, sid, "xp_award", { amount, each, characterIds: party.map((p) => p.id), text, byUserId: input.userId });
  return { each, characters: out, text };
}
