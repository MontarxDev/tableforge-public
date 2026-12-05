import { effectiveMaxHp, longRestCheck, longRestHitDice, rechargeResources, restExhaustion, restHouseMarks, shortRestSpend, syncClassResources } from "@tableforge/shared";
import { eq, desc } from "drizzle-orm";
import {
  castSpell,
  flatSpellList,
  longRest,
  normalizeSheet,
  normalizeSpellbook,
  shortRest,
  slotsRemaining,
  spellcastingProfile,
  validateSpellbook,
  castableSpells,
  type SheetJson,
  type SpellEntity,
  type SpellbookState,
  type Edition,
  characterSpellProfile,
  classLevels,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { characters, sessions } from "../db/schema.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCharacter } from "./characters.js";
import { appendEvent } from "./event-log.js";
import { setSceneMood } from "./audio-state.js";
import { dropConcentrationTemplates, getActiveMap, saveMap } from "./battlemap.js";
import { combatDismissSummoned, combatOf, mutateCombat } from "./combat.js";
import { clearConcentrationRiders } from "@tableforge/shared";

export function editionFor(catalogId: string): Edition {
  return catalogId === "dnd.srd51.ccby.v1" ? "2014" : "2024";
}

/** Subclass level per class/edition (2024: all level 3; 2014 per SRD 5.1). */
export function subclassLevel(edition: Edition, classSlug: string) {
  if (edition === "2024") return 3;
  return ({ cleric: 1, sorcerer: 1, warlock: 1, druid: 2, wizard: 2 } as Record<string, number>)[classSlug] ?? 3;
}

function spellIndexFor(registry: CatalogRegistry, catalogId: string) {
  const { index } = registry.get(catalogId);
  const map = new Map<string, SpellEntity>();
  for (const e of index.values()) if (e.entityType === "spell" && e.catalogId === catalogId) map.set(e.slug, e as any);
  return map;
}

export function spellbookContext(registry: CatalogRegistry, ch: { catalogId: string; sheet: SheetJson }, override?: Partial<SheetJson>) {
  const sheet = { ...ch.sheet, ...(override ?? {}) };
  const { index } = registry.get(ch.catalogId);
  const classes = classLevels(sheet);
  const primary = classes[0];
  const cls = index.get(`class:${primary.slug}`) as any;
  if (!cls) throw new Error(`Unknown class ${primary.slug}`);
  const background = sheet.backgroundSlug ? (index.get(`background:${sheet.backgroundSlug}`) as any) : null;
  const state = normalizeSpellbook(sheet.spellbook);
  const edition = editionFor(ch.catalogId);
  // Multiclass aware: primary class lists + one pick list per other spellcasting class, combined slots.
  const profile = characterSpellProfile({
    edition,
    sheet: { ...sheet, classes },
    getClass: (slug) => index.get(`class:${slug}`) as any,
    background,
    options: state.options,
  });
  const subclasses = [...index.values()]
    .filter((e: any) => e.entityType === "subclass" && e.catalogId === ch.catalogId && e.data?.class === primary.slug)
    .map((e: any) => ({ slug: e.slug, name: e.name }));
  return { sheet, state, profile, spells: spellIndexFor(registry, ch.catalogId), cls, subclasses, subclassLevel: subclassLevel(edition, primary.slug), classLevel: primary.level };
}

export function spellbookView(registry: CatalogRegistry, ch: { id: string; name: string; catalogId: string; sheet: SheetJson }) {
  const ctx = spellbookContext(registry, ch);
  return {
    characterId: ch.id,
    name: ch.name,
    catalogId: ch.catalogId,
    profile: ctx.profile,
    state: ctx.state,
    remaining: slotsRemaining(ctx.profile, ctx.state),
    castable: [...castableSpells(ctx.profile, ctx.state).entries()].map(([slug, v]) => ({ slug, ...v })),
    subclassSlug: ctx.sheet.subclassSlug ?? null,
    subclasses: ctx.subclasses,
    subclassLevel: ctx.subclassLevel,
    classLevel: ctx.classLevel,
  };
}

function save(db: Db, characterId: string, sheet: SheetJson) {
  db.update(characters)
    .set({ sheetJson: JSON.stringify(normalizeSheet(sheet)), updatedAt: new Date().toISOString() })
    .where(eq(characters.id, characterId))
    .run();
}

function load(db: Db, characterId: string) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  return ch;
}

