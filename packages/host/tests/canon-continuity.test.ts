import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import type { OllamaClient } from "../src/ai/ollama";
import { attachAdventure, getAdventureState } from "../src/services/adventures";
import { appendEvent, listEvents } from "../src/services/event-log";
import { recordCombat } from "../src/routes/table";
import { canonPromptBlock, listCanon } from "../src/services/canon";
import { codexFor } from "../src/services/codex";
import { pendingRulings } from "../src/services/referee";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";
const ADV = "candlethieves-of-brindle-ford";
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

type Step = { content?: string; tool?: { name: string; args: any } };
const REF_CHECK = JSON.stringify({
  verdict: "check",
  summary: "leap and catch the swinging chandelier",
  reason: "It's slick with wax and swinging.",
  check: { type: "skill", ability: "dex", skill: "Acrobatics", dc: 15, difficulty: "Medium" },
  time: { cost: "action" },
  onSuccess: "You catch the chandelier and swing across.",
  onFailure: "You miss and land on a table.",
  onFailBy5: "You crash to the floor.",
  effects: { always: [], success: [], failure: [], failBy5: [] },
});

/** Mock LLM: scripted DM steps (content or one tool call), canned referee + recap replies; every system prompt recorded. */
function mockLlm() {
  const steps: Step[] = [];
  const systems: string[] = [];
  const users: string[] = [];
  let recapReply = "";
  const ollama: OllamaClient = {
    chatCompletion: async (opts: any) => {
      const system = opts.messages.filter((m: any) => m.role === "system").map((m: any) => String(m.content ?? "")).join("\n\n");
      if (opts.responseFormat) return { choices: [{ message: { role: "assistant", content: "{}" } }] };
      if (system.startsWith("You are the REFEREE")) return { choices: [{ message: { role: "assistant", content: REF_CHECK } }] };
      if (system.includes("Previously on")) {
        systems.push(`RECAP:${String(opts.messages[1]?.content ?? "")}`);
        return { choices: [{ message: { role: "assistant", content: recapReply } }] };
      }
      systems.push(system);
      users.push(String(opts.messages.find((m: any) => m.role === "user")?.content ?? ""));
      const last = opts.messages[opts.messages.length - 1];
      // After a tool result, narrate.
      if (last?.role === "tool") return { choices: [{ message: { role: "assistant", content: steps.shift()?.content ?? "The moment passes." } }] };
      const s = steps.shift();
      if (s?.tool) return { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `c${Math.random()}`, type: "function", function: { name: s.tool.name, arguments: JSON.stringify(s.tool.args) } }] } }] } as any;
      return { choices: [{ message: { role: "assistant", content: s?.content ?? "The tavern holds its breath." } }] };
    },
  } as any;
  return { ollama, steps, systems, users, setRecap: (r: string) => (recapReply = r) };
}

