/**
 * Reactive world (host side): applies typed world effects from rulings and DM tools to the active
 * map's world state, runs fire / hazards each round, propagates stimuli to creatures (passive
 * Perception, walls muffle) and lets enemies react (investigate, alarm, take the bait, see
 * through it). See packages/shared/src/world.ts and minds.ts for the rules, docs/freeform-actions.md
 * for the API.
 *
 * Privacy: the DM gets a `dm_world` event per change (enemy reactions, rolls, hidden sources);
 * each player whose character perceived a stimulus gets a `dm_perceived` whisper (toUserIds) with
 * only what they sensed and from which direction; the map itself reaches players through
 * viewForPlayer → worldForPlayer.
 */
import { randomUUID } from "node:crypto";
import {
  STIMULUS_FT,
  direction,
  fallDice,
  adjustedDamage,
  concentrationSaveDc,
  rollD20,
  findProp,
  footprint,
  gridDistanceFt,
  hpStatus,
  hazardCells,
  ignite as igniteCell,
  floorMaterial,
  extinguish,
  isOutdoors,
  isPassable,
  mindFor,
  moraleCheck,
  nearestFreeCell,
  perceiveStimulus,
  reactToStimulus,
  revealFromParty,
  rollDice,
  setTerrain,
  skillBonus,
  stepToward,
  terrainAt,
  tickFire,
  tickHazards,
  worldFromMap,
  climbableNear,
  obstacleHeightFt,
  plausibleHeightFt,
  key,
  ALERT_LABEL,
  type Alert,
  type Attitude,
  type BattleMap,
  type MapToken,
  type Reaction,
  type Stimulus,
  type Target,
  type WorldEffect,
  type WorldProp,
  type WorldState,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getActiveMap, saveMap } from "./battlemap.js";
import { appendEvent } from "./event-log.js";
import { characterApplyCondition, getCharacter, listCharactersForCampaign, updateCharacterHp } from "./characters.js";
import { endConcentration } from "./spellbook.js";
import { entityBySlug } from "../routes/battlemap.js";
import * as combat from "./combat.js";
import { activeCombat, recordCombat } from "../routes/table.js";

export type WorldCtx = {
  db: Db;
  registry?: CatalogRegistry | null;
  catalogId?: string | null;
  campaignId: string;
  sessionId: string;
  userId: string;
  characterId: string | null;
  rng?: () => number;
};

export type WorldReport = {
  /** Plain lines for the DM (and the AI DM's narration cue). */
  applied: string[];
  /** Enemy reactions to stimuli (DM-only). */
  reactions: Reaction[];
  mapChanged: boolean;
};

const clampInt = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

export function monsterData(ctx: Pick<WorldCtx, "registry" | "catalogId">, t: MapToken): any {
  if (!ctx.registry || !ctx.catalogId) return {};
  try {
    return entityBySlug(ctx.registry, ctx.catalogId, "monster", t.monsterSlug ?? t.name)?.data ?? {};
  } catch {
    return {};
  }
}

/** Passive Perception: monsters from the stat block, characters 10 + Perception, NPCs 10. */
export function passiveFor(ctx: Pick<WorldCtx, "db" | "registry" | "catalogId" | "campaignId">) {
  const chars = (() => {
    try {
      return listCharactersForCampaign(ctx.db, ctx.campaignId);
    } catch {
      return [];
    }
  })();
  return (t: MapToken): number => {
    if (t.kind === "pc") {
      const ch = chars.find((c) => c.id === t.characterId);
      return ch ? 10 + skillBonus(ch.sheet as any, "perception").bonus : 10;
    }
    const d = monsterData(ctx, t);
    const pp = Number(d?.senses?.passive_perception ?? String(d?.senses ?? "").match(/passive Perception (\d+)/i)?.[1]);
    return Number.isFinite(pp) && pp > 0 ? pp : 10;
  };
}

function actorToken(m: BattleMap, ctx: WorldCtx): MapToken | null {
  return (ctx.characterId && m.tokens.find((t) => t.characterId === ctx.characterId)) || null;
}

const PLURAL_ALL = /^(all|every|the )?(enemies|foes|monsters|goblins|guards|bandits|crowd|patrons|everyone|them|they)$/i;

/** Tokens a target refers to: self, a name ("goblin 2", "the guard"), a group ("goblins", "enemies"). */
function tokensFor(m: BattleMap, ctx: WorldCtx, t: Target | undefined, near?: { x: number; y: number } | null): MapToken[] {
  if (!t) return [];
  if (t.self) {
    const a = actorToken(m, ctx);
    return a ? [a] : [];
  }
  const name = String(t.token ?? "").trim().toLowerCase();
  if (!name) return [];
  const exact = m.tokens.find((x) => x.id === t.token || x.name.toLowerCase() === name);
  if (exact) return [exact];
  if (PLURAL_ALL.test(name)) {
    const stem = name.replace(/^(all|every|the)\s+/, "").replace(/s$/, "");
    const group = m.tokens.filter((x) => x.kind !== "pc" && x.kind !== "object" && (x.name.toLowerCase().includes(stem) || /enem|foe|monster|everyone|them|they|crowd/.test(stem)));
    return group;
  }
  const stem = name.replace(/^(the|a|an)\s+/, "").replace(/s$/, "");
  const hits = m.tokens.filter((x) => x.name.toLowerCase().includes(stem) || (x.monsterSlug ?? "").includes(stem.replace(/\s+/g, "-")));
  if (!hits.length) return [];
  if (near) hits.sort((a, b) => gridDistanceFt(a, near) - gridDistanceFt(b, near));
  return [hits[0]];
}

