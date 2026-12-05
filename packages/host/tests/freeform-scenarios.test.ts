/**
 * Freeform scenarios: twelve gloriously silly actions through the full DM turn (chat route →
 * referee with a mock small LLM → ruling card → server roll → world effects → narration).
 * The mock LLM answers referee prompts like a sloppy small model: sometimes clean JSON, sometimes
 * fenced with trailing commas, upper-case enums, "Strength (Athletics)", "medium" for a DC — and
 * for two actions pure chatter, so the repair round and the keyword fallback get exercised too.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { createMap, getActiveMap, saveMap } from "../src/services/battlemap";
import { tickWorld } from "../src/services/world";
import { fallbackRuling, type BattleMap } from "@tableforge/shared";
import type { OllamaClient } from "../src/ai/ollama";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});

const ABIL: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const CHATTY = /bribe the guard|bang pots/i;

function sloppy(action: string, n: number): string {
  if (CHATTY.test(action)) return "Ooh, fun! I think that should totally work, roll some dice maybe?";
  const r: any = JSON.parse(JSON.stringify(fallbackRuling(action, {})));
  delete r.source;
  switch (n % 4) {
    case 1:
      r.verdict = r.verdict.toUpperCase();
      if (r.check?.skill) r.check.skill = `${ABIL[r.check.ability]} (${r.check.skill})`;
      return JSON.stringify(r);
    case 2:
      return "```json\n" + JSON.stringify(r, null, 1).replace(/\n(\s*)\}/, ",\n$1}") + "\n```";
    case 3:
      if (r.check) r.check.dc = String(r.check.difficulty).toLowerCase();
      return `Here is the ruling: ${JSON.stringify(r)} Hope that helps!`;
    default:
      return JSON.stringify(r);
  }
}

function mockLlm() {
  let n = 0;
  const ollama: OllamaClient = {
    chatCompletion: async (opts: any) => {
      const system = String(opts.messages[0]?.content ?? "");
      if (system.startsWith("You are the REFEREE")) {
        const first = String(opts.messages[1]?.content ?? "");
        const action = first.match(/attempts: "([\s\S]*?)"\n/)?.[1] ?? first;
        return { choices: [{ message: { role: "assistant", content: sloppy(action, n++) } }] };
      }
      return { choices: [{ message: { role: "assistant", content: "The DM describes what happens with relish. The scene settles, and the next move is yours." } }] };
    },
  } as any;
  return ollama;
}

async function setup(opts: { caster?: boolean } = {}) {
  const t = createTestApp({ ollama: mockLlm() });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const bram = await (
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: H(player.token),
      body: JSON.stringify({
        name: "Bram",
        speciesSlug: "human",
        classSlug: opts.caster ? "wizard" : "fighter",
        level: 3,
        maxHp: 30,
        currentHp: 30,
        ac: 16,
        abilities: { str: 16, dex: 14, con: 14, int: opts.caster ? 16 : 10, wis: 12, cha: 12 },
        skills: ["athletics", "acrobatics", "persuasion"],
        ...(opts.caster ? { spellbook: { cantrips: ["prestidigitation", "fire-bolt", "light"] } } : {}),
      }),
    })
  ).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const events = async (token = dm.token) => (await req("GET", `/sessions/${session.id}/events`, token)).body.events as any[];
  return { ...t, dm, player, campaign, bram, session, req, events };
}
type S = Awaited<ReturnType<typeof setup>>;

function town(s: S): BattleMap {
  const m0 = createMap(s.db, s.campaign.id, { mode: "blank", cols: 24, rows: 16, biome: "city" }, { fog: true, placeParty: false });
  const tiles = m0.tiles.map((r) => r.split(""));
  for (let x = 6; x <= 12; x++) for (let y = 2; y <= 6; y++) tiles[y][x] = "#"; // the stable
  tiles[9][16] = "#";
  for (let y = 9; y <= 14; y++) tiles[y][15] = "#";
  tiles[11][15] = "+"; // a door into the guardhouse
  return saveMap(s.db, {
    ...m0,
    tiles: tiles.map((r) => r.join("")),
    decor: [{ k: "barrel", x: 5.5, y: 7.5 }, { k: "table-round", x: 3.5, y: 10.5 }, { k: "barrel", x: 9.5, y: 9.5 }],
    tokens: [
      { id: "t-bram", name: "Bram", kind: "pc", x: 6, y: 7, size: 1, characterId: s.bram.id, ownerUserId: s.player.user.id, hp: 30, maxHp: 30 },
      { id: "g1", name: "Goblin 1", kind: "monster", x: 9, y: 12, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
      { id: "g2", name: "Goblin 2", kind: "monster", x: 11, y: 13, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
      { id: "guard", name: "Guard", kind: "npc", x: 14, y: 11, size: 1, monsterSlug: "guard", hp: 11, maxHp: 11 },
    ],
  });
}

function tavern(s: S): BattleMap {
  const m0 = createMap(s.db, s.campaign.id, { mode: "blank", cols: 20, rows: 14, biome: "tavern" }, { fog: true, placeParty: false });
  const tiles = m0.tiles.map((r, y) => r.split("").map((ch, x) => (x === 0 || y === 0 || x === 19 || y === 13 ? "#" : ch)));
  return saveMap(s.db, {
    ...m0,
    tiles: tiles.map((r) => r.join("")),
    style: { floor: "wood", wall: "timber", ambient: "warm" as any },
    decor: [{ k: "table-round", x: 5.5, y: 5.5 }, { k: "table-long", x: 10.5, y: 8.5 }, { k: "bar-counter", x: 14, y: 3.5 }, { k: "barrel", x: 3.5, y: 9.5 }, { k: "chair", x: 4.5, y: 5.5 }, { k: "chair", x: 6.5, y: 5.5 }, { k: "bench", x: 10.5, y: 9.5 }],
    tokens: [
      { id: "t-bram", name: "Bram", kind: "pc", x: 5, y: 6, size: 1, characterId: s.bram.id, ownerUserId: s.player.user.id, hp: 30, maxHp: 30 },
      { id: "g1", name: "Goblin 1", kind: "monster", x: 12, y: 6, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
      { id: "g2", name: "Goblin 2", kind: "monster", x: 13, y: 7, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
    ],
  });
}

const tokenOf = (s: S, id: string) => getActiveMap(s.db, s.campaign.id)!.tokens.find((t) => t.id === id)!;
const world = (s: S) => getActiveMap(s.db, s.campaign.id)!.world!;

/** Say it in chat, check the ruling card, roll (d20 forced via Math.random) and return everything. */
async function attempt(s: S, message: string, d20: number | null) {
  const chat = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message });
  expect(chat.status).toBe(200);
  const card = chat.body.ruling;
  expect(card, `no ruling for "${message}"`).toBeTruthy();
  expect(["feasible", "impossible", "check"]).toContain(card.ruling.verdict);
  expect(card.ruling.summary.length).toBeGreaterThan(3);
  expect(card.ruling.effects).toBeUndefined();
  expect(JSON.stringify(card)).not.toMatch(/can't help|cannot assist|as an ai/i);
  if (card.ruling.verdict !== "check") {
    expect(card.status).toBe("applied");
    return { card, rolled: null as any };
  }
  expect(card.ruling.check.dc).toBeGreaterThanOrEqual(5);
  expect(card.ruling.check.dc).toBeLessThanOrEqual(30);
  expect(card.line).toMatch(/DC \d+/);
  if (d20 != null) vi.spyOn(Math, "random").mockReturnValue((d20 - 0.5) / 20);
  const rolled = await s.req("POST", `/rulings/${card.id}/roll?wait=1`, s.player.token, {});
  vi.restoreAllMocks();
  expect(rolled.status).toBe(200);
  const ev = (await s.events(s.player.token)).find((e) => e.kind === "roll" && e.payload.rulingId === card.id);
  expect(ev, "a server roll event for the 3D dice").toBeTruthy();
  expect(ev.payload.dc).toBe(card.ruling.check.dc);
  expect(rolled.body.narration?.assistantText).toBeTruthy();
  return { card, rolled: rolled.body };
}