async function setup() {
  const llm = mockLlm();
  const t = createTestApp({ ollama: llm.ollama });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const p1 = await registerUser(t.app, { displayName: "Pat" });
  const p2 = await registerUser(t.app, { displayName: "Quinn" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521, name: "Brindle Ford" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const u of [p1, p2]) await t.app.request(`/api/join`, { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
  const mk = async (u: any, name: string, cls: string) =>
    (await (await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(u.token), body: JSON.stringify({ name, speciesSlug: "human", classSlug: cls, level: 1, maxHp: 12, currentHp: 12, ac: 14, abilities: { str: 14, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, skills: ["athletics", "acrobatics"] }) })).json());
  const tomas = await mk(p1, "Tomas", "fighter");
  const rhea = await mk(p2, "Rhea", "rogue");
  if (!getAdventureState(t.db, campaign.id)) attachAdventure(t.db, campaign.id, ADV);
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const begin = await t.app.request(`/api/campaigns/${campaign.id}/adventure/scene`, { method: "POST", headers: H(dm.token), body: JSON.stringify({ sceneId: "tavern" }) });
  expect(begin.status).toBe(200);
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
  const say = (token: string, message: string, extra: any = {}) => req("POST", `/sessions/${session.id}/chat`, token, { message, ...extra });
  return { ...t, llm, dm, p1, p2, campaign, session, tomas, rhea, req, say };
}

const MARTA_OFFER = `Marta wrings her apron. <npc name="Marta Hobb">Bring Old Wendel home safe and I'll pay you 25 gold, and free rooms besides.</npc> A mug of ale costs 4 cp here.`;

function goblinFight(s: Awaited<ReturnType<typeof setup>>, end: "standing" | "slain") {
  const foes = [1, 2, 3, 4].map((i) => ({ id: `g${i}`, name: `Goblin Warrior ${i}`, initiative: 10 + i, hp: 10, maxHp: 10, conditions: [], isPc: false, monsterSlug: "goblin-warrior" }));
  const pcs = [{ id: s.tomas.id, name: "Tomas", initiative: 12, hp: 12, maxHp: 12, conditions: [], isPc: true }];
  const base = { id: `fight-${Math.random().toString(16).slice(2)}`, sessionId: s.session.id, round: 1, turnIndex: 0 };
  recordCombat(s.db, s.campaign.id, { ...base, status: "active", combatants: [...pcs, ...foes] });
  if (end === "standing") {
    recordCombat(s.db, s.campaign.id, { ...base, status: "active", combatants: [...pcs, ...foes.map((f) => (f.id === "g4" ? { ...f, hp: 3 } : f))] });
    recordCombat(s.db, s.campaign.id, { ...base, status: "ended", combatants: [...pcs, ...foes.map((f) => (f.id === "g4" ? { ...f, hp: 3 } : f))] });
  } else {
    recordCombat(s.db, s.campaign.id, { ...base, status: "active", combatants: [...pcs, ...foes.map((f) => ({ ...f, hp: 0 }))] });
    recordCombat(s.db, s.campaign.id, { ...base, status: "ended", combatants: [...pcs, ...foes.map((f) => ({ ...f, hp: 0 }))] });
  }
}

describe("canon ledger (Phase 2.1, B11)", () => {
  it("records a promised reward from the table's narration, the handout, the fight's real end state and a reveal", async () => {
    const s = await setup();
    // The adventure's notice handout was given when the tavern scene began.
    s.llm.steps.push({ content: MARTA_OFFER });
    expect((await s.say(s.p1.token, "I ask Marta what happened to Wendel.")).status).toBe(200);
    goblinFight(s, "standing");
    s.llm.steps.push({ tool: { name: "adventure_reveal", args: { secret_ids: ["npc:dunstan"], reason: "the reeve admitted the goblin tracks" } } }, { content: "The reeve sighs and admits it. He looks to you for what comes next." });
    await s.say(s.p2.token, "I press the reeve about what he's hiding.");
    const led = listCanon(s.db, s.campaign.id);
    const reward = led.filter((e) => e.kind === "reward");
    expect(reward).toHaveLength(1); // the notice's "25 gold crowns" and Marta's "25 gold" are one promise
    expect(reward[0].text).toMatch(/25 gp/);
    expect(reward[0].status).toBe("promised");
    expect(reward[0].text).not.toMatch(/4 cp/);
    const fight = led.find((e) => e.kind === "combat")!;
    expect(fight.status).toBe("ended");
    expect(fight.text).toMatch(/Goblin Warrior 1, Goblin Warrior 2, Goblin Warrior 3 untouched/);
    expect(fight.text).toMatch(/Goblin Warrior 4 wounded \(3\/10 HP\)/);
    expect(fight.text).toMatch(/no foe fled/);
    expect(led.some((e) => e.kind === "secret" && /reeve admitted/.test(e.text))).toBe(true);
    expect(led.some((e) => e.kind === "place" && e.status === "current" && /Bent Nail/.test(e.text))).toBe(true);
    expect(led.some((e) => e.kind === "handout" && /Notice/.test(e.text))).toBe(true);
    // Paying it settles the promise.
    appendEvent(s.db, s.session.id, "loot_found", { lootId: "L1", text: "Treasure from Marta's reward: 25 gp. Divide it from the Loot card." });
    expect(listCanon(s.db, s.campaign.id).find((e) => e.kind === "reward")!.status).toBe("paid");
  });

  it("injects the ledger into every DM turn", async () => {
    const s = await setup();
    s.llm.steps.push({ content: MARTA_OFFER });
    await s.say(s.p1.token, "I ask Marta about the job.");
    goblinFight(s, "standing");
    await s.say(s.p2.token, "What happened in that goblin fight again?");
    const sys = s.llm.systems[s.llm.systems.length - 1];
    expect(sys).toMatch(/CANON LEDGER/);
    expect(sys).toMatch(/Marta Hobb promised 25 gp/);
    expect(sys).toMatch(/still standing — no foe fled/);
    expect(sys).toMatch(/instead of inventing/);
  });

  it("DM can view, edit, add and delete entries; players can't; edits stick and deletions don't come back", async () => {
    const s = await setup();
    s.llm.steps.push({ content: MARTA_OFFER });
    await s.say(s.p1.token, "Tell me about the reward.");
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/canon`, s.p1.token)).status).toBe(403);
    const list = (await s.req("GET", `/campaigns/${s.campaign.id}/canon`, s.dm.token)).body.entries as any[];
    const reward = list.find((e) => e.kind === "reward");
    expect(reward).toBeTruthy();
    const edited = await s.req("PATCH", `/campaigns/${s.campaign.id}/canon/${reward.id}`, s.dm.token, { text: "Marta Hobb promised 30 gp and free rooms for life." });
    expect(edited.status).toBe(200);
    expect(edited.body.entry.dmEdited).toBe(true);
    // The engine sees the offer again: the DM's wording stays.
    appendEvent(s.db, s.session.id, "assistant_message", { text: MARTA_OFFER });
    expect(listCanon(s.db, s.campaign.id).find((e) => e.id === reward.id)!.text).toMatch(/30 gp/);
    const added = await s.req("POST", `/campaigns/${s.campaign.id}/canon`, s.dm.token, { kind: "note", text: "Rhea owes Tomas a favor.", visibility: "table" });
    expect(added.status).toBe(201);
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/canon`, s.dm.token, { kind: "bogus", text: "x" })).status).toBe(400);
    expect(canonPromptBlock(s.db, s.campaign.id)).toMatch(/Rhea owes Tomas a favor/);
    const del = await s.req("DELETE", `/campaigns/${s.campaign.id}/canon/${reward.id}`, s.dm.token);
    expect(del.status).toBe(200);
    appendEvent(s.db, s.session.id, "assistant_message", { text: MARTA_OFFER });
    expect(listCanon(s.db, s.campaign.id).some((e) => e.kind === "reward")).toBe(false);
    expect(canonPromptBlock(s.db, s.campaign.id)).not.toMatch(/30 gp|25 gp/);
    expect((await s.req("PATCH", `/campaigns/${s.campaign.id}/canon/${reward.id}`, s.dm.token, { text: "x" })).status).toBe(404);
  });
});

