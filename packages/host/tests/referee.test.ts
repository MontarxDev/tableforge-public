import { describe, it, expect, afterEach, vi } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { createMap, getActiveMap, saveMap } from "../src/services/battlemap";
import { viewForPlayer, type BattleMap } from "@tableforge/shared";
import type { OllamaClient } from "../src/ai/ollama";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});

type Script = (system: string, user: string, attempt: number) => string | Error;
/** Mock LLM: referee prompts get the scripted reply, everything else a short narration. */
function mockLlm(script: Script) {
  const calls: { system: string; user: string; responseFormat?: any }[] = [];
  let refAttempt = 0;
  const ollama: OllamaClient = {
    chatCompletion: async (opts: any) => {
      const system = String(opts.messages[0]?.content ?? "");
      const user = String(opts.messages[opts.messages.length - 1]?.content ?? "");
      calls.push({ system, user, responseFormat: opts.responseFormat });
      if (system.startsWith("You are the REFEREE")) {
        const out = script(system, user, refAttempt++);
        if (out instanceof Error) throw out;
        return { choices: [{ message: { role: "assistant", content: out } }] };
      }
      return { choices: [{ message: { role: "assistant", content: "The tavern holds its breath. Every eye is on you, waiting for the next move." } }] };
    },
  } as any;
  return { ollama, calls, resetAttempts: () => (refAttempt = 0) };
}

const GOOD = JSON.stringify({
  verdict: "check",
  summary: "climb the rain barrel onto the stable roof",
  reason: "Wet shingles make it uncertain.",
  check: { type: "skill", ability: "str", skill: "Athletics", dc: 12, difficulty: "Medium" },
  mode: "advantage",
  modeReason: "the rain barrel is a handy step",
  time: { cost: "action" },
  onSuccess: "You haul yourself onto the roof.",
  onFailure: "You slip back into the mud.",
  onFailBy5: "You crash down hard.",
  effects: {
    always: [],
    success: [{ type: "elevation", target: { self: true }, heightFt: 15, surface: "roof" }],
    failure: [],
    failBy5: [{ type: "fall", target: { self: true }, heightFt: 10 }],
  },
});