describe("freeform scenarios (full DM turn, mock LLM)", () => {
  it("1 + 12: climb onto the stable roof and pee to distract the goblins; then leap down onto one", async () => {
    const s = await setup();
    town(s);
    const { card, rolled } = await attempt(s, "I climb the rain barrel onto the stable roof and pee on the goblins to distract them", 20);
    expect(card.ruling.check.skill).toBe("Athletics");
    expect(rolled.ruling.result.outcome).toBe("success");
    const bram = tokenOf(s, "t-bram");
    expect(bram.elevationFt).toBe(15);
    expect(getActiveMap(s.db, s.campaign.id)!.tiles[bram.y][bram.x]).toBe("#"); // standing on the roof squares
    const st = world(s).stimuli.find((x) => x.trickDc);
    expect(st).toBeTruthy();
    expect(st!.perceivedBy.length).toBeGreaterThan(0);
    const reactions = (await s.events()).filter((e) => e.kind === "dm_world").flatMap((e) => e.payload.reactions);
    expect(reactions.some((r: any) => ["investigate", "see_through", "alarm"].includes(r.reaction))).toBe(true);
    expect(JSON.stringify(await s.events(s.player.token))).not.toMatch(/"reactions"/);

    const leap = await attempt(s, "I leap off the roof onto the goblin", 20);
    expect(leap.card.ruling.check.skill).toBe("Acrobatics");
    expect(tokenOf(s, "t-bram").elevationFt).toBe(0);
    const gobs = ["g1", "g2"].map((id) => tokenOf(s, id));
    expect(gobs.some((g) => (g.hp ?? 10) < 10 && g.conditions?.includes("prone"))).toBe(true);
  });

  it("2: swing from the chandelier — a botch brings it down (fall damage, Prone)", async () => {
    const s = await setup();
    tavern(s);
    const { card, rolled } = await attempt(s, "I swing from the chandelier across the room", 1);
    expect(card.ruling.check.skill).toBe("Acrobatics");
    expect(rolled.ruling.result.outcome).toBe("fail_by_5");
    const sheet = (await s.req("GET", `/characters/${s.bram.id}`, s.player.token)).body;
    const hp = sheet.sheet?.currentHp ?? sheet.character?.sheet?.currentHp;
    expect(hp).toBeLessThan(30);
    expect(world(s).props.find((p) => p.kind === "chandelier")?.state).toBe("broken");
    expect(tokenOf(s, "t-bram").conditions).toContain("prone");
  });

  it("3: set the tavern on fire — it catches at once and spreads over rounds", async () => {
    const s = await setup();
    tavern(s);
    const { card } = await attempt(s, "I set the tavern on fire", null);
    expect(card.ruling.verdict).toBe("feasible");
    const lit = Object.keys(world(s).fire).length;
    expect(lit).toBeGreaterThan(0);
    let most = lit;
    for (let i = 0; i < 4; i++) {
      await tickWorld({ db: s.db, campaignId: s.campaign.id, sessionId: s.session.id, userId: s.dm.user.id, characterId: null });
      most = Math.max(most, Object.keys(world(s).fire).length);
    }
    expect(most).toBeGreaterThan(lit);
    expect((await s.events()).some((e) => e.kind === "dm_world" && /Fire spreads/.test(e.payload.applied.join(" ")))).toBe(true);
  });

  it("4: Prestidigitation stink — a stench hazard and a smell the goblins may see through", async () => {
    const s = await setup({ caster: true });
    tavern(s);
    const { card } = await attempt(s, "I cast Prestidigitation to make the whole room stink of rotten eggs", null);
    expect(card.ruling.verdict).toBe("feasible");
    const w = world(s);
    expect(w.hazards.some((h) => h.kind === "stench")).toBe(true);
    expect(w.stimuli.some((x) => x.kind === "smell" && x.trickDc)).toBe(true);
  });

  it("5: throw a goblin at the other goblin", async () => {
    const s = await setup();
    tavern(s);
    const { card, rolled } = await attempt(s, "I grab the goblin and throw it at the other goblin", 20);
    expect(card.ruling.check.skill).toBe("Athletics");
    expect(rolled.ruling.result.outcome).toBe("success");
    const hit = ["g1", "g2"].map((id) => tokenOf(s, id)).filter((g) => (g.hp ?? 10) < 10);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit[0].conditions).toContain("prone");
  });

  it("6: bribe the guard with a pie (model chatter → repair → fallback; Advantage)", async () => {
    const s = await setup();
    town(s);
    const { card, rolled } = await attempt(s, "I bribe the guard with a pie", 15);
    expect(card.ruling.check.skill).toBe("Persuasion");
    expect(card.ruling.mode).toBe("advantage");
    expect(rolled.roll.dice).toHaveLength(2);
    const dm = (await s.req("GET", `/rulings/${card.id}`, s.dm.token)).body.ruling;
    expect(dm.dm.source).toBe("fallback");
    expect(dm.dm.meta.attempts).toBe(2);
    if (rolled.ruling.result.outcome === "success") expect(world(s).minds.guard.alert).toBe("bribed");
  });

  it("7: kick the guardhouse door in", async () => {
    const s = await setup();
    const m = town(s);
    saveMap(s.db, { ...m, tokens: m.tokens.map((t) => (t.id === "t-bram" ? { ...t, x: 14, y: 11 } : t.id === "guard" ? { ...t, x: 17, y: 13 } : t)) });
    const { rolled } = await attempt(s, "I kick the door in", 20);
    expect(rolled.ruling.result.outcome).toBe("success");
    const after = getActiveMap(s.db, s.campaign.id)!;
    expect(after.tiles[11][15]).toBe("/");
    expect(after.world!.props.find((p) => p.id === "door-15-11")!.state).toBe("open");
    expect(after.world!.stimuli.some((x) => x.loudness === "loud")).toBe(true);
  });

  it("8: flip the table for cover", async () => {
    const s = await setup();
    tavern(s);
    const { card } = await attempt(s, "I flip the table over for cover", null);
    expect(card.ruling.verdict).toBe("feasible");
    const table = world(s).props.find((p) => p.kind === "table-round")!;
    expect(table.state).toBe("toppled");
    expect(table.cover).toBe("three_quarters");
  });

  it("9: roll a barrel into the goblins", async () => {
    const s = await setup();
    tavern(s);
    const m = getActiveMap(s.db, s.campaign.id)!;
    saveMap(s.db, { ...m, tokens: m.tokens.map((t) => (t.id === "t-bram" ? { ...t, x: 3, y: 8 } : t)) });
    const { rolled } = await attempt(s, "I kick the barrel so it rolls into the goblins", 20);
    expect(rolled.ruling.result.outcome).toBe("success");
    expect(world(s).props.find((p) => p.kind === "barrel")!.state).toBe("moved");
    expect(["g1", "g2"].some((id) => (tokenOf(s, id).hp ?? 10) < 10)).toBe(true);
  });

  it("10: bang pots and shout to lure the goblins (fallback; the goblins come to look)", async () => {
    const s = await setup();
    town(s);
    const before = tokenOf(s, "g1");
    const { card } = await attempt(s, "I bang pots and shout to lure the goblins away from the gate", null);
    expect(card.ruling.verdict).toBe("feasible");
    const st = world(s).stimuli.at(-1)!;
    expect(st.kind).toBe("noise");
    expect(st.perceivedBy).toEqual(expect.arrayContaining(["g1"]));
    const after = tokenOf(s, "g1");
    const bram = tokenOf(s, "t-bram");
    expect(Math.hypot(after.x - bram.x, after.y - bram.y)).toBeLessThan(Math.hypot(before.x - bram.x, before.y - bram.y));
  });

  it("11: sneak past — the DC is the sharpest watcher's passive Perception (the guard's 12, not the goblins' 9)", async () => {
    const s = await setup();
    town(s);
    const { card } = await attempt(s, "I try to sneak past the goblins", 2);
    expect(card.ruling.check).toMatchObject({ skill: "Stealth", dc: 12 });
    // Without the guard nearby it's the goblins' 9.
    const s2 = await setup();
    const m = town(s2);
    saveMap(s2.db, { ...m, tokens: m.tokens.filter((t) => t.id !== "guard") });
    expect((await attempt(s2, "I try to sneak past the goblins", 2)).card.ruling.check.dc).toBe(9);
  });

  it("13: toss a pebble past the goblins — the noise lands beyond them and they look away (or see through it)", async () => {
    const s = await setup();
    const m = town(s);
    saveMap(s.db, { ...m, tokens: m.tokens.filter((t) => t.id !== "guard") });
    const { card, rolled } = await attempt(s, "I toss a pebble past the goblins to distract them", 20);
    expect(card.ruling.check).toMatchObject({ skill: "Sleight of Hand", dc: 10 });
    expect(rolled.ruling.result.outcome).toBe("success");
    const bram = tokenOf(s, "t-bram");
    const st = world(s).stimuli.find((x) => x.trickDc)!;
    const nearest = Math.min(...["g1", "g2", "g3"].filter((id) => world(s).minds[id] || true).map((id) => tokenOf(s, id)).filter(Boolean).map((g) => Math.hypot(g.x - bram.x, g.y - bram.y)));
    expect(Math.hypot(st.x - bram.x, st.y - bram.y)).toBeGreaterThan(nearest); // past them, not at Bram
    expect(st.sourceTokenId).toBeNull(); // where it landed, not who threw it
    const minds = Object.values(world(s).minds);
    expect(minds.some((x) => x.alert === "distracted" || x.alert === "suspicious")).toBe(true);
    // Players never learn who fell for it.
    expect(JSON.stringify(await s.events(s.player.token))).not.toMatch(/distracted|see_through|"reactions"/);
  });

  it("OOC and questions stay out of the referee", async () => {
    const s = await setup();
    town(s);
    for (const message of ["(ooc) lol is peeing off a roof allowed", "How high can I jump?"]) {
      const chat = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message });
      expect(chat.body.ruling).toBeUndefined();
    }
  });
});