function pointFor(m: BattleMap, w: WorldState, ctx: WorldCtx, t: Target | undefined): { x: number; y: number; z?: number } | null {
  const actor = actorToken(m, ctx);
  if (!t) return actor ? { x: actor.x, y: actor.y, z: actor.elevationFt ?? 0 } : null;
  if (typeof t.x === "number" && typeof t.y === "number") return { x: clampInt(t.x, 0, m.cols - 1), y: clampInt(t.y, 0, m.rows - 1) };
  if (t.beyondFt && actor) return divertPoint(m, actor, t.beyondFt);
  if (t.prop) {
    const p = findProp(w, t.prop, actor ?? undefined);
    if (p) return { x: p.x, y: p.y, z: p.heightFt };
  }
  const tok = tokensFor(m, ctx, t, actor)[0];
  if (tok) return { x: tok.x, y: tok.y, z: tok.elevationFt ?? 0 };
  return actor ? { x: actor.x, y: actor.y, z: actor.elevationFt ?? 0 } : null;
}

/**
 * A thrown diversion lands past the nearest creature that isn't on the actor's side, on the far
 * side from the actor (so whoever turns to look turns away). The closest open square to that spot.
 */
function divertPoint(m: BattleMap, actor: MapToken, beyondFt: number): { x: number; y: number; z: number } {
  const watchers = m.tokens.filter((o) => o.id !== actor.id && o.kind !== "pc" && o.kind !== "object" && hpStatus(o.hp, o.maxHp) !== "down");
  const near = watchers.sort((a, b) => gridDistanceFt(a, actor) - gridDistanceFt(b, actor))[0];
  const steps = Math.max(1, Math.round(beyondFt / 5));
  let gx: number, gy: number;
  if (near) {
    const dx = near.x - actor.x,
      dy = near.y - actor.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    gx = Math.round(near.x + (dx / len) * steps);
    gy = Math.round(near.y + (dy / len) * steps);
  } else {
    gx = actor.x + steps;
    gy = actor.y;
  }
  gx = clampInt(gx, 0, m.cols - 1);
  gy = clampInt(gy, 0, m.rows - 1);
  // Nearest square a stone can land on (not inside a wall).
  let best = { x: actor.x, y: actor.y },
    bestD = Infinity;
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const ch = m.tiles[y]?.[x];
      if (ch === "#" || ch === " " || ch === undefined) continue;
      const d = Math.hypot(x - gx, y - gy);
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
  return { ...best, z: 0 };
}

function tokenResist(ctx: WorldCtx, who: any) {
  if (who?.monsterSlug && ctx.registry && ctx.catalogId) {
    const d = entityBySlug(ctx.registry, ctx.catalogId, "monster", who.monsterSlug)?.data ?? {};
    return { resistances: d.damageResistances ?? [], vulnerabilities: d.damageVulnerabilities ?? [], immunities: d.damageImmunities ?? [] };
  }
  return { resistances: [] as string[], vulnerabilities: [] as string[], immunities: [] as string[] };
}

/** Damage a creature token (combat tracker, character sheet or token HP). */
export function damageToken(ctx: WorldCtx, m: BattleMap, tok: MapToken, amount: number, damageType?: string | null): string {
  const running = activeCombat(ctx.campaignId);
  const st = running ? combat.getCombat(running.id) : null;
  const who: any = st?.combatants.find((c: any) => c.id === tok.combatantId || (tok.characterId && c.id === tok.characterId) || c.name === tok.name);
  const dealt = adjustedDamage(amount, damageType, who ? tokenResist(ctx, who) : null);
  if (st && who) {
    if (dealt <= 0) return `${tok.name} takes 0`;
    let hp = Math.max(0, who.hp - dealt);
    if (who.isPc) {
      try {
        const sheet: any = updateCharacterHp(ctx.db, who.id, -dealt);
        if (typeof sheet?.currentHp === "number") hp = sheet.currentHp;
      } catch {
        /* ally NPC */
      }
    }
    const next = combat.combatSetHp(st.id, who.id, hp);
    recordCombat(ctx.db, ctx.campaignId, next);
    tok.hp = hp;
    if (who.isPc && ctx.registry && dealt > 0) {
      try {
        const sheet: any = getCharacter(ctx.db, who.id)?.sheet ?? {};
        if (sheet.spellbook?.concentration?.slug && !sheet.dmKeepConcentration) {
          const dc = concentrationSaveDc(dealt);
          const con = Math.floor(((Number(sheet.abilities?.con) || 10) - 10) / 2);
          const prof = Array.isArray(sheet.saveProficiencies) && sheet.saveProficiencies.includes("con") ? Number(sheet.proficiencyBonus ?? 2) : 0;
          const sv = rollD20(con + prof, "normal", ctx.rng ?? Math.random);
          if (sv.total < dc) endConcentration(ctx.db, ctx.registry, who.id, ctx.sessionId);
        }
      } catch {
        /* best-effort */
      }
    }
    return `${tok.name} takes ${dealt} (${hp <= 0 ? "down" : `${hp} HP left`})`;
  }
  if (tok.kind === "pc" && tok.characterId) {
    try {
      const sheet: any = updateCharacterHp(ctx.db, tok.characterId, -dealt);
      tok.hp = sheet?.currentHp ?? tok.hp;
      return `${tok.name} takes ${dealt} (${sheet?.currentHp ?? "?"} HP left)`;
    } catch {
      /* fall through */
    }
  }
  if (typeof tok.hp === "number") tok.hp = Math.max(0, tok.hp - dealt);
  return `${tok.name} takes ${dealt}${typeof tok.hp === "number" ? ` (${tok.hp <= 0 ? "down" : `${tok.hp} HP left`})` : ""}`;
}

