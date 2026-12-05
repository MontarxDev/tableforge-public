import { describe, it, expect, afterEach } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import { ADVENTURES } from "../src/adventures/index";
import { adventureContextBlock, encounterXp, getAdventureState, partyLevels, scaledFoeCounts } from "../src/services/adventures";
import { getAudioState } from "../src/services/audio-state";
import { takeRest } from "../src/services/spellbook";
import { characters } from "../src/db/schema";
import { eq } from "drizzle-orm";
import { resolveItems } from "../src/services/loot";
import { executeTool } from "../src/ai/tools";
import { campaignHasAdventure } from "../src/ai/adventure-tools";
import { entityBySlug } from "../src/routes/battlemap";
import { getActiveMap } from "../src/services/battlemap";
import { SCENE_PRESET_SLUGS, foeSlug, generateBattleMap, pickNpcPortrait, pickScenePreset, viewForPlayer } from "@tableforge/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const CATS = ["dnd.srd521.ccby.v1", "dnd.srd51.ccby.v1"];
const reg = (() => {
  const r = new CatalogRegistry();
  for (const id of CATS) {
    const l = loadCatalogFromDisk(root, id);
    r.register(id, { manifest: l.manifest, index: l.index, rules: l.rules });
  }
  return r;
})();
const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

describe("starter adventures — content", () => {
  it("ships three original adventures for levels 1, 2–3 and 3–4", () => {
    expect(ADVENTURES.map((a) => a.levels)).toEqual([[1, 1], [2, 3], [3, 4]]);
    for (const a of ADVENTURES) {
      expect(a.pitch.length).toBeGreaterThan(150);
      expect(a.scenes.length).toBeGreaterThanOrEqual(5);
      expect(a.handouts.length).toBeGreaterThanOrEqual(2);
    }
  });

  for (const a of ADVENTURES) {
    it(`${a.title}: every reference resolves, every scene has read-aloud, backdrop and links`, () => {
      const ids = new Set(a.scenes.map((s) => s.id));
      expect(ids.size).toBe(a.scenes.length);
      for (const s of a.scenes) {
        expect(s.readAloud.length, s.id).toBeGreaterThan(200);
        expect(s.dm.length, s.id).toBeGreaterThan(80);
        expect(SCENE_PRESET_SLUGS).toContain(s.backdrop);
        expect(pickScenePreset(s.backdropText).slug, `${s.id}: "${s.backdropText}"`).toBe(s.backdrop);
        if (s.mapId) expect(a.maps.some((m) => m.id === s.mapId), s.id).toBe(true);
        for (const n of s.npcIds ?? []) expect(a.npcs.some((x) => x.id === n), n).toBe(true);
        for (const e of s.encounterIds ?? []) expect(a.encounters.some((x) => x.id === e), e).toBe(true);
        for (const h of s.handoutIds ?? []) expect(a.handouts.some((x) => x.id === h), h).toBe(true);
        for (const n of s.next ?? []) expect(ids.has(n.scene), `${s.id} → ${n.scene}`).toBe(true);
      }
      // Every scene is reachable from the first.
      const seen = new Set([a.scenes[0].id]);
      for (let i = 0; i < a.scenes.length; i++) for (const s of a.scenes) if (seen.has(s.id)) for (const n of s.next ?? []) seen.add(n.scene);
      expect([...ids].filter((x) => !seen.has(x))).toEqual([]);
      // NPC tokens always get a real portrait.
      for (const n of a.npcs) expect(pickNpcPortrait({ name: n.name, species: n.species, role: n.role, description: n.look }).url).toMatch(/^\/api\/art\/(npcs|portraits)\//);
    });

    for (const cat of CATS) {
      it(`${a.title} (${cat}): SRD monsters and items exist, encounters fit the XP budget`, () => {
        for (const e of a.encounters) {
          const r = encounterXp(reg, cat, a, e.id)!;
          expect(r.missing, e.id).toEqual([]);
          // Balanced for a party of 4 at the level the party should have by then: Low–High, and
          // never Deadly even at the bottom of the band.
          expect(["low", "moderate", "high"], `${e.id} @L${e.level ?? a.levels[0]}: ${r.xp} XP ${r.rating}`).toContain(r.rating);
          expect(encounterXp(reg, cat, a, e.id, a.levels[1])!.rating, `${e.id} @L${a.levels[1]}`).not.toBe("trivial");
        }
        for (const n of a.npcs) if (n.stats) expect(entityBySlug(reg, cat, "monster", foeSlug(n.stats as any, cat)), `${n.name} ${foeSlug(n.stats as any, cat)}`).toBeTruthy();
        for (const s of a.scenes) {
          const r = resolveItems(reg, cat, s.treasure?.items ?? []);
          expect(r.missing, s.id).toEqual([]);
        }
      });
    }

    it(`${a.title}: pre-built maps are deterministic and carry fixed lighting`, () => {
      for (const m of a.maps) {
        const g1 = generateBattleMap({ biome: m.biome, seed: m.seed, cols: m.cols, rows: m.rows, name: m.name, scene: m.scene, lighting: m.lighting });
        const g2 = generateBattleMap({ biome: m.biome, seed: m.seed, cols: m.cols, rows: m.rows, name: m.name, scene: m.scene, lighting: m.lighting });
        expect(g1.tiles).toEqual(g2.tiles);
        expect(g1.decor).toEqual(g2.decor);
        if (m.lighting) expect(g1.lighting).toBe(m.lighting);
        expect(g1.name).toBe(m.name);
      }
    });
  }
});

async function setup(catalogId = CATS[0]) {
  const t = createTestApp();
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const p1 = await registerUser(t.app, { displayName: "Pat" });
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const created = await req("POST", "/campaigns", dm.token, { catalogId, dmMode: "ai_outline", adventureId: "candlethieves-of-brindle-ford" });
  const campaign = created.body;
  const { code } = (await req("POST", `/campaigns/${campaign.id}/join-code/current`, dm.token)).body;
  await req("POST", "/join", p1.token, { code });
  await req("POST", `/campaigns/${campaign.id}/characters`, p1.token, { name: "Bram", speciesSlug: "human", classSlug: "fighter", level: 1, maxHp: 12, currentHp: 12, ac: 16 });
  return { ...t, dm, p1, campaign, created, req };
}

describe("starter adventures — play", () => {
  it("the demo opens on the tavern mood, and a long rest becomes camp", async () => {
    const s = await setup();
    const audio = await s.req("GET", `/campaigns/${s.campaign.id}/audio`, s.p1.token);
    expect(audio.body.mood).toBe("tavern");
    expect(audio.body.tracks.music).toBe("/audio/music/tavern.ogg");
    await s.req("POST", `/campaigns/${s.campaign.id}/mood`, s.dm.token, { mood: null });
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/audio`, s.p1.token)).body.mood).toBeNull();
    const ch = s.db.select().from(characters).where(eq(characters.campaignId, s.campaign.id)).get();
    expect(ch?.id).toBeTruthy();
    takeRest(s.db, reg, ch!.id, "long", null, { force: true });
    expect(getAudioState(s.db, s.campaign.id).mood).toBe("camp");
  });

  it("picker list, campaign creation with an adventure, DM begins it (map, NPC portraits, backdrop, handout, read-aloud)", async () => {
    const s = await setup();
    const list = await s.req("GET", "/adventures", s.dm.token);
    expect(list.body.adventures.map((a: any) => a.id)).toEqual(ADVENTURES.map((a) => a.id));
    expect(list.body.adventures[0]).not.toHaveProperty("truth");
    expect(s.created.status).toBe(201);
    expect(s.campaign.name).toBe("The Candlethieves of Brindle Ford");
    const full = (await s.req("GET", `/campaigns/${s.campaign.id}`, s.dm.token)).body;
    expect(full.dmDocs.outlineMarkdown).toMatch(/Chapel Hill/);
    expect(full.dmDocs.secretsMarkdown).toMatch(/Sister Ilsabet/);
    // Players only see the public side.
    const pv = (await s.req("GET", `/campaigns/${s.campaign.id}/adventure`, s.p1.token)).body.adventure;
    expect(pv.title).toMatch(/Candlethieves/);
    expect(JSON.stringify(pv)).not.toMatch(/specter|Ilsabet/);
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/adventure/scene`, s.p1.token, {})).status).toBe(403);

    const begin = await s.req("POST", `/campaigns/${s.campaign.id}/adventure/scene`, s.dm.token, {});
    expect(begin.status).toBe(200);
    expect(begin.body.scene.id).toBe("tavern");
    expect(begin.body.map.name).toBe("The Bent Nail");
    expect(begin.body.handouts).toEqual(["Notice on the Bent Nail's door"]);
    const m = getActiveMap(s.db, s.campaign.id)!;
    expect(m.lighting).toBe("indoor");
    expect(m.fog.enabled).toBe(true);
    const marta = m.tokens.find((t) => t.name === "Marta Hobb")!;
    expect(marta.kind).toBe("npc");
    expect(marta.artUrl).toMatch(/\/api\/art\/(npcs|portraits)\//);
    expect(m.tokens.some((t) => t.name === "Bram")).toBe(true);
    const handouts = (await s.req("GET", `/campaigns/${s.campaign.id}/handouts`, s.p1.token)).body;
    expect(JSON.stringify(handouts)).toMatch(/REWARD/);
    const events = (await s.req("GET", `/sessions/${begin.body.sessionId}/events`, s.dm.token)).body;
    expect(JSON.stringify(events)).toMatch(/Rain drums on the shutters/);
    const scene = (await s.req("GET", `/campaigns/${s.campaign.id}/scene`, s.dm.token)).body;
    expect(JSON.stringify(scene)).toMatch(/scenes\/tavern\.webp/);
  });

  it("the AI DM moves scenes with adventure_scene (foes from the edition's SRD, fog hides them) and gives found handouts", async () => {
    for (const cat of CATS) {
      const s = await setup(cat);
      expect(campaignHasAdventure(s.db, s.campaign.id)).toBe(true);
      expect(adventureContextBlock(s.db, s.campaign.id)).toMatch(/Not begun yet: the first scene is tavern/);
      const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: "sess", catalogId: cat, db: s.db, registry: reg } as any;
      const r = await executeTool("adventure_scene" as any, { scene_id: "road" }, ctx);
      expect(r.ok).toBe(true);
      expect((r as any).data.read_aloud).toMatch(/overturned handcart/);
      const m = getActiveMap(s.db, s.campaign.id)!;
      expect(m.lighting).toBe("dusk");
      const gobs = m.tokens.filter((t) => t.kind === "monster");
      // Phase 3: the road ambush (4 goblins for four level-1 heroes) is scaled to this table's party.
      const st = getAdventureState(s.db, s.campaign.id)!;
      const encId = st.adventure.scenes.find((x: any) => x.id === "road")!.encounterIds![0]!;
      const want = scaledFoeCounts(reg, cat, st.adventure, encId, partyLevels(s.db, s.campaign.id)).counts.reduce((n, c) => n + c, 0);
      expect(want).toBeGreaterThanOrEqual(1);
      expect(want).toBeLessThanOrEqual(4);
      expect(gobs).toHaveLength(want);
      expect(gobs[0].monsterSlug).toBe(cat.includes("srd51") ? "goblin" : "goblin-warrior");
      expect(gobs[0].hp).toBeGreaterThan(0);
      expect(gobs[0].artUrl).toMatch(/\/api\/art\/monsters\//);
      // Players don't get foes their characters can't see.
      const pv = viewForPlayer(m, { userId: s.p1.user.id });
      expect(pv.tokens.filter((t) => t.kind === "monster").length).toBeLessThan(4);
      const block = adventureContextBlock(s.db, s.campaign.id);
      expect(block).toMatch(/CURRENT SCENE road/);
      expect(block).toMatch(cat.includes("srd51") ? /4× Goblin lookout \(goblin\)/ : /4× Goblin lookout \(goblin-warrior\)/);
      // Re-entering doesn't duplicate foes.
      await executeTool("adventure_scene" as any, { scene_id: "road" }, ctx);
      expect(getActiveMap(s.db, s.campaign.id)!.tokens.filter((t) => t.kind === "monster")).toHaveLength(want);
      // Phase 3 smoke fix: start_encounter fights the scene's (scaled) lookouts instead of spawning a second pack.
      const slug = cat.includes("srd51") ? "goblin" : "goblin-warrior";
      const real = (await s.req("POST", `/campaigns/${s.campaign.id}/sessions/current`, s.dm.token)).body;
      const enc = await executeTool("start_encounter" as any, { monsters: [{ monster: slug, count: 3 }] }, { ...ctx, sessionId: real.id });
      expect(enc.ok, JSON.stringify(enc)).toBe(true);
      const after = getActiveMap(s.db, s.campaign.id)!.tokens.filter((t) => t.kind === "monster");
      expect(after).toHaveLength(want);
      expect(after.every((t) => t.combatantId && /^Goblin lookout/.test(t.name))).toBe(true);
      await executeTool("end_encounter" as any, {}, { ...ctx, sessionId: real.id });
      const h = await executeTool("adventure_handout" as any, { handout_id: "wendel-note" }, ctx);
      expect(h).toMatchObject({ ok: true, data: { given: "A note in Wendel's cottage", already: false } });
      expect(adventureContextBlock(s.db, s.campaign.id)).not.toMatch(/wendel-note/);
      const bad = await executeTool("adventure_scene" as any, { scene_id: "moon" }, ctx);
      expect(bad.ok).toBe(false);
    }
  });

  it("campaigns without an adventure get no adventure tools or prompt block", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const c = await createCampaign(t.app, dm.token, {});
    expect(campaignHasAdventure(t.db, c.id)).toBe(false);
    expect(adventureContextBlock(t.db, c.id)).toBe("");
  });
});