export class SpellbookError extends Error {
  constructor(public errors: string[]) {
    super(errors.join("; "));
  }
}

/** Replace the spell choices (validated against the SRD rules for the class/edition). */
export function updateSpellbook(
  db: Db,
  registry: CatalogRegistry,
  characterId: string,
  input: Partial<Pick<SpellbookState, "cantrips" | "known" | "prepared" | "favorites" | "picks" | "options">> & { subclassSlug?: string | null },
) {
  const ch = load(db, characterId);
  const override: Partial<SheetJson> = {};
  if (input.subclassSlug !== undefined) {
    const edition = editionFor(ch.catalogId);
    if (input.subclassSlug) {
      const sub = registry.get(ch.catalogId).index.get(`subclass:${input.subclassSlug}`) as any;
      if (!sub || sub.data?.class !== ch.sheet.classSlug) throw new SpellbookError([`${input.subclassSlug} is not a ${ch.sheet.classSlug} subclass`]);
      const need = subclassLevel(edition, ch.sheet.classSlug);
      if (classLevels(ch.sheet)[0].level < need) throw new SpellbookError([`Subclass is chosen at ${ch.sheet.classSlug} level ${need}`]);
    }
    override.subclassSlug = input.subclassSlug || null;
    if (Array.isArray(ch.sheet.classes) && ch.sheet.classes.length) override.classes = ch.sheet.classes.map((c, i) => (i === 0 ? { ...c, subclassSlug: input.subclassSlug || null } : c));
  }
  const prev = normalizeSpellbook(ch.sheet.spellbook);
  const next = normalizeSpellbook({
    ...prev,
    cantrips: input.cantrips ?? prev.cantrips,
    known: input.known ?? prev.known,
    prepared: input.prepared ?? prev.prepared,
    favorites: input.favorites ?? prev.favorites,
    picks: input.picks ?? prev.picks,
    options: { ...prev.options, ...(input.options ?? {}) },
  });
  const ctx = spellbookContext(registry, ch, { ...override, spellbook: next });
  // Always-prepared/granted spells never occupy prepared slots.
  const grantSet = new Set(ctx.profile.grants.filter((g) => g.kind !== "expanded").map((g) => g.slug));
  next.prepared = next.prepared.filter((s) => !grantSet.has(s));
  next.cantrips = next.cantrips.filter((s) => !grantSet.has(s));
  const errors = validateSpellbook(ctx.profile, next, ctx.spells);
  if (errors.length) throw new SpellbookError(errors);
  const castable = castableSpells(ctx.profile, next);
  next.favorites = next.favorites.filter((f) => castable.has(f));
  if (next.concentration && !castable.has(next.concentration.slug)) next.concentration = null;
  const sheet: SheetJson = { ...ch.sheet, ...override, spellbook: next, spells: flatSpellList(ctx.profile, next) };
  save(db, characterId, sheet);
  return spellbookView(registry, { ...ch, sheet });
}

export function latestSessionId(db: Db, campaignId: string): string | null {
  const row = db.select().from(sessions).where(eq(sessions.campaignId, campaignId)).orderBy(desc(sessions.createdAt)).get();
  return row?.id ?? null;
}

/** A summon stays only while the spell that created it does. */
function dismissSummons(db: Db, campaignId: string, characterId: string, spellSlug?: string | null) {
  const live = combatOf(characterId);
  if (!live) return;
  const ids = new Set(live.combatants.filter((c) => c.summonedBy === characterId && (!spellSlug || c.summonSpell === spellSlug)).map((c) => c.id));
  if (!ids.size) return;
  combatDismissSummoned(live.id, characterId, spellSlug);
  try {
    const m = getActiveMap(db, campaignId);
    if (m) saveMap(db, { ...m, tokens: m.tokens.filter((t) => !t.combatantId || !ids.has(t.combatantId)) }, "summon");
  } catch { /* no map */ }
}

/** Concentration ended → its map areas (a Darkness sphere) go with it. Best-effort. */
function clearAreas(db: Db, campaignId: string, characterId: string, exceptSlug?: string) {
  try {
    dropConcentrationTemplates(db, campaignId, characterId, exceptSlug);
  } catch {
    /* no maps yet */
  }
}

