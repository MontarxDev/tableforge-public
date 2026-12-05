import { useMemo } from "react";
import {
  MAP_BIOMES,
  MAP_LIGHTINGS,
  LIGHT_PRESETS,
  generateBattleMap,
  emptyFog,
  findPath,
  nearestFreeCell,
  pickNpcPortrait,
  resolveMonsterArtUrl,
  resolvePortraitUrl,
  revealFromParty,
  viewForPlayer,
  withStatus,
  type BattleMap,
  type MapBiome,
  type MapLighting,
  type MapToken,
} from "@tableforge/shared";
import { BattleMapView } from "../components/battlemap/BattleMap";

/**
 * /maplab — offline preview of the procedural battle-map renderer (no login; portraits load from
 * the host's /api/art when it is running).
 * Query: ?biome=tavern&seed=7&cols=32&rows=22&tokens=1&scene=<description>
 *   pov=player|dm   exploration fog + vision as a player (the table screen's party union) or the DM
 *   light=torch|dv  the party carries a torch, or relies on darkvision only (default torch)
 *   lighting=daylight|dusk|night|underground|indoor   override the scene's ambient light
 *   advance=N       walk the party N squares toward the foes first (explored squares stay dimmed)
 * Used for visual QA and before/after screenshots.
 */
export function MapLab() {
  const q = new URLSearchParams(window.location.search);
  const biome = (MAP_BIOMES.includes(q.get("biome") as MapBiome) ? q.get("biome") : "dungeon") as MapBiome;
  const seed = Number(q.get("seed") ?? 7);
  const withTokens = q.get("tokens") !== "0";
  const pov = q.get("pov");
  const map = useMemo<BattleMap>(() => {
    const g = generateBattleMap({
      biome,
      seed,
      cols: q.get("cols") ? Number(q.get("cols")) : undefined,
      rows: q.get("rows") ? Number(q.get("rows")) : undefined,
      scene: q.get("scene") ?? undefined,
    } as any);
    const lighting = MAP_LIGHTINGS.includes(q.get("lighting") as MapLighting) ? (q.get("lighting") as MapLighting) : g.lighting;
    const torch = q.get("light") !== "dv";
    const P = g.starts.party,
      F = g.starts.foes;
    const pc = (id: string, name: string, species: string, cls: string, dx: number, extra: Partial<MapToken> = {}): MapToken => ({
      id, name, kind: "pc", x: P.x + dx, y: P.y, size: 1, ownerUserId: id, status: "healthy",
      artUrl: resolvePortraitUrl({ speciesSlug: species, classSlug: cls }), speedFt: 30, ...extra,
    });
    let tokens: MapToken[] = withTokens
      ? [
          pc("p1", "Aria", "elf", "wizard", 0, { senses: { darkvision: 60 } }),
          pc("p2", "Borin", "dwarf", "fighter", 1, { senses: { darkvision: 60 } }),
          pc("p3", "Mira", "human", "cleric", -1, { senses: {}, light: torch ? { ...LIGHT_PRESETS.torch } : null }),
          { id: "m1", name: "Goblin", kind: "monster", x: F.x, y: F.y, size: 1, status: "healthy", senses: { darkvision: 60 }, artUrl: resolveMonsterArtUrl({ monsterSlug: "goblin" }) },
          { id: "m2", name: "Goblin 2", kind: "monster", x: F.x + 1, y: F.y + 1, size: 1, status: "bloodied", senses: { darkvision: 60 }, artUrl: resolveMonsterArtUrl({ monsterSlug: "goblin" }) },
          ...(biome === "tavern" || biome === "city"
            ? [{ id: "n1", name: biome === "tavern" ? "Innkeeper" : "Guard", kind: "npc" as const, x: F.x - 2, y: F.y, size: 1, status: "healthy" as const, artUrl: pickNpcPortrait({ role: biome === "tavern" ? "innkeeper" : "guard" }).url }]
            : []),
        ]
      : [];
    let m: BattleMap = {
      id: `lab-${biome}-${seed}`,
      campaignId: "lab",
      ...g,
      lighting,
      fog: { enabled: Boolean(pov), mode: pov ? "los" : "dm", revealed: emptyFog(g.cols, g.rows, pov ? "0" : "1") },
      tokens: [],
      templates: [],
      version: 1,
    } as BattleMap;
    // Place tokens on free squares.
    for (const t of tokens) {
      const spot = nearestFreeCell(m, t.x, t.y, 1) ?? { x: t.x, y: t.y };
      m = { ...m, tokens: [...m.tokens, { ...t, ...spot }] };
    }
    tokens = m.tokens;
    if (pov) {
      m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
      const steps = Number(q.get("advance") ?? 0);
      const lead = m.tokens.find((t) => t.id === "p1");
      if (steps > 0 && lead) {
        const path = findPath({ ...m, tokens: m.tokens.filter((t) => t.kind === "pc") }, lead, F.x - 2, F.y).path;
        for (const cell of path.slice(0, steps)) {
          let others = m.tokens.filter((t) => t.kind !== "pc");
          const party: MapToken[] = [{ ...lead, x: cell.x, y: cell.y }];
          for (const t of m.tokens.filter((k) => k.kind === "pc" && k.id !== "p1")) {
            const sp = nearestFreeCell({ ...m, tokens: [...others, ...party] }, cell.x, cell.y, 1) ?? cell;
            party.push({ ...t, ...sp });
          }
          others = [...party, ...others];
          m = { ...m, tokens: others };
          m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
        }
      }
      m = pov === "dm" ? withStatus(m) : viewForPlayer(m);
    }
    return m;
  }, [biome, seed, withTokens, pov]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ position: "fixed", inset: 0, background: "#0e0a07", display: "flex", flexDirection: "column" }}>
      {q.get("ui") !== "0" && (
        <div style={{ display: "flex", gap: 8, padding: 8, alignItems: "center", flexWrap: "wrap", color: "#f4e4c1", font: "14px system-ui" }}>
          <b>Map lab</b>
          {MAP_BIOMES.map((b) => (
            <a key={b} href={`/maplab?biome=${b}&seed=${seed}`} style={{ color: b === biome ? "#ffb347" : "#d8c8a8" }}>
              {b}
            </a>
          ))}
          <a href={`/maplab?biome=${biome}&seed=${seed + 1}`} style={{ color: "#d8c8a8" }}>
            next seed →
          </a>
          <span style={{ opacity: 0.6 }}>
            {map.name} · {map.cols}×{map.rows}
          </span>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0 }}>
        <BattleMapView map={map} isDm={pov === "dm"} meUserId={null} variant="tv" onMap={() => {}} height="100%" />
      </div>
    </div>
  );
}
