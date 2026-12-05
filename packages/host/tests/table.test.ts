import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { subscribe, visibleTo } from "../src/services/realtime";
import { recentTableLog } from "../src/ai/character-summary";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

async function setup(opts: { ollama?: any; catalogId?: string } = {}) {
  const t = createTestApp(opts.ollama ? { ollama: opts.ollama } : undefined);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const stranger = await registerUser(t.app, { displayName: "Stranger" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: opts.catalogId ?? "dnd.srd521.ccby.v1" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  const preview = await t.app.request(`/api/join-preview/${code}`);
  expect(preview.status).toBe(200);
  expect((await preview.json()).campaignName).toBe(campaign.name);
  expect((await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) })).status).toBe(200);
  const res = await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
    method: "POST",
    headers: H(player.token),
    body: JSON.stringify({
      name: "Mira",
      classSlug: "wizard",
      level: 3,
      maxHp: 17,
      currentHp: 17,
      ac: 12,
      abilities: { str: 8, dex: 14, con: 13, int: 16, wis: 12, cha: 10 },
      skills: ["Arcana", "Investigation"],
      inventory: [{ slug: "dagger", qty: 1 }],
      gold: 25,
    }),
  });
  const character = await res.json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  return { ...t, dm, player, stranger, campaign, character, session, code };
}

/** Read SSE frames from a streaming Response until `pred` matches or timeout. */
async function readSse(res: Response, pred: (frames: string[]) => boolean, ms = 3000) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((ok) => setTimeout(() => ok({ done: true, value: undefined }), deadline - Date.now()))]);
    if (r.value) buf += dec.decode(r.value);
    const frames = buf.split("\n\n").filter(Boolean);
    if (pred(frames)) {
      await reader.cancel().catch(() => {});
      return frames;
    }
    if (r.done) break;
  }
  await reader.cancel().catch(() => {});
  return buf.split("\n\n").filter(Boolean);
}