describe("honest recaps (Phase 2.1, B11)", () => {
  it("next-session recap drops an invented rout and unearned secrets, and keeps the 25 gp", async () => {
    const s = await setup();
    s.llm.steps.push({ content: MARTA_OFFER });
    await s.say(s.p1.token, "I ask Marta about Wendel.");
    goblinFight(s, "standing");
    // The model's recap invents a rout, leaks the Cold Lady / candle priest and a 100 gp payout.
    s.llm.setRecap(
      JSON.stringify({
        title: "Previously on the Candlethieves…",
        beats: [
          { title: "The Bent Nail", text: "You met Marta Hobb at the Bent Nail." },
          { title: "Goblins routed", text: "The goblins shrieked and fled before your blades." },
          { title: "Dark whispers", text: "Wendel went to face the Cold Lady and the candle priest." },
          { title: "A rich reward", text: "Marta paid you 100 gp on the spot." },
          { title: "Where we left off", text: "Rain hammers the Bent Nail's shutters." },
        ],
      }),
    );
    const next = await s.req("POST", `/campaigns/${s.campaign.id}/sessions/next`, s.dm.token, {});
    expect(next.status).toBe(201);
    await codexFor(s.db)!.flush();
    const { recap } = (await s.req("GET", `/sessions/${next.body.id}/recap`, s.dm.token)).body;
    const text = recap.text as string;
    expect(text).not.toMatch(/shrieked|fled before|routed/i);
    expect(text).not.toMatch(/cold lady|candle priest/i);
    expect(text).not.toMatch(/100 gp/);
    expect(text).toMatch(/25 gp/);
    expect(text).toMatch(/Marta Hobb/);
    expect(recap.audit.dropped.length).toBeGreaterThanOrEqual(3);
    // The recap prompt carried the ledger.
    expect(s.llm.systems.find((x) => x.startsWith("RECAP:"))).toMatch(/CANON LEDGER[\s\S]*25 gp/);
  });

  it("offline (no usable model JSON) the recap is built from the ledger and still never leaks", async () => {
    const s = await setup();
    s.llm.steps.push({ content: `${MARTA_OFFER} Some say the Cold Lady walks the crypt.` });
    await s.say(s.p1.token, "I ask Marta about Wendel.");
    goblinFight(s, "standing");
    s.llm.setRecap("not json at all");
    const next = await s.req("POST", `/campaigns/${s.campaign.id}/sessions/next`, s.dm.token, {});
    await codexFor(s.db)!.flush();
    const { recap } = (await s.req("GET", `/sessions/${next.body.id}/recap`, s.dm.token)).body;
    expect(recap.source).toBe("ledger");
    expect(recap.text).toMatch(/25 gp/);
    expect(recap.text).toMatch(/still standing/);
    expect(recap.text).not.toMatch(/cold lady|candle priest|fled before/i);
  });
});