function setDoorTile(m: BattleMap, p: WorldProp) {
  if (p.kind !== "door") return;
  const ch = p.state === "open" || p.state === "broken" || p.state === "burnt" ? "/" : "+";
  if (terrainAt(m, p.x, p.y) !== ch) m.tiles = setTerrain(m, [{ x: p.x, y: p.y }], ch as any);
}

/** A solid prop that's destroyed / burnt / moved frees its squares. */
function freeCells(m: BattleMap, cells: { x: number; y: number }[]) {
  const open = cells.filter((c) => terrainAt(m, c.x, c.y) === "o");
  if (open.length) m.tiles = setTerrain(m, open, ".");
}

const ATTITUDE_ALERT: Record<Attitude, string> = {
  distracted: "distracted",
  lured: "distracted",
  alarmed: "alerted",
  suspicious: "suspicious",
  friendly: "friendly",
  hostile: "alerted",
  bribed: "bribed",
  frightened: "alerted",
  fleeing: "fleeing",
  surrendered: "surrendered",
};

/** Apply world effects (from a ruling's branch or a DM tool) and persist. */
export async function applyWorldEffects(ctx: WorldCtx, effects: WorldEffect[], opts: { label?: string } = {}): Promise<WorldReport> {
  const rng = ctx.rng ?? Math.random;
  const report: WorldReport = { applied: [], reactions: [], mapChanged: false };
  if (!effects.length) return report;
  const m0 = getActiveMap(ctx.db, ctx.campaignId);
  const m: BattleMap | null = m0 ? { ...m0, tokens: m0.tokens.map((t) => ({ ...t })), tiles: [...m0.tiles] } : null;
  const w: WorldState | null = m ? structuredClone(worldFromMap(m, m.world)) : null;
  const actor = m ? actorToken(m, ctx) : null;
  const stimuli: Stimulus[] = [];
  for (const e of effects) {
    try {
      switch (e.type) {
        case "note":
          report.applied.push(e.text);
          break;
        case "elevation": {
          const toks = m ? tokensFor(m, ctx, e.target, actor) : [];
          for (const tok of toks) {
            tok.elevationFt = Math.max(0, Math.round(e.heightFt));
            tok.surface = e.heightFt > 0 ? (e.surface ?? "up high") : null;
            if (w && e.heightFt > 0) {
              let near = climbableNear(m!, w, tok.x, tok.y);
              // Up onto a building outdoors: stand on its roof squares (and see over it).
              if (isOutdoors(m!) && /roof|wall|top/i.test(e.surface ?? "")) {
                const roof = [[0, -1], [1, 0], [-1, 0], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => ({ x: tok.x + dx, y: tok.y + dy })).find((c) => terrainAt(m!, c.x, c.y) === "#" && !m!.tokens.some((o) => o.id !== tok.id && o.x === c.x && o.y === c.y));
                if (roof) {
                  near = { name: e.surface ?? "roof", heightFt: obstacleHeightFt(m!, roof.x, roof.y), climbDc: 15, x: roof.x, y: roof.y };
                  tok.x = roof.x;
                  tok.y = roof.y;
                }
              }
              // The model's height stands when it is plausible for what is there; else the map's.
              const kind = surfaceKind(e.surface ?? near?.name ?? "");
              // The map's height only counts for the thing named (a "tree" is not the table beside you).
              const same = near && (!e.surface || surfaceKind(near.name) === kind || near.name.toLowerCase().includes(e.surface.toLowerCase()) || e.surface.toLowerCase().includes(near.name.toLowerCase()));
              const known = same && Number.isFinite(near!.heightFt) ? near!.heightFt : null;
              const h = plausibleHeightFt(e.heightFt, { knownFt: known, kind: kind === "prop" && !known ? null : kind });
              tok.elevationFt = h.heightFt;
              if (!h.honored && h.reason) report.applied.push(`Height: ${h.reason}; using ${h.heightFt} ft`);
              const sx = near?.x ?? tok.x,
                sy = near?.y ?? tok.y;
              if (!w.surfaces.some((s) => sx >= s.x && sx < s.x + s.w && sy >= s.y && sy < s.y + s.h))
                w.surfaces.push({ id: `s-${randomUUID().slice(0, 8)}`, name: e.surface ?? near?.name ?? "ledge", kind: surfaceKind(e.surface ?? near?.name ?? ""), x: sx, y: sy, w: 1, h: 1, heightFt: tok.elevationFt, climbDc: near?.climbDc ?? 15 });
            }
            report.applied.push(e.heightFt > 0 ? `${tok.name} is now ${tok.elevationFt} ft up${e.surface ? ` on the ${e.surface}` : ""}` : `${tok.name} is back on the ground`);
            report.mapChanged = true;
          }
          if (!toks.length) report.applied.push(`Elevation ${e.heightFt} ft${e.surface ? ` (${e.surface})` : ""}`);
          break;
        }
        case "fall": {
          const toks = m ? tokensFor(m, ctx, e.target, actor) : [];
          const h = e.heightFt || toks[0]?.elevationFt || 0;
          const dice = fallDice(h);
          if (!toks.length && e.target.self && ctx.characterId && dice) {
            const dmg = rollDice(dice, rng).total;
            updateCharacterHp(ctx.db, ctx.characterId, -dmg);
            report.applied.push(`Falls ${h} ft: ${dice} → ${dmg} Bludgeoning, lands Prone`);
            trySheetCondition(ctx, ctx.characterId, "prone");
          }
          for (const tok of toks) {
            tok.elevationFt = 0;
            tok.surface = null;
            if (!dice) {
              report.applied.push(`${tok.name} drops ${h} ft and lands on their feet`);
              continue;
            }
            const dmg = rollDice(dice, rng).total;
            report.applied.push(`${tok.name} falls ${h} ft: ${dice} → ${damageToken(ctx, m!, tok, dmg)} Bludgeoning, and lands Prone (SRD Falling)`);
            addCondition(ctx, tok, "prone");
            report.mapChanged = true;
          }
          break;
        }
        case "damage": {
          const toks = m ? tokensFor(m, ctx, e.target, actor) : [];
          const dmg = rollDice(e.dice, rng).total;
          if (!toks.length && e.target.self && ctx.characterId) {
            updateCharacterHp(ctx.db, ctx.characterId, -dmg);
            report.applied.push(`Takes ${e.dice} → ${dmg} ${e.damageType}`);
          }
          for (const tok of toks) {
            report.applied.push(`${damageToken(ctx, m!, tok, dmg)} ${e.damageType} (${e.dice})`);
            report.mapChanged = true;
          }
          if (!toks.length && !e.target.self && e.target.prop && w) {
            const p = findProp(w, e.target.prop, actor ?? undefined);
            if (p) report.applied.push(damageProp(m!, w, p, dmg, e.damageType));
          }
          break;
        }
        case "condition": {
          const toks = m ? tokensFor(m, ctx, e.target, actor) : [];
          if (!toks.length && e.target.self && ctx.characterId) {
            trySheetCondition(ctx, ctx.characterId, e.condition);
            report.applied.push(`Now ${e.condition}`);
          }
          for (const tok of toks) {
            addCondition(ctx, tok, e.condition);
            report.applied.push(`${tok.name} is ${e.condition}`);
            report.mapChanged = true;
          }
          break;
        }
        case "move": {
          if (!m || !w) break;
          const toks = tokensFor(m, ctx, e.target, actor);
          const to = pointFor(m, w, ctx, e.to);
          for (const tok of toks) {
            if (!to) continue;
            const c = nearestFreeCell(m, to.x, to.y, tok.size || 1, new Set(m.tokens.filter((o) => o.id !== tok.id).flatMap((o) => footprint(o).map((f) => key(f.x, f.y)))));
            if (!c) continue;
            tok.x = c.x;
            tok.y = c.y;
            report.applied.push(`${tok.name} moves to (${c.x},${c.y})`);
            report.mapChanged = true;
          }
          break;
        }
        case "prop": {
          if (!m || !w) {
            report.applied.push(`${e.prop}: ${e.state}`);
            break;
          }
          let p = findProp(w, e.prop, actor ?? undefined);
          if (!p) p = narrativeProp(m, w, e.prop, actor);
          report.applied.push(changeProp(m, w, p, e.state, e.damage, rng, actor));
          report.mapChanged = true;
          break;
        }
        case "ignite": {
          if (!m || !w) {
            report.applied.push("Fire!");
            break;
          }
          const at = pointFor(m, w, ctx, e.at);
          if (at && igniteCell(m, w, at.x, at.y)) {
            const p = w.props.find((pp) => pp.cells.some((c) => c.x === at.x && c.y === at.y));
            report.applied.push(`Fire catches at (${at.x},${at.y})${p ? ` — the ${p.name} is burning` : ""}`);
            report.mapChanged = true;
          } else if (at) {
            // Fire needs fuel: a bare stone / earth floor with nothing flammable on it doesn't catch.
            report.applied.push(`Nothing catches at (${at.x},${at.y}): bare ${floorMaterial(m) ?? "ground"} with nothing to burn`);
          }
          break;
        }
        case "hazard": {
          if (!m || !w) break;
          const at = pointFor(m, w, ctx, e.at);
          if (!at) break;
          const cells = hazardCells(m, at, e.radiusFt ?? 5);
          if (e.kind === "fire") for (const c of cells) igniteCell(m, w, c.x, c.y, { force: true }); // magical / alchemical: flares even on stone
          else w.hazards.push({ id: `h-${randomUUID().slice(0, 8)}`, kind: e.kind, cells, roundsLeft: e.rounds ?? (e.kind === "stench" ? 10 : null), text: e.kind });
          report.applied.push(`${e.kind} covers ${cells.length} square${cells.length === 1 ? "" : "s"} around (${at.x},${at.y})`);
          report.mapChanged = true;
          break;
        }
        case "attitude": {
          if (!m || !w) {
            report.applied.push(`${e.target.token ?? "They"}: ${e.attitude}`);
            break;
          }
          const toks = tokensFor(m, ctx, e.target, actor);
          for (const tok of toks) {
            const mind = (w.minds[tok.id] ??= mindFor(tok, monsterData(ctx, tok)));
            mind.alert = ATTITUDE_ALERT[e.attitude] as any;
            if (e.attitude === "lured" || e.attitude === "distracted") {
              const at = actor ? { x: actor.x, y: actor.y } : null;
              mind.target = at;
              mind.until = w.round + 3;
              if (at && e.attitude === "lured") {
                const step = stepToward(m, tok, at);
                tok.x = step.x;
                tok.y = step.y;
              }
            }
            if (e.attitude === "frightened") mind.morale = Math.max(0, mind.morale - 25);
            if (e.attitude === "fleeing") mind.broken = true;
            if (e.attitude === "surrendered") mind.broken = true;
            // Lead with the same word as the DM's map chip ("lured" shows as Distracted).
            const shown = ALERT_LABEL[mind.alert as Alert]?.toLowerCase() ?? e.attitude;
            report.applied.push(`${tok.name} is ${shown}${shown !== e.attitude ? ` (${e.attitude})` : ""}${e.text ? ` — ${e.text}` : ""}`);
          }
          if (!toks.length) report.applied.push(`${e.target.token ?? "They"} ${e.attitude}${e.text ? ` — ${e.text}` : ""}`);
          report.mapChanged = true;
          break;
        }
        case "stimulus": {
          if (!m || !w) {
            report.applied.push(e.text);
            break;
          }
          const at = pointFor(m, w, ctx, e.at);
          if (!at) break;
          const loudness = e.loudness ?? "normal";
          const s: Stimulus = {
            id: `st-${randomUUID().slice(0, 8)}`,
            kind: e.kind,
            loudness,
            radiusFt: e.radiusFt ?? STIMULUS_FT[e.kind][loudness],
            x: at.x,
            y: at.y,
            z: at.z ?? 0,
            text: e.text,
            round: w.round,
            sourceTokenId: e.at?.self || !e.at ? (actor?.id ?? null) : null,
            trickDc: e.trickDc ?? null,
            perceivedBy: [],
          };
          stimuli.push(s);
          break;
        }
      }
    } catch (err) {
      report.applied.push(`(couldn't apply ${e.type}: ${(err as Error).message})`);
    }
  }
  if (m && w) {
    if (stimuli.length) {
      const passive = passiveFor(ctx);
      const inFight = !!activeCombat(ctx.campaignId);
      for (const s of stimuli) {
        const per = perceiveStimulus({ ...m, world: w }, s, passive, { keenSmell: (t) => hasTrait(ctx, t, /keen (smell|senses)/i), keenHearing: (t) => hasTrait(ctx, t, /keen (hearing|senses)/i) });
        s.perceivedBy = per.filter((p) => p.perceived).map((p) => p.tokenId);
        w.stimuli.push(s);
        const who = per.filter((p) => p.perceived && p.kind !== "pc");
        report.applied.push(`${s.kind} (${s.loudness}, ${s.radiusFt} ft) at (${s.x},${s.y}): ${who.length ? `noticed by ${who.map((p) => p.name).join(", ")}` : "no enemy notices"}${per.some((p) => !p.perceived && p.kind !== "pc" && p.walls) ? " — walls muffle it" : ""}`);
        if (!inFight)
          for (const p of who) {
            const tok = m.tokens.find((t) => t.id === p.tokenId)!;
            w.minds[tok.id] ??= mindFor(tok, monsterData(ctx, tok));
            const r = reactToStimulus(m, w, tok, s, rng);
            report.reactions.push(r);
            if (r.moveTo) {
              const step = stepToward(m, tok, r.moveTo);
              tok.x = step.x;
              tok.y = step.y;
            }
          }
        perceivedWhispers(ctx, m, s, per, actor);
      }
      report.mapChanged = true;
    }
    w.log.push(...report.applied.map((text) => ({ round: w.round, text })));
    if (w.log.length > 80) w.log.splice(0, w.log.length - 80);
    // A PC who climbed / was thrown somewhere explores what they now see (rooftops see far).
    if (report.mapChanged) saveMap(ctx.db, { ...m, world: w, worldView: undefined, fog: { ...m.fog, revealed: revealFromParty(m) } }, "world");
    if (report.applied.length || report.reactions.length)
      appendEvent(ctx.db, ctx.sessionId, "dm_world", { label: opts.label ?? null, applied: report.applied, reactions: report.reactions });
  }
  return report;
}

