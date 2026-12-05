import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, cleanupDb } from "./helpers/app";

const j = (token?: string) => ({ "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) });

describe("phase 5 utility", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });

  async function table(dmMode = "ai_alone", ollama?: any) {
    const { app, db, dbPath } = createTestApp(ollama ? { ollama } : undefined);
    cleanups.push(() => cleanupDb(db, dbPath));
    const dm = await registerUser(app);
    const pl = await registerUser(app);
    const camp = await (await app.request("/api/campaigns", { method: "POST", headers: j(dm.token), body: JSON.stringify({ name: "Prep", catalogId: "dnd.srd521.ccby.v1", dmMode }) })).json();
    const { code } = await (await app.request(`/api/campaigns/${camp.id}/join-code/current`, { method: "POST", headers: j(dm.token) })).json();
    await app.request("/api/join", { method: "POST", headers: j(pl.token), body: JSON.stringify({ code }) });
    const sess = await (await app.request(`/api/campaigns/${camp.id}/sessions/current`, { method: "POST", headers: j(dm.token) })).json();
    return { app, db, dm, pl, camp, sid: sess.id };
  }
  const mkChar = async (t: any, token: string, name = "Tomas") =>
    (await t.app.request(`/api/campaigns/${t.camp.id}/characters`, { method: "POST", headers: j(token), body: JSON.stringify({ name, speciesSlug: "human", classSlug: "fighter", level: 1, maxHp: 12, currentHp: 12, ac: 10, abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 } }) })).json();

  it("pregen, import (online-sheet JSON) and export round-trip", async () => {
    const t = await table();
    const pg = await t.app.request(`/api/campaigns/${t.camp.id}/characters/pregen`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify({ pregenId: "fighter" }) });
    expect(pg.status).toBe(201);
    const sheetJson = { data: { name: "Thokk", stats: [15, 12, 14, 8, 10, 10].map((v, i) => ({ id: i + 1, value: v })), baseHitPoints: 12, classes: [{ level: 1, definition: { name: "Barbarian" } }], race: { baseRaceName: "Orc" }, modifiers: {}, inventory: [{ quantity: 1, equipped: true, definition: { name: "Greataxe" } }, { quantity: 1, definition: { name: "Bag of Tricks Deluxe" } }] } };
    const r = await t.app.request(`/api/campaigns/${t.camp.id}/characters/import`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify({ data: sheetJson }) });
    const b = await r.json();
    expect(r.status).toBe(201);
    expect(b.character.name).toBe("Thokk");
    expect(b.character.sheet.classSlug).toBe("barbarian");
    expect(b.warnings.join(" ")).toMatch(/Bag of Tricks Deluxe/);
    expect(b.character.sheet.ac).toBe(13); // barbarian unarmored: 10 + 1 + 2
    const ex = await (await t.app.request(`/api/characters/${b.character.id}/export`, { headers: j(t.pl.token) })).json();
    const again = await t.app.request(`/api/campaigns/${t.camp.id}/characters/import`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify(ex) });
    expect(again.status).toBe(201);
    expect((await again.json()).character.sheet.maxHp).toBe(b.character.sheet.maxHp);
  });

  it("equip → AC, PDF sheet + recap, prone clears on stand and at combat end", async () => {
    const t = await table();
    const ch = await mkChar(t, t.pl.token);
    await t.app.request(`/api/characters/${ch.id}/inventory`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ action: "give", slug: "chain-mail" }) });
    await t.app.request(`/api/characters/${ch.id}/inventory`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ action: "give", slug: "shield" }) });
    let r = await (await t.app.request(`/api/characters/${ch.id}/equip`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify({ slug: "chain-mail", equipped: true }) })).json();
    expect(r.sheet.ac).toBe(16);
    r = await (await t.app.request(`/api/characters/${ch.id}/equip`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify({ slug: "shield", equipped: true }) })).json();
    expect(r.sheet.ac).toBe(18);
    r = await (await t.app.request(`/api/characters/${ch.id}/equip`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify({ slug: "chain-mail", equipped: false }) })).json();
    expect(r.sheet.ac).toBe(14);
    const pdf = await t.app.request(`/api/characters/${ch.id}/sheet.pdf`, { headers: j(t.pl.token) });
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.toString("latin1")).toContain("Tomas");
    const rec = await t.app.request(`/api/sessions/${t.sid}/recap.pdf`, { headers: j(t.pl.token) });
    expect(Buffer.from(await rec.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    // prone → stand
    await t.app.request(`/api/characters/${ch.id}/conditions`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ action: "add", slug: "prone" }) });
    const st = await (await t.app.request(`/api/characters/${ch.id}/stand`, { method: "POST", headers: j(t.pl.token), body: "{}" })).json();
    expect(st.sheet.conditions).not.toContain("prone");
    expect(st.movementCost).toBe(15);
    // prone at end of combat clears
    await t.app.request(`/api/characters/${ch.id}/conditions`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ action: "add", slug: "prone" }) });
    const enc = await (await t.app.request(`/api/campaigns/${t.camp.id}/encounter/start`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ sessionId: t.sid, monsters: [{ slug: "goblin-warrior", count: 2 }] }) })).json();
    expect(enc.combat.combatants.filter((x: any) => !x.isPc)).toHaveLength(2);
    await t.app.request(`/api/combat/${enc.combat.id}/end`, { method: "POST", headers: j(t.dm.token), body: "{}" });
    const after = await (await t.app.request(`/api/characters/${ch.id}`, { headers: j(t.pl.token) })).json();
    expect(after.sheet.conditions ?? []).not.toContain("prone");
  });

  it("encounter builder, homebrew and notes → scene cards (DM only)", async () => {
    const t = await table();
    await mkChar(t, t.pl.token);
    const pv = await (await t.app.request(`/api/campaigns/${t.camp.id}/encounter/preview`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ monsters: [{ name: "goblin warrior", count: 3 }] }) })).json();
    expect(pv.totalXp).toBe(150);
    expect(pv.rating).toBeTruthy();
    expect((await t.app.request(`/api/campaigns/${t.camp.id}/encounter/preview`, { method: "POST", headers: j(t.pl.token), body: "{}" })).status).toBe(403);
    const sg = await (await t.app.request(`/api/campaigns/${t.camp.id}/encounter/suggest`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ difficulty: "medium", levels: [3, 3, 3, 3] }) })).json();
    expect(sg.totalXp).toBeGreaterThan(0);
    expect(sg.totalXp).toBeLessThanOrEqual(sg.bands.medium);
    const hb = await t.app.request(`/api/campaigns/${t.camp.id}/homebrew`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ kind: "monster", data: { name: "Bog Hag", ac: 14, hp: 40, xp: 450, damage: "2d6+3" } }) });
    expect(hb.status).toBe(201);
    expect((await t.app.request(`/api/campaigns/${t.camp.id}/homebrew`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ kind: "monster", data: { name: "x", ac: 99 } }) })).status).toBe(400);
    const pv2 = await (await t.app.request(`/api/campaigns/${t.camp.id}/encounter/preview`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ monsters: [{ name: "bog hag" }] }) })).json();
    expect(pv2.totalXp).toBe(450);
    const cards = await (await t.app.request(`/api/campaigns/${t.camp.id}/scene-cards/import`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ markdown: "# The Mill\n> Sails creak.\nMonsters: 2 goblin warriors\n## The Marsh\nThe Bog Hag waits." }) })).json();
    expect(cards.cards).toHaveLength(2);
    expect(cards.cards[0].encounter.xp).toBe(100);
    expect(cards.cards[0].readAloud).toBe("Sails creak.");
  });

  it("human co-pilot: AI drafts, nothing commits until the DM approves; veto commits nothing", async () => {
    const stub = { chatCompletion: async () => ({ choices: [{ message: { role: "assistant", content: JSON.stringify({ narration: "Your blade bites the goblin's shoulder.", check: null, damage: [{ target: "Goblin Warrior", amount: 5 }, { target: "Goblin Warrior", dice: "1d6+2", attackBonus: 4 }] }) } }] }) };
    const t = await table("human_copilot", stub);
    await mkChar(t, t.pl.token);
    const enc = await (await t.app.request(`/api/campaigns/${t.camp.id}/encounter/start`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ sessionId: t.sid, monsters: [{ slug: "goblin-warrior" }] }) })).json();
    const gob = enc.combat.combatants.find((x: any) => !x.isPc);
    const r = await t.app.request(`/api/sessions/${t.sid}/chat?wait=1`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify({ message: "I slash the goblin" }) });
    expect(r.status).toBe(202);
    const evs = async () => (await (await t.app.request(`/api/sessions/${t.sid}/events`, { headers: j(t.dm.token) })).json()).events ?? [];
    expect((await evs()).filter((e: any) => e.kind === "assistant_message")).toHaveLength(0);
    expect((await t.app.request(`/api/sessions/${t.sid}/copilot/proposals`, { headers: j(t.pl.token) })).status).toBe(403);
    const { proposals } = await (await t.app.request(`/api/sessions/${t.sid}/copilot/proposals`, { headers: j(t.dm.token) })).json();
    // Bare "amount: 5" is rejected (no roll); the attack line is resolved by the engine vs the goblin's AC.
    expect(proposals[0].status).toBe("pending");
    expect(proposals[0].rejectedDamage).toEqual([{ target: "Goblin Warrior", reason: expect.stringMatching(/no damage dice/) }]);
    expect(proposals[0].damage).toHaveLength(1);
    expect(proposals[0].damage[0].resolution).toMatchObject({ kind: "attack", bonus: 4, vsAc: 15 });
    { const d0 = proposals[0].damage[0]; if (d0.resolution.hit) expect(d0.amount).toBeGreaterThan(0); else expect(d0.amount).toBe(0); }
    const ok = await (await t.app.request(`/api/sessions/${t.sid}/copilot/proposals/${proposals[0].id}/approve`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ narration: "Your blade bites deep.", damage: [{ target: "Goblin Warrior", amount: 4 }] }) })).json();
    expect(ok.proposal.status).toBe("edited");
    const cs = await (await t.app.request(`/api/combat/${enc.combat.id}`, { headers: j(t.dm.token) })).json();
    expect(cs.combatants.find((x: any) => x.id === gob.id).hp).toBe(gob.hp - 4);
    expect((await evs()).filter((e: any) => e.kind === "assistant_message").map((e: any) => e.payload.text)).toEqual(["Your blade bites deep."]);
    // veto
    await t.app.request(`/api/sessions/${t.sid}/chat?wait=1`, { method: "POST", headers: j(t.pl.token), body: JSON.stringify({ message: "again!" }) });
    const p2 = (await (await t.app.request(`/api/sessions/${t.sid}/copilot/proposals`, { headers: j(t.dm.token) })).json()).proposals[0];
    const v = await (await t.app.request(`/api/sessions/${t.sid}/copilot/proposals/${p2.id}/veto`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ reason: "too fast" }) })).json();
    expect(v.proposal.status).toBe("vetoed");
    const cs2 = await (await t.app.request(`/api/combat/${enc.combat.id}`, { headers: j(t.dm.token) })).json();
    expect(cs2.combatants.find((x: any) => x.id === gob.id).hp).toBe(gob.hp - 4);
    expect((await evs()).filter((e: any) => e.kind === "assistant_message")).toHaveLength(1);
  });

  it("builds a one-shot for the DM, saves scene cards, and refuses a player", async () => {
    const t = await table();
    await mkChar(t, t.pl.token);
    expect((await t.app.request(`/api/campaigns/${t.camp.id}/prep/one-shot`, { method: "POST", headers: j(t.pl.token), body: "{}" })).status).toBe(403);
    const r = await t.app.request(`/api/campaigns/${t.camp.id}/prep/one-shot`, { method: "POST", headers: j(t.dm.token), body: JSON.stringify({ difficulty: "medium", levels: [3, 3, 3, 3], saveCards: true }) });
    const b = await r.json();
    expect(r.status).toBe(201);
    expect(b.title).toBeTruthy();
    expect(b.hook).toBeTruthy();
    expect(b.scenes).toHaveLength(3);
    const fight = b.scenes.find((s: any) => s.encounter?.foes?.length);
    expect(fight.encounter.xp).toBeGreaterThan(0);
    expect(fight.encounter.xp).toBeLessThanOrEqual(b.scenes ? 10_000 : 0);
    expect(Array.isArray(b.treasure.items)).toBe(true);
    expect(b.shop.stock.length).toBeGreaterThan(0);
    expect(b.cards.length).toBeGreaterThanOrEqual(3);
    const listed = await (await t.app.request(`/api/campaigns/${t.camp.id}/scene-cards`, { headers: j(t.dm.token) })).json();
    expect(listed.cards.length).toBe(b.cards.length);
  });
});
