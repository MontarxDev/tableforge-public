import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { subscribe, type RealtimeMessage } from "../src/services/realtime";
import { executeTool, toolsForDmMode } from "../src/ai/tools";
import { buildSystemPrompt } from "../src/ai/prompts";
import type { ImageGenClient } from "../src/services/image-gen";
import type { OllamaClient } from "../src/ai/ollama";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function fakeImageGen(): ImageGenClient & { prompts: string[] } {
  const prompts: string[] = [];
  return { model: "fake-imagine", prompts, generate: async (p) => (prompts.push(p), PNG) };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function setup(o: { imageGen?: ImageGenClient | null; ollama?: OllamaClient } = {}) {
  const t = createTestApp({ imageGen: o.imageGen ?? null, ollama: o.ollama });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const other = await registerUser(t.app, { displayName: "Sam" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1", name: "Lantern Road" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const u of [player, other]) await t.app.request(`/api/join`, { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const messages: RealtimeMessage[] = [];
  cleanups.push(subscribe(campaign.id, (m) => messages.push(m)));
  const ctx = { rng: Math.random, characterId: null, userId: dm.user.id, campaignId: campaign.id, sessionId: session.id, db: t.db };
  const codexGet = async (token: string) => (await t.app.request(`/api/campaigns/${campaign.id}/codex`, { headers: H(token) })).json();
  return { ...t, dm, player, other, campaign, session, messages, ctx, codexGet, codex: (t.app as any).codex };
}

describe("NPCs", () => {
  it("AI introduce_npc records the NPC with an offline preset bust; players never see secrets", async () => {
    const s = await setup();
    expect(toolsForDmMode("ai_alone").map((t: any) => t.function.name)).toEqual(expect.arrayContaining(["introduce_npc", "update_npc", "journal_update"]));
    const r = await executeTool(
      "introduce_npc",
      { name: "Maeve Thornbury", species: "human", role: "innkeeper", description: "A sturdy woman with flour on her apron", location: "The Rusty Flagon", disposition: "friendly", important: true, secret: "She is a spy for the Iron Ring" },
      s.ctx,
    );
    expect(r.ok).toBe(true);
    expect((r as any).data).toMatchObject({ npc: "Maeve Thornbury", npcId: "maeve-thornbury", created: true, portrait: "preset" });

    const dmView = await s.codexGet(s.dm.token);
    const npc = dmView.entries.find((e: any) => e.kind === "npc");
    expect(npc.secret).toMatch(/Iron Ring/);
    expect(npc.npc).toMatchObject({ disposition: 1, important: true, portraitSource: "preset" });
    expect(npc.artUrl).toMatch(/^\/api\/art\/(npcs|portraits)\//);

    const pView = await s.codexGet(s.player.token);
    const pn = pView.entries.find((e: any) => e.kind === "npc");
    expect(pn.secret).toBeUndefined();
    expect(JSON.stringify(pView)).not.toMatch(/Iron Ring/);
    // Nothing secret on the shared stream either.
    expect(JSON.stringify(s.messages)).not.toMatch(/Iron Ring/);
    const intro = s.messages.find((m) => m.type === "moment" && m.moment.kind === "npc-intro") as any;
    expect(intro.moment.title).toBe("Maeve Thornbury");
    expect(intro.moment.line).toMatch(/^Innkeeper · The Rusty Flagon$/);

    // update_npc shifts attitude; the prompt digest carries it for continuity.
    await executeTool("update_npc", { name: "maeve thornbury", disposition: "unfriendly", notes: "Annoyed by the party's questions" }, s.ctx);
    const after = (await s.codexGet(s.dm.token)).entries.find((e: any) => e.kind === "npc");
    expect(after.npc.disposition).toBe(-1);
    expect(after.notes).toMatch(/Annoyed/);
    const digest = s.codex.dmSummary(s.campaign.id);
    expect(digest).toMatch(/Maeve Thornbury \(human, innkeeper\) — Unfriendly/);
    expect(buildSystemPrompt({ dmMode: "ai_alone", outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", catalogId: "dnd.srd521.ccby.v1", codexSummary: digest })).toMatch(/Campaign journal/);

    // Re-sent secrets with cosmetic differences are not duplicated.
    await executeTool("introduce_npc", { name: "Maeve Thornbury", secret: "she is a spy for the iron ring." }, s.ctx);
    const again = (await s.codexGet(s.dm.token)).entries.find((e: any) => e.kind === "npc");
    expect(again.secret).toBe("She is a spy for the Iron Ring");
  });

  it("an NPC introduced with a secret (importance omitted) gets a name card; explicit false is respected", async () => {
    const s = await setup();
    await executeTool("introduce_npc", { name: "Silas Crane", role: "fence", secret: "Works for the rival house" }, s.ctx);
    await executeTool("introduce_npc", { name: "Old Tam", role: "stablehand", secret: "Saw the murders", important: false }, s.ctx);
    await executeTool("introduce_npc", { name: "Bree", role: "barmaid" }, s.ctx);
    const intros = s.messages.filter((m) => m.type === "moment" && m.moment.kind === "npc-intro").map((m: any) => m.moment.title);
    expect(intros).toEqual(["Silas Crane"]);
  });

  it("cloud: paints a bust in the background within the session budget; DM upload wins", async () => {
    const gen = fakeImageGen();
    const s = await setup({ imageGen: gen });
    await s.app.request(`/api/campaigns/${s.campaign.id}/codex-settings`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ maxNpcPortraitsPerSession: 1 }) });
    const a = await executeTool("introduce_npc", { name: "Brother Aldous", species: "human", role: "temple priest", description: "Bald, kind eyes" }, s.ctx);
    expect((a as any).data.portrait).toBe("painting");
    await s.codex.flush();
    expect(gen.prompts[0]).toMatch(/Brother Aldous/);
    expect(gen.prompts[0]).toMatch(/never a real person/);
    let npc = (await s.codexGet(s.player.token)).entries.find((e: any) => e.title === "Brother Aldous");
    expect(npc.artUrl).toMatch(new RegExp(`^/api/npc-art/${s.campaign.id}/`));
    expect(npc.npc.portraitSource).toBe("generated");
    // Campaign members only: no credentials → 401, a non-member → 403, the media cookie → 200.
    expect((await s.app.request(npc.artUrl)).status).toBe(401);
    expect((await s.app.request(npc.artUrl, { headers: H(s.player.token) })).status).toBe(200);
    const outsider = await registerUser(s.app, { displayName: "Outsider" });
    expect((await s.app.request(npc.artUrl, { headers: H(outsider.token) })).status).toBe(403);
    const ms = await s.app.request("/api/media-session", { method: "POST", headers: H(s.player.token) });
    const cookie = String(ms.headers.get("set-cookie"));
    expect(cookie).toMatch(/^tf_media=[^;]+; Path=\/api; HttpOnly; SameSite=Lax; Max-Age=\d+/);
    const media = cookie.split(";")[0];
    expect((await s.app.request(npc.artUrl, { headers: { cookie: media } })).status).toBe(200);
    // A media token is not an API credential.
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/codex`, { headers: { authorization: `Bearer ${decodeURIComponent(media.split("=")[1])}` } })).status).toBe(401);
    expect((await s.app.request(npc.artUrl, { headers: { cookie: "tf_media=forged.token" } })).status).toBe(401);

    const b = await executeTool("introduce_npc", { name: "Grizzle", species: "dwarf", role: "guard captain" }, s.ctx);
    expect((b as any).data.portrait).toBe("preset");
    const players = await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${npc.id}/art/regenerate`, { method: "POST", headers: H(s.player.token), body: "{}" });
    expect(players.status).toBe(403);
    const over = await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${npc.id}/art/regenerate`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ sessionId: s.session.id }) });
    expect(over.status).toBe(429);

    const fd = new FormData();
    fd.append("file", new File([PNG], "face.png", { type: "image/png" }));
    const up = await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${npc.id}/art`, { method: "POST", headers: { authorization: `Bearer ${s.dm.token}` }, body: fd });
    expect(up.status).toBe(201);
    npc = await up.json();
    expect(npc.npc.portraitSource).toBe("upload");
    expect(npc.artUrl).toMatch(/upload-/);
  });
});

describe("journal / codex", () => {
  it("quests with objectives; hidden entries and hidden objectives stay DM-only; notes are private", async () => {
    const s = await setup();
    await executeTool("journal_update", { kind: "quest", title: "Find the Caravan Master", summary: "Gorrim vanished on the Lantern Road", giver: "Maeve", objectives: ["Ask around the Rusty Flagon", "Search the old mill"] }, s.ctx);
    await executeTool("journal_update", { kind: "quest", title: "Find the Caravan Master", complete_objectives: ["ask around the rusty flagon"] }, s.ctx);
    await executeTool("journal_update", { kind: "clue", title: "The Iron Ring", summary: "A sigil burned into the mill door", hidden: true }, s.ctx);
    const dm = await s.codexGet(s.dm.token);
    const quest = dm.entries.find((e: any) => e.kind === "quest");
    expect(quest.quest.objectives).toEqual([
      expect.objectContaining({ text: "Ask around the Rusty Flagon", done: true }),
      expect.objectContaining({ text: "Search the old mill", done: false }),
    ]);
    // DM hides an objective; players see the quest without it and without the hidden clue.
    const res = await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${quest.id}`, {
      method: "PATCH",
      headers: H(s.dm.token),
      body: JSON.stringify({ quest: { objectives: [...quest.quest.objectives, { text: "Unmask the traitor", done: false, hidden: true }] } }),
    });
    expect(res.status).toBe(200);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${quest.id}`, { method: "PATCH", headers: H(s.player.token), body: "{}" })).status).toBe(403);
    const p = await s.codexGet(s.player.token);
    expect(p.entries.find((e: any) => e.kind === "clue")).toBeUndefined();
    expect(p.entries.find((e: any) => e.kind === "quest").quest.objectives).toHaveLength(2);
    expect(JSON.stringify(p)).not.toMatch(/traitor|Iron Ring/);

    const note = await (await s.app.request(`/api/campaigns/${s.campaign.id}/journal-notes`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ entryId: quest.id, text: "Maeve seemed nervous" }) })).json();
    expect(note.text).toBe("Maeve seemed nervous");
    expect((await s.codexGet(s.player.token)).notes).toHaveLength(1);
    expect((await s.codexGet(s.other.token)).notes).toHaveLength(0);
    expect((await s.app.request(`/api/journal-notes/${note.id}`, { method: "DELETE", headers: H(s.other.token) })).status).toBe(404);
    expect((await s.app.request(`/api/journal-notes/${note.id}`, { method: "DELETE", headers: H(s.player.token) })).status).toBe(200);
  });

  it("bestiary reveals stats progressively: fought → size/type, defeated → AC/HP/CR", async () => {
    const s = await setup();
    const start = await (
      await s.app.request(`/api/sessions/${s.session.id}/combat`, {
        method: "POST",
        headers: H(s.dm.token),
        body: JSON.stringify({
          combatants: [
            { id: "pc", name: "Mira", initiative: 15, hp: 17, maxHp: 17, isPc: true },
            { id: "g1", name: "Goblin Warrior 1", initiative: 12, hp: 10, maxHp: 10, isPc: false, monsterSlug: "goblin-warrior" },
            { id: "g2", name: "Goblin Warrior 2", initiative: 11, hp: 10, maxHp: 10, isPc: false, monsterSlug: "goblin-warrior" },
          ],
        }),
      })
    ).json();
    let p = await s.codexGet(s.player.token);
    const beasts = p.entries.filter((e: any) => e.kind === "creature");
    expect(beasts).toHaveLength(1);
    expect(beasts[0].title).toBe("Goblin Warrior");
    expect(beasts[0].artUrl).toBe("/api/art/monsters/goblin-warrior.webp");
    expect(beasts[0].creature.knowledge).toBe(2);
    expect(beasts[0].creature.stats).toEqual({ size: "Small", type: "fey" });
    // DM sees the full block all along.
    expect((await s.codexGet(s.dm.token)).entries.find((e: any) => e.kind === "creature").creature.stats.ac).toBe(15);

    await s.app.request(`/api/combat/${start.id}/hp`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ combatantId: "g1", hp: 0 }) });
    p = await s.codexGet(s.player.token);
    const b = p.entries.find((e: any) => e.kind === "creature");
    expect(b.creature).toMatchObject({ knowledge: 3, defeated: 1 });
    expect(b.creature.stats).toMatchObject({ ac: 15, hp: 10, cr: "1/4" });
    // AI adds lore the party learned.
    await executeTool("journal_update", { kind: "creature", title: "Goblin Warrior", learned: "Flees when its boss falls" }, s.ctx);
    expect((await s.codexGet(s.player.token)).entries.find((e: any) => e.kind === "creature").creature.learned).toEqual(["Flees when its boss falls"]);
  });

  it("set_scene puts the place in the journal with its scene art", async () => {
    const s = await setup();
    const scenes = (s.app as any).scenes;
    const r = await executeTool("set_scene", { title: "The Rusty Flagon", description: "A smoky tavern with a roaring hearth" }, { ...s.ctx, scenes });
    expect(r.ok).toBe(true);
    const place = (await s.codexGet(s.player.token)).entries.find((e: any) => e.kind === "place");
    expect(place).toMatchObject({ title: "The Rusty Flagon", artUrl: "/api/art/scenes/tavern.webp" });
    expect(place.place.visits).toBe(1);
  });

  it("returning to a place under a slightly different name reuses its painting", async () => {
    const gen = fakeImageGen();
    const s = await setup({ imageGen: gen });
    const scenes = (s.app as any).scenes;
    scenes.setScene({ campaignId: s.campaign.id, sessionId: s.session.id, title: "The Rusty Flagon", location: "Rusty Flagon Tavern", description: "A smoky tavern" });
    await scenes.flush();
    expect(gen.prompts).toHaveLength(1);
    const again = scenes.setScene({ campaignId: s.campaign.id, sessionId: s.session.id, title: "The Rusty Flagon", description: "The common room, later that night" });
    expect(again.reused).toBe(true);
    await scenes.flush();
    expect(gen.prompts).toHaveLength(1);
  });
});

