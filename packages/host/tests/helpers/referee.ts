import { afterEach, vi } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./app";
import { createMap, saveMap } from "../../src/services/battlemap";
import type { BattleMap } from "@tableforge/shared";
import type { OllamaClient } from "../../src/ai/ollama";

/** Shared fixture for referee-driven tests: a mock LLM, a DM + two players with characters, a town map. */
export const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
export const S521 = "dnd.srd521.ccby.v1";
export const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});

export type Script = (system: string, user: string, attempt: number) => string | Error;
/** Mock LLM: referee prompts get the scripted reply, everything else a short narration. */
export function mockLlm(script: Script) {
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
      return { choices: [{ message: { role: "assistant", content: "The tavern holds its breath." } }] };
    },
  } as any;
  return { ollama, calls, resetAttempts: () => (refAttempt = 0) };
}

export const GOOD = JSON.stringify({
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

export async function setup(script: Script) {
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
export function townMap(s: Awaited<ReturnType<typeof setup>>, fog = true): BattleMap {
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

