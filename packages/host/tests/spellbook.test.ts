import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { buildSystemPrompt } from "../src/ai/prompts";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

async function setup(catalogId = "dnd.srd521.ccby.v1", ch: Record<string, unknown> = {}, ollama?: any) {
  const t = createTestApp(ollama ? { ollama } : undefined);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions`, { method: "POST", headers: H(dm.token) })).json();
  const res = await t.app.request(`/api/campaigns/${campaign.id}/characters`, {
    method: "POST",
    headers: H(dm.token),
    body: JSON.stringify({
      name: "Mira",
      classSlug: "wizard",
      level: 3,
      maxHp: 17,
      currentHp: 10,
      ac: 12,
      abilities: { str: 8, dex: 14, con: 13, int: 16, wis: 12, cha: 10 },
      ...ch,
    }),
  });
  const character = await res.json();
  return { ...t, dm, campaign, session, character, status: res.status };
}

describe("spellbook API", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("returns the wizard profile and validates choices on save", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const get = await (await s.app.request(`/api/characters/${s.character.id}/spellbook`, { headers: H(s.dm.token) })).json();
    expect(get.profile).toMatchObject({ mode: "spellbook", cantripsMax: 3, preparedMax: 6, spellbookMax: 10, maxSpellLevel: 2, saveDC: 13 });
    expect(get.remaining.slots).toEqual({ "1": 4, "2": 2 });

    const bad = await s.app.request(`/api/characters/${s.character.id}/spellbook`, {
      method: "PUT",
      headers: H(s.dm.token),
      body: JSON.stringify({ cantrips: ["fire-bolt"], known: ["magic-missile"], prepared: ["shield"] }),
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/Shield — Copy it into your spellbook first/);

    const tooHigh = await s.app.request(`/api/characters/${s.character.id}/spellbook`, {
      method: "PUT",
      headers: H(s.dm.token),
      body: JSON.stringify({ known: ["fireball"] }),
    });
    expect((await tooHigh.json()).error).toMatch(/up to level 2/);

    const ok = await s.app.request(`/api/characters/${s.character.id}/spellbook`, {
      method: "PUT",
      headers: H(s.dm.token),
      body: JSON.stringify({ cantrips: ["fire-bolt", "light"], known: ["magic-missile", "shield", "hold-person", "detect-magic"], prepared: ["magic-missile", "hold-person"], favorites: ["magic-missile"] }),
    });
    expect(ok.status).toBe(200);
    const v = await ok.json();
    expect(v.state.favorites).toEqual(["magic-missile"]);
    const ch = await (await s.app.request(`/api/characters/${s.character.id}`, { headers: H(s.dm.token) })).json();
    expect(ch.sheet.spells).toEqual(expect.arrayContaining(["fire-bolt", "magic-missile", "hold-person"]));
    expect(ch.sheet.spells).not.toContain("shield");
  });

  it("casts with slots, logs to the session, tracks concentration, and rests", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    await s.app.request(`/api/characters/${s.character.id}/spellbook`, {
      method: "PUT",
      headers: H(s.dm.token),
      body: JSON.stringify({ cantrips: ["fire-bolt"], known: ["magic-missile", "hold-person", "detect-magic"], prepared: ["magic-missile", "hold-person"] }),
    });
    const cast = await s.app.request(`/api/characters/${s.character.id}/spellbook/cast`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ slug: "hold-person", sessionId: s.session.id }),
    });
    expect(cast.status).toBe(200);
    const out = await cast.json();
    expect(out.cast.text).toMatch(/Mira casts Hold Person — level 2 slot · WIS save DC 13 · concentration/);
    expect(out.state.concentration.slug).toBe("hold-person");
    expect(out.remaining.slots["2"]).toBe(1);
    const up = await (await s.app.request(`/api/characters/${s.character.id}/spellbook/cast`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ slug: "magic-missile", slotLevel: 2 }) })).json();
    expect(up.remaining.slots["2"]).toBe(0);
    const none = await s.app.request(`/api/characters/${s.character.id}/spellbook/cast`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ slug: "hold-person" }) });
    expect(none.status).toBe(400);
    const ritual = await (await s.app.request(`/api/characters/${s.character.id}/spellbook/cast`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ slug: "detect-magic", ritual: true }) })).json();
    expect(ritual.cast.method).toBe("ritual");

    const events = await (await s.app.request(`/api/sessions/${s.session.id}/events`, { headers: H(s.dm.token) })).json();
    expect(events.events.filter((e: any) => e.kind === "spell_cast").length).toBe(3);

    const rest = await (await s.app.request(`/api/characters/${s.character.id}/rest`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ type: "long" }) })).json();
    expect(rest.remaining.slots).toEqual({ "1": 4, "2": 2 });
    expect(rest.state.concentration).toBeNull();
    expect(rest.sheet.currentHp).toBe(17);
  });

  it("warlock pact slots come back on a short rest", async () => {
    const s = await setup("dnd.srd521.ccby.v1", { classSlug: "warlock", level: 5, abilities: { str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 16 } });
    cleanups.push(s.cleanup);
    await s.app.request(`/api/characters/${s.character.id}/spellbook`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ cantrips: ["eldritch-blast"], prepared: ["hex", "misty-step"] }) });
    const c1 = await (await s.app.request(`/api/characters/${s.character.id}/spellbook/cast`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ slug: "hex" }) })).json();
    expect(c1.cast.text).toMatch(/Pact Magic slot \(level 3\)/);
    expect(c1.remaining.pact).toBe(1);
    const r = await (await s.app.request(`/api/characters/${s.character.id}/rest`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ type: "short" }) })).json();
    expect(r.remaining.pact).toBe(2);
  });

  it("character creation accepts a validated spellbook (2014 sorcerer knows spells)", async () => {
    const s = await setup("dnd.srd51.ccby.v1", {
      classSlug: "sorcerer",
      level: 1,
      speciesSlug: "tiefling",
      spellbook: { cantrips: ["fire-bolt", "light", "mage-hand", "prestidigitation"], known: ["magic-missile", "shield"] },
    });
    cleanups.push(s.cleanup);
    expect(s.status).toBe(201);
    expect(s.character.sheet.spellbook.known).toEqual(["magic-missile", "shield"]);
    expect(s.character.sheet.spells).toEqual(expect.arrayContaining(["thaumaturgy", "fire-bolt", "shield"]));
    const bad = await s.app.request(`/api/campaigns/${s.campaign.id}/characters`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ name: "X", classSlug: "sorcerer", level: 1, maxHp: 6, ac: 10, abilities: {}, spellbook: { known: ["magic-missile", "shield", "sleep"] } }),
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/know 2 spells/);
    const list = await (await s.app.request(`/api/campaigns/${s.campaign.id}/characters`, { headers: H(s.dm.token) })).json();
    expect(list.characters.length).toBe(1);
  });

  it("other users can't edit; campaign members can view", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const stranger = await registerUser(s.app);
    const r = await s.app.request(`/api/characters/${s.character.id}/spellbook`, { headers: H(stranger.token) });
    expect(r.status).toBe(403);
    const w = await s.app.request(`/api/characters/${s.character.id}/spellbook/cast`, { method: "POST", headers: H(stranger.token), body: JSON.stringify({ slug: "fire-bolt" }) });
    expect(w.status).toBe(403);
  });

  it("the AI DM gets casts in its context and can cast via tool", async () => {
    const calls: any[] = [];
    let n = 0;
    const ollama = {
      chatCompletion: async (req: any) => {
        calls.push(req);
        n++;
        if (n === 1)
          return { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "cast_spell", arguments: JSON.stringify({ spell: "Magic Missile" }) } }] } }] };
        return { choices: [{ message: { role: "assistant", content: "Three darts streak out. Light cracks across the space between you and the target." } }] };
      },
    };
    const s = await setup("dnd.srd521.ccby.v1", {}, ollama);
    cleanups.push(s.cleanup);
    await s.app.request(`/api/characters/${s.character.id}/spellbook`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ cantrips: ["fire-bolt"], known: ["magic-missile", "hold-person"], prepared: ["magic-missile", "hold-person"] }) });
    await s.app.request(`/api/characters/${s.character.id}/spellbook/cast`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ slug: "hold-person", sessionId: s.session.id }) });
    const chat = await (await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ message: "I also cast magic missile at the guard" }) })).json();
    const sys = calls[0].messages.filter((m: any) => m.role === "system").map((m: any) => m.content).join("\n\n") as string;
    expect(sys).toMatch(/Mira casts Hold Person/);
    expect(sys).toMatch(/Spell save DC 13/);
    expect(sys).toMatch(/Concentrating on Hold Person/);
    expect(chat.toolTraces[0].name).toBe("cast_spell");
    expect(chat.toolTraces[0].result.ok).toBe(true);
    const v = await (await s.app.request(`/api/characters/${s.character.id}/spellbook`, { headers: H(s.dm.token) })).json();
    expect(v.remaining.slots["1"]).toBe(3);
  });

  it("prompt includes the table log section only when present", () => {
    const base = { dmMode: "ai_alone" as const, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", catalogId: "dnd.srd521.ccby.v1" };
    expect(buildSystemPrompt({ ...base, tableLog: "- Mira casts Sleep" })).toMatch(/happened at the table[\s\S]*Mira casts Sleep/);
    expect(buildSystemPrompt(base)).not.toMatch(/happened at the table/);
  });
});