describe("session recap", () => {
  async function playSession(s: Awaited<ReturnType<typeof setup>>) {
    await executeTool("set_scene", { title: "The Rusty Flagon", description: "A smoky tavern" }, { ...s.ctx, scenes: (s.app as any).scenes });
    await executeTool("introduce_npc", { name: "Maeve", role: "innkeeper", important: true }, s.ctx);
    await executeTool("journal_update", { kind: "quest", title: "Find the Caravan Master", summary: "He vanished" }, s.ctx);
    await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ message: "We ask Maeve about the caravan." }) });
  }

  it("offline template recap from the previous session, persisted and shown when the next session starts", async () => {
    const s = await setup({ ollama: { chatCompletion: async () => ({ choices: [{ message: { role: "assistant", content: "Maeve wipes the bar and frowns at the door. The latch has not moved, and she waits to see who comes in." } }] }) } });
    await playSession(s);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/sessions/next`, { method: "POST", headers: H(s.player.token), body: "{}" })).status).toBe(403);
    const next = await (await s.app.request(`/api/campaigns/${s.campaign.id}/sessions/next`, { method: "POST", headers: H(s.dm.token), body: "{}" })).json();
    expect(next.id).not.toBe(s.session.id);
    expect(s.messages.some((m) => m.type === "session" && m.sessionId === next.id)).toBe(true);
    await s.codex.flush();
    // A fresh recap is a DM-only draft: players see nothing until the DM plays it.
    expect((await (await s.app.request(`/api/sessions/${next.id}/recap`, { headers: H(s.player.token) })).json()).recap).toBeNull();
    expect(s.messages.some((m) => m.type === "recap" && (m as any).draft && !m.recap)).toBe(true);
    expect((await (await s.app.request(`/api/sessions/${next.id}/recap`, { headers: H(s.dm.token) })).json()).recap.status).toBe("draft");
    expect((await s.app.request(`/api/sessions/${next.id}/recap/play`, { method: "POST", headers: H(s.player.token) })).status).toBe(403);
    expect((await s.app.request(`/api/sessions/${next.id}/recap/play`, { method: "POST", headers: H(s.dm.token) })).status).toBe(200);
    expect(s.messages.some((m) => m.type === "recap" && (m as any).play && m.recap?.sessionId === next.id)).toBe(true);
    const { recap } = await (await s.app.request(`/api/sessions/${next.id}/recap`, { headers: H(s.player.token) })).json();
    // The stub's narration is not JSON → offline recap built from the canon ledger (Phase 2.1).
    expect(recap.source).toBe("ledger");
    expect(recap.fromSessionIds).toEqual([s.session.id]);
    expect(recap.title).toBe("Previously in Lantern Road…");
    expect(recap.beats.length).toBeGreaterThanOrEqual(4);
    expect(recap.beats.length).toBeLessThanOrEqual(8);
    expect(recap.text).toMatch(/Rusty Flagon/);
    expect(recap.text).toMatch(/Maeve/);
    expect(recap.beats.every((b: any) => typeof b.artUrl === "string" && b.artUrl.startsWith("/api/"))).toBe(true);
    // The same session reopened elsewhere keeps the same recap.
    const cur = await (await s.app.request(`/api/campaigns/${s.campaign.id}/sessions/current`, { method: "POST", headers: H(s.player.token) })).json();
    expect(cur.id).toBe(next.id);
  });

  it("LLM recap when the model returns beats JSON; DM can regenerate on demand", async () => {
    let recapCalls = 0;
    const ollama: OllamaClient = {
      chatCompletion: async (o) => {
        if (String(o.messages[0].content).includes("Previously on")) {
          recapCalls++;
          return {
            choices: [
              {
                message: {
                  role: "assistant",
                  content:
                    '```json\n{"title":"Previously on the Lantern Road…","beats":[{"title":"A storm","text":"You fled the rain into the Rusty Flagon.","art":"a1"},{"title":"Maeve","text":"Maeve the innkeeper eyed you warily.","art":"a2"},{"title":"The job","text":"You swore to find the missing caravan master."},{"title":"Cliffhanger","text":"A cloaked stranger slipped out into the night."}]}\n```',
                },
              },
            ],
          };
        }
        return { choices: [{ message: { role: "assistant", content: "Rain hammers the shutters. A cold draft slides along the floor, and the room waits on your next move." } }] };
      },
    };
    const s = await setup({ ollama });
    await playSession(s);
    expect((await s.app.request(`/api/sessions/${s.session.id}/recap`, { method: "POST", headers: H(s.player.token), body: "{}" })).status).toBe(403);
    const { recap } = await (await s.app.request(`/api/sessions/${s.session.id}/recap`, { method: "POST", headers: H(s.dm.token), body: "{}" })).json();
    expect(recap.source).toBe("llm");
    expect(recap.title).toBe("Previously on the Lantern Road…");
    expect(recap.beats).toHaveLength(4);
    expect(recap.beats[0].artUrl).toBe("/api/art/scenes/tavern.webp");
    expect(recap.beats[1].artUrl).toMatch(/^\/api\/art\/(npcs|portraits)\//);
    expect(recap.text).toMatch(/^Previously on the Lantern Road… You fled the rain/);
    await s.app.request(`/api/sessions/${s.session.id}/recap`, { method: "POST", headers: H(s.dm.token), body: "{}" });
    expect(recapCalls).toBe(2);
  });
});

describe("NPC polish", () => {
  it("name card shows at once with the preset face; the painting lands later and is announced", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const gen: ImageGenClient = { model: "slow", generate: async () => (await gate, PNG) };
    const s = await setup({ imageGen: gen });
    await executeTool("introduce_npc", { name: "Captain Elandor Vale", species: "half-elf", role: "watch captain", important: true }, s.ctx);
    const intro = s.messages.find((m) => m.type === "moment" && m.moment.kind === "npc-intro") as any;
    expect(intro).toBeTruthy();
    expect(intro.moment.artUrl).toMatch(/^\/api\/art\/(npcs|portraits)\//);
    const entry = (await s.codexGet(s.dm.token)).entries.find((e: any) => e.title === "Captain Elandor Vale");
    expect(intro.moment.entryId).toBe(entry.id);
    expect(entry.npc.portraitPending).toBe(true);
    const before = s.messages.length;
    release();
    await s.codex.flush();
    const after = (await s.codexGet(s.dm.token)).entries.find((e: any) => e.id === entry.id);
    expect(after.artUrl).toMatch(/^\/api\/npc-art\//);
    expect(s.messages.slice(before).some((m) => m.type === "codex" && m.entryId === entry.id)).toBe(true);
    // Only one card, and it is in the session history (not replayed).
    expect(s.messages.filter((m) => m.type === "moment" && m.moment.kind === "npc-intro")).toHaveLength(1);
    const { listEvents } = await import("../src/services/event-log");
    const moments = listEvents(s.db, s.session.id).filter((e: any) => e.kind === "moment");
    expect(moments.map((e: any) => e.payload.kind)).toEqual(["npc-intro"]);
  });

  it("tagged dialogue speakers get a lightweight NPC record; introduce_npc later promotes it", async () => {
    const s = await setup({
      ollama: {
        chatCompletion: async () => ({
          choices: [{ message: { role: "assistant", content: 'The stablehand squints. <npc name="Old Tam" traits="wiry old human stablehand">"Horses don\'t lie, friend."</npc> <npc name="Narrator">"x"</npc>' } }],
        }),
      },
    });
    await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ message: "We ask the stablehand." }) });
    let tam = (await s.codexGet(s.player.token)).entries.find((e: any) => e.kind === "npc" && e.title === "Old Tam");
    expect(tam).toBeTruthy();
    expect(tam.npc.auto).toBe(true);
    expect(tam.summary).toBe("Wiry old human stablehand.");
    expect(tam.artUrl).toMatch(/^\/api\/art\//);
    expect((await s.codexGet(s.dm.token)).entries.filter((e: any) => e.kind === "npc")).toHaveLength(1);
    expect(s.messages.some((m) => m.type === "moment" && m.moment.kind === "npc-intro")).toBe(false);
    // The same turn again doesn't duplicate.
    await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ message: "Again." }) });
    expect((await s.codexGet(s.dm.token)).entries.filter((e: any) => e.kind === "npc")).toHaveLength(1);
    await executeTool("introduce_npc", { name: "Old Tam", role: "stablehand", important: true }, s.ctx);
    tam = (await s.codexGet(s.dm.token)).entries.find((e: any) => e.title === "Old Tam");
    expect(tam.npc.auto).toBeUndefined();
    expect(s.messages.some((m) => m.type === "moment" && m.moment.kind === "npc-intro" && m.moment.title === "Old Tam")).toBe(true);
  });

  it("aliases: a placeholder NPC is renamed when the real name comes out; duplicates merge (AI + DM)", async () => {
    const s = await setup();
    await executeTool("introduce_npc", { name: "Scarred Man", role: "thug", secret: "Works for Voss" }, s.ctx);
    const r = await executeTool("update_npc", { name: "scarred man", new_name: "Garrick Vane", disposition: "hostile" }, s.ctx);
    expect((r as any).data.npc).toBe("Garrick Vane");
    let dm = (await s.codexGet(s.dm.token)).entries.filter((e: any) => e.kind === "npc");
    expect(dm).toHaveLength(1);
    expect(dm[0]).toMatchObject({ title: "Garrick Vane", key: "garrick-vane" });
    expect(dm[0].npc.aliases).toEqual(["Scarred Man"]);
    expect(dm[0].npc.disposition).toBe(-2);
    // The old name still finds him (no duplicate), and the DM digest lists the alias.
    await executeTool("introduce_npc", { name: "Scarred Man" }, s.ctx);
    expect((await s.codexGet(s.dm.token)).entries.filter((e: any) => e.kind === "npc")).toHaveLength(1);
    expect(s.codex.dmSummary(s.campaign.id)).toMatch(/Garrick Vane \(aka Scarred Man\)/);
    const { listEvents } = await import("../src/services/event-log");
    expect(listEvents(s.db, s.session.id).some((e: any) => e.kind === "codex_event" && /Scarred Man is revealed as Garrick Vane/.test(e.payload.text))).toBe(true);

    // Two records for one person → merge_npc keeps the real one; private notes follow.
    await executeTool("introduce_npc", { name: "Hooded Figure", notes: "Watched from the alley" }, s.ctx);
    await executeTool("introduce_npc", { name: "Lady Sera", role: "noble" }, s.ctx);
    const hooded = (await s.codexGet(s.dm.token)).entries.find((e: any) => e.title === "Hooded Figure");
    await s.app.request(`/api/campaigns/${s.campaign.id}/journal-notes`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ entryId: hooded.id, text: "She dropped a silver pin" }) });
    const m = await executeTool("merge_npc", { name: "Hooded Figure", into: "Lady Sera" }, s.ctx);
    expect((m as any).data).toMatchObject({ npc: "Lady Sera", merged: true, aliases: ["Hooded Figure"] });
    const p = await s.codexGet(s.player.token);
    const sera = p.entries.find((e: any) => e.title === "Lady Sera");
    expect(p.entries.some((e: any) => e.title === "Hooded Figure")).toBe(false);
    expect(sera.notes).toMatch(/Watched from the alley/);
    expect(p.notes.find((n: any) => /silver pin/.test(n.text)).entryId).toBe(sera.id);

    // DM merge UI route + rename collision.
    await executeTool("introduce_npc", { name: "Brother Aldo" }, s.ctx);
    await executeTool("introduce_npc", { name: "Aldous" }, s.ctx);
    const all = (await s.codexGet(s.dm.token)).entries;
    const aldo = all.find((e: any) => e.title === "Brother Aldo");
    const aldous = all.find((e: any) => e.title === "Aldous");
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${aldo.id}`, { method: "PATCH", headers: H(s.dm.token), body: JSON.stringify({ title: "Aldous" }) })).status).toBe(409);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${aldo.id}/merge`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ intoId: aldous.id }) })).status).toBe(403);
    const merged = await (await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${aldo.id}/merge`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ intoId: aldous.id }) })).json();
    expect(merged.npc.aliases).toEqual(["Brother Aldo"]);
    // DM rename via edit keeps the old name as an alias.
    const renamed = await (await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${aldous.id}`, { method: "PATCH", headers: H(s.dm.token), body: JSON.stringify({ title: "Brother Aldous" }) })).json();
    expect(renamed.npc.aliases).toEqual(expect.arrayContaining(["Brother Aldo", "Aldous"]));
  });

  it("recap uses only public events and confirmed combat outcomes, skips entries hidden later, and the DM can edit a beat", async () => {
    let prompt = "";
    const ollama: OllamaClient = {
      chatCompletion: async (o) => {
        if (String(o.messages[0].content).includes("Previously on")) {
          prompt = String(o.messages[1].content);
          return { choices: [{ message: { role: "assistant", content: '{"title":"Previously on the Lantern Road…","beats":[{"title":"Storm","text":"Rain.","art":"a1"},{"title":"Wolf","text":"The wolf was slain."},{"title":"Spy","text":"x"},{"title":"End","text":"Onward."}]}' } }] };
        }
        return { choices: [{ message: { role: "assistant", content: "The wolf bolts into the night, vanishing. Only broken brush and a fading growl mark the path it took." } }] };
      },
    };
    const s = await setup({ ollama });
    await executeTool("set_scene", { title: "Stables", description: "Rain on mud" }, { ...s.ctx, scenes: (s.app as any).scenes });
    await executeTool("introduce_npc", { name: "Secret Spy", role: "informant" }, s.ctx);
    await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ message: "I swing at the wolf." }) });
    const { appendEvent } = await import("../src/services/event-log");
    appendEvent(s.db, s.session.id, "player_message", { text: "PRIVATE WHISPER", private: true });
    appendEvent(s.db, s.session.id, "dm_note", { text: "DM ONLY NOTE" });
    const start = await (
      await s.app.request(`/api/sessions/${s.session.id}/combat`, {
        method: "POST",
        headers: H(s.dm.token),
        body: JSON.stringify({ combatants: [
          { id: "pc", name: "Mira", initiative: 15, hp: 17, maxHp: 17, isPc: true },
          { id: "w", name: "Wolf", initiative: 12, hp: 11, maxHp: 11, isPc: false, monsterSlug: "wolf" },
        ] }),
      })
    ).json();
    await s.app.request(`/api/combat/${start.id}/hp`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ combatantId: "w", hp: 0 }) });
    const spy = (await s.codexGet(s.dm.token)).entries.find((e: any) => e.title === "Secret Spy");
    await s.app.request(`/api/campaigns/${s.campaign.id}/codex/${spy.id}`, { method: "PATCH", headers: H(s.dm.token), body: JSON.stringify({ hidden: true }) });

    const { recap } = await (await s.app.request(`/api/sessions/${s.session.id}/recap`, { method: "POST", headers: H(s.dm.token), body: "{}" })).json();
    expect(prompt).toMatch(/\[Outcome: Wolf was slain\.\]/);
    expect(prompt).not.toMatch(/PRIVATE WHISPER|DM ONLY NOTE/);
    expect(prompt).not.toMatch(/Secret Spy/);
    expect(recap.beats.every((b: any) => b.entryId !== spy.id)).toBe(true);
    expect(recap.status).toBe("draft");

    // DM fixes a beat before playing; the read-aloud text follows.
    const beats = recap.beats.map((b: any, i: number) => (i === 1 ? { ...b, text: "Torvan's axe felled the wolf in the mud." } : b));
    beats.splice(2, 1);
    const edited = await (await s.app.request(`/api/sessions/${s.session.id}/recap`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ beats, title: "Previously, in the rain…" }) })).json();
    expect(edited.recap.beats).toHaveLength(3);
    expect(edited.recap.text).toMatch(/^Previously, in the rain… .*Torvan's axe felled the wolf/);
    expect((await s.app.request(`/api/sessions/${s.session.id}/recap`, { method: "PUT", headers: H(s.player.token), body: "{}" })).status).toBe(403);
  });
});

describe("introduce_npc guard", () => {
  it("refuses to record a player character as an NPC", async () => {
    const s = await setup();
    await s.app.request(`/api/campaigns/${s.campaign.id}/characters`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ name: "Mira Vale", speciesSlug: "elf", classSlug: "wizard", level: 1, maxHp: 8, currentHp: 8, ac: 12, abilities: { int: 16 } }) });
    expect((await s.codexGet(s.dm.token)).entries).toHaveLength(0);
    const r1 = await executeTool("introduce_npc", { name: "Mira Vale", role: "adventurer" }, s.ctx);
    const r2 = await executeTool("introduce_npc", { name: "Mira" }, s.ctx);
    const r3 = await executeTool("introduce_npc", { name: "Miranda the Baker" }, s.ctx);
    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    expect(r3.ok).toBe(true);
    expect((await s.codexGet(s.dm.token)).entries.map((e: any) => e.title)).toEqual(["Miranda the Baker"]);
  });
});

describe("NPC voices follow the NPC through renames", () => {
  it("a DM voice pick survives update_npc new_name and merges, keyed by the stable npc id", async () => {
    const { voiceSegments } = await import("../src/ai/loop");
    const s = await setup();
    await executeTool("introduce_npc", { name: "Scarred Man", role: "stranger", important: true }, s.ctx);
    // DM picks a voice while he is still "Scarred Man".
    const put = await s.app.request(`/api/campaigns/${s.campaign.id}/npc-voices/scarred-man`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ voiceId: "male-gruff", name: "Scarred Man" }) });
    expect(put.status).toBe(200);
    await executeTool("update_npc", { name: "Scarred Man", new_name: "Elandor Vale" }, s.ctx);

    // He now speaks under his real name: same voice, one book entry, current name shown.
    const v = voiceSegments(`<npc name="Elandor Vale">You found me.</npc>`, s.campaign.id, s.db);
    const seg = v.segments.find((x) => x.kind === "npc") as any;
    expect(seg.npcId).toBe("scarred-man");
    expect(seg.voiceId).toBe("male-gruff");
    const book = (await (await s.app.request(`/api/campaigns/${s.campaign.id}/audio`, { headers: H(s.dm.token) })).json()).npcVoices;
    expect(Object.keys(book)).toEqual(["scarred-man"]);
    expect(book["scarred-man"]).toMatchObject({ name: "Elandor Vale", voiceId: "male-gruff", source: "dm" });

    // Picking via the new name's slug still lands on the stable entry.
    const put2 = await (await s.app.request(`/api/campaigns/${s.campaign.id}/npc-voices/elandor-vale`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ voiceId: "male-noble" }) })).json();
    expect(Object.keys(put2.npcVoices)).toEqual(["scarred-man"]);
    expect(put2.voice).toMatchObject({ npcId: "scarred-man", voiceId: "male-noble", name: "Elandor Vale" });
  });
});