function logEvent(db: Db, campaignId: string, sessionId: string | undefined | null, kind: string, payload: unknown) {
  const sid = sessionId || latestSessionId(db, campaignId);
  if (!sid) return null;
  const s = db.select().from(sessions).where(eq(sessions.id, sid)).get();
  if (!s || s.campaignId !== campaignId) return null;
  return appendEvent(db, sid, kind, payload);
}

export function castFromSpellbook(
  db: Db,
  registry: CatalogRegistry,
  characterId: string,
  req: { slug: string; slotLevel?: number; ritual?: boolean; free?: boolean; sessionId?: string | null },
) {
  const ch = load(db, characterId);
  const ctx = spellbookContext(registry, ch);
  const spell = ctx.spells.get(req.slug);
  if (!spell) throw new SpellbookError([`Unknown spell ${req.slug}`]);
  const res = castSpell(ctx.profile, ctx.state, spell, req);
  if (!res.ok) throw new SpellbookError([res.error]);
  save(db, characterId, { ...ch.sheet, spellbook: res.state });
  if (res.endedConcentration) {
    clearAreas(db, ch.campaignId, characterId, spell.slug);
    dismissSummons(db, ch.campaignId, characterId, res.endedConcentration);
  }
  const text = `${ch.name} casts ${res.summary}`;
  const event = logEvent(db, ch.campaignId, req.sessionId, "spell_cast", {
    characterId,
    characterName: ch.name,
    slug: spell.slug,
    spellName: spell.name,
    spellLevel: spell.data?.level ?? 0,
    castLevel: res.castLevel,
    method: res.method,
    concentration: Boolean(spell.data?.concentration),
    endedConcentration: res.endedConcentration,
    text,
  });
  return { ...spellbookView(registry, { ...ch, sheet: { ...ch.sheet, spellbook: res.state } }), cast: { text, castLevel: res.castLevel, method: res.method }, event };
}

export function endConcentration(db: Db, registry: CatalogRegistry, characterId: string, sessionId?: string | null, opts: { force?: boolean } = {}) {
  const ch = load(db, characterId);
  if ((ch.sheet as any).dmKeepConcentration && !opts.force) {
    return { ...spellbookView(registry, ch), event: null, kept: true as const };
  }
  const state = normalizeSpellbook(ch.sheet.spellbook);
  const was = state.concentration;
  const next = { ...state, concentration: null };
  const cleared = { ...ch.sheet, spellbook: next, dmKeepConcentration: false } as any;
  save(db, characterId, cleared);
  if (was) {
    clearAreas(db, ch.campaignId, characterId);
    dismissSummons(db, ch.campaignId, characterId, was?.slug);
    const live = combatOf(characterId);
    if (live) mutateCombat(live.id, (s) => {
      const cleared = clearConcentrationRiders(s, characterId);
      return { ...cleared, combatants: cleared.combatants.map((c) => (c.id === characterId && c.readied === was.slug ? { ...c, readied: null } : c)) };
    });
  }
  const event = was
    ? logEvent(db, ch.campaignId, sessionId, "concentration_end", { characterId, characterName: ch.name, slug: was.slug, text: `${ch.name} stops concentrating on ${was.name}` })
    : null;
  return { ...spellbookView(registry, { ...ch, sheet: cleared }), event };
}

