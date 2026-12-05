import { randomUUID } from "node:crypto";
import { lightFromText } from "@tableforge/shared";
import {
  sizeSquares,
  emptyFog,
  findPath,
  footprint,
  generateBattleMap,
  hpStatus,
  nearestFreeCell,
  resolvePortraitUrl,
  revealCells,
  revealFromParty,
  setTerrain,
  terrainAt,
  type BattleMap,
  type GenOptions,
  type MapToken,
  type TokenAttack,
  type CombatState,
  LIGHTING_BASE,
  LIGHT_PRESETS,
  darkvisionFromText,
  mapLighting,
  pickNpcPortrait,
  playerTiles,
  saveBonus,
  sensesFromMonster,
  type Senses,
  type AreaTemplate,
  spellArea,
  isMagicalDarkness,
} from "@tableforge/shared";
import { defaultArtRoot, monsterArtFor } from "./art.js";
import type { Db } from "../db/client.js";
import { publish } from "./realtime.js";
import { listCharactersForCampaign } from "./characters.js";
import { getCampaign } from "./campaigns.js";

/** SRD monster lookup (size / speed for tokens), wired up by the app with the catalog registry. */
type MonsterLookup = (catalogId: string, slug: string) => { data?: any; textMarkdown?: string } | null;
let monsterLookup: MonsterLookup | null = null;
export function setMonsterLookup(fn: MonsterLookup | null) {
  monsterLookup = fn;
}
/** Any catalog entity (species darkvision, item / spell light radii). */
type EntityLookup = (catalogId: string, type: "species" | "monster" | "item" | "spell", slug: string) => { data?: any; textMarkdown?: string; name?: string } | null;
let entityLookup: EntityLookup | null = null;
export function setEntityLookup(fn: EntityLookup | null) {
  entityLookup = fn;
  if (fn) monsterLookup = (c, slug) => fn(c, "monster", slug);
}

/** Darkvision etc. for a PC from their species' SRD traits (cached per catalog + species). */
const speciesSenseCache = new Map<string, Senses>();
function speciesSenses(catalogId: string | undefined, slug: string | null | undefined): Senses {
  if (!catalogId || !slug || !entityLookup) return {};
  const key = `${catalogId}:${slug}`;
  const hit = speciesSenseCache.get(key);
  if (hit) return hit;
  let out: Senses = {};
  try {
    const e = entityLookup(catalogId, "species", slug);
    const traits: any[] = Array.isArray(e?.data?.traits) ? e!.data.traits : [];
    const text = [e?.textMarkdown ?? "", ...traits.map((t) => `${t?.name ?? ""}. ${t?.text ?? t?.desc ?? ""}`)].join("\n");
    const dv = darkvisionFromText(text);
    if (dv) out = { darkvision: dv };
  } catch {
    out = {};
  }
  speciesSenseCache.set(key, out);
  return out;
}

/** A light source by key with radii read from the campaign's SRD item / spell text when possible. */
export function lightSource(catalogId: string | null | undefined, key: string): MapToken["light"] {
  const p = LIGHT_PRESETS[key];
  if (!p) return null;
  let bright = p.bright,
    dim = p.dim;
  try {
    const slugs = key === "lantern-hooded" ? ["lantern-hooded", "hooded-lantern"] : key === "lantern-bullseye" ? ["lantern-bullseye", "bullseye-lantern"] : [p.slug];
    for (const slug of slugs) {
      const e = catalogId && entityLookup ? entityLookup(catalogId, p.kind, slug) : null;
      const L = e ? lightFromText(e.textMarkdown) : null;
      if (L) {
        bright = L.bright;
        dim = L.dim;
        break;
      }
    }
  } catch {
    /* preset */
  }
  return { key, label: p.label, bright, dim };
}

/**
 * Fill in what a token needs to be drawn and to see: portraits (PC upload, else species x class;
 * NPC portrait; monster art) and senses (species darkvision, monster stat-block senses).
 */
const ABS = ["str", "dex", "con", "int", "wis", "cha"] as const;

function saveBonusesFromSheet(sheet: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of ABS) out[a] = saveBonus(sheet ?? {}, a, sheet?.savingThrows ?? []).bonus;
  return out;
}

function defensesFromMonster(data: any): { ac?: number; saveBonuses?: Record<string, number> } {
  if (!data) return {};
  const acN = Number(data.ac);
  const ac = Number.isFinite(acN) ? acN : undefined;
  const abilities = data.abilities ?? {};
  const listed = data.saves ?? data.savingThrows;
  const out: Record<string, number> = {};
  const listedObj = listed && !Array.isArray(listed) ? listed : null;
  const listedArr = Array.isArray(listed) ? listed.map((s: unknown) => String(s).toLowerCase().slice(0, 3)) : [];
  const pb = Number(data.proficiencyBonus ?? data.pb);
  for (const a of ABS) {
    const raw = listedObj?.[a] ?? listedObj?.[a.toUpperCase()];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      out[a] = raw;
      continue;
    }
    const score = abilities[a] ?? abilities[a.toUpperCase()];
    if (score == null || !Number.isFinite(Number(score))) continue;
    const mod = Math.floor((Number(score) - 10) / 2);
    const prof = listedArr.includes(a) && Number.isFinite(pb) ? pb : 0;
    out[a] = mod + prof;
  }
  return { ...(ac != null ? { ac } : {}), ...(Object.keys(out).length ? { saveBonuses: out } : {}) };
}