function surfaceKind(s: string): any {
  const t = s.toLowerCase();
  for (const k of ["roof", "tree", "wall", "ledge", "rafters", "balcony", "cliff", "chandelier"]) if (t.includes(k)) return k;
  return "prop";
}

function hasTrait(ctx: WorldCtx, t: MapToken, re: RegExp) {
  if (t.kind === "pc") return false;
  const d = monsterData(ctx, t);
  return (d?.traits ?? []).some((x: any) => re.test(String(x?.name ?? "")));
}

function trySheetCondition(ctx: WorldCtx, characterId: string, condition: string) {
  if (!ctx.registry) return;
  try {
    characterApplyCondition(ctx.db, ctx.registry, characterId, condition.toLowerCase());
  } catch {
    /* not an SRD condition */
  }
}

function addCondition(ctx: WorldCtx, tok: MapToken, condition: string) {
  const c = condition.toLowerCase();
  tok.conditions = [...new Set([...(tok.conditions ?? []), c])];
  if (tok.kind === "pc" && tok.characterId) trySheetCondition(ctx, tok.characterId, c);
  const running = activeCombat(ctx.campaignId);
  const st = running ? combat.getCombat(running.id) : null;
  const who: any = st?.combatants.find((x: any) => x.id === tok.combatantId || (tok.characterId && x.id === tok.characterId) || x.name === tok.name);
  if (st && who) {
    try {
      recordCombat(ctx.db, ctx.campaignId, combat.combatAddCondition(st.id, who.id, c));
    } catch {
      /* ignore */
    }
  }
}