/** Short Rest: Pact Magic slots return. Long Rest: all slots, free casts, HP to max; concentration ends. */
export function takeRest(db: Db, registry: CatalogRegistry, characterId: string, type: "short" | "long", sessionId?: string | null, opts: { hitDiceRolls?: number[]; force?: boolean; now?: number; partial?: string; food?: boolean } = {}) {
  const ch = load(db, characterId);
  const now = opts.now ?? Date.now();
  const level = Math.max(1, ch.sheet.level || 1);
  const hitDie = ch.sheet.hitDie || 8;
  const used = Math.max(0, Math.min(level, Number((ch.sheet as any).hitDiceUsed) || 0));
  const what = String(opts.partial ?? "full").toLowerCase().replace(/[\s-]+/g, "_");
  const doHp = what === "full" || what === "hp" || what === "partial";
  const doSlots = what === "full" || what === "slots";
  const doDice = what === "full" || what === "hit_dice";
  // 5e 2014: one long rest per 24 hours (PHB p.186); the DM can force it.
  if (type === "long" && !opts.force) {
    const chk = longRestCheck((ch.sheet as any).lastLongRestAt ?? null, now);
    if (!chk.ok) throw Object.assign(new Error(`Only one long rest per 24 hours — ${chk.waitHours}h to go`), { status: 400 });
  }
  const state = normalizeSpellbook(ch.sheet.spellbook);
  const next = !doSlots ? state : type === "long" ? longRest(state) : shortRest(state);
  const extras: string[] = [];
  if (what !== "full") extras.push(`partial: ${what}`);
  let sheet: SheetJson = { ...ch.sheet, spellbook: next, resources: syncClassResources(ch.sheet) };
  const food = opts.food !== false;
  if (type === "long" && Number(sheet.exhaustion ?? 0) >= 6) {
    throw Object.assign(new Error(`${ch.name} is dead from exhaustion`), { status: 400 });
  }
  if (typeof sheet.exhaustion === "number" || sheet.resources) {
    const pools = rechargeResources(sheet.resources ?? syncClassResources(sheet), type);
    const exhaustion = type === "long" && typeof sheet.exhaustion === "number" ? restExhaustion(sheet.exhaustion, food) : sheet.exhaustion;
    const houseMarks = restHouseMarks((sheet as any).houseMarks, type);
    sheet = { ...sheet, resources: pools, houseMarks, ...(exhaustion !== undefined ? { exhaustion } : {}) };
    const bits = [
      pools.channelDivinity.max > 0 ? "Channel Divinity" : "",
      type === "long" && pools.layOnHands.max > 0 ? "Lay on Hands" : "",
      type === "long" && pools.divineSense.max > 0 ? "Divine Sense" : "",
    ].filter(Boolean);
    if (bits.length) extras.push(`${bits.join(", ")} recharged`);
  }
  const hpCap = effectiveMaxHp(ch.sheet.maxHp, Number(sheet.exhaustion ?? 0));
  if (type === "long") {
    const left = doDice ? longRestHitDice(level, level - used) : level - used;
    sheet = { ...sheet, currentHp: doHp ? hpCap : Math.min(ch.sheet.currentHp, hpCap), hitDiceUsed: level - left, lastLongRestAt: now } as any;
    if (food && Number(ch.sheet.exhaustion ?? 0) > 0) extras.push("exhaustion reduced by 1");
  } else if (opts.hitDiceRolls?.length) {
    const conMod = Math.floor(((ch.sheet.abilities?.con ?? 10) - 10) / 2);
    const r = shortRestSpend({ hitDiceLeft: level - used, hitDie, conMod, rolls: opts.hitDiceRolls, hp: ch.sheet.currentHp, maxHp: hpCap });
    sheet = { ...sheet, currentHp: r.hp, hitDiceUsed: used + r.spent } as any;
    if (r.spent) extras.push(`spent ${r.spent} Hit ${r.spent === 1 ? "Die" : "Dice"} for ${r.healed} HP`);
  }
  if (type === "short") {
    // DMG p.136: focusing on one magic item during a short rest identifies it.
    const inv = [...(sheet.inventory ?? [])];
    const i = inv.findIndex((it: any) => it.identified === false);
    if (i >= 0) {
      inv[i] = { ...inv[i], identified: true } as any;
      sheet = { ...sheet, inventory: inv };
      extras.push(`identified ${inv[i].name}`);
    }
  }
  save(db, characterId, sheet);
  if (state.concentration && !next.concentration) clearAreas(db, ch.campaignId, characterId);
  const text =
    (type === "long"
      ? `${ch.name} finishes a Long Rest — Hit Points and all spell slots restored`
      : `${ch.name} finishes a Short Rest${spellbookContext(registry, ch).profile.pact ? " — Pact Magic slots restored" : ""}`) + (extras.length ? ` (${extras.join("; ")})` : "");
  const event = logEvent(db, ch.campaignId, sessionId, "rest", { characterId, characterName: ch.name, type, text });
  if (type === "long") {
    try {
      setSceneMood(db, ch.campaignId, "camp", "ai", sessionId ?? null, "long rest");
    } catch {
      /* audio is optional */
    }
  }
  return { ...spellbookView(registry, { ...ch, sheet }), event, sheet: normalizeSheet(sheet) };
}
