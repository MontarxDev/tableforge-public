import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser } from "./helpers/app";

process.env.TF_TUTORIAL_BEAT_MS = "0";
const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

async function setup(narrator: "scripted" | "ai" = "scripted") {
  let llmCalls = 0;
  const t = createTestApp({
    ollama: {
      chatCompletion: async () => {
        llmCalls++;
        return { choices: [{ message: { role: "assistant", content: "Hesk grumbles about goblins. He jabs a thumb at the dark trees and waits for you to decide." } }] };
      },
    },
  });
  const me = await registerUser(t.app, { displayName: "Newbie" });
  const req = async (path: string, method = "GET", body?: unknown) => {
    const r = await t.app.request(path, { method, headers: H(me.token), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  const start = await req("/api/tutorial/start", "POST", { narrator });
  expect(start.status).toBe(201);
  const cid = start.json.campaign.id as string;
  const sid = start.json.sessionId as string;
  const director = (t.app as any).tutorial;
  const idle = () => director.idle(cid);
  const step = async () => (await req(`/api/campaigns/${cid}/tutorial`)).json.state.step as string;
  const events = async () => (await req(`/api/sessions/${sid}/events`)).json as any;
  return { ...t, me, req, cid, sid, idle, step, events, llm: () => llmCalls, director };
}

const evList = (e: any) => (Array.isArray(e) ? e : e.events ?? []);

describe("tutorial (scripted, no LLM)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("one click → pregen → sheet → check → talk → spell → fight → rest → loot → note → done", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const info = await s.req(`/api/campaigns/${s.cid}/tutorial`);
    expect(info.json.state.step).toBe("pick");
    expect(info.json.pregens.map((p: any) => p.id)).toEqual(["fighter", "wizard", "cleric", "rogue"]);
    expect(info.json.pregens[0].build).toBeUndefined();

    const pick = await s.req(`/api/campaigns/${s.cid}/tutorial/pick`, "POST", { pregen: "fighter" });
    expect(pick.status).toBe(201);
    const ch = pick.json.character;
    expect(ch.name).toBe("Brannoc Ashford");
    expect(await s.step()).toBe("sheet");
    // picking again returns the same hero
    expect((await s.req(`/api/campaigns/${s.cid}/tutorial/pick`, "POST", { pregen: "wizard" })).json.character.id).toBe(ch.id);

    await s.req(`/api/campaigns/${s.cid}/tutorial/signal`, "POST", { what: "sheet_opened" });
    expect(await s.step()).toBe("check");

    const roll = await s.req(`/api/sessions/${s.sid}/roll`, "POST", { kind: "skill", skill: "Athletics", characterId: ch.id });
    expect(roll.status).toBe(201);
    await s.idle();
    expect(await s.step()).toBe("talk");

    const chat = await s.req(`/api/sessions/${s.sid}/chat`, "POST", { message: "What happened here?" });
    expect(chat.status).toBe(200);
    await s.idle();
    expect(await s.step()).toBe("spell");
    const ev1 = evList(await s.events());
    expect(ev1.some((e: any) => e.kind === "assistant_message" && /Goblins, that's what/.test(e.payload.text))).toBe(true);

    await s.req(`/api/campaigns/${s.cid}/tutorial/signal`, "POST", { what: "spellbook_opened", caster: false });
    await s.idle();
    expect(await s.step()).toBe("fight");

    // The fight: two goblin minions on a fogged battle map; we attack with the greatsword until both drop.
    const ts = await s.req(`/api/campaigns/${s.cid}/table-state`);
    expect(ts.json.combat.combatants.filter((x: any) => !x.isPc).map((x: any) => x.name).sort()).toEqual(["Goblin 1", "Goblin 2", "Hesk Tamwick"]);
    const map = await s.req(`/api/campaigns/${s.cid}/battlemap`);
    expect(map.status).toBe(200);
    // Starter-adventure scene format: seeded dusk map under exploration fog with portrait tokens.
    const m = map.json.map;
    expect(m.name).toBe("Mossford Landing");
    expect(m.lighting).toBe("dusk");
    expect(m.fog.enabled).toBe(true);
    const toks = m.tokens.map((t: any) => [t.name, t.kind, Boolean(t.artUrl)]);
    expect(toks).toEqual(expect.arrayContaining([["Hesk Tamwick", "npc", true], ["Goblin 1", "monster", true], ["Goblin 2", "monster", true], ["Brannoc Ashford", "pc", expect.any(Boolean)]]));
    expect(m.tokens.filter((t: any) => t.kind === "monster")).toHaveLength(2);
    const pcTok = m.tokens.find((t: any) => t.kind === "pc");
    for (const g of m.tokens.filter((t: any) => t.kind === "monster")) expect(Math.max(Math.abs(g.x - pcTok.x), Math.abs(g.y - pcTok.y))).toBeLessThanOrEqual(8);
    expect(m.tokens.find((t: any) => t.kind === "pc").light).toBeTruthy();
    // The tutorial is a scripted adventure: no DM adventure panel, no attaching it by hand.
    expect((await s.req(`/api/campaigns/${s.cid}/adventure`)).json.adventure).toBeNull();
    expect((await s.req(`/api/campaigns/${s.cid}/adventure/scene`, "POST", { sceneId: "reeds" })).status).toBe(409);
    expect(JSON.stringify((await s.req(`/api/adventures`)).json)).not.toContain("lantern-at-mossford");
    const attacks = await s.req(`/api/characters/${ch.id}/attacks`);
    const gs = attacks.json.attacks.find((a: any) => a.slug === "greatsword");
    expect(gs).toMatchObject({ attackBonus: 5, damage: "2d6+3", ability: "str", proficient: true });

    for (let i = 0; i < 80 && (await s.step()) === "fight"; i++) {
      const live = (await s.req(`/api/campaigns/${s.cid}/table-state`)).json.combat;
      const up = live?.combatants?.[live.turnIndex];
      if (!up?.isPc) {
        await s.idle();
        continue;
      }
      const a = await s.req(`/api/sessions/${s.sid}/roll`, "POST", { kind: "weapon_attack", weapon: "greatsword", characterId: ch.id });
      expect(a.status).toBe(201);
      expect(a.json.roll.modifier).toBe(5);
      await s.idle();
      const st = s.director.state(s.cid);
      if (st.step === "fight" && st.fight?.awaiting === "damage") {
        const d = await s.req(`/api/sessions/${s.sid}/roll`, "POST", { kind: "weapon_damage", weapon: "greatsword", characterId: ch.id, crit: st.fight.crit });
        expect(d.status).toBe(201);
        await s.idle();
      }
      if ((await s.step()) !== "fight") break;
      const end = await s.req(`/api/campaigns/${s.cid}/combat/end-turn`, "POST", {});
      expect(end.status).toBe(200);
      expect(end.json.monstersActing).toBe(false);
      await s.idle();
    }
    expect(await s.step()).toBe("rest");
    const st = s.director.state(s.cid);
    expect(st.fight.hits).toBeGreaterThanOrEqual(2);
    // Tutorial goblins never knock the hero out.
    const after = (await s.req(`/api/characters/${ch.id}`)).json;
    expect(after.sheet.currentHp).toBeGreaterThanOrEqual(1);
    expect((await s.req(`/api/campaigns/${s.cid}/table-state`)).json.combat).toBeNull();
    const ev2 = evList(await s.events());
    expect(ev2.some((e: any) => e.kind === "assistant_message" && /Armor Class/.test(e.payload.text))).toBe(true);

    await s.req(`/api/characters/${ch.id}/rest`, "POST", { type: "short", sessionId: s.sid });
    await s.idle();
    expect(await s.step()).toBe("loot");
    // The tutorial's Short Rest spends a Hit Die for a hurt hero.
    const rested = (await s.req(`/api/characters/${ch.id}`)).json.sheet;
    if (after.sheet.currentHp < after.sheet.maxHp) {
      expect(rested.currentHp).toBeGreaterThan(after.sheet.currentHp);
      expect(evList(await s.events()).some((e: any) => e.kind === "roll" && /Hit Die/.test(e.payload.label))).toBe(true);
    }
    const loot = (await s.req(`/api/campaigns/${s.cid}/loot`)).json.loot;
    expect(loot.length).toBe(1);
    const potion = loot[0].items.find((x: any) => x.slug === "potion-of-healing");
    expect(potion).toBeTruthy();
    const claim = await s.req(`/api/campaigns/${s.cid}/loot/${loot[0].id}/claim`, "POST", { itemId: potion.id, characterId: ch.id, sessionId: s.sid });
    expect(claim.status).toBe(200);
    await s.idle();
    expect(await s.step()).toBe("handout");
    const bag = (await s.req(`/api/characters/${ch.id}`)).json.sheet.inventory.map((i: any) => i.slug);
    expect(bag).toContain("potion-of-healing");
    // Unclaimed tutorial loot goes to the hero who searched, so no "still unclaimed" pile lingers.
    expect(bag).toContain("oil");
    expect((await s.req(`/api/campaigns/${s.cid}/loot`)).json.loot.filter((l: any) => l.status === "open")).toHaveLength(0);

    const hs = (await s.req(`/api/campaigns/${s.cid}/handouts`)).json;
    const note = (hs.handouts ?? hs).find((h: any) => /goblin note/i.test(h.title));
    expect(note).toBeTruthy();
    await s.req(`/api/campaigns/${s.cid}/handouts/${note.id}/seen`, "POST", {});
    await s.idle();
    expect(await s.step()).toBe("done");
    expect(s.director.state(s.cid).completed).toEqual(["pick", "sheet", "check", "talk", "spell", "fight", "rest", "loot", "handout"]);
    expect(s.llm()).toBe(0);
  }, 30000);

  it("skip walks every step (fight starts and ends), and tutorial start is local-only through the tunnel", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    await s.req(`/api/campaigns/${s.cid}/tutorial/pick`, "POST", { pregen: "wizard" });
    const seen: string[] = [];
    for (let i = 0; i < 12 && (await s.step()) !== "done"; i++) {
      await s.req(`/api/campaigns/${s.cid}/tutorial/signal`, "POST", { what: "skip" });
      await s.idle();
      seen.push(await s.step());
      if (seen.at(-1) === "fight") expect((await s.req(`/api/campaigns/${s.cid}/table-state`)).json.combat).toBeTruthy();
      if (seen.at(-1) === "rest") expect((await s.req(`/api/campaigns/${s.cid}/table-state`)).json.combat).toBeNull();
    }
    expect(seen).toEqual(["check", "talk", "spell", "fight", "rest", "loot", "handout", "done"]);
    const remote = await s.app.request("/api/tutorial/start", { method: "POST", headers: { ...H(s.me.token), "cf-connecting-ip": "203.0.113.9" }, body: "{}" });
    expect(remote.status).toBe(403);
    expect((await s.req(`/api/campaigns/${s.cid}/tutorial/signal`, "POST", { what: "hack" })).status).toBe(400);
  }, 30000);

  it("wizard: Magic Missile auto-hits in the fight; chat mid-fight gets a hint, not an LLM call", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const ch = (await s.req(`/api/campaigns/${s.cid}/tutorial/pick`, "POST", { pregen: "wizard" })).json.character;
    for (let i = 0; i < 4; i++) await s.req(`/api/campaigns/${s.cid}/tutorial/signal`, "POST", { what: "skip" });
    await s.idle();
    expect(await s.step()).toBe("fight");
    await s.req(`/api/sessions/${s.sid}/chat`, "POST", { message: "I attack!" });
    await s.idle();
    const cast = await s.req(`/api/characters/${ch.id}/spellbook/cast`, "POST", { slug: "magic-missile", sessionId: s.sid });
    expect(cast.status).toBe(200);
    await s.idle();
    const ev = evList(await s.events());
    expect(ev.some((e: any) => e.kind === "roll" && /Magic Missile damage/.test(e.payload.label))).toBe(true);
    expect(ev.some((e: any) => e.kind === "assistant_message" && /Tutorial: On your turn/.test(e.payload.text))).toBe(true);
    expect(s.llm()).toBe(0);
  }, 30000);

  it("AI narrator: the AI voices the talk step, the director still runs the beats", async () => {
    const s = await setup("ai");
    cleanups.push(s.cleanup);
    await s.req(`/api/campaigns/${s.cid}/tutorial/pick`, "POST", { pregen: "cleric" });
    await s.req(`/api/campaigns/${s.cid}/tutorial/signal`, "POST", { what: "skip" });
    await s.req(`/api/campaigns/${s.cid}/tutorial/signal`, "POST", { what: "skip" });
    expect(await s.step()).toBe("talk");
    await s.req(`/api/sessions/${s.sid}/chat`, "POST", { message: "Hello Hesk" });
    await s.idle();
    expect(s.llm()).toBeGreaterThan(0);
    expect(await s.step()).toBe("spell");
  }, 30000);
});