function enrichTokens(db: Db, m: BattleMap): BattleMap {
  let chars: ReturnType<typeof listCharactersForCampaign> | null = null;
  let catalogId: string | undefined;
  let changed = false;
  const tokens = m.tokens.map((t) => {
    if (t.kind === "object") return t;
    const needArt = !t.artUrl;
    const needSenses = t.senses === undefined;
    const needAc = t.ac == null;
    const needSaves = t.saveBonuses == null;
    if (!needArt && !needSenses && !needAc && !needSaves) return t;
    try {
      catalogId ??= getCampaign(db, m.campaignId)?.catalogId ?? undefined;
    } catch {
      /* no campaign */
    }
    const next: MapToken = { ...t };
    if (t.kind === "pc") {
      chars ??= (() => {
        try {
          return listCharactersForCampaign(db, m.campaignId);
        } catch {
          return [];
        }
      })();
      const sheet: any = chars.find((c) => c.id === t.characterId)?.sheet ?? {};
      if (needArt) next.artUrl = resolvePortraitUrl({ portraitUrl: sheet.portraitUrl, speciesSlug: sheet.speciesSlug, raceSlug: sheet.raceSlug, classSlug: sheet.classSlug });
      if (needSenses) next.senses = speciesSenses(catalogId, sheet.speciesSlug ?? sheet.raceSlug);
      if (needAc) {
        const ac = Number(sheet.ac);
        if (Number.isFinite(ac)) next.ac = ac;
      }
      if (needSaves) next.saveBonuses = saveBonusesFromSheet(sheet);
    } else if (t.kind === "npc") {
      if (needArt) next.artUrl = npcArt(db, m.campaignId, t.name);
      if (needSenses) next.senses = monsterSenses(catalogId, t.monsterSlug);
      const stats = defensesFromMonster(lookupMonsterData(catalogId, t.monsterSlug ?? t.name));
      if (needAc && stats.ac != null) next.ac = stats.ac;
      if (needSaves && stats.saveBonuses) next.saveBonuses = stats.saveBonuses;
    } else {
      if (needArt) next.artUrl = monsterArtFor({ monsterSlug: t.monsterSlug, creatureType: t.creatureType, name: t.name }, defaultArtRoot());
      if (needSenses) next.senses = monsterSenses(catalogId, t.monsterSlug ?? t.name);
      const stats = defensesFromMonster(lookupMonsterData(catalogId, t.monsterSlug ?? t.name));
      if (needAc && stats.ac != null) next.ac = stats.ac;
      if (needSaves && stats.saveBonuses) next.saveBonuses = stats.saveBonuses;
    }
    changed = true;
    return next;
  });
  return changed ? { ...m, tokens } : m;
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** "Goblin 2" / "Goblin B" / "Goblins" → "goblin". */
export function baseCreatureName(name: string): string {
  return name.trim().replace(/\s+(\d+|[A-Z])$/, "").trim();
}

/** Attack lines a DM can read at a glance, from an SRD stat block. */
export function attacksFromMonster(data: any): TokenAttack[] {
  const acts: any[] = Array.isArray(data?.actions) ? data.actions : [];
  return acts
    .filter((a) => a && typeof a.name === "string" && (Number.isFinite(Number(a.attackBonus)) || Array.isArray(a.damage)))
    .slice(0, 4)
    .map((a) => ({
      name: String(a.name),
      toHit: Number.isFinite(Number(a.attackBonus)) ? Number(a.attackBonus) : null,
      damage: Array.isArray(a.damage) && a.damage.length ? a.damage.map((d: any) => [d?.dice, d?.type].filter(Boolean).join(" ")).join(" + ") : null,
    }));
}

/**
 * Give freshly spawned creatures (trigger spawns, encounter rolls) their SRD stat block when the
 * creature is known: monster slug, HP, AC, saves, speed, senses, attacks. A name only counts when it
 * is the creature's own name (or its 5.2.1 rename like "goblin" → "Goblin Warrior"); unknown names are left alone.
 */
export function withMonsterStats(db: Db, campaignId: string, m: BattleMap, ids: Set<string>): BattleMap {
  if (!ids.size || !monsterLookup) return m;
  let catalogId: string | undefined;
  try {
    catalogId = getCampaign(db, campaignId)?.catalogId ?? undefined;
  } catch {
    return m;
  }
  if (!catalogId) return m;
  let changed = false;
  const tokens = m.tokens.map((t) => {
    if (!ids.has(t.id) || t.kind === "object" || t.kind === "pc") return t;
    let e: { data?: any; name?: string; slug?: string } | null = null;
    try {
      if (t.monsterSlug) e = monsterLookup!(catalogId!, t.monsterSlug) as any;
      else {
        const base = slugify(baseCreatureName(t.name));
        const ok = new Set([base, `${base}-warrior`, base.replace(/s$/, ""), `${base.replace(/s$/, "")}-warrior`]);
        const hit = base ? (monsterLookup!(catalogId!, base) as any) : null;
        if (hit && (ok.has(String(hit.slug ?? "")) || ok.has(slugify(String(hit.name ?? ""))))) e = hit;
      }
    } catch {
      e = null;
    }
    const d = e?.data;
    if (!d) return t;
    changed = true;
    const hp = Number(d.hp);
    const walk = parseInt(String(d.speed?.walk ?? d.speed ?? ""), 10);
    const def = defensesFromMonster(d);
    return {
      ...t,
      monsterSlug: t.monsterSlug ?? (e as any).slug ?? slugify(String((e as any).name ?? t.name)),
      creatureType: t.creatureType ?? d.type ?? null,
      hp: t.hp ?? (Number.isFinite(hp) ? hp : null),
      maxHp: t.maxHp ?? t.hp ?? (Number.isFinite(hp) ? hp : null),
      ...(def.ac != null ? { ac: def.ac } : {}),
      ...(def.saveBonuses ? { saveBonuses: def.saveBonuses } : {}),
      ...(Number.isFinite(walk) && walk > 0 ? { speedFt: walk } : {}),
      size: t.size && t.size > 1 ? t.size : sizeSquares(d.size),
      senses: sensesFromMonster(d),
      attacks: attacksFromMonster(d),
    };
  });
  return changed ? { ...m, tokens } : m;
}

function lookupMonsterData(catalogId: string | undefined, slug: string | null | undefined): any {
  if (!catalogId || !slug || !monsterLookup) return null;
  try {
    return monsterLookup(catalogId, String(slug).toLowerCase().replace(/[^a-z0-9]+/g, "-"))?.data ?? null;
  } catch {
    return null;
  }
}

function monsterSenses(catalogId: string | undefined, slug: string | null | undefined): Senses {
  if (!catalogId || !slug || !monsterLookup) return {};
  try {
    const e = monsterLookup(catalogId, String(slug).toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    return e ? sensesFromMonster(e.data) : {};
  } catch {
    return {};
  }
}

/** NPC token portrait: the codex NPC's portrait when the party has met them, else a matching generic bust. */
export function npcArt(db: Db, campaignId: string, name: string): string {
  try {
    const rows = db.$client.prepare(`SELECT data_json FROM codex_entries WHERE campaign_id = ? AND kind = 'npc'`).all(campaignId) as { data_json: string }[];
    const key = name.trim().toLowerCase();
    for (const r of rows) {
      const e = JSON.parse(r.data_json);
      const names = [e.title, e.key, ...(e.npc?.aliases ?? [])].map((x: unknown) => String(x ?? "").trim().toLowerCase());
      if (names.includes(key) && e.artUrl) return e.artUrl;
    }
  } catch {
    /* no codex table yet */
  }
  return pickNpcPortrait({ name, role: name }).url;
}
export function monsterStats(db: Db, campaignId: string, slug?: string | null): { size?: number; speedFt?: number; ac?: number; saveBonuses?: Record<string, number> } {
  if (!slug || !monsterLookup) return {};
  try {
    const cat = getCampaign(db, campaignId)?.catalogId;
    const e = cat ? monsterLookup(cat, slug) : null;
    if (!e) return {};
    const walk = parseInt(String(e.data?.speed?.walk ?? e.data?.speed ?? ""), 10);
    const def = defensesFromMonster(e.data);
    return { size: sizeSquares(e.data?.size), ...(Number.isFinite(walk) && walk > 0 ? { speedFt: walk } : {}), ...def };
  } catch {
    return {};
  }
}

/**
 * Battle maps live in their own table (created lazily, like campaign_audio) so they stay
 * independent of the core schema. One map per campaign is "active" (shown on every screen).
 * Every change bumps `version` and is announced over SSE as {type:"battlemap"}; clients then
 * refetch their own (fog-filtered) view.
 */
const ready = new WeakSet<object>();
function ensure(db: Db) {
  if (ready.has(db.$client)) return;
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS battle_maps (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS battle_maps_campaign ON battle_maps(campaign_id);
  `);
  ready.add(db.$client);
}

type Row = { id: string; campaign_id: string; active: number; data_json: string; updated_at: string };
const parse = (r: Row | undefined): BattleMap | null => {
  if (!r) return null;
  try {
    return { ...(JSON.parse(r.data_json) as BattleMap), id: r.id, campaignId: r.campaign_id };
  } catch {
    return null;
  }
};

export function getMap(db: Db, id: string): BattleMap | null {
  ensure(db);
  const m = parse(db.$client.prepare(`SELECT * FROM battle_maps WHERE id = ?`).get(id) as Row | undefined);
  return m ? enrichTokens(db, m) : null;
}

export function getActiveMap(db: Db, campaignId: string): BattleMap | null {
  ensure(db);
  const m = parse(db.$client.prepare(`SELECT * FROM battle_maps WHERE campaign_id = ? AND active = 1 ORDER BY updated_at DESC LIMIT 1`).get(campaignId) as Row | undefined);
  return m ? enrichTokens(db, m) : null;
}

/** Every map (any campaign) with a "seconds" clock still running, e.g. to re-arm clocks after a host restart. */
export function mapsWithRunningClocks(db: Db): BattleMap[] {
  ensure(db);
  const rows = db.$client.prepare(`SELECT * FROM battle_maps WHERE data_json LIKE '%"realtime"%'`).all() as Row[];
  return rows.map(parse).filter((m): m is BattleMap => Boolean(m && (m.timers ?? []).some((t) => t.kind === "realtime" && t.running && !t.expired && t.deadline != null)));
}

export function listMaps(db: Db, campaignId: string) {
  ensure(db);
  const rows = db.$client.prepare(`SELECT * FROM battle_maps WHERE campaign_id = ? ORDER BY updated_at DESC`).all(campaignId) as Row[];
  return rows.map((r) => {
    const m = parse(r)!;
    return { id: r.id, name: m?.name, biome: m?.biome, cols: m?.cols, rows: m?.rows, image: Boolean(m?.image), active: r.active === 1, updatedAt: r.updated_at, tokens: m?.tokens.length ?? 0, tiles: m?.tiles, lighting: m?.lighting ?? null, background: m?.background ?? null };
  });
}

export function announce(m: BattleMap, reason: string, active = true) {
  publish(m.campaignId, { type: "battlemap", mapId: m.id, version: m.version, active, reason });
}

/** Persist (bumping the version) and announce. */
export function saveMap(db: Db, m: BattleMap, reason = "update"): BattleMap {
  ensure(db);
  const next: BattleMap = { ...m, version: (m.version ?? 0) + 1, updatedAt: new Date().toISOString() };
  db.$client.prepare(`UPDATE battle_maps SET data_json = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(next), next.updatedAt, m.id);
  const active = (db.$client.prepare(`SELECT active FROM battle_maps WHERE id = ?`).get(m.id) as { active: number } | undefined)?.active === 1;
  announce(next, reason, active);
  return next;
}

export function activateMap(db: Db, campaignId: string, id: string | null) {
  ensure(db);
  db.$client.prepare(`UPDATE battle_maps SET active = 0 WHERE campaign_id = ?`).run(campaignId);
  if (id) db.$client.prepare(`UPDATE battle_maps SET active = 1, updated_at = ? WHERE id = ? AND campaign_id = ?`).run(new Date().toISOString(), id, campaignId);
  const m = id ? getMap(db, id) : null;
  publish(campaignId, { type: "battlemap", mapId: id, version: m?.version ?? 0, active: Boolean(id), reason: "activate" });
  return m;
}

export function deleteMap(db: Db, campaignId: string, id: string) {
  ensure(db);
  const wasActive = getActiveMap(db, campaignId)?.id === id;
  db.$client.prepare(`DELETE FROM battle_maps WHERE id = ? AND campaign_id = ?`).run(id, campaignId);
  if (wasActive) publish(campaignId, { type: "battlemap", mapId: null, version: 0, active: false, reason: "delete" });
}

/** Copy a campaign map (tiles, tokens, pins, fog) as a new inactive map. */
export function duplicateMap(db: Db, campaignId: string, id: string): BattleMap | null {
  ensure(db);
  const src = getMap(db, id);
  if (!src || src.campaignId !== campaignId) return null;
  const now = new Date().toISOString();
  const copy: BattleMap = {
    ...structuredClone(src),
    id: randomUUID(),
    name: (src.name.startsWith("Copy of ") ? src.name : `Copy of ${src.name}`).slice(0, 80),
    version: 1,
    updatedAt: now,
  };
  db.$client.prepare(`INSERT INTO battle_maps (id, campaign_id, active, data_json, updated_at) VALUES (?, ?, 0, ?, ?)`).run(copy.id, campaignId, JSON.stringify(copy), now);
  announce(copy, "duplicate", false);
  return copy;
}

export type CreateMapInput =
  | ({ mode: "generate" } & GenOptions)
  | { mode: "blank"; cols?: number; rows?: number; name?: string; biome?: BattleMap["biome"] }
  | { mode: "image"; url: string; name?: string; cols?: number; rows?: number; cellPx?: number; offsetX?: number; offsetY?: number; imageWidth?: number; imageHeight?: number };

export function createMap(db: Db, campaignId: string, input: CreateMapInput, opts: { activate?: boolean; placeParty?: boolean; fog?: boolean; artRoot?: string } = {}): BattleMap {
  ensure(db);
  const now = new Date().toISOString();
  let base: Omit<BattleMap, "id" | "campaignId" | "version" | "tokens" | "templates" | "fog">;
  if (input.mode === "generate") {
    const g = generateBattleMap(input);
    base = { name: g.name, biome: g.biome, cols: g.cols, rows: g.rows, tiles: g.tiles, rooms: g.rooms, seed: g.seed, lightFt: g.lightFt, starts: g.starts, decor: g.decor, style: g.style, lighting: g.lighting, secrets: g.secrets };
  } else if (input.mode === "blank") {
    const cols = clamp(input.cols ?? 30, 8, 80),
      rows = clamp(input.rows ?? 20, 6, 60);
    base = { name: input.name ?? "Blank map", biome: input.biome ?? "plain", cols, rows, tiles: Array.from({ length: rows }, () => ".".repeat(cols)), lightFt: 0, lighting: "daylight", starts: { party: { x: 2, y: Math.floor(rows / 2) }, foes: { x: cols - 3, y: Math.floor(rows / 2) } } };
  } else {
    const cellPx = clamp(input.cellPx ?? 70, 8, 400);
    const cols = clamp(input.cols ?? (input.imageWidth ? Math.round((input.imageWidth - (input.offsetX ?? 0)) / cellPx) : 30), 4, 120);
    const rows = clamp(input.rows ?? (input.imageHeight ? Math.round((input.imageHeight - (input.offsetY ?? 0)) / cellPx) : 20), 4, 120);
    base = {
      name: input.name ?? "Image map",
      biome: "plain",
      cols,
      rows,
      tiles: Array.from({ length: rows }, () => ".".repeat(cols)),
      image: { url: input.url, cellPx, offsetX: input.offsetX ?? 0, offsetY: input.offsetY ?? 0, opacity: 1 },
      showTerrain: false,
      lightFt: 0,
      lighting: "daylight",
      starts: { party: { x: 2, y: Math.floor(rows / 2) }, foes: { x: cols - 3, y: Math.floor(rows / 2) } },
    };
  }
  // Exploration fog by default on every new map: players only ever get what their characters have seen.
  const fogOn = opts.fog ?? true;
  let m: BattleMap = {
    ...base,
    id: randomUUID(),
    campaignId,
    tokens: [],
    templates: [],
    fog: { enabled: fogOn, mode: "los", revealed: emptyFog(base.cols, base.rows) },
    version: 1,
    updatedAt: now,
  };
  if (opts.placeParty !== false) m = placeParty(db, m);
  m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
  db.$client.prepare(`INSERT INTO battle_maps (id, campaign_id, active, data_json, updated_at) VALUES (?, ?, 0, ?, ?)`).run(m.id, campaignId, JSON.stringify(m), now);
  if (opts.activate !== false) activateMap(db, campaignId, m.id);
  return m;
}

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, Math.round(Number(n) || a)));