async function setup(script: Script) {
  const llm = mockLlm(script);
  const t = createTestApp({ ollama: llm.ollama });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const p2 = await registerUser(t.app, { displayName: "Quinn" });
  const outsider = await registerUser(t.app, { displayName: "Eve" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const u of [player, p2]) await t.app.request(`/api/join`, { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
  const mk = async (u: any, name: string, cls: string) =>
    (await (await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(u.token), body: JSON.stringify({ name, speciesSlug: "human", classSlug: cls, level: 3, maxHp: 24, currentHp: 24, ac: 14, abilities: { str: 16, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, skills: ["athletics", "perception"] }) })).json());
  const bram = await mk(player, "Bram", "fighter");
  const quinn = await mk(p2, "Quinn", "rogue");
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const req = async (method: string, p: string, token: string, body?: any) => {
    const r = await t.app.request(`/api${p}`, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: r.status, body: json };
  };
  const events = async (token: string) => (await req("GET", `/sessions/${session.id}/events`, token)).body.events as any[];
  return { ...t, llm, dm, player, p2, outsider, campaign, bram, quinn, session, req, events };
}

/** A walled town square: Bram outside a house, Quinn far off behind a wall, a goblin around the corner. */
function townMap(s: Awaited<ReturnType<typeof setup>>, fog = true): BattleMap {
  const m0 = createMap(s.db, s.campaign.id, { mode: "blank", cols: 24, rows: 14, biome: "city" }, { fog, placeParty: false });
  const tiles = m0.tiles.map((r) => r.split(""));
  for (let x = 8; x <= 14; x++) for (let y = 2; y <= 6; y++) if (x === 8 || x === 14 || y === 2 || y === 6) tiles[y][x] = "#";
  for (let y = 0; y < 14; y++) tiles[y][18] = "#";
  const m: BattleMap = {
    ...m0,
    tiles: tiles.map((r) => r.join("")),
    decor: [{ k: "barrel", x: 7.5, y: 7.5 }, { k: "table-round", x: 3.5, y: 10.5 }, { k: "hay-bale", x: 4.5, y: 10.5 }],
    tokens: [
      { id: "t-bram", name: "Bram", kind: "pc", x: 7, y: 8, size: 1, characterId: s.bram.id, ownerUserId: s.player.user.id, hp: 24, maxHp: 24 },
      { id: "t-quinn", name: "Quinn", kind: "pc", x: 21, y: 8, size: 1, characterId: s.quinn.id, ownerUserId: s.p2.user.id, hp: 24, maxHp: 24 },
      { id: "t-gob", name: "Goblin 1", kind: "monster", x: 12, y: 10, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
    ],
  };
  return saveMap(s.db, m);
}

describe("referee: pipeline", () => {
  it("a stunt in chat gets a model ruling card (no effects for players), then Roll applies the branch and the DM narrates", async () => {
    const s = await setup(() => GOOD);
    townMap(s);
    const chat = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: "I climb the rain barrel onto the stable roof" });
    expect(chat.status).toBe(200);
    const card = chat.body.ruling;
    expect(card).toMatchObject({ status: "pending", characterName: "Bram", ruling: { verdict: "check", check: { skill: "Athletics", dc: 12 }, mode: "advantage" } });
    expect(card.line).toMatch(/Athletics DC 12/);
    expect(card.ruling.effects).toBeUndefined();
    // The card's "d20+N" is computed from the sheet on the server (Str 16 + proficiency 2), plus public SRD cites.
    const listed = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending[0];
    expect(listed).toMatchObject({ id: card.id, bonus: 5 });
    expect(listed.cites.length).toBeGreaterThan(0);
    expect(listed.dm).toBeUndefined();
    // The referee call was constrained JSON with the SRD passages injected.
    const ref = s.llm.calls.find((c) => c.system.startsWith("You are the REFEREE"))!;
    expect(ref.responseFormat?.type).toBe("json_schema");
    expect(ref.system).toMatch(/Difficulty Class|DC/);
    expect(ref.system).toMatch(/Climbing/i);
    // The DM narration call got the ruling as a private cue, not as the player's words.
    const dmCall = s.llm.calls.find((c) => !c.system.startsWith("You are the REFEREE"))!;
    expect(dmCall.user).toMatch(/Do NOT roll/);
    const pe = await s.events(s.player.token);
    const pm = pe.find((e) => e.kind === "player_message");
    expect(pm.payload.text).toBe("I climb the rain barrel onto the stable roof");
    const rEv = pe.find((e) => e.kind === "ruling");
    expect(rEv.payload.dm).toBeUndefined();
    expect((await s.events(s.dm.token)).find((e) => e.kind === "ruling").payload.dm.effects.success[0].type).toBe("elevation");

    vi.spyOn(Math, "random").mockReturnValue(0.97); // d20 → 20
    const rolled = await s.req("POST", `/rulings/${card.id}/roll?wait=1`, s.player.token, {});
    expect(rolled.status).toBe(200);
    expect(rolled.body.ruling.status).toBe("resolved");
    expect(rolled.body.ruling.result.outcome).toBe("success");
    expect(rolled.body.roll.dice).toHaveLength(2); // advantage
    expect(getActiveMap(s.db, s.campaign.id)!.tokens.find((t) => t.id === "t-bram")!.elevationFt).toBe(15);
    const after = await s.events(s.player.token);
    const roll = after.find((e) => e.kind === "roll" && e.payload.rulingId === card.id);
    expect(roll.payload).toMatchObject({ dc: 12, outcome: "success", characterName: "Bram" });
    const res = after.find((e) => e.kind === "ruling_resolved");
    expect(res.payload.dm).toBeUndefined();
    expect(res.payload.outcome).toBe("success");
    expect(rolled.body.narration.assistantText).toBeTruthy();
    // Can't roll twice.
    expect((await s.req("POST", `/rulings/${card.id}/roll`, s.player.token, {})).status).toBe(409);
  });

  it("repairs a bad reply once, then falls back to a keyword ruling — never a refusal", async () => {
    const s = await setup((_sys, _u, attempt) => (attempt === 0 ? "Sure! Here's my ruling: {\"verdict\": \"check\", \"summary\": \"swing\", \"check\": {\"type\": \"skill\"}}" : GOOD.replace('"dc":12', '"dc":"hard"')));
    const r1 = await s.req("POST", `/sessions/${s.session.id}/rulings`, s.player.token, { action: "I swing from the chandelier onto the bar" });
    expect(r1.status).toBe(201);
    expect(r1.body.ruling.ruling.check).toBeTruthy();
    const dmView = await s.req("GET", `/rulings/${r1.body.ruling.id}`, s.dm.token);
    expect(dmView.body.ruling.dm.source).toBe("repaired");
    expect(dmView.body.ruling.dm.meta.attempts).toBe(2);
    expect(dmView.body.ruling.ruling.check.dc).toBe(20); // "hard" → DC 20

    const s2 = await setup(() => "I'm sorry, I can't help with that.");
    const r2 = await s2.req("POST", `/sessions/${s2.session.id}/rulings`, s2.player.token, { action: "I pee off the roof to distract the guards" });
    const d2 = (await s2.req("GET", `/rulings/${r2.body.ruling.id}`, s2.dm.token)).body.ruling;
    expect(d2.dm.source).toBe("fallback");
    expect(d2.dm.meta.attempts).toBe(2);
    expect(d2.dm.meta.errors.join(" ")).toMatch(/refus|JSON/i);
    expect(["feasible", "check"]).toContain(d2.ruling.verdict);

    const s3 = await setup(() => new Error("connection refused"));
    const r3 = await s3.req("POST", `/sessions/${s3.session.id}/rulings`, s3.player.token, { action: "I kick the door in" });
    expect(r3.status).toBe(201);
    expect(r3.body.ruling.ruling.check.skill).toBe("Athletics");
  });

  it("OOC asides, questions and everyday actions never get a ruling card", async () => {
    const s = await setup(() => GOOD);
    for (const message of ["(ooc) brb, pizza", "What's my passive Perception?", "I walk over to the bar", 'I say "evening, friends"']) {
      const chat = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message });
      expect(chat.status).toBe(200);
      expect(chat.body.ruling).toBeUndefined();
    }
    expect(s.llm.calls.some((c) => c.system.startsWith("You are the REFEREE"))).toBe(false);
    expect((await s.req("GET", `/sessions/${s.session.id}/rulings`, s.player.token)).body.pending).toHaveLength(0);
  });

  it("feasible rulings apply at once; access rules for roll / patch / cancel", async () => {
    const s = await setup(() => "nonsense");
    townMap(s);
    const fire = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: "I set the hay bale on fire" });
    expect(fire.body.ruling.status).toBe("applied");
    expect(Object.keys(getActiveMap(s.db, s.campaign.id)!.world!.fire).length).toBeGreaterThan(0);

    const card = (await s.req("POST", `/sessions/${s.session.id}/rulings`, s.player.token, { action: "I climb onto the roof" })).body.ruling;
    expect(card.status).toBe("pending");
    expect((await s.req("POST", `/rulings/${card.id}/roll`, s.p2.token, {})).status).toBe(403);
    expect((await s.req("POST", `/rulings/${card.id}/roll`, s.outsider.token, {})).status).toBe(403);
    expect((await s.req("GET", `/rulings/${card.id}`, s.outsider.token)).status).toBe(403);
    expect((await s.req("PATCH", `/rulings/${card.id}`, s.player.token, { dc: 5 })).status).toBe(403);
    const patched = await s.req("PATCH", `/rulings/${card.id}`, s.dm.token, { dc: 22, mode: "disadvantage", modeReason: "it's raining" });
    expect(patched.body.ruling.ruling.check).toMatchObject({ dc: 22, difficulty: "Very Hard" });
    expect(patched.body.ruling.ruling.mode).toBe("disadvantage");
    // A new attempt replaces an unrolled ruling.
    const again = (await s.req("POST", `/sessions/${s.session.id}/rulings`, s.player.token, { action: "I try to sneak past the goblin" })).body.ruling;
    expect((await s.req("GET", `/rulings/${card.id}`, s.player.token)).body.ruling.status).toBe("cancelled");
    expect(again.ruling.check.skill).toBe("Stealth");
    expect(again.ruling.check.dc).toBe(9); // the goblin's passive Perception
    // DM toggle: hide DCs from players (the DM still sees them).
    expect((await s.req("PUT", `/campaigns/${s.campaign.id}/settings`, s.dm.token, { showDc: false })).status).toBe(200);
    const hidden = (await s.req("GET", `/rulings/${again.id}`, s.player.token)).body.ruling;
    expect(hidden.ruling.check.dc).toBeNull();
    expect(hidden.ruling.check.difficulty).toBe(""); // no "Medium" hint either
    expect(JSON.stringify(hidden)).not.toMatch(/"difficulty":"(Very easy|Easy|Medium|Hard|Very hard|Nearly impossible)"/);
    expect(hidden.showDc).toBe(false);
    expect((await s.req("GET", `/rulings/${again.id}`, s.dm.token)).body.ruling.ruling.check.dc).toBe(9);
    await s.req("PUT", `/campaigns/${s.campaign.id}/settings`, s.dm.token, { showDc: true });
    expect((await s.req("POST", `/rulings/${again.id}/cancel`, s.dm.token, {})).body.ruling.status).toBe("cancelled");
  });
});