describe("scene travel + pending-ruling hold (Phase 2.2, B9/B10)", () => {
  it("narrated arrival without adventure_scene moves the scene (high confidence)", async () => {
    const s = await setup();
    s.llm.steps.push({ content: "You set out into the rain. An hour later you reach the hill road, where Chapel Hill rises dark against the dusk." });
    const out = await s.say(s.p1.token, "We leave the Bent Nail and head up Chapel Hill.");
    expect(out.status).toBe(200);
    expect(out.body.travel?.moved).toBe("road");
    expect(getAdventureState(s.db, s.campaign.id)!.sceneId).toBe("road");
    expect(listEvents(s.db, s.session.id).some((e) => e.kind === "scene_travel")).toBe(true);
    expect(listCanon(s.db, s.campaign.id).find((e) => e.key === "location")!.text).toMatch(/Chapel Hill.*came from The Bent Nail/);
  });

  it("the travel hint reaches the model when a player tries to leave", async () => {
    const s = await setup();
    s.llm.steps.push({ content: "Marta presses a lantern into your hands. The glass is still warm from the chapel hook." });
    await s.say(s.p1.token, "Let's head out to Chapel Hill.");
    expect(s.llm.users[s.llm.users.length - 1]).toMatch(/trying to leave The Bent Nail[\s\S]*road = The road up Chapel Hill/);
  });

  it("low confidence gives the DM a one-tap chip; accept moves without re-narrating; dismiss clears it", async () => {
    const s = await setup();
    s.llm.steps.push({ content: "Marta nods and hands you a lantern for the road. Its shutter clicks as you settle the strap." });
    const out = await s.say(s.p1.token, "Let's head to Chapel Hill.");
    expect(out.body.travel?.suggested).toBe("road");
    expect(getAdventureState(s.db, s.campaign.id)!.sceneId).toBe("tavern");
    const view = (await s.req("GET", `/campaigns/${s.campaign.id}/adventure`, s.dm.token)).body.adventure;
    expect(view.travelSuggestion.sceneId).toBe("road");
    // Players never see the DM chip.
    const pv = (await s.req("GET", `/campaigns/${s.campaign.id}/adventure`, s.p1.token)).body.adventure;
    expect(pv.travelSuggestion).toBeUndefined();
    const evs = (await s.req("GET", `/sessions/${s.session.id}/events`, s.p1.token)).body.events as any[];
    expect(evs.some((e) => e.kind === "dm_scene_suggest")).toBe(false);
    expect((await s.req("POST", `/campaigns/${s.campaign.id}/adventure/travel/dismiss`, s.p1.token)).status).toBe(403);
    const go = await s.req("POST", `/campaigns/${s.campaign.id}/adventure/scene`, s.dm.token, { sceneId: "road", narrate: false });
    expect(go.status).toBe(200);
    expect(go.body.adventure.travelSuggestion).toBeNull();
    // Dismiss path.
    s.llm.steps.push({ content: "You consider the cave tracks. Wet earth still holds the shape of a heavy tread heading in." });
    await s.say(s.p2.token, "We follow the goblin tracks toward the cave.");
    await s.req("POST", `/campaigns/${s.campaign.id}/adventure/travel/dismiss`, s.dm.token);
    expect(getAdventureState(s.db, s.campaign.id)!.travelSuggestion ?? null).toBeNull();
  });

  it("a pending roll blocks scene changes (AI tool, auto-travel, DM button unless forced) and holds other players' actions until it resolves", async () => {
    const s = await setup();
    // Tomas's chandelier stunt → a pending Acrobatics check.
    s.llm.steps.push({ content: "Tomas eyes the swinging chandelier. Roll for it." });
    await s.say(s.p1.token, "I leap from the bar and try to catch the swinging chandelier!");
    const pend = pendingRulings(s.db, s.session.id);
    expect(pend).toHaveLength(1);
    expect(pend[0].meta.sceneId).toBe("tavern");

    // Rhea tries to take the party out: her action is held, nothing moves.
    const held = await s.say(s.p2.token, "I grab Wendel's note and we leave for Chapel Hill.");
    expect(held.status).toBe(202);
    expect(held.body.held).toBe(true);
    expect(held.body.waitingOn[0].characterName).toBe("Tomas");
    expect(listEvents(s.db, s.session.id).some((e) => e.kind === "action_held")).toBe(true);

    // The AI can't move the scene either.
    s.llm.steps.push({ tool: { name: "adventure_scene", args: { scene_id: "road" } } }, { content: "Everyone waits on Tomas. The room is quiet enough to hear the beam creak." });
    const dmSays = await s.say(s.dm.token, "[DM] Narrate the party leaving for the road.", { force: true });
    expect(dmSays.status).toBe(200);
    const trace = (dmSays.body.toolTraces as any[]).find((t) => t.name === "adventure_scene");
    expect(trace.result.ok).toBe(false);
    expect(trace.result.error).toMatch(/roll is still pending/);
    expect(getAdventureState(s.db, s.campaign.id)!.sceneId).toBe("tavern");

    // Narration that arrives somewhere is deferred, not applied.
    s.llm.steps.push({ content: "You set out and reach the hill road below Chapel Hill. The chapel roof is a dark notch against the sky." });
    const auto = await s.say(s.dm.token, "We set out up Chapel Hill.", { force: true });
    expect(auto.body.travel?.deferred).toBe(true);
    expect(getAdventureState(s.db, s.campaign.id)!.sceneId).toBe("tavern");

    // The DM button: 409 unless forced.
    const blocked = await s.req("POST", `/campaigns/${s.campaign.id}/adventure/scene`, s.dm.token, { sceneId: "road", narrate: false });
    expect(blocked.status).toBe(409);
    expect(blocked.body.canForce).toBe(true);
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/adventure`, s.dm.token)).body.adventure.hold.pending[0].characterName).toBe("Tomas");

    // Tomas rolls: the result is narrated in the tavern, then Rhea's held action plays.
    s.llm.steps.push({ content: "Tomas swings across the Bent Nail on the chandelier. Mugs rattle as he lands on the far rail." }, { content: "You leave the Bent Nail behind and climb toward Chapel Hill. The road turns to packed dirt under your boots." });
    const before = s.llm.systems.length;
    const roll = await s.req("POST", `/rulings/${pend[0].id}/roll?wait=1`, s.p1.token, {});
    expect(roll.status).toBe(200);
    for (let i = 0; i < 50 && !listEvents(s.db, s.session.id).some((e) => e.kind === "action_released"); i++) await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 50 && s.llm.systems.length < before + 2; i++) await new Promise((r) => setTimeout(r, 20));
    const evs = listEvents(s.db, s.session.id);
    expect(evs.some((e) => e.kind === "action_released")).toBe(true);
    const rolledAt = evs.findIndex((e) => e.kind === "ruling_resolved" || (e.kind === "assistant_message" && /chandelier/.test(e.payload?.text ?? "")));
    const rheaAt = evs.findIndex((e) => e.kind === "player_message" && /Wendel's note/.test(e.payload?.text ?? ""));
    expect(rolledAt).toBeGreaterThan(-1);
    expect(rheaAt).toBeGreaterThan(rolledAt);
    // The resolution cue named the place it happened.
    expect(s.llm.users.join("\n")).toMatch(/rolled[\s\S]*It happens at The Bent Nail/);
  });

  it("cancelling the pending roll releases held actions; a DM force moves the scene anyway", async () => {
    const s = await setup();
    s.llm.steps.push({ content: "Roll for it. The outcome is still on the table, waiting on your dice." });
    await s.say(s.p1.token, "I leap from the bar and try to catch the swinging chandelier!");
    const [r] = pendingRulings(s.db, s.session.id);
    expect((await s.say(s.p2.token, "I order another ale.")).status).toBe(202);
    const forced = await s.req("POST", `/campaigns/${s.campaign.id}/adventure/scene`, s.dm.token, { sceneId: "road", narrate: false, force: true });
    expect(forced.status).toBe(200);
    expect(getAdventureState(s.db, s.campaign.id)!.sceneId).toBe("road");
    s.llm.steps.push({ content: "The barkeep slides an ale over. Foam runs down the side, and he waits for your next word." });
    expect((await s.req("POST", `/rulings/${r.id}/cancel`, s.p1.token, {})).status).toBe(200);
    for (let i = 0; i < 50 && !listEvents(s.db, s.session.id).some((e) => e.kind === "player_message" && /another ale/.test(e.payload?.text ?? "")); i++) await new Promise((res) => setTimeout(res, 20));
    expect(listEvents(s.db, s.session.id).some((e) => e.kind === "player_message" && /another ale/.test(e.payload?.text ?? ""))).toBe(true);
  });

  it("your own pending roll only holds you when you try to leave", async () => {
    const s = await setup();
    s.llm.steps.push({ content: "Roll for it. The outcome is still on the table, waiting on your dice." });
    await s.say(s.p1.token, "I leap from the bar and try to catch the swinging chandelier!");
    s.llm.steps.push({ content: "Marta looks worried. She keeps glancing at the dark road beyond the door." });
    expect((await s.say(s.p1.token, "What does Marta think?")).status).toBe(200);
    expect(pendingRulings(s.db, s.session.id)).toHaveLength(1);
    expect((await s.say(s.p1.token, "Forget it, we leave for Chapel Hill.")).status).toBe(202);
  });
});