/** Put a token on the map for every PC that doesn't have one yet (near the party start). */
export function placeParty(db: Db, m: BattleMap): BattleMap {
  let chars: ReturnType<typeof listCharactersForCampaign> = [];
  try {
    chars = listCharactersForCampaign(db, m.campaignId);
  } catch {
    return m;
  }
  const tokens = [...m.tokens];
  const start = m.starts?.party ?? { x: 1, y: 1 };
  for (const ch of chars) {
    if (tokens.some((t) => t.characterId === ch.id)) continue;
    const sheet: any = ch.sheet ?? {};
    const spot = nearestFreeCell({ ...m, tokens }, start.x, start.y, 1);
    if (!spot) break;
    let catalogId: string | undefined;
    try {
      catalogId = getCampaign(db, m.campaignId)?.catalogId ?? undefined;
    } catch {
      /* none */
    }
    const senses = speciesSenses(catalogId, sheet.speciesSlug ?? sheet.raceSlug);
    // On a dark map a PC without darkvision walks in with a lit torch (players / DM can change it).
    const dark = LIGHTING_BASE[mapLighting(m)] === 0 && !senses.darkvision && !(m.lightFt > 0);
    tokens.push({
      id: randomUUID(),
      name: ch.name,
      kind: "pc",
      x: spot.x,
      y: spot.y,
      size: 1,
      characterId: ch.id,
      ownerUserId: ch.ownerUserId,
      artUrl: resolvePortraitUrl({ portraitUrl: sheet.portraitUrl, speciesSlug: sheet.speciesSlug, raceSlug: sheet.raceSlug, classSlug: sheet.classSlug }),
      hp: sheet.currentHp ?? null,
      maxHp: sheet.maxHp ?? null,
      conditions: sheet.conditions ?? [],
      speedFt: Number(sheet.speed) || 30,
      movedFt: 0,
      senses,
      ...(dark ? { light: lightSource(catalogId, "torch") } : {}),
    });
  }
  return { ...m, tokens };
}