function narrativeProp(m: BattleMap, w: WorldState, name: string, actor: MapToken | null): WorldProp {
  const x = actor?.x ?? Math.floor(m.cols / 2),
    y = actor?.y ?? Math.floor(m.rows / 2);
  const chandelier = /chandelier/i.test(name);
  const p: WorldProp = {
    id: `p-${randomUUID().slice(0, 8)}`,
    name: name.replace(/^the\s+/i, "").slice(0, 40),
    kind: chandelier ? "chandelier" : "custom",
    x,
    y,
    cells: [{ x, y }],
    material: chandelier ? "iron" : "wood",
    size: "medium",
    ac: chandelier ? 19 : 15,
    hp: 18,
    maxHp: 18,
    flammable: !chandelier,
    movable: !chandelier,
    heightFt: chandelier ? 12 : 0,
    cover: null,
    state: "intact",
  };
  w.props.push(p);
  return p;
}

function damageProp(m: BattleMap, w: WorldState, p: WorldProp, dmg: number, type = "Bludgeoning"): string {
  if (/fire/i.test(type) && p.flammable) igniteCell(m, w, p.x, p.y);
  p.hp = Math.max(0, p.hp - dmg);
  if (p.hp <= 0 && p.state !== "burnt") {
    p.state = "broken";
    p.cover = null;
    p.door && (p.door.locked = false);
    setDoorTile(m, p);
    if (p.kind !== "door") freeCells(m, p.cells);
    return `The ${p.name} is smashed (${dmg} ${type} vs ${p.maxHp} HP, AC ${p.ac})`;
  }
  return `The ${p.name} takes ${dmg} ${type} (${p.hp}/${p.maxHp} HP left)`;
}

