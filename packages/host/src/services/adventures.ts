import {
  foeSlug,
  isSceneMood,
  pickNpcPortrait,
  rateEncounter,
  rateXp,
  scaleEncounter,
  sensesFromMonster,
  sizeSquares,
  type Adventure,
  type AdventureScene,
  type BattleMap,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { SceneService } from "./scene-art.js";
import { ADVENTURES, adventureById } from "../adventures/index.js";
import { activateMap, addTokens, createMap, getMap, saveMap } from "./battlemap.js";
import { getCampaign } from "./campaigns.js";
import { createHandout } from "./handouts.js";
import { getAudioState, setSceneMood } from "./audio-state.js";
import { monsterArtFor, defaultArtRoot } from "./art.js";
import { entityBySlug } from "../routes/battlemap.js";
import { listCharactersForCampaign } from "./characters.js";

/**
 * Starter adventures attached to a campaign: which adventure, the current scene, the battle maps
 * already built for it, encounters already placed and handouts already given. Entering a scene is
 * fully offline: a fixed-seed generated map, SRD monsters from the campaign's catalog, a curated
 * backdrop and the scene's music mood.
 */

export type AdventureState = {
  adventure: Adventure;
  sceneId: string | null;
  visited: string[];
  maps: Record<string, string>;
  placed: string[];
  handouts: string[];
  beganAt: string | null;
  /** Secret ids the party has earned (truth, npc:<id>, clue:<slug>). Engine-gated — not model memory. */
  knownSecrets: string[];
  /** Low-confidence travel the engine noticed: the DM gets a one-tap "Move to …?" chip (Phase 2.2). */
  travelSuggestion?: TravelSuggestion | null;
};

export type TravelSuggestion = { sceneId: string; title: string; reason: string; at: string; deferred?: boolean };

const ready = new WeakSet<object>();
function ensure(db: Db) {
  if (ready.has(db)) return;
  db.$client.exec(`CREATE TABLE IF NOT EXISTS campaign_adventures (
    campaign_id TEXT PRIMARY KEY,
    adventure_id TEXT NOT NULL,
    state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  )`);
  ready.add(db);
}

export class AdventureError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export function attachAdventure(db: Db, campaignId: string, adventureId: string): AdventureState {
  ensure(db);
  const a = adventureById(adventureId);
  if (!a) throw new AdventureError(`Unknown adventure: ${adventureId}`, 404);
  const st = { sceneId: null, visited: [], maps: {}, placed: [], handouts: [], beganAt: null, knownSecrets: [] as string[] };
  db.$client
    .prepare(`INSERT INTO campaign_adventures (campaign_id, adventure_id, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET adventure_id = excluded.adventure_id, state_json = excluded.state_json, updated_at = excluded.updated_at`)
    .run(campaignId, a.id, JSON.stringify(st), new Date().toISOString());
  return { adventure: a, ...st };
}

/**
 * A starter adventure with no mood yet (the demo opens on its first scene) takes that scene's
 * music. A DM's explicit silence (mood cleared) is left alone.
 */
export function ensureOpeningMood(db: Db, campaignId: string): void {
  const cur = getAudioState(db, campaignId);
  if (cur.mood || cur.moodBy) return;
  const st = getAdventureState(db, campaignId);
  if (!st) return;
  const scene = (st.sceneId ? st.adventure.scenes.find((s) => s.id === st.sceneId) : null) ?? st.adventure.scenes[0];
  if (!scene?.mood || !isSceneMood(scene.mood)) return;
  setSceneMood(db, campaignId, scene.mood, "ai", null, scene.title);
}

export function getAdventureState(db: Db, campaignId: string): AdventureState | null {
  ensure(db);
  const row = db.$client.prepare(`SELECT adventure_id, state_json FROM campaign_adventures WHERE campaign_id = ?`).get(campaignId) as { adventure_id: string; state_json: string } | undefined;
  const a = row ? adventureById(row.adventure_id) : null;
  if (!row || !a) return null;
  let s: any = {};
  try {
    s = JSON.parse(row.state_json);
  } catch {
    /* fresh */
  }
  return { adventure: a, sceneId: s.sceneId ?? null, visited: s.visited ?? [], maps: s.maps ?? {}, placed: s.placed ?? [], handouts: s.handouts ?? [], beganAt: s.beganAt ?? null, knownSecrets: Array.isArray(s.knownSecrets) ? s.knownSecrets.map(String) : [], travelSuggestion: s.travelSuggestion ?? null };
}

/** Set or clear the pending travel suggestion. */
export function setTravelSuggestion(db: Db, campaignId: string, sug: TravelSuggestion | null) {
  const st = getAdventureState(db, campaignId);
  if (!st) return;
  if (!sug && !st.travelSuggestion) return;
  st.travelSuggestion = sug;
  saveState(db, campaignId, st);
}

function saveState(db: Db, campaignId: string, st: AdventureState) {
  const { adventure, ...rest } = st;
  db.$client.prepare(`UPDATE campaign_adventures SET state_json = ?, updated_at = ? WHERE campaign_id = ?`).run(JSON.stringify(rest), new Date().toISOString(), campaignId);
}

const coins = (c?: { gp?: number; sp?: number; cp?: number }) =>
  c ? [c.gp && `${c.gp} gp`, c.sp && `${c.sp} sp`, c.cp && `${c.cp} cp`].filter(Boolean).join(", ") : "";

/** Character levels of the party at the table (empty when nobody has a character yet). */
export function partyLevels(db: Db, campaignId: string): number[] {
  try {
    return listCharactersForCampaign(db, campaignId).map((c) => Number((c.sheet as any)?.level) || 1);
  } catch {
    return [];
  }
}

/**
 * Encounter scaling for authored fights (Phase 3.2): adventures are written for 4 characters at the
 * encounter's level. Keep the designed difficulty but fit the minion count to the actual party
 * (named foes — bosses — always stay). Returns the per-foe counts to place.
 */
export function scaledFoeCounts(registry: CatalogRegistry | null, catalogId: string, a: Adventure, encId: string, levels: number[]): { counts: number[]; note: string | null } {
  const e = a.encounters.find((x) => x.id === encId);
  if (!e) return { counts: [], note: null };
  const base = e.foes.map((f) => f.count);
  // The tutorial's fight is scripted beat by beat: never rescale it.
  if (!levels.length || !registry || a.scripted) return { counts: base, note: null };
  const xpOf = (f: (typeof e.foes)[number]) => Number(entityBySlug(registry, catalogId, "monster", foeSlug(f, catalogId))?.data?.xp) || 0;
  const designLevel = e.level ?? a.levels[0] ?? 1;
  const designXp = e.foes.reduce((n, f) => n + xpOf(f) * f.count, 0);
  const rated = rateXp(designXp, [designLevel, designLevel, designLevel, designLevel]);
  const difficulty = rated === "trivial" ? "easy" : rated === "beyond deadly" ? "deadly" : rated;
  const r = scaleEncounter(
    e.foes.map((f, i) => ({ key: String(i), name: f.name ?? foeSlug(f, catalogId), xp: xpOf(f), count: f.count, boss: Boolean(f.name) && f.count === 1 })),
    levels,
    difficulty,
    { grow: true, designParty: 4 },
  );
  return { counts: e.foes.map((_f, i) => r.groups.find((g) => g.key === String(i))?.count ?? 0), note: r.changed ? r.note : null };
}

/** The designed difficulty of the current adventure scene's fight (start_encounter keeps it). */
export function sceneEncounterDifficulty(db: Db, registry: CatalogRegistry | null | undefined, campaignId: string): "easy" | "medium" | "hard" | "deadly" | null {
  try {
    const st = getAdventureState(db, campaignId);
    if (!st || st.adventure.scripted || !registry) return null;
    const a = st.adventure;
    const cur = a.scenes.find((x) => x.id === st.sceneId);
    const e = a.encounters.find((x) => x.id === cur?.encounterIds?.[0]);
    if (!e) return null;
    const catalogId = getCampaign(db, campaignId)?.catalogId ?? "";
    const lv = e.level ?? a.levels[0] ?? 1;
    const xp = e.foes.reduce((n, f) => n + (Number(entityBySlug(registry, catalogId, "monster", foeSlug(f, catalogId))?.data?.xp) || 0) * f.count, 0);
    const r = rateXp(xp, [lv, lv, lv, lv]);
    return r === "trivial" ? "easy" : r === "beyond deadly" ? "deadly" : r;
  } catch {
    return null;
  }
}

const foeLine = (a: Adventure, encId: string, catalogId?: string, scaled?: { counts: number[]; note: string | null }) => {
  const e = a.encounters.find((x) => x.id === encId);
  if (!e) return "";
  const foes = e.foes
    .map((f, i) => ({ f, n: scaled?.counts[i] ?? f.count }))
    .filter((x) => x.n > 0)
    .map(({ f, n }) => `${n}× ${f.name ? `${f.name} (${foeSlug(f, catalogId ?? "")})` : foeSlug(f, catalogId ?? "")}`)
    .join(", ");
  return `${e.title}${e.optional ? " (avoidable)" : ""}: ${foes}${scaled?.note ? ` (scaled to this party: ${scaled.note})` : ""}. ${e.tactics}`;
};


/** Distinctive secret entries for engine gating + narration scrub. */
export type AdventureSecret = { id: string; label: string; full: string; needles: string[] };

const SPOILER_PHRASES = ["cold lady", "candle priest", "cracked crystal"];

/** Build the catalog of spoilers the party must earn before they appear in play. */
export function adventureSecrets(a: Adventure): AdventureSecret[] {
  // Text the players get anyway (pitch, boxed read-aloud, handouts, who's who). A "needle" found
  // there is not a spoiler: scrubbing it deleted every sentence that named Marta Hobb or Old Wendel
  // (Phase 2 fix — that is how the 25 gp reward went "hazy").
  const publicBlob = [a.title, a.tagline, a.pitch, ...a.scenes.flatMap((s) => [s.title, s.readAloud]), ...a.handouts.flatMap((h) => [h.title, h.body, h.signature ?? ""]), ...a.npcs.flatMap((n) => [n.name, n.role, n.look])]
    .join(" \n ")
    .toLowerCase();
  const isSpoiler = (needle: string) => {
    const low = needle.toLowerCase();
    if (SPOILER_PHRASES.includes(low)) return true;
    if (!/\s/.test(needle.trim()) && needle === low) return false; // a lone common word ("family")
    return !publicBlob.includes(low);
  };
  const needlesFrom = (s: string) => {
    const n: string[] = [];
    for (const m of s.matchAll(/(?<![A-Za-z])["“']([^"”']{3,40})["”'](?![A-Za-z])/g)) n.push(m[1]);
    const lower = s.toLowerCase();
    for (const phrase of SPOILER_PHRASES) {
      if (lower.includes(phrase)) n.push(phrase);
    }
    for (const m of s.matchAll(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/g)) n.push(m[1]);
    return [...new Set(n.map((x) => x.trim()).filter((x) => x.length >= 4 && isSpoiler(x)))];
  };
  // Scan the whole adventure for known spoiler epithets (they often live in NPC wants / scene notes).
  const blob = [a.truth, ...a.npcs.flatMap((n) => [n.wants, n.secret ?? ""]), ...a.scenes.map((s) => s.dm)].join(" ").toLowerCase();
  const globalSpoilers = SPOILER_PHRASES.filter((phrase) => blob.includes(phrase));
  const out: AdventureSecret[] = [
    { id: "truth", label: "the adventure's hidden truth", full: a.truth, needles: [...new Set([...needlesFrom(a.truth), ...globalSpoilers])] },
  ];
  for (const n of a.npcs) {
    if (!n.secret) continue;
    out.push({ id: `npc:${n.id}`, label: `${n.name}'s secret`, full: n.secret, needles: needlesFrom(n.secret) });
  }
  return out;
}

/** Mark secrets as known (idempotent). Returns newly revealed ids. */
export function revealAdventureSecrets(db: Db, campaignId: string, ids: string[]): { knownSecrets: string[]; newly: string[] } {
  const st = getAdventureState(db, campaignId);
  if (!st) throw new AdventureError("No adventure attached", 404);
  const catalog = new Set(adventureSecrets(st.adventure).map((s) => s.id));
  const newly: string[] = [];
  for (const id of ids.map(String)) {
    if (!catalog.has(id) && !id.startsWith("clue:")) {
      throw new AdventureError(`Unknown secret id: ${id}`);
    }
    if (!st.knownSecrets.includes(id)) {
      st.knownSecrets.push(id);
      newly.push(id);
    }
  }
  if (newly.length) saveState(db, campaignId, st);
  return { knownSecrets: st.knownSecrets, newly };
}

/**
 * Strip unrevealed secret phrases from player-visible narration.
 * Prefer engine state over model memory (Phase 1.3).
 */
export function scrubSecretLeaks(text: string, a: Adventure, knownSecrets: string[]): string {
  const known = new Set(knownSecrets);
  let out = String(text ?? "");
  for (const s of adventureSecrets(a)) {
    if (known.has(s.id)) continue;
    for (const needle of s.needles) {
      if (needle.length < 4) continue;
      const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!new RegExp(esc, "i").test(out)) continue;
      out = out
        .split(/(?<=[.!?])\s+/)
        .filter((sent) => !new RegExp(esc, "i").test(sent))
        .join(" ");
    }
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

/** Markdown docs for the campaign's DM modes: outline (plot), bible (canon), secrets. */
export function adventureDocs(a: Adventure, catalogId = "dnd.srd521.ccby.v1"): { outlineMarkdown: string; bibleMarkdown: string; secretsMarkdown: string } {
  const outline = [
    `# ${a.title}`,
    `*${a.tagline}* — levels ${a.levels[0]}–${a.levels[1]}, ${a.sessions}.`,
    "",
    a.pitch,
    "",
    "## Scenes",
    ...a.scenes.map((s, i) => `${i + 1}. **${s.title}** [${s.id}] — ${s.dm.split(/(?<=\.)\s/)[0]}${s.next?.length ? ` Next: ${s.next.map((n) => `${n.scene} (${n.when})`).join("; ")}.` : ""}`),
    "",
    "## Running it",
    a.adapting,
    "",
    "## Endings",
    ...a.endings.map((e) => `- ${e}`),
  ].join("\n");
  const bible = [
    `# ${a.title} — canon`,
    `Setting: ${a.setting}`,
    "",
    "## NPCs",
    ...a.npcs.map((n) => `- **${n.name}** (${n.species}, ${n.role}; ${n.attitude}). ${n.look} Wants: ${n.wants}${n.stats ? ` Stats: ${foeSlug(n.stats as any, catalogId)}.` : ""}`),
    "",
    "## Encounters",
    ...a.encounters.map((e) => `- ${foeLine(a, e.id, catalogId)}`),
    "",
    "## Handouts",
    ...a.handouts.map((h) => `- **${h.title}**: ${h.body}`),
  ].join("\n");
  const secrets = [`## The truth`, a.truth, "", "## NPC secrets", ...a.npcs.filter((n) => n.secret).map((n) => `- ${n.name}: ${n.secret}`)].join("\n");
  return { outlineMarkdown: outline, bibleMarkdown: bible, secretsMarkdown: secrets };
}

/** System-prompt block: the adventure brief + the current scene in detail (every DM mode). */
export function adventureContextBlock(db: Db, campaignId: string, registryRef: CatalogRegistry | null = null): string {
  let st: AdventureState | null = null;
  try {
    st = getAdventureState(db, campaignId);
  } catch {
    return "";
  }
  if (!st) return "";
  const a = st.adventure;
  const catalogId = getCampaign(db, campaignId)?.catalogId ?? "";
  const cur = a.scenes.find((s) => s.id === st!.sceneId) ?? null;
  // Scripted (tutorial): Tableforge enters scenes itself; the AI only gets the current scene to colour its replies.
  if (a.scripted) {
    if (!cur) return "";
    const npcs = a.npcs.filter((n) => cur.npcIds?.includes(n.id));
    return `\n\nCURRENT SCENE (scripted, do not call scene tools): ${cur.title}. ${cur.readAloud}${npcs.length ? `\nNPCs here: ${npcs.map((n) => `${n.name} (${n.role}; ${n.look} Wants: ${n.wants})`).join(" | ")}` : ""}`;
  }
  const known = new Set(st!.knownSecrets ?? []);
  const secrets = adventureSecrets(a);
  const lines = [
    `STARTER ADVENTURE "${a.title}" (levels ${a.levels[0]}–${a.levels[1]}). Run it faithfully — its scenes, NPCs, clues and fights — but adapt to the players' choices: never force them back on rails; move or merge scenes when they go elsewhere. ${a.adapting}`,
    `Scenes: ${a.scenes.map((s) => `${s.id} = ${s.title}${st!.visited.includes(s.id) ? " (visited)" : ""}`).join("; ")}.`,
    "When the party arrives at a new scene, call adventure_scene with its scene_id FIRST: it builds the battle map, places the foes and NPCs, sets the backdrop and music and gives the scene's handouts; then narrate its read-aloud text (lightly adapted to what the players did). Call adventure_handout when the party finds a handout. Use the listed SRD monsters (start_encounter with those slugs) when a fight starts.",
    "SECRETS are engine-gated: never name, confirm, or invent spoilers (epithets, hidden identities, the adventure twist) in player-visible narration until their id is listed under REVEALED. If a player probes early, stay in character and deflect without confirming. Call adventure_reveal when the party earns a clue in play.",
  ];
  const revealed = secrets.filter((s) => known.has(s.id));
  const locked = secrets.filter((s) => !known.has(s.id));
  if (revealed.length) lines.push(`REVEALED (ok to use in narration): ${revealed.map((s) => `[${s.id}] ${s.full}`).join(" || ")}`);
  if (locked.length) {
    lines.push(
      `LOCKED (DM steering only — do not speak these): ${locked.map((s) => `[${s.id}] ${s.label}`).join("; ")}. Full text is withheld until adventure_reveal.`,
    );
  }
  if (!cur) lines.push(`Not begun yet: the first scene is ${a.scenes[0].id} (${a.scenes[0].title}). When the players are ready to start, call adventure_scene with scene_id "${a.scenes[0].id}".`);
  else {
    lines.push(`CURRENT SCENE ${cur.id} — ${cur.title}. ${cur.dm}`);
    const npcs = a.npcs.filter((n) => cur.npcIds?.includes(n.id));
    if (npcs.length) {
      lines.push(
        `NPCs here: ${npcs
          .map((n) => {
            const secretBit = n.secret && known.has(`npc:${n.id}`) ? ` Secret (revealed): ${n.secret}` : n.secret ? " (has a locked secret — call adventure_reveal when earned)" : "";
            return `${n.name} (${n.species} ${n.role}, ${n.attitude}; wants ${n.wants}${secretBit})`;
          })
          .join(" | ")}`,
      );
    }
    const levels = partyLevels(db, campaignId);
    for (const e of cur.encounterIds ?? []) lines.push(`Encounter — ${foeLine(a, e, catalogId, scaledFoeCounts(registryRef, catalogId, a, e, levels))}`);
    if (cur.clues?.length) lines.push(`Clues to find: ${cur.clues.join(" ")}`);
    if (cur.treasure) lines.push(`Treasure: ${[coins(cur.treasure.coins), ...cur.treasure.items].filter(Boolean).join(", ")} — ${cur.treasure.where} (use award_loot with these SRD items when found).`);
    if (cur.next?.length)
      lines.push(`NEXT SCENES — the moment the players head to one (even in the same message), call adventure_scene with its scene_id in this turn, then narrate its read-aloud: ${cur.next.map((n) => `"${n.scene}" when ${n.when}`).join("; ")}.`);
  }
  const left = a.handouts.filter((h) => !st!.handouts.includes(h.id));
  if (left.length) lines.push(`Handouts not yet given: ${left.map((h) => `${h.id} (${h.title})`).join("; ")}.`);
  return `\n\n${lines.join("\n")}`;
}

export type EnterDeps = { db: Db; registry: CatalogRegistry; scenes?: SceneService | null; userId: string; sessionId?: string | null };

export type EnterResult = {
  scene: Pick<AdventureScene, "id" | "title" | "readAloud" | "backdrop" | "mood">;
  map: { id: string; name: string; lighting?: string | null } | null;
  placed: string[];
  handouts: string[];
  encounters: { id: string; title: string; xp: number; rating: string }[];
};

/** Monster/NPC tokens for a scene's encounters and NPCs (once per adventure). */
function sceneTokens(deps: EnterDeps, campaignId: string, a: Adventure, s: AdventureScene, st: AdventureState, m: BattleMap) {
  const catalogId = getCampaign(deps.db, campaignId)?.catalogId ?? "";
  const list: Parameters<typeof addTokens>[1] = [];
  for (const nid of s.npcIds ?? []) {
    const key = `npc:${nid}`;
    if (st.placed.includes(key)) continue;
    const n = a.npcs.find((x) => x.id === nid);
    if (!n) continue;
    st.placed.push(key);
    // Hostile NPCs whose stat block is in an encounter appear with that encounter instead.
    if (n.attitude === "hostile" && (s.encounterIds ?? []).some((e) => a.encounters.find((x) => x.id === e)?.foes.some((f) => f.name === n.name))) continue;
    list.push({ name: n.name, kind: "npc", near: n.attitude === "hostile" || n.attitude === "afraid" ? "foes" : "party", ...(n.attitude === "hostile" ? { side: "enemy" as const } : {}), artUrl: pickNpcPortrait({ name: n.name, species: n.species, role: n.role, description: n.look }).url });
  }
  for (const eid of s.encounterIds ?? []) {
    const key = `enc:${eid}`;
    if (st.placed.includes(key)) continue;
    const e = a.encounters.find((x) => x.id === eid);
    if (!e) continue;
    st.placed.push(key);
    const { counts } = scaledFoeCounts(deps.registry, catalogId, a, eid, partyLevels(deps.db, campaignId));
    for (const [fi, f] of e.foes.entries()) {
      const slug = foeSlug(f, catalogId);
      const mon = entityBySlug(deps.registry, catalogId, "monster", slug);
      const count = counts[fi] ?? f.count;
      for (let i = 0; i < count; i++) {
        const base = f.name ?? mon?.name ?? slug;
        list.push({
          name: count > 1 ? `${base} ${i + 1}` : base,
          kind: "monster",
          near: "foes",
          monsterSlug: mon?.slug ?? slug,
          creatureType: mon?.data?.type ?? null,
          size: sizeSquares(mon?.data?.size),
          hp: mon?.data?.hp ?? null,
          maxHp: mon?.data?.hp ?? null,
          speedFt: parseInt(String(mon?.data?.speed?.walk ?? 30), 10) || 30,
          senses: sensesFromMonster(mon?.data?.senses),
          artUrl: monsterArtFor({ monsterSlug: mon?.slug ?? slug, creatureType: mon?.data?.type, name: base }, defaultArtRoot()),
        });
      }
    }
  }
  return addTokens(m, list);
}

/** XP and budget rating of an encounter for the adventure's level band (party of 4). */
export function encounterXp(registry: CatalogRegistry, catalogId: string, a: Adventure, encId: string, level?: number) {
  const e = a.encounters.find((x) => x.id === encId);
  if (!e) return null;
  level ??= e.level ?? a.levels[0];
  let xp = 0;
  const missing: string[] = [];
  for (const f of e.foes) {
    const slug = foeSlug(f, catalogId);
    const mon = entityBySlug(registry, catalogId, "monster", slug);
    if (!mon) missing.push(slug);
    xp += (Number(mon?.data?.xp) || 0) * f.count;
  }
  return { ...rateEncounter(xp, level!), missing };
}

/** Enter (or return to) an adventure scene: map, tokens, backdrop, music, handouts. */
export function enterScene(deps: EnterDeps, campaignId: string, sceneId: string): EnterResult {
  const st = getAdventureState(deps.db, campaignId);
  if (!st) throw new AdventureError("This campaign has no starter adventure", 404);
  const a = st.adventure;
  const s = a.scenes.find((x) => x.id === sceneId || x.title.toLowerCase() === String(sceneId).toLowerCase());
  if (!s) throw new AdventureError(`Unknown scene "${sceneId}". Scenes: ${a.scenes.map((x) => x.id).join(", ")}`);
  const catalogId = getCampaign(deps.db, campaignId)?.catalogId ?? "";
  let mapOut: EnterResult["map"] = null;
  let placed: string[] = [];
  if (s.mapId) {
    const spec = a.maps.find((x) => x.id === s.mapId);
    let m = st.maps[s.mapId] ? getMap(deps.db, st.maps[s.mapId]) : null;
    if (m) activateMap(deps.db, campaignId, m.id);
    else if (spec) {
      m = createMap(deps.db, campaignId, { mode: "generate", biome: spec.biome, seed: spec.seed, cols: spec.cols, rows: spec.rows, name: spec.name, scene: spec.scene, lighting: spec.lighting });
      st.maps[s.mapId] = m.id;
    }
    if (m) {
      const out = sceneTokens(deps, campaignId, a, s, st, m);
      if (out.added.length) m = saveMap(deps.db, out.map, "token");
      placed = out.added.map((t) => t.name);
      mapOut = { id: m.id, name: m.name, lighting: m.lighting ?? null };
    }
  }
  const given: string[] = [];
  for (const hid of s.handoutIds ?? []) {
    if (st.handouts.includes(hid)) continue;
    const h = a.handouts.find((x) => x.id === hid);
    if (!h) continue;
    createHandout(deps.db, deps.registry, "", campaignId, { kind: "letter", title: h.title, body: h.body, signature: h.signature, everyone: true, userId: deps.userId, sessionId: deps.sessionId ?? null });
    st.handouts.push(hid);
    given.push(h.title);
  }
  try {
    deps.scenes?.setScene({ campaignId, sessionId: deps.sessionId ?? null, title: s.title, description: s.backdropText, location: s.title, presetSlug: s.backdrop });
  } catch {
    /* backdrop optional */
  }
  if (s.mood) {
    try {
      setSceneMood(deps.db, campaignId, s.mood, "ai", deps.sessionId ?? null, s.title);
    } catch {
      /* audio optional */
    }
  }
  st.sceneId = s.id;
  st.travelSuggestion = null;
  if (!st.visited.includes(s.id)) st.visited.push(s.id);
  st.beganAt ??= new Date().toISOString();
  saveState(deps.db, campaignId, st);
  return {
    scene: { id: s.id, title: s.title, readAloud: s.readAloud, backdrop: s.backdrop, mood: s.mood },
    map: mapOut,
    placed,
    handouts: given,
    encounters: (s.encounterIds ?? []).map((id) => {
      const r = encounterXp(deps.registry, catalogId, a, id);
      return { id, title: a.encounters.find((e) => e.id === id)?.title ?? id, xp: r?.xp ?? 0, rating: r?.rating ?? "?" };
    }),
  };
}

/** Give one of the adventure's handouts (found later in play). */
export function giveAdventureHandout(deps: EnterDeps, campaignId: string, handoutId: string) {
  const st = getAdventureState(deps.db, campaignId);
  if (!st) throw new AdventureError("This campaign has no starter adventure", 404);
  const key = String(handoutId).toLowerCase();
  const h = st.adventure.handouts.find((x) => x.id === key || x.title.toLowerCase() === key);
  if (!h) throw new AdventureError(`Unknown handout "${handoutId}". Handouts: ${st.adventure.handouts.map((x) => x.id).join(", ")}`);
  if (st.handouts.includes(h.id)) return { title: h.title, already: true };
  createHandout(deps.db, deps.registry, "", campaignId, { kind: "letter", title: h.title, body: h.body, signature: h.signature, everyone: true, userId: deps.userId, sessionId: deps.sessionId ?? null });
  st.handouts.push(h.id);
  saveState(deps.db, campaignId, st);
  return { title: h.title, already: false };
}

/** What a viewer may see of the adventure (players: title + scene titles visited; DM: everything). */
export function adventureView(db: Db, campaignId: string, isDm: boolean) {
  const st = getAdventureState(db, campaignId);
  if (!st || st.adventure.scripted) return null;
  const a = st.adventure;
  const cur = a.scenes.find((s) => s.id === st.sceneId) ?? null;
  const base = { id: a.id, title: a.title, tagline: a.tagline, levels: a.levels, sessions: a.sessions, began: Boolean(st.beganAt), scene: cur ? { id: cur.id, title: cur.title } : null };
  if (!isDm) return { ...base, pitch: a.pitch, visited: a.scenes.filter((s) => st.visited.includes(s.id)).map((s) => ({ id: s.id, title: s.title })) };
  return {
    ...base,
    pitch: a.pitch,
    visited: st.visited,
    handoutsGiven: st.handouts,
    travelSuggestion: st.travelSuggestion ?? null,
    scenes: a.scenes.map((s) => ({ id: s.id, title: s.title, readAloud: s.readAloud, dm: s.dm, encounterIds: s.encounterIds ?? [], next: s.next ?? [] })),
    npcs: a.npcs,
    handouts: a.handouts,
  };
}

export const listAdventures = () => ADVENTURES;