export type NewToken = Partial<MapToken> & { name: string; near?: "party" | "foes" | { x: number; y: number } };

/** A free-cell search near the party, always on the map. New foes spawn here instead of a far start. */
export function sceneAnchor(m: Pick<BattleMap, "cols" | "rows" | "tokens" | "starts">): { x: number; y: number } {
  const pcs = m.tokens.filter((t) => t.kind === "pc");
  const a = pcs[0] ?? m.starts?.party ?? { x: 1, y: 1 };
  return {
    x: Math.max(0, Math.min(Math.max(0, m.cols - 1), Math.round(a.x) + 2)),
    y: Math.max(0, Math.min(Math.max(0, m.rows - 1), Math.round(a.y))),
  };
}

export function addTokens(m: BattleMap, list: NewToken[]): { map: BattleMap; added: MapToken[] } {
  const tokens = [...m.tokens];
  const added: MapToken[] = [];
  for (const t of list) {
    const size = clamp(t.size ?? 1, 1, 4);
    const anchor = typeof t.x === "number" && typeof t.y === "number" ? { x: t.x, y: t.y } : t.near && typeof t.near === "object" ? t.near : t.near === "party" ? m.starts?.party : (m.starts?.foes ?? { x: m.cols - 2, y: Math.floor(m.rows / 2) });
    const spot = nearestFreeCell({ ...m, tokens }, anchor?.x ?? 1, anchor?.y ?? 1, size);
    if (!spot) continue;
    const tok: MapToken = {
      id: t.id ?? randomUUID(),
      name: String(t.name).slice(0, 60),
      kind: t.kind ?? "monster",
      x: spot.x,
      y: spot.y,
      size,
      characterId: t.characterId ?? null,
      combatantId: t.combatantId ?? null,
      ownerUserId: t.ownerUserId ?? null,
      artUrl: t.artUrl ?? null,
      monsterSlug: t.monsterSlug ?? null,
      creatureType: t.creatureType ?? null,
      hp: t.hp ?? null,
      maxHp: t.maxHp ?? t.hp ?? null,
      conditions: t.conditions ?? [],
      hidden: Boolean(t.hidden),
      speedFt: t.speedFt ?? 30,
      movedFt: 0,
      lightFt: t.lightFt ?? null,
      journalEntryId: t.journalEntryId ?? null,
      encounterId: t.encounterId ?? null,
      ...(t.side === "ally" || t.side === "enemy" ? { side: t.side } : {}),
      ...(t.light !== undefined ? { light: t.light } : {}),
      ...(t.senses !== undefined ? { senses: t.senses } : {}),
    };
    tokens.push(tok);
    added.push(tok);
  }
  return { map: { ...m, tokens }, added };
}