function changeProp(m: BattleMap, w: WorldState, p: WorldProp, state: WorldProp["state"], damage: number | undefined, rng: () => number, actor: MapToken | null): string {
  if (damage) return damageProp(m, w, p, damage);
  switch (state) {
    case "broken":
      p.hp = 0;
      return damageProp(m, w, p, 0);
    case "burning":
      for (const c of p.cells) igniteCell(m, w, c.x, c.y);
      return `The ${p.name} catches fire`;
    case "extinguished":
      extinguish(w, p.x, p.y, 1);
      return `The ${p.name} is put out`;
    case "open":
      if (p.door?.locked) return `The ${p.name} is locked`;
      p.state = "open";
      setDoorTile(m, p);
      return `The ${p.name} is open`;
    case "closed":
      p.state = "closed";
      setDoorTile(m, p);
      return `The ${p.name} is shut`;
    case "locked":
      p.door ??= { locked: true, lockDc: 15, forceDc: 15 };
      p.door.locked = true;
      p.state = "locked";
      setDoorTile(m, p);
      return `The ${p.name} is locked`;
    case "unlocked":
      if (p.door) p.door.locked = false;
      p.state = "unlocked";
      return `The ${p.name} is unlocked`;
    case "toppled": {
      p.state = "toppled";
      if (p.cover === "half" || !p.cover) p.cover = p.size === "tiny" ? null : "three_quarters";
      const d = m.decor?.[p.decor ?? -1];
      if (d) m.decor = m.decor!.map((x, i) => (i === p.decor ? { ...x, r: ((x.r ?? 0) + 90) % 360 } : x));
      return `The ${p.name} goes over${p.cover ? ` — now ${p.cover.replace("_", "-")} cover` : ""}`;
    }
    case "moved": {
      if (!p.movable) return `The ${p.name} won't budge`;
      const from = actor ?? { x: p.x - 1, y: p.y };
      const dx = Math.sign(p.x - from.x) || 1,
        dy = Math.sign(p.y - from.y);
      const cells = p.cells.map((c) => ({ x: c.x + dx, y: c.y + dy }));
      if (!cells.every((c) => isPassable(terrainAt(m, c.x, c.y)) || p.cells.some((o) => o.x === c.x && o.y === c.y))) return `The ${p.name} is wedged — no room to shove it`;
      const solid = p.cells.some((c) => terrainAt(m, c.x, c.y) === "o");
      freeCells(m, p.cells);
      p.cells = cells;
      p.x += dx;
      p.y += dy;
      if (solid) m.tiles = setTerrain(m, cells, "o");
      if (p.decor !== undefined && m.decor?.[p.decor]) m.decor = m.decor.map((x, i) => (i === p.decor ? { ...x, x: x.x + dx, y: x.y + dy } : x));
      p.state = "moved";
      return `The ${p.name} is shoved ${direction({ x: 0, y: 0 }, { x: dx, y: dy })} to (${p.x},${p.y})`;
    }
    default:
      p.state = state;
      return `The ${p.name}: ${state}`;
  }
}