describe("referee: privacy of the world", () => {
  it("noise is perceived through passive Perception; the goblin's reaction and the stimulus source stay DM-only", async () => {
    const s = await setup(() => "garbage");
    townMap(s);
    // Feasible noise from Bram (shout = loud noise + lure).
    const r = await s.req("POST", `/sessions/${s.session.id}/rulings`, s.player.token, { action: "I bang my shield and shout to lure the goblin" });
    expect(r.body.ruling.status).toBe("applied");
    const m = getActiveMap(s.db, s.campaign.id)!;
    const st = m.world!.stimuli[0];
    expect(st.perceivedBy).toContain("t-gob");
    expect(m.world!.minds["t-gob"].alert).toMatch(/investigating|distracted|alerted|suspicious/);
    const pe = await s.events(s.player.token);
    expect(pe.some((e) => e.kind === "dm_world")).toBe(false);
    expect(JSON.stringify(pe)).not.toMatch(/Goblin 1 (goes|shouts|follows|narrows)/);
    const de = await s.events(s.dm.token);
    expect(de.find((e) => e.kind === "dm_world").payload.reactions.length).toBeGreaterThan(0);
    // Quinn (behind the wall, 14+ squares) perceives it only if the muffled noise reaches; whispers go only to her.
    const qe = await s.events(s.p2.token);
    for (const e of qe.filter((x) => x.kind === "dm_perceived")) expect(e.payload.toUserIds).toEqual([s.p2.user.id]);
    expect(pe.filter((x) => x.kind === "dm_perceived")).toHaveLength(0);
  });

  it("players' map views carry only seen props / fire and perceived stimuli; never minds, DCs, object HP or the log", async () => {
    const s = await setup(() => "garbage");
    const m0 = townMap(s);
    const m = getActiveMap(s.db, s.campaign.id)!;
    // Hidden fire and a stimulus nobody in the party perceived, far behind the east wall.
    const w = { ...(m.world ?? (await import("@tableforge/shared")).worldFromMap(m)) };
    w.fire = { "23,1": 1 };
    w.stimuli = [{ id: "x", kind: "noise", loudness: "faint", radiusFt: 15, x: 23, y: 1, text: "a secret whisper", round: 0, perceivedBy: ["t-gob"] }];
    w.minds = { "t-gob": { goal: "guard", alert: "calm", morale: 45, triggers: [], memory: [{ kind: "noise", round: 0, seenThrough: true, text: "x" }], int: 10, wisMod: -1, insight: -1 } };
    saveMap(s.db, { ...m, world: w });
    const res = await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.player.token);
    const view = res.body.map ?? res.body;
    expect(view.world).toBeUndefined();
    expect(view.worldView).toBeTruthy();
    expect(view.worldView.fire).not.toContain("23,1");
    expect(view.worldView.stimuli).toHaveLength(0);
    const blob = JSON.stringify(view.worldView);
    expect(blob).not.toMatch(/minds|climbDc|lockDc|forceDc|"hp"|memory|secret whisper/);
    // The DM sees all of it.
    const dmv = (await s.req("GET", `/campaigns/${s.campaign.id}/battlemap`, s.dm.token)).body;
    const dmMap = dmv.map ?? dmv;
    expect(dmMap.world.minds["t-gob"]).toBeTruthy();
    expect(dmMap.worldView.fire).toContain("23,1");
    expect(m0.id).toBe(dmMap.id);
    // Pure view: unseen props are dropped for a player.
    const pv = viewForPlayer({ ...getActiveMap(s.db, s.campaign.id)!, fog: { ...m.fog, enabled: true, mode: "los" } }, { userId: s.player.user.id });
    expect(pv.worldView!.props.every((p) => p.cells.some((c) => pv.fog.revealed[c.y]?.[c.x] === "1"))).toBe(true);
  });
});