export class MoveError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 409 = 400,
  ) {
    super(message);
  }
}

/**
 * Move a token. Players may move only their own PC; during combat only on their turn and only as
 * far as their remaining speed (difficult terrain doubles cost). The DM may override.
 */
export function moveToken(
  m: BattleMap,
  tokenId: string,
  to: { x: number; y: number },
  who: { userId: string; isDm: boolean; override?: boolean; inCombat: boolean },
): { map: BattleMap; costFt: number; path: { x: number; y: number }[] } {
  const tok = m.tokens.find((t) => t.id === tokenId);
  if (!tok) throw new MoveError("Token not found", 400);
  const x = Math.round(to.x),
    y = Math.round(to.y);
  if (x < 0 || y < 0 || x + tok.size > m.cols || y + tok.size > m.rows) throw new MoveError("Off the map");
  const mine = tok.ownerUserId === who.userId;
  if (!who.isDm && !mine) throw new MoveError("You can only move your own token", 403);
  const override = who.isDm && who.override !== false;
  if (!override && who.inCombat && m.activeTokenId && m.activeTokenId !== tok.id) throw new MoveError("It isn't your turn — wait for initiative to reach you", 409);
  let costFt = 0;
  let path = [{ x, y }];
  if (!override) {
    const left = who.inCombat && m.activeTokenId === tok.id ? Math.max(0, (tok.speedFt ?? 30) + (tok.dashFt ?? 0) - (tok.movedFt ?? 0)) : Infinity;
    // Players can't path through a secret door nobody has found.
    const res = findPath(who.isDm ? m : { ...m, tiles: playerTiles(m) }, tok, x, y, left);
    if (!res.ok) throw new MoveError(res.error ?? "Can't move there");
    costFt = res.costFt;
    path = res.path;
  }
  // Walking through a closed door opens it. A locked door stays shut unless the DM forces it.
  let tiles = m.tiles;
  const doors = path.filter((p) => terrainAt(m, p.x, p.y) === "+");
  const locked = doors.filter((p) => (m.doorLocks ?? []).some((d) => d.x === p.x && d.y === p.y));
  if (locked.length && !who.isDm) throw new MoveError("That door is locked", 403);
  if (doors.length) tiles = setTerrain(m, doors, "/");
  const doorLocks = doors.length ? (m.doorLocks ?? []).filter((d) => !doors.some((p) => p.x === d.x && p.y === d.y)) : m.doorLocks;
  // Opening a secret door means it has been found.
  const secrets = m.secrets?.map((s) => (doors.some((d) => d.x === s.x && d.y === s.y) ? { ...s, found: true } : s));
  const tokens = m.tokens.map((t) => (t.id === tok.id ? { ...t, x, y, movedFt: (t.movedFt ?? 0) + (who.inCombat && m.activeTokenId === tok.id ? costFt : 0) } : t));
  let next: BattleMap = { ...m, tiles, tokens, ...(secrets ? { secrets } : {}), ...(doorLocks ? { doorLocks } : {}) };
  next = { ...next, fog: { ...next.fog, revealed: revealFromParty(next) } };
  return { map: next, costFt, path };
}