/** Players whose characters perceived a stimulus they didn't cause get a private note with a direction. */
function perceivedWhispers(ctx: WorldCtx, m: BattleMap, s: Stimulus, per: ReturnType<typeof perceiveStimulus>, actor: MapToken | null) {
  const byUser = new Map<string, string[]>();
  for (const p of per) {
    if (!p.perceived || p.kind !== "pc" || p.tokenId === actor?.id) continue;
    const tok = m.tokens.find((t) => t.id === p.tokenId);
    if (!tok?.ownerUserId) continue;
    const verb = s.kind === "noise" ? "hears" : s.kind === "smell" ? "smells" : "sees";
    const where = gridDistanceFt(tok, s) <= 5 ? "right here" : `to the ${direction(tok, s)}`;
    (byUser.get(tok.ownerUserId) ?? byUser.set(tok.ownerUserId, []).get(tok.ownerUserId)!).push(`${tok.name} ${verb} ${s.text} — ${where}${s.z ? ", from above" : ""}.`);
  }
  for (const [uid, lines] of byUser) appendEvent(ctx.db, ctx.sessionId, "dm_perceived", { toUserIds: [uid], text: lines.join(" ") });
}

/**
 * Advance the world one round (called when initiative wraps, or by the DM between beats): fire
 * spreads and burns, hazards tick, creatures in flames burn (SRD Burning 1d4 Fire), distracted
 * enemies keep going, fleeing ones keep running.
 */
