import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { appendEvent } from "../src/services/event-log";
import { listItems, addItem, bumpTurn, revertMemoryTurn } from "../src/ai/memory/store";
import { extractFacts, recordFacts } from "../src/ai/memory/facts";
import { listAiLog } from "../src/services/ai-log";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function setup(dmMode: string, reply: (opts: any) => any) {
  const calls: any[] = [];
  const t = createTestApp({ ollama: { chatCompletion: async (o: any) => (calls.push(o), reply(o)) } as any });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const p1 = await registerUser(t.app, { displayName: "Ana" });
  const p2 = await registerUser(t.app, { displayName: "Kael" });
  const campaign = await createCampaign(t.app, dm.token, { dmMode, catalogId: "dnd.srd521.ccby.v1" } as any);
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const u of [p1, p2]) await t.app.request(`/api/join`, { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
  for (const [u, name] of [[p1, "Ana"], [p2, "Kael"]] as const)
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(u.token), body: JSON.stringify({ name, speciesSlug: "human", classSlug: "fighter", level: 1, maxHp: 12, currentHp: 12, ac: 14, abilities: { str: 14, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, skills: ["athletics"] }) });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  return { ...t, calls, dm, p1, p2, campaign, session };
}

describe("co-pilot drafts use the memory block", () => {
  it("the proposal request carries the memory block (other players' lines, not their whispers); approved narration becomes memory", async () => {
    const s = await setup("human_copilot", () => ({ choices: [{ message: { role: "assistant", content: JSON.stringify({ narration: "Ossric leans in: the toll is 12 gp.", check: null, damage: [] }) } }] }));
    appendEvent(s.db, s.session.id, "player_message", { text: "I promise Ana half the bounty.", userId: s.p2.user.id });
    await s.app.request(`/api/sessions/${s.session.id}/whisper`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ toUserId: s.p2.user.id, text: "Kael alone sees the ferryman's cult tattoo." }) });
    const r = await s.app.request(`/api/sessions/${s.session.id}/chat?wait=1`, { method: "POST", headers: H(s.p1.token), body: JSON.stringify({ message: "I ask the ferryman his toll." }) });
    expect(r.status).toBe(202);
    const req = s.calls.find((c) => c.responseFormat?.json_schema?.name === "copilot_proposal")!;
    const sys = req.messages.filter((m: any) => m.role === "system").map((m: any) => m.content).join("\n");
    expect(sys).toContain("## SCENE CARD");
    expect(sys).toContain("half the bounty");
    expect(sys).not.toContain("tattoo");
    const list = await (await s.app.request(`/api/sessions/${s.session.id}/copilot/proposals`, { headers: H(s.dm.token) })).json();
    const pid = (list.proposals ?? list)[0].id;
    const ok = await s.app.request(`/api/sessions/${s.session.id}/copilot/proposals/${pid}/approve`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({}) });
    expect(ok.status).toBe(200);
    await new Promise((res) => setTimeout(res, 50));
    expect(listItems(s.db, s.campaign.id).some((i) => i.text.includes("toll is 12 gp"))).toBe(true);
  });
});

describe("AI-turn undo rolls back memory (soft-delete by turn)", () => {
  it("revertMemoryTurn hides that turn's items and restores what they replaced", async () => {
    const s = await setup("ai_alone", () => ({ choices: [{ message: { role: "assistant", content: "The moment holds. The table waits on your next move." } }] }));
    const cid = s.campaign.id;
    bumpTurn(s.db, cid);
    await recordFacts(s.db, cid, null, extractFacts("Gorm is in the Old Mill.", ["Gorm"]));
    const { turn } = bumpTurn(s.db, cid);
    await recordFacts(s.db, cid, null, extractFacts("Gorm fled to the Harbor Docks.", ["Gorm"]), { turn });
    addItem(s.db, { campaignId: cid, kind: "turn", text: "Gorm fled to the Harbor Docks.", turn });
    expect(listItems(s.db, cid, { kinds: ["fact"] })[0].text).toContain("Harbor Docks");
    const out = revertMemoryTurn(s.db, cid, turn);
    expect(out).toEqual({ deleted: 2, restored: 1 });
    const live = listItems(s.db, cid, { kinds: ["fact"] });
    expect(live).toHaveLength(1);
    expect(live[0].text).toContain("Old Mill");
    expect(listItems(s.db, cid).some((i) => i.text.includes("Harbor Docks"))).toBe(false);
  });

  it("the DM's undo of an AI turn also removes the memories that turn wrote", async () => {
    let n = 0;
    const s = await setup("ai_alone", (o: any) => {
      if (o.responseFormat) return { choices: [{ message: { role: "assistant", content: "{}" } }] };
      const last = o.messages[o.messages.length - 1];
      if (o.tools && last.role !== "tool" && n++ % 2 === 0) return { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `c${n}`, type: "function", function: { name: "quest_clock", arguments: JSON.stringify({ name: "Cult ritual", segments: 4, tick: 1 }) } }] } }] };
      return { choices: [{ message: { role: "assistant", content: "Gorm is dead, slain at the gate. The ritual clock ticks." } }] };
    });
    await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.p1.token), body: JSON.stringify({ message: "We storm the gate and cut Gorm down" }) });
    expect(listItems(s.db, s.campaign.id).some((i) => i.text.includes("Gorm is dead"))).toBe(true);
    const entry = listAiLog(s.db, s.campaign.id)[0];
    expect(entry).toBeTruthy();
    const u = await s.app.request(`/api/campaigns/${s.campaign.id}/ai-log/${entry.id}/undo`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({}) });
    expect(u.status).toBe(200);
    expect(listItems(s.db, s.campaign.id).some((i) => i.text.includes("Gorm is dead"))).toBe(false);
  });
});