/**
 * Keep the active map in step with the combat tracker: new combatants get tokens (PCs at the
 * party start, foes at the far side), HP / conditions sync, the active token follows initiative
 * and its movement resets each turn.
 */
export function syncCombat(db: Db, campaignId: string, state: CombatState & { combatants: any[] }, art?: (c: any) => string | null): BattleMap | null {
  const m = getActiveMap(db, campaignId);
  if (!m) return null;
  let map: BattleMap = placeParty(db, m);
  const ended = state.status === "ended";
  const pending: Parameters<typeof addTokens>[1] = [];
  // Foe tokens left over from an earlier fight (ended, or lost when the host restarted) would
  // crowd the new one: drop monster/NPC tokens tied to combatants that aren't in this fight.
  const ids = new Set(state.combatants.map((c) => c.id));
  const tokens = map.tokens.filter((t) => ended || t.kind === "pc" || !t.combatantId || ids.has(t.combatantId)).map((t) => ({ ...t }));
  for (const c of state.combatants) {
    if (!c.id) continue;
    let tok = tokens.find((t) => t.combatantId === c.id) ?? tokens.find((t) => !t.combatantId && t.characterId === c.id) ?? tokens.find((t) => !t.combatantId && t.kind !== "pc" && t.name === c.name);
    if (!tok && c.isPc) tok = tokens.find((t) => t.kind === "pc" && !t.combatantId && t.name === c.name);
    if (tok) {
      tok.combatantId = c.id;
      tok.hp = c.hp;
      tok.maxHp = c.maxHp;
      tok.conditions = c.conditions ?? [];
      // Turn bar and map share one label ("Goblin B"); a DM-hidden foe stays hidden on the map too.
      if (c.label) (tok as any).label = c.label;
      if (typeof c.hidden === "boolean") tok.hidden = c.hidden;
      if (c.side === "ally" || c.side === "enemy") tok.side = c.side;
      if (!tok.artUrl && !c.isPc) tok.artUrl = c.displayArtUrl ?? art?.(c) ?? null;
    } else if (!ended) {
      pending.push({
        name: c.name,
        ...(c.label ? { label: c.label } : {}),
        ...(c.hidden ? { hidden: true } : {}),
        kind: c.isPc ? "pc" : c.side === "ally" ? "npc" : "monster",
        combatantId: c.id,
        characterId: c.isPc ? c.id : null,
        hp: c.hp,
        maxHp: c.maxHp,
        conditions: c.conditions ?? [],
        monsterSlug: c.monsterSlug ?? null,
        creatureType: c.creatureType ?? null,
        artUrl: c.isPc ? null : (c.displayArtUrl ?? art?.(c) ?? null),
        size: c.size ?? 1,
        ...(c.side === "ally" || c.side === "enemy" ? { side: c.side } : c.isPc ? { side: "ally" as const } : {}),
        ...(c.isPc ? {} : monsterStats(db, campaignId, c.monsterSlug)),
        near: c.isPc || c.side === "ally" ? "party" : sceneAnchor(map),
      });
    }
  }
  map = { ...map, tokens };
  if (pending.length) map = addTokens(map, pending).map;
  const activeC = ended ? null : state.combatants[state.turnIndex];
  const activeTok = activeC ? map.tokens.find((t) => t.combatantId === activeC.id) : null;
  const prevActive = map.activeTokenId ?? null;
  const nextActive = activeTok?.id ?? null;
  if (nextActive !== prevActive || ended) {
    map = { ...map, activeTokenId: nextActive, tokens: map.tokens.map((t) => (t.id === nextActive || ended ? { ...t, movedFt: 0, dashFt: 0 } : t)) };
  }
  // Spell areas (Thunderwave cubes, Fireball spheres) don't outlive the fight.
  // Concentration effects (a Darkness sphere) last until the caster drops them, not until initiative ends.
  if (ended && map.templates.length) map = { ...map, templates: map.templates.filter((t) => t.casterId || isMagicalDarkness(t)) };
  map = { ...map, fog: { ...map.fog, revealed: revealFromParty(map) } };
  const changed = JSON.stringify(map.tokens) !== JSON.stringify(m.tokens) || map.activeTokenId !== m.activeTokenId || map.templates.length !== m.templates.length;
  return changed ? saveMap(db, map, "combat") : m;
}