export async function tickWorld(ctx: WorldCtx): Promise<{ lines: string[]; fire: number } | null> {
  const m0 = getActiveMap(ctx.db, ctx.campaignId);
  if (!m0?.world) return null;
  const rng = ctx.rng ?? Math.random;
  const m: BattleMap = { ...m0, tokens: m0.tokens.map((t) => ({ ...t })), tiles: [...m0.tiles] };
  const w = structuredClone(m0.world);
  w.round += 1;
  const lines: string[] = [];
  const fire = tickFire(m, w);
  if (fire.spread.length) lines.push(`Fire spreads to ${fire.spread.length} more square${fire.spread.length === 1 ? "" : "s"}`);
  for (const p of fire.propsBurnt) {
    lines.push(`The ${p.name} burns away`);
    freeCells(m, p.cells);
  }
  for (const t of fire.creaturesBurning) {
    const dmg = rollDice("1d4", rng).total;
    lines.push(`${damageToken(ctx, m, t, dmg)} Fire — standing in the flames (SRD Burning 1d4)`);
  }
  tickHazards(w);
  for (const t of m.tokens) {
    const mind = w.minds[t.id];
    if (!mind || activeCombat(ctx.campaignId)) continue;
    if ((mind.alert === "investigating" || mind.alert === "distracted" || mind.alert === "alerted") && mind.target) {
      const step = stepToward(m, t, mind.target);
      if (step.x !== t.x || step.y !== t.y) {
        t.x = step.x;
        t.y = step.y;
        lines.push(`${t.name} keeps heading for (${mind.target.x},${mind.target.y})`);
      }
      if (mind.until != null && w.round >= mind.until) {
        mind.alert = "suspicious";
        mind.target = null;
      }
    }
  }
  if (Object.keys(w.fire).length) {
    // Fire frightens the skittish.
    const nearFire = (x: MapToken) => Object.keys(w.fire).some((k) => gridDistanceFt(x, { x: Number(k.split(",")[0]), y: Number(k.split(",")[1]) }) <= 10);
    for (const t of m.tokens.filter((x) => x.kind === "monster" && nearFire(x))) {
      w.minds[t.id] ??= mindFor(t, monsterData(ctx, t));
      const r = moraleCheck(m, w, t, ["fire"], rng);
      if (r.outcome !== "steady" && r.outcome !== "fearless") lines.push(r.text);
    }
  }
  w.log.push(...lines.map((text) => ({ round: w.round, text })));
  if (w.log.length > 80) w.log.splice(0, w.log.length - 80);
  saveMap(ctx.db, { ...m, world: w, worldView: undefined }, "world");
  if (lines.length) appendEvent(ctx.db, ctx.sessionId, "dm_world", { label: `Round ${w.round}`, applied: lines, reactions: [] });
  return { lines, fire: Object.keys(w.fire).length };
}

/** Make sure the active map has a world (props from decor, doors from tiles). */
export function ensureWorld(db: Db, campaignId: string): BattleMap | null {
  const m = getActiveMap(db, campaignId);
  if (!m) return null;
  if (m.world) return m;
  return saveMap(db, { ...m, world: worldFromMap(m), worldView: undefined }, "world");
}


/**
 * What's physically around the actor, for the referee prompt: props it could use (cover, height,
 * flammable, movable, doors), climbable surfaces with heights, fire, its own elevation, and the
 * creatures nearby with distance and what they're doing. DM-side text only.
 */
export function worldContextLine(db: Db, campaignId: string, characterId: string | null, ctx?: Pick<WorldCtx, "registry" | "catalogId">): { text: string; watcherPassive: number | null } {
  const m = getActiveMap(db, campaignId);
  if (!m) return { text: "", watcherPassive: null };
  const w = worldFromMap(m, m.world);
  const me = characterId ? m.tokens.find((t) => t.characterId === characterId) : null;
  const lines: string[] = [];
  if (me) lines.push(`${me.name} stands at (${me.x},${me.y})${me.elevationFt ? `, ${me.elevationFt} ft up on the ${me.surface ?? "ledge"}` : ""}.`);
  const near = (p: { x: number; y: number }) => (me ? gridDistanceFt(me, p) : 0);
  const props = w.props
    .filter((p) => p.state !== "burnt" && near(p) <= 40)
    .sort((a, b) => near(a) - near(b))
    .slice(0, 12)
    .map((p) => {
      const f = [p.cover ? `${p.cover.replace("_", "-")} cover` : "", p.heightFt ? `${p.heightFt} ft tall${p.climbDc ? `, climb DC ${p.climbDc}` : ""}` : "", p.flammable ? "flammable" : "", p.movable ? "movable" : "", p.door ? (p.door.locked ? "locked" : p.state) : p.state !== "intact" ? p.state : "", `AC ${p.ac}, ${p.hp} HP`].filter(Boolean);
      return `${p.name} [${p.id}] ${near(p)} ft away (${f.join(", ")})`;
    });
  if (props.length) lines.push(`Props nearby: ${props.join("; ")}.`);
  if (me) {
    const c = climbableNear(m, w, me.x, me.y);
    if (c) lines.push(`Climbable here: ${c.name}, ${c.heightFt} ft up${c.climbDc ? `, Climb DC ${c.climbDc}` : " (no check needed)"}.`);
  }
  const fire = Object.keys(w.fire).length;
  if (fire) lines.push(`Fire is burning on ${fire} square${fire === 1 ? "" : "s"}.`);
  const foes = m.tokens.filter((t) => t.kind === "monster" || t.kind === "npc");
  const passive = ctx ? passiveFor({ db, campaignId, registry: ctx.registry, catalogId: ctx.catalogId }) : () => 10;
  let watcher: number | null = null;
  const seen = foes
    .filter((t) => (t.hp ?? 1) > 0)
    .sort((a, b) => near(a) - near(b))
    .slice(0, 8)
    .map((t) => {
      const pp = passive(t);
      if (me && near(t) <= 60) watcher = Math.max(watcher ?? 0, pp);
      const mind = w.minds[t.id];
      return `${t.name} ${near(t)} ft away${t.elevationFt ? ` (${t.elevationFt} ft up)` : ""}${mind ? `, ${mind.alert}` : ""}, passive Perception ${pp}`;
    });
  if (seen.length) lines.push(`Creatures: ${seen.join("; ")}.`);
  return { text: lines.join("\n"), watcherPassive: watcher };
}