describe("table: shared session, join, realtime", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("every device gets the same live session; strangers are refused", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const mine = await (await s.app.request(`/api/campaigns/${s.campaign.id}/sessions/current`, { method: "POST", headers: H(s.player.token) })).json();
    expect(mine.id).toBe(s.session.id);
    expect(mine.isDm).toBe(false);
    expect(s.session.isDm).toBe(true);
    const no = await s.app.request(`/api/campaigns/${s.campaign.id}/sessions/current`, { method: "POST", headers: H(s.stranger.token) });
    expect(no.status).toBe(403);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/join-code/current`, { method: "POST", headers: H(s.player.token) })).status).toBe(403);
    const again = await (await s.app.request(`/api/campaigns/${s.campaign.id}/join-code/current`, { method: "POST", headers: H(s.dm.token) })).json();
    expect(again.code).toBe(s.code);
    expect((await s.app.request(`/api/join-preview/NOPE99`)).status).toBe(404);
    const me = await (await s.app.request(`/api/me`, { headers: H(s.player.token) })).json();
    expect(me.displayName).toBe("Pat");
  });

  it("streams table events over SSE with token auth and DM-only filtering", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/stream`)).status).toBe(401);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/stream?token=${s.stranger.token}`)).status).toBe(403);
    const res = await s.app.request(`/api/campaigns/${s.campaign.id}/stream?token=${s.player.token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    setTimeout(async () => {
      await s.app.request(`/api/sessions/${s.session.id}/whisper`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ toUserId: "someone-else", text: "secret" }) });
      await s.app.request(`/api/sessions/${s.session.id}/roll`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ kind: "dice", expr: "2d6" }) });
    }, 50);
    const frames = await readSse(res, (f) => f.some((x) => x.includes('"kind":"roll"')));
    expect(frames[0]).toMatch(/event: hello/);
    expect(frames.some((x) => x.includes('"kind":"roll"'))).toBe(true);
    expect(frames.some((x) => x.includes("secret"))).toBe(false);
  });

  it("visibility: whispers reach only DM and recipient", () => {
    const msg: any = { type: "event", event: { kind: "dm_whisper", payload: { toUserId: "u2" } } };
    expect(visibleTo(msg, { userId: "u1", isDm: false })).toBe(false);
    expect(visibleTo(msg, { userId: "u2", isDm: false })).toBe(true);
    expect(visibleTo(msg, { userId: "dm", isDm: true })).toBe(true);
    expect(visibleTo({ type: "event", event: { kind: "roll" } } as any, { userId: "u1", isDm: false })).toBe(true);
  });

  it("the phone sheet's Advantage tap (1d20±mod + mode) is 2d20 keep-highest on the server", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const post = (token: string, body: any) => s.app.request(`/api/sessions/${s.session.id}/roll`, { method: "POST", headers: H(token), body: JSON.stringify(body) });
    // The phone sheet's Advantage tap sends 1d20±mod with mode: it must be 2d20 keep-highest.
    for (let i = 0; i < 25; i++) {
      const adv = await (await post(s.player.token, { kind: "dice", expr: "1d20+4", mode: "advantage", label: "Longsword attack" })).json();
      expect(adv.roll.dice).toHaveLength(2);
      expect(adv.roll.kept).toBe(Math.max(...adv.roll.dice));
      expect(adv.roll.total).toBe(adv.roll.kept + 4);
      expect(adv.roll.mode).toBe("advantage");
    }
    const dis = await (await post(s.player.token, { kind: "dice", expr: "1d20", mode: "disadvantage" })).json();
    expect(dis.roll.kept).toBe(Math.min(...dis.roll.dice));
  });

  it("rolls use sheet modifiers server-side, support advantage, and feed the AI DM log", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const post = (token: string, body: any) => s.app.request(`/api/sessions/${s.session.id}/roll`, { method: "POST", headers: H(token), body: JSON.stringify(body) });
    const arc = await (await post(s.player.token, { kind: "skill", skill: "arcana", characterId: s.character.id, mode: "advantage" })).json();
    // INT 16 (+3) + proficiency (+2 at level 3)
    expect(arc.roll.modifier).toBe(5);
    expect(arc.roll.dice).toHaveLength(2);
    expect(arc.roll.kept).toBe(Math.max(...arc.roll.dice));
    expect(arc.text).toMatch(/^Mira rolls Arcana check with Advantage: \d+/);
    const save = await (await post(s.player.token, { kind: "save", ability: "int", characterId: s.character.id })).json();
    expect(save.roll.modifier).toBe(5); // wizard: INT save proficiency from class
    const str = await (await post(s.player.token, { kind: "check", ability: "str", characterId: s.character.id, mode: "disadvantage" })).json();
    expect(str.roll.modifier).toBe(-1);
    expect(str.roll.kept).toBe(Math.min(...str.roll.dice));
    expect((await post(s.stranger.token, { kind: "dice", expr: "1d20" })).status).toBe(403);
    expect((await post(s.player.token, { kind: "dice", expr: "1d20; drop table" })).status).toBe(400);
    expect(recentTableLog(s.db, s.session.id)).toMatch(/Mira rolls Arcana check/);
  });

  it("hp-adjust logs damage/heal and publishes a character update", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const seen: any[] = [];
    const unsub = subscribe(s.campaign.id, (m) => seen.push(m));
    const r = await (await s.app.request(`/api/characters/${s.character.id}/hp-adjust`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ amount: 7, kind: "damage", sessionId: s.session.id }) })).json();
    expect(r.sheet.currentHp).toBe(10);
    expect(r.text).toBe("Mira takes 7 damage (HP 10/17)");
    const h = await (await s.app.request(`/api/characters/${s.character.id}/hp-adjust`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ amount: 50, kind: "heal", sessionId: s.session.id }) })).json();
    expect(h.sheet.currentHp).toBe(17);
    expect((await s.app.request(`/api/characters/${s.character.id}/hp-adjust`, { method: "POST", headers: H(s.stranger.token), body: JSON.stringify({ amount: 1 }) })).status).toBe(403);
    unsub();
    expect(seen.filter((m) => m.type === "character" && m.characterId === s.character.id).length).toBeGreaterThanOrEqual(2);
    expect(seen.some((m) => m.type === "event" && m.event.kind === "hp_change")).toBe(true);
  });

  it("table-state shows public party info only and tracks combat from combat routes", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const seen: any[] = [];
    const unsub = subscribe(s.campaign.id, (m) => seen.push(m));
    await s.app.request(`/api/sessions/${s.session.id}/combat`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ combatants: [{ id: "a", name: "Mira", initiative: 15, hp: 17, maxHp: 17, ac: 12, isPc: true }, { id: "b", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, ac: 15 }] }),
    });
    unsub();
    expect(seen.some((m) => m.type === "combat")).toBe(true);
    const st = await (await s.app.request(`/api/campaigns/${s.campaign.id}/table-state`, { headers: H(s.player.token) })).json();
    expect(st.party[0]).toMatchObject({ name: "Mira", status: "healthy", classSlug: "wizard" });
    expect(JSON.stringify(st.party)).not.toMatch(/dagger|inventory|gold|currentHp/);
    expect(st.combat.combatants.map((c: any) => c.name)).toEqual(["Mira", "Goblin"]);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/table-state`, { headers: H(s.stranger.token) })).status).toBe(403);
  });
});

describe("rule help + I'm stuck", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("resolves rule terms to official SRD text in both editions", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const adv = await (await s.app.request(`/api/catalogs/dnd.srd521.ccby.v1/term?kind=rule&key=Advantage`)).json();
    expect(adv.title).toBe("Advantage");
    expect(adv.cite).toMatch(/SRD 5\.2\.1/);
    expect(adv.text).toMatch(/d20/i);
    expect(adv.short).toMatch(/higher/);
    const help = await (await s.app.request(`/api/catalogs/dnd.srd521.ccby.v1/term?kind=rule&key=Help`)).json();
    expect(help.text).toMatch(/ally/i);
    const old = await (await s.app.request(`/api/catalogs/dnd.srd51.ccby.v1/term?kind=rule&key=Advantage`)).json();
    expect(old.text).toMatch(/advantage/i);
    const prone = await (await s.app.request(`/api/catalogs/dnd.srd521.ccby.v1/term?kind=condition&key=prone`)).json();
    expect(prone.title).toBe("Prone");
    const spell = await (await s.app.request(`/api/catalogs/dnd.srd521.ccby.v1/term?kind=spell&key=fireball`)).json();
    expect(spell.data.level).toBe(3);
    expect((await s.app.request(`/api/catalogs/dnd.srd521.ccby.v1/term?kind=spell&key=nope`)).status).toBe(404);
  });

  it("returns AI suggestions, dropping spells the character can't cast", async () => {
    let prompt = "";
    const ollama = {
      chatCompletion: async (o: any) => {
        prompt = o.messages.map((m: any) => m.content).join("\n");
        return {
          choices: [
            {
              message: {
                role: "assistant",
                content:
                  '```json\n{"suggestions":[{"label":"I cast Fireball at the door","why":"big boom"},{"label":"I cast Fire Bolt at the lock","why":"A cantrip: spell attack roll.","rule":"Cantrip"},{"label":"I search the shelves for a hidden lever","why":"Wisdom (Perception) check.","rule":"Search"},{"label":"I ask the librarian about the vault","why":"Talking is free."}]}\n```',
              },
            },
          ],
        };
      },
    };
    const s = await setup({ ollama });
    cleanups.push(s.cleanup);
    await s.app.request(`/api/characters/${s.character.id}/spellbook`, {
      method: "PUT",
      headers: H(s.player.token),
      body: JSON.stringify({ cantrips: ["fire-bolt", "light"], known: ["magic-missile", "shield"], prepared: ["magic-missile"] }),
    });
    const r = await (await s.app.request(`/api/sessions/${s.session.id}/suggest`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ characterId: s.character.id }) })).json();
    expect(r.source).toBe("ai");
    expect(r.suggestions).toHaveLength(3);
    expect(r.suggestions.map((x: any) => x.label)).not.toContain("I cast Fireball at the door");
    expect(r.suggestions[0].label).toBe("I cast Fire Bolt at the lock");
    expect(prompt).toMatch(/Can cast now: .*Fire Bolt/);
    expect(prompt).not.toMatch(/Can cast now:[^\n]*Fireball/);
    // Suggestions are not posted to the table.
    const evs = await (await s.app.request(`/api/sessions/${s.session.id}/events`, { headers: H(s.player.token) })).json();
    expect(evs.events.filter((e: any) => e.kind === "player_message")).toHaveLength(0);
  });

  it("falls back to rules-based suggestions when the model is unavailable", async () => {
    const s = await setup({ ollama: { chatCompletion: async () => { throw new Error("offline"); } } });
    cleanups.push(s.cleanup);
    const r = await (await s.app.request(`/api/sessions/${s.session.id}/suggest`, { method: "POST", headers: H(s.player.token), body: "{}" })).json();
    expect(r.source).toBe("rules");
    expect(r.suggestions).toHaveLength(3);
    expect(r.suggestions[0].rule).toBe("Search");
    expect((await s.app.request(`/api/sessions/${s.session.id}/suggest`, { method: "POST", headers: H(s.stranger.token), body: "{}" })).status).toBe(403);
  });
});