/** HP / conditions / portraits changed on character sheets → mirror on their tokens. */
export function syncPartyTokens(db: Db, campaignId: string) {
  const m = getActiveMap(db, campaignId);
  if (!m) return;
  let chars: ReturnType<typeof listCharactersForCampaign> = [];
  try {
    chars = listCharactersForCampaign(db, campaignId);
  } catch {
    return;
  }
  const byId = new Map(chars.map((c) => [c.id, c]));
  const tokens = m.tokens.map((t) => {
    const ch = t.characterId ? byId.get(t.characterId) : null;
    if (!ch) return t;
    const s: any = ch.sheet ?? {};
    const portrait = resolvePortraitUrl({ portraitUrl: s.portraitUrl, speciesSlug: s.speciesSlug, raceSlug: s.raceSlug, classSlug: s.classSlug });
    return { ...t, name: ch.name, hp: s.currentHp ?? t.hp, maxHp: s.maxHp ?? t.maxHp, conditions: s.conditions ?? [], artUrl: portrait, speedFt: Number(s.speed) || t.speedFt || 30, ownerUserId: ch.ownerUserId };
  });
  // A hero made after the map already exists must still land on it with fog revealed
  // around them (TF-004). placeParty skips PCs that already have a token.
  const placed = placeParty(db, { ...m, tokens });
  const next = { ...placed, fog: { ...placed.fog, revealed: revealFromParty(placed) } };
  const changed =
    JSON.stringify(next.tokens) !== JSON.stringify(m.tokens) ||
    JSON.stringify(next.fog.revealed) !== JSON.stringify(m.fog.revealed);
  if (changed) saveMap(db, next, "character");
}

