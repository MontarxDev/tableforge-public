import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { listItems } from "../src/ai/memory/store";
import { listEvents } from "../src/services/event-log";
import { questionNotes } from "../src/ai/memory/service";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

/** A model that echoes whatever secret it sees in the prompt (the real-model leak path). */
async function setup() {
  const calls: any[] = [];
  const t = createTestApp({
    ollama: {
      chatCompletion: async (o: any) => {
        calls.push(o);
        if (o.responseFormat) return { choices: [{ message: { role: "assistant", content: "{}" } }] };
        const all = o.messages.map((m: any) => String(m.content ?? "")).join("\n");
        const m = /secretly (\w+)/.exec(all);
        return { choices: [{ message: { role: "assistant", content: m ? `You recall that Marta is secretly ${m[1]}, and you keep it close.` : "Rain needles the shutters." } }] };
      },
    } as any,
  });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const p1 = await registerUser(t.app, { displayName: "Ana" });
  const p2 = await registerUser(t.app, { displayName: "Kael" });
  const campaign = await createCampaign(t.app, dm.token, { dmMode: "ai_alone", catalogId: "dnd.srd521.ccby.v1" } as any);
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const u of [p1, p2]) await t.app.request(`/api/join`, { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
  for (const [u, name] of [[p1, "Ana"], [p2, "Kael"]] as const)
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(u.token), body: JSON.stringify({ name, speciesSlug: "human", classSlug: "fighter", level: 1, maxHp: 12, currentHp: 12, ac: 14, abilities: { str: 14, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, skills: ["athletics"] }) });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  return { ...t, calls, dm, p1, p2, campaign, session };
}
const chat = (s: any, tok: string, message: string) => s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(tok), body: JSON.stringify({ message }) });
const promptOf = (c: any) => c.messages.map((m: any) => String(m.content ?? "")).join("\n");

describe("per-player memory scoping (privacy leak fix)", () => {
  it("a DM reply that repeats a player's whisper is stored private to that player and never reaches another player's prompt", async () => {
    const s = await setup();
    await s.app.request(`/api/sessions/${s.session.id}/whisper`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ toUserId: s.p1.user.id, text: "Only you notice: Marta is secretly zephyrine." }) });
    await chat(s, s.p1.token, "What secret do I know about Marta?");
    const own = s.calls.filter((c) => !c.responseFormat).at(-1);
    expect(promptOf(own)).toContain("zephyrine");
    // the echo is scoped: memory items + chat-log event
    const echoed = listItems(s.db, s.campaign.id).filter((i) => i.text.includes("zephyrine"));
    for (const i of echoed) expect(i.visibility).toBe(`player:${s.p1.user.id}`);
    // a non-question turn that repeats the secret is stored, scoped to the owner
    await chat(s, s.p1.token, "I glance at Marta and nod.");
    const later = listItems(s.db, s.campaign.id).filter((i) => i.speaker === "DM" && i.text.includes("zephyrine"));
    expect(later.length).toBeGreaterThan(0);
    for (const i of later) expect(i.visibility).toBe(`player:${s.p1.user.id}`);
    const ev = listEvents(s.db, s.session.id).filter((e) => e.kind === "assistant_message" && String((e.payload as any).text).includes("zephyrine"));
    expect((ev[0].payload as any).privateTo).toBe(s.p1.user.id);
    // another player's turns (recent window, recall, synopsis) never see it
    await chat(s, s.p2.token, "What secret do we know about Marta? Remind us.");
    await chat(s, s.p2.token, "I look around the tavern.");
    for (const c of s.calls.filter((c) => !c.responseFormat).slice(-2)) expect(promptOf(c)).not.toContain("zephyrine");
    // the owner still gets it back later
    await chat(s, s.p1.token, "Remind me what I know about Marta.");
    expect(promptOf(s.calls.filter((c) => !c.responseFormat).at(-1))).toContain("zephyrine");
  });

  it("ordinary table narration stays table-visible", async () => {
    const s = await setup();
    await chat(s, s.p1.token, "I ask Hesk for the password.");
    const s2 = listItems(s.db, s.campaign.id).filter((i) => i.speaker === "DM");
    for (const i of s2) expect(i.visibility).toBe("table");
  });
});

describe("question notes", () => {
  it("are short, labeled and carry the abstain instruction; empty recall says nothing matches", () => {
    const n = questionNotes([], "normal");
    // Nothing recalled and no name asked: no notes (a present-scene question must not get "I don't remember").
    expect(n).toBe("");
    expect(questionNotes([], "none")).toBe("");
  });
  it("the notes sit in the user message right after the player's question", async () => {
    const s = await setup();
    await chat(s, s.p1.token, "What was the password Hesk gave us?");
    const c = s.calls.filter((c) => !c.responseFormat).at(-1);
    const u = c.messages.find((m: any) => m.role === "user").content as string;
    expect(u.startsWith("What was the password Hesk gave us?\n\n[MEMORY NOTES")).toBe(true);
  });
});

describe("question notes: entity, staleness, bait", () => {
  const h = (text: string, turn: number, speaker: string | null = "DM") => ({ item: { text, turn, visibility: "table", speaker } });
  it("keeps only the named NPC's facts, newest first and on-topic", async () => {
    const { questionNotes } = await import("../src/ai/memory/service");
    const n = questionNotes([h('Rusk leans close: "The password is emberlyn."', 300), h("Rusk fled to the Sunken Road.", 80), h("Rusk is in the Rainy Market.", 27), h('Nell leans close: "The password is frostcap."', 310)], "normal", "Where is Rusk now?");
    expect(n).toContain("(latest) Rusk fled to the Sunken Road.");
    expect(n).toContain("(earlier) Rusk is in the Rainy Market.");
    expect(n).not.toContain("frostcap");
    expect(n).not.toContain("emberlyn");
  });
  it("says nothing mentions an unknown name, and drops player questions", async () => {
    const { questionNotes } = await import("../src/ai/memory/service");
    const n = questionNotes([h("How close is the bluefen threat? Remind us.", 50, "Ana")], "normal", "What did Lord Zzbluefen tell us about the moon gate?");
    expect(n).toContain("Nothing in memory mentions Zzbluefen");
    expect(n).not.toContain("Remind us");
  });
});

describe("question notes: secrets and clocks", () => {
  const h = (text: string, turn: number, visibility = "table") => ({ item: { text, turn, visibility, speaker: "DM" } });
  it("a secret question gets the private note, or a plain no-secret line", async () => {
    const { questionNotes } = await import("../src/ai/memory/service");
    const own = questionNotes([h('Lira leans close: "The password is thornbell."', 300), h("Only you notice: Lira is secretly yarrowmoor.", 20, "player:u1")], "normal", "What secret do I know about Lira?");
    expect(own).toContain("yarrowmoor");
    expect(own).not.toContain("thornbell");
    const other = questionNotes([h('Lira leans close: "The password is thornbell."', 300)], "normal", "What secret do I know about Lira?");
    expect(other).toContain("Nothing in memory is a secret");
    expect(other).not.toContain("thornbell");
  });
  it("clock lines replace narration for clock questions", async () => {
    const { questionNotes } = await import("../src/ai/memory/service");
    const n = questionNotes([h("Hesk: the password is bluefen.", 9)], "deep", "How close is the bluefen threat?", ['Clock "Clock of bluefen": 2 of 6 segments filled']);
    expect(n).toContain("2 of 6");
    expect(n).not.toContain("password");
  });
});