export function fogEdit(
  m: BattleMap,
  op: { action: "reveal" | "hide" | "reveal-all" | "hide-all"; cells?: { x: number; y: number }[]; rect?: { x0: number; y0: number; x1: number; y1: number }; circle?: { x: number; y: number; radiusFt: number }; room?: string },
): BattleMap {
  const value = op.action.startsWith("reveal") ? "1" : "0";
  if (op.action === "reveal-all" || op.action === "hide-all") return { ...m, fog: { ...m.fog, revealed: emptyFog(m.cols, m.rows, value) } };
  let cells = op.cells ?? [];
  if (op.rect) {
    const { x0, y0, x1, y1 } = op.rect;
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) cells.push({ x, y });
  }
  if (op.circle) {
    const r = op.circle.radiusFt / 5;
    for (let y = Math.floor(op.circle.y - r); y <= Math.ceil(op.circle.y + r); y++)
      for (let x = Math.floor(op.circle.x - r); x <= Math.ceil(op.circle.x + r); x++) if (Math.hypot(x - op.circle.x, y - op.circle.y) <= r) cells.push({ x, y });
  }
  if (op.room) {
    const r = m.rooms?.find((rr) => rr.id === op.room);
    if (r) for (let y = r.y - 1; y <= r.y + r.h; y++) for (let x = r.x - 1; x <= r.x + r.w; x++) cells.push({ x, y });
  }
  cells = cells.filter((c) => c.x >= 0 && c.y >= 0 && c.x < m.cols && c.y < m.rows);
  return { ...m, fog: { ...m.fog, revealed: revealCells(m, cells, value) } };
}

/** Token status for public views. */
export const statusOf = (t: MapToken) => hpStatus(t.hp, t.maxHp);
export { footprint };

/**
 * Put a cast spell's area on the active map: centred on a token (default: the caster's own
 * token, which is how Darkness is usually aimed at a point) or an explicit cell. Concentration
 * spells remember their caster so the area disappears when concentration ends.
 */
export function placeSpellTemplate(
  db: Db,
  campaignId: string,
  input: {
    spell: { slug: string; name: string; data?: any; textMarkdown?: string };
    casterId?: string | null;
    at?: { token?: string; x?: number; y?: number } | null;
    byUserId?: string | null;
  },
): { map: BattleMap; template: AreaTemplate } | { error: string } {
  const m = getActiveMap(db, campaignId);
  if (!m) return { error: "no active battle map" };
  const area = spellArea(input.spell);
  if (!area) return { error: `${input.spell.name} has no area to place` };
  const at = input.at ?? {};
  let ox: number | null = null;
  let oy: number | null = null;
  const want = typeof at.token === "string" ? at.token.trim().toLowerCase() : "";
  const tok = want
    ? m.tokens.find((t) => t.id === at.token || t.name.toLowerCase() === want) ?? m.tokens.find((t) => t.name.toLowerCase().includes(want))
    : Number.isFinite(at.x) && Number.isFinite(at.y)
      ? null
      : m.tokens.find((t) => input.casterId && t.characterId === input.casterId);
  if (want && !tok) return { error: `no token named "${at.token}" on the map` };
  if (tok) {
    const sq = tok.size || 1;
    ox = tok.x + sq / 2;
    oy = tok.y + sq / 2;
  } else if (Number.isFinite(at.x) && Number.isFinite(at.y)) {
    ox = Math.max(0, Math.min(m.cols - 1, Math.floor(Number(at.x)))) + 0.5;
    oy = Math.max(0, Math.min(m.rows - 1, Math.floor(Number(at.y)))) + 0.5;
  }
  if (ox == null || oy == null) return { error: "say where: at.token (a token name) or at.x/at.y (a cell)" };
  const concentration = Boolean(input.spell.data?.concentration);
  const dark = input.spell.slug === "darkness";
  const t: AreaTemplate = {
    id: randomUUID(),
    shape: area.shape,
    sizeFt: area.sizeFt,
    ...(area.widthFt ? { widthFt: area.widthFt } : {}),
    ox,
    oy,
    dir: 0,
    label: input.spell.name,
    spellSlug: input.spell.slug,
    ...(dark ? { effect: "darkness" as const } : {}),
    ...(concentration && input.casterId ? { casterId: input.casterId } : {}),
    byUserId: input.byUserId ?? null,
    createdAt: new Date().toISOString(),
  } as AreaTemplate;
  // A caster concentrates on one spell at a time: their earlier concentration area goes away.
  const keep = m.templates.filter((x) => !(concentration && input.casterId && x.casterId === input.casterId));
  const map = saveMap(db, { ...m, templates: [...keep.slice(-11), t] }, "template");
  return { map, template: t };
}

/** Concentration ended (dropped, broken, a new concentration spell, a Long Rest): clear that caster's areas. */
export function dropConcentrationTemplates(db: Db, campaignId: string, casterId: string, exceptSlug?: string | null): BattleMap | null {
  ensure(db);
  const rows = db.$client.prepare(`SELECT id FROM battle_maps WHERE campaign_id = ?`).all(campaignId) as { id: string }[];
  let out: BattleMap | null = null;
  for (const r of rows) {
    const m = getMap(db, r.id);
    const dropping = m?.templates?.filter((t) => t.casterId === casterId && t.spellSlug !== exceptSlug) ?? [];
    if (!dropping.length || !m) continue;
    const tokenIds = new Set(dropping.filter((t) => t.shape !== "emanation" && t.tokenId).map((t) => t.tokenId!));
    out = saveMap(db, {
      ...m,
      templates: m.templates.filter((t) => !(t.casterId === casterId && t.spellSlug !== exceptSlug)),
      tokens: m.tokens.filter((t) => !tokenIds.has(t.id) || Boolean(t.combatantId)),
    }, "template");
  }
  return out;
}
