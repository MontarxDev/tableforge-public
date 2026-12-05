import { NARRATE_ONLY_MAX_TOKENS } from "../src/ai/loop";
import { describe, it, expect, afterEach, vi } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { appendEvent } from "../src/services/event-log";
import { getCharacter, updateCharacterHp } from "../src/services/characters";
import { activeCombat } from "../src/routes/table";
import { resetPacing } from "../src/services/pacing";
import type { OllamaClient } from "../src/ai/ollama";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  resetPacing();
  while (cleanups.length) cleanups.pop()!();
});

/** The referee model's habit from the playtest: everything is a DC 15 check. */
const EDGE_CHECK = (skill: string, ability: string) =>
  JSON.stringify({
    verdict: "check",
    summary: "try it",
    reason: "It's uncertain.",
    check: { type: "skill", ability, skill, dc: 15, difficulty: "Medium" },
    mode: "normal",
    time: { cost: "action" },
    onSuccess: "It works.",
    onFailure: "It doesn't.",
    onFailBy5: "It goes badly.",
    effects: { always: [], success: [], failure: [], failBy5: [] },
  });

function mockLlm(referee: () => string, opts: { failDm?: boolean; dmReply?: () => string } = {}) {
  const calls: { system: string; user: string; maxTokens?: number; tools: number; toolNames: string }[] = [];
  const ollama: OllamaClient = {
    chatCompletion: async (o: any) => {
      const system = String(o.messages[0]?.content ?? "");
      calls.push({ system, user: String(o.messages[o.messages.length - 1]?.content ?? ""), maxTokens: o.maxTokens, tools: o.tools?.length ?? 0, toolNames: (o.tools ?? []).map((t: any) => t.function?.name).join(",") });
      if (system.startsWith("You are the REFEREE")) return { choices: [{ message: { role: "assistant", content: referee() } }] };
      if (opts.failDm) throw new Error("connect ECONNREFUSED 127.0.0.1:1");
      return { choices: [{ message: { role: "assistant", content: opts.dmReply?.() ?? "Dust drifts through the lantern light. The mill creaks around you — what do you do?" } }] };
    },
  } as any;
  return { ollama, calls };
}

const OUTLINE = `# One-shot
1. Hook (1-3 turns): The miller of Brindle Ford asks for help.
2. Exploration (3-8 turns): The mill and its wet cellar.
3. Encounter (8-15 turns): The cellar holds 2 giant rats (SRD stats) gnawing the grain.
4. Wrap-up (1-3 turns): The miller pays.`;

async function setup(referee: () => string, campaignOpts: Record<string, unknown> = {}, llmOpts: { failDm?: boolean; dmReply?: () => string } = {}) {
  const llm = mockLlm(referee, llmOpts);
  const t = createTestApp({ ollama: llm.ollama });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd51.ccby.v1", ...campaignOpts });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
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
  const join = async (name: string, build: any, spellbook?: any) => {
    const u = await registerUser(t.app, { displayName: name });
    await req("POST", "/join", u.token, { code });
    const made = await req("POST", `/campaigns/${campaign.id}/characters`, u.token, { abilityMethod: "standard", speciesSlug: "human", backgroundSlug: "acolyte", ...build });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const ch = made.body;
    if (spellbook) expect((await req("PUT", `/characters/${ch.id}/spellbook`, u.token, spellbook)).status).toBe(200);
    return { u, ch };
  };
  const bram = await join("Sam", { name: "Bram Oakhand", classSlug: "fighter", skills: ["Athletics", "Perception"], baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 } });
  const pip = await join("Jo", { name: "Pip Fizzlewick", classSlug: "wizard", skills: ["Arcana", "History"], baseAbilities: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 } }, { cantrips: ["fire-bolt", "mage-hand", "light"], known: ["magic-missile", "sleep", "shield", "burning-hands", "mage-armor", "detect-magic"], prepared: ["magic-missile", "sleep", "shield", "burning-hands"] });
  const nix = await join("Lee", { name: "Nix Quickfingers", classSlug: "rogue", skills: ["Stealth", "Sleight of Hand", "Acrobatics", "Perception"], expertise: ["Stealth", "Perception"], baseAbilities: { str: 8, dex: 15, con: 13, int: 12, wis: 10, cha: 14 } });
  const tamsin = await join("Ari", { name: "Tamsin Brightwell", classSlug: "cleric", skills: ["Medicine", "Persuasion"], baseAbilities: { str: 13, dex: 10, con: 14, int: 8, wis: 15, cha: 12 } }, { subclassSlug: "life", cantrips: ["sacred-flame", "guidance", "spare-the-dying"], prepared: ["healing-word", "guiding-bolt", "shield-of-faith", "command"] });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const rule = (who: { u: any; ch: any }, action: string) => req("POST", `/sessions/${session.id}/rulings`, who.u.token, { action });
  const events = async (token: string) => (await req("GET", `/sessions/${session.id}/events`, token)).body.events as any[];
  return { ...t, llm, dm, campaign, session, bram, pip, nix, tamsin, req, rule, events };
}

describe("playtest round 2: rules guards on the referee path", () => {
  it("Mage Hand opening a door needs no roll; a rogue's 'magic hand' is refused (C02/C04)", async () => {
    const s = await setup(() => EDGE_CHECK("Arcana", "int"));
    const ok = await s.rule(s.pip, "I use mage hand to open the unlocked cellar door");
    expect(ok.status).toBe(201);
    expect(ok.body.ruling.ruling.verdict).toBe("feasible");
    expect(ok.body.ruling.status).not.toBe("pending");
    expect(ok.body.ruling.ruling.onSuccess).toMatch(/no roll needed/);
    const no = await s.rule(s.nix, "I use my magic hand to grab the key");
    expect(no.body?.ruling?.ruling?.verdict, JSON.stringify(no)).toBe("impossible");
    // A fighter raising a shield, or a rogue ducking a friend's spell, is not casting anything.
    const shield = await s.rule(s.bram, "I raise my shield and duck behind the grain sacks");
    expect(shield.body.ruling.ruling.verdict, JSON.stringify(shield.body.ruling.ruling.reason)).toBe("check");
    const duck = await s.rule(s.nix, "I duck as Pip's Fire Bolt flies past");
    expect(duck.body.ruling.ruling.verdict, JSON.stringify(duck.body.ruling.ruling.reason)).toBe("check");
  });

  it("Sleep rolls 5d8 on every screen and states the lowest-HP-first rule (C05/C06)", async () => {
    const s = await setup(() => EDGE_CHECK("Arcana", "int"));
    const r = await s.rule(s.pip, "I cast sleep on the rats in the cellar");
    expect(r.body.ruling.ruling.verdict).toBe("feasible");
    expect(r.body.ruling.ruling.onSuccess).toMatch(/5d8 rolled \d+/);
    expect(r.body.ruling.ruling.onSuccess).toMatch(/lowest current hit points/);
    const roll = (await s.events(s.bram.u.token)).find((e) => e.kind === "roll" && e.payload.expr === "5d8");
    expect(roll?.payload.label).toMatch(/Sleep/);
  });

  it("Healing Word heals 1d4 + Wisdom modifier and nothing else (C10)", async () => {
    const s = await setup(() => EDGE_CHECK("Medicine", "wis"));
    updateCharacterHp(s.db, s.bram.ch.id, -6);
    const before = getCharacter(s.db, s.bram.ch.id)!.sheet.currentHp;
    const r = await s.rule(s.tamsin, "I cast healing word on Bram");
    expect(r.body.ruling.ruling.verdict).toBe("feasible");
    expect(r.body.ruling.ruling.onSuccess).toMatch(/only restores hit points/);
    const after = getCharacter(s.db, s.bram.ch.id)!.sheet.currentHp;
    expect(after - before).toBeGreaterThanOrEqual(1 + 2);
    expect(after - before).toBeLessThanOrEqual(4 + 2);
  });

  it("attacking outside a fight starts the outline's encounter on the engine (C14, pacing)", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    const r = await s.rule(s.bram, "I swing my sword at the shadows by the grain");
    expect(r.body.ruling.ruling.verdict).toBe("feasible");
    expect(r.body.ruling.ruling.onSuccess).toMatch(/roll initiative/i);
    const fight: any = activeCombat(s.campaign.id);
    expect(fight).toBeTruthy();
    expect(fight.combatants.filter((c: any) => !c.isPc).map((c: any) => c.monsterSlug)).toEqual(["giant-rat", "giant-rat"]);
  });

  it("in a fight, an attack on a creature is an attack roll against its AC, not a Strength check (C14)", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.rule(s.bram, "I swing my sword at the rats");
    const fight: any = activeCombat(s.campaign.id);
    // Make it Bram's turn.
    for (let i = 0; i < 8; i++) {
      const st: any = activeCombat(s.campaign.id);
      if (st.combatants[st.turnIndex].name === "Bram Oakhand") break;
      await s.req("POST", `/combats/${fight.id}/next`, s.dm.token).catch(() => null);
    }
    const r = await s.rule(s.bram, "I attack the giant rat with my sword");
    const dmView = (await s.req("GET", `/rulings/${r.body.ruling.id}`, s.dm.token)).body.ruling;
    expect(dmView.ruling.attack?.targetName).toMatch(/Giant Rat/);
    expect(dmView.ruling.check.dc).toBe(12); // SRD Giant Rat AC 12
    expect(dmView.ruling.check.skill).toBeUndefined();
  });
});

describe("playtest round 2: privacy and the no-AI table", () => {
  it("engine bookkeeping never reaches a player's feed (e)", async () => {
    const s = await setup(() => EDGE_CHECK("Arcana", "int"));
    for (const kind of ["memory_budget", "memory_overflow_guard", "llm_usage", "sheet_gate", "rules_check"]) appendEvent(s.db, s.session.id, kind, { x: 1 });
    const mine = await s.events(s.pip.u.token);
    expect(mine.filter((e) => /memory_|llm_usage|sheet_gate|rules_check/.test(e.kind))).toEqual([]);
    const dm = await s.events(s.dm.token);
    expect(dm.filter((e) => e.kind === "memory_budget")).toHaveLength(1);
  });

  it("co-pilot table with the model down: the player is told, the DM is told, and rolls never call the AI (g)", async () => {
    const s = await setup(() => {
      throw new Error("down");
    }, { dmMode: "human_copilot" }, { failDm: true });
    const chat = await s.req("POST", `/sessions/${s.session.id}/chat?wait=1`, s.pip.u.token, { message: "Can I look around the mill?" });
    expect(chat.status).toBe(202);
    const pe = await s.events(s.pip.u.token);
    expect(pe.find((e) => e.kind === "copilot_offline")?.payload.text).toMatch(/offline — the DM will answer you directly/);
    expect(pe.find((e) => e.kind === "dm_copilot_offline")).toBeUndefined();
    expect((await s.events(s.dm.token)).find((e) => e.kind === "dm_copilot_offline")).toBeTruthy();
    // DM asks for a roll; the roll resolves without any AI narration call.
    const card = await s.req("POST", `/sessions/${s.session.id}/check-requests`, s.dm.token, { characterId: s.pip.ch.id, check: "Perception", dc: 10 });
    expect(card.status).toBe(201);
    const n = s.llm.calls.length;
    const rolled = await s.req("POST", `/rulings/${card.body.ruling.id}/roll?wait=1`, s.pip.u.token, {});
    expect(rolled.status).toBe(200);
    expect(rolled.body.narration).toBeNull();
    expect(s.llm.calls.length).toBe(n);
  });
});

describe("playtest round 2: the AI DM's turn", () => {
  it("a citation-only reply never reaches the table (b)", async () => {
    const s = await setup(() => EDGE_CHECK("Perception", "wis"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE }, { dmReply: () => "[SRD 5.1, “Making an Attack › Melee Attacks › Grappling”]" });
    const r = await s.req("POST", `/sessions/${s.session.id}/chat`, s.pip.u.token, { message: "hello! what should we do first?" });
    expect(r.status).toBe(200);
    const said = (await s.events(s.pip.u.token)).filter((e) => e.kind === "assistant_message").map((e) => e.payload.text);
    expect(said.length).toBeGreaterThan(0);
    for (const t of said) expect(t).not.toMatch(/^\[SRD[^\]]*\]$/);
    expect(said.at(-1)).toMatch(/^Pip, /);
  });

  it("a stalled encounter beat starts its fight on the engine (a)", async () => {
    const s = await setup(() => EDGE_CHECK("Perception", "wis"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE }, { dmReply: () => "Down in the cellar, two giant rats gnaw the grain. What do you do?" });
    const lines = ["we head down to the cellar", "I look at the grain sacks", "we whisper about a plan", "I wait and watch", "I keep waiting"];
    for (const message of lines) {
      if (activeCombat(s.campaign.id)) break;
      await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message });
    }
    const fight: any = activeCombat(s.campaign.id);
    expect(fight).toBeTruthy();
    expect(fight.combatants.filter((c: any) => !c.isPc).length).toBeGreaterThanOrEqual(1);
    const dm = await s.events(s.dm.token);
    expect(dm.some((e) => e.kind === "dm_world" && /Pacing/.test(e.payload.label))).toBe(true);
  });
});

describe("playtest round 2: an off-turn card never freezes the fight", () => {
  it("the player whose turn it is can act while another player's card waits for their turn", async () => {
    const s = await setup(() => EDGE_CHECK("Insight", "wis"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.rule(s.bram, "I swing my sword at the rats");
    let fight: any = activeCombat(s.campaign.id);
    // Put a player character up (the engine's monster turns aren't run on this route).
    for (let i = 0; i < 8 && !fight.combatants[fight.turnIndex].isPc; i++) {
      await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
      fight = activeCombat(s.campaign.id);
    }
    const up = fight.combatants[fight.turnIndex];
    expect(up.isPc).toBe(true);
    const pcs = [s.bram, s.pip, s.nix, s.tamsin];
    const offTurn = pcs.find((p) => p.ch.id !== up.id)!;
    const card = await s.rule(offTurn, "I hold up my holy symbol to push them back");
    expect(card.body.ruling.status).toBe("pending");
    expect(card.body.ruling.economy?.ok).toBe(false);
    const current = pcs.find((p) => p.ch.id === up.id)!;
    const r = await s.req("POST", `/sessions/${s.session.id}/chat`, current.u.token, { message: "I look around for the nearest rat" });
    expect(r.status).toBe(200);
    expect(r.body.held).toBeFalsy();
  });
});

describe("playtest round 2: a held spell rolls its dice when the DM lets it happen", () => {
  it("Sleep cast off-turn rolls 5d8 once the DM allows it (C05/C06, round-2 run)", async () => {
    const s = await setup(() => EDGE_CHECK("Arcana", "int"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.rule(s.bram, "I swing my sword at the rats");
    let fight: any = activeCombat(s.campaign.id);
    for (let i = 0; i < 10 && fight.combatants[fight.turnIndex].id === s.pip.ch.id; i++) {
      await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
      fight = activeCombat(s.campaign.id);
    }
    expect(fight.combatants[fight.turnIndex].id).not.toBe(s.pip.ch.id);
    const card = await s.rule(s.pip, "I cast sleep on the rats");
    expect(card.body.ruling.status).toBe("pending");
    expect(card.body.ruling.economy?.ok).toBe(false);
    expect((await s.events(s.dm.token)).filter((e) => e.kind === "roll" && e.payload.expr === "5d8")).toHaveLength(0);
    const allowed = await s.req("POST", `/rulings/${card.body.ruling.id}/roll`, s.dm.token, { override: true });
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    const rolls = (await s.events(s.dm.token)).filter((e) => e.kind === "roll" && e.payload.expr === "5d8");
    expect(rolls).toHaveLength(1);
    const dmView = (await s.req("GET", `/rulings/${card.body.ruling.id}`, s.dm.token)).body.ruling;
    expect(dmView.ruling.onSuccess).toMatch(/5d8 rolled \d+/);
  });
});

describe("playtest round 3: flavour actions need no roll; the named check matches the card", () => {
  it("tucking the locket away or banging a shield for noise just happens — no DC 15 check", async () => {
    const s = await setup(() => EDGE_CHECK("Sleight of Hand", "dex"));
    const tuck = await s.rule(s.nix, "I'm tucking the locket deep into my pouch");
    expect(tuck.body.ruling.ruling.verdict).toBe("feasible");
    expect(tuck.body.ruling.ruling.check ?? null).toBeNull();
    const noise = await s.rule(s.bram, "I jump forward and smash my shield into the floor to create a loud noise");
    // "jump" is a risk word: the conservative guard leaves that one to the DM's check.
    expect(noise.body.ruling.ruling.verdict).toBe("check");
    const bang = await s.rule(s.tamsin, "I bang my mace on the floor and shout to make a loud noise");
    expect(bang.body.ruling.ruling.verdict).toBe("feasible");
  });

  it("a real risk keeps its check (stealing, sneaking, anything near a foe)", async () => {
    const s = await setup(() => EDGE_CHECK("Sleight of Hand", "dex"));
    expect((await s.rule(s.nix, "I sneak over and tuck the coin into my pocket before the miller sees")).body.ruling.ruling.verdict).toBe("check");
    expect((await s.rule(s.nix, "I steal the key and stash it in my pouch")).body.ruling.ruling.verdict).toBe("check");
  });

  it("the AI's request_check: no card for flavour; an existing card names its own check", async () => {
    const { requestCheckTool } = await import("../src/ai/check-tools");
    const s = await setup(() => EDGE_CHECK("Sleight of Hand", "dex"));
    const ctx: any = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, db: s.db };
    const flav = requestCheckTool({ character: "Bram Oakhand", check: "Athletics", dc: 15, reason: "draw my sword and shout a battle cry" }, ctx, "ai") as any;
    expect(flav.ok).toBe(true);
    expect(flav.data.noRoll).toBe(true);
    const byDm = requestCheckTool({ character: "Bram Oakhand", check: "Athletics", dc: 15, reason: "draw my sword and shout a battle cry" }, ctx, "dm") as any;
    expect(byDm.data.noRoll).toBeUndefined();
    const card = await s.rule(s.nix, "I try to pick the lock on the miller's strongbox");
    expect(card.body.ruling.ruling.verdict).toBe("check");
    const again = requestCheckTool({ character: "Nix Quickfingers", check: "Athletics", dc: 15, reason: "pick the lock" }, ctx, "ai") as any;
    expect(again.data.existing).toBe(true);
    expect(again.data.instruction).toMatch(/Sleight of Hand check — not Athletics/);
  });
});

describe("playtest round 3: waiting for your turn", () => {
  it("an off-turn card says who's up and unlocks by itself on that player's turn", async () => {
    const s = await setup(() => EDGE_CHECK("Insight", "wis"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.rule(s.bram, "I swing my sword at the rats");
    let fight: any = activeCombat(s.campaign.id);
    for (let i = 0; i < 10 && fight.combatants[fight.turnIndex].id === s.tamsin.ch.id; i++) {
      await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
      fight = activeCombat(s.campaign.id);
    }
    const card = await s.rule(s.tamsin, "I study the rats' movements to guess where they'll go");
    const eco = card.body.ruling.economy;
    expect(eco.ok).toBe(false);
    expect(eco.waitTurn).toBe(true);
    expect(eco.nowUp).toBe(fight.combatants[fight.turnIndex].name);
    expect(typeof eco.turnsAway).toBe("number");
    const early = await s.req("POST", `/rulings/${card.body.ruling.id}/roll`, s.tamsin.u.token, {});
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/^Not Tamsin Brightwell's turn yet — .+ is up\. This card unlocks on Tamsin Brightwell's turn/);
    expect(early.body.waiting.nowUp).toBe(eco.nowUp);
    for (let i = 0; i < 12 && fight.combatants[fight.turnIndex].id !== s.tamsin.ch.id; i++) {
      await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
      fight = activeCombat(s.campaign.id);
    }
    expect(fight.combatants[fight.turnIndex].id).toBe(s.tamsin.ch.id);
    const view = (await s.req("GET", `/rulings/${card.body.ruling.id}`, s.tamsin.u.token)).body.ruling;
    expect(view.economy.ok).toBe(true);
    const rolled = await s.req("POST", `/rulings/${card.body.ruling.id}/roll`, s.tamsin.u.token, {});
    expect(rolled.status, JSON.stringify(rolled.body)).toBe(200);
  });
});

describe("playtest round 4: attacks in a fight are attack rolls (shield swing, 'sneak up and stab')", () => {
  it("a shield swing at the shadows and a stab with no weapon named become attack rolls vs AC, not Strength/Stealth checks", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.rule(s.bram, "I swing my sword at the rats");
    expect(activeCombat(s.campaign.id)).toBeTruthy();
    const bash = await s.rule(s.bram, "I'm tired of these little pests! I'm gonna swing my shield at those shadows and try to smash them into a pulp!");
    const b = (await s.req("GET", `/rulings/${bash.body.ruling.id}`, s.dm.token)).body.ruling.ruling;
    expect(b.attack?.weapon, JSON.stringify(b)).toMatch(/Shield bash/);
    expect(b.attack?.targetName).toMatch(/Giant Rat/);
    expect(b.check.dc).toBe(12);
    expect(b.check.skill).toBeUndefined();
    const stab = await s.rule(s.nix, "I'm gonna try to sneak up on that rat and stab it real quick before it can bite me!");
    const n = (await s.req("GET", `/rulings/${stab.body.ruling.id}`, s.dm.token)).body.ruling.ruling;
    expect(n.attack?.targetName, JSON.stringify(n)).toMatch(/Giant Rat/);
    expect(n.check.skill).toBeUndefined();
    expect(n.check.difficulty).toBe("vs AC");
  });
});

describe("playtest round 4: Mage Hand on a creature", () => {
  it("'Mage Hand grabs the rats by their tails' is refused with the spell's limits — no Intelligence check", async () => {
    const s = await setup(() => EDGE_CHECK("Arcana", "int"));
    const r = await s.rule(s.pip, "Oh no, my hands are shaking! I'll try to use my Mage Hand to grab those rats by their tails and throw them into the oily water!");
    const ru = r.body.ruling.ruling;
    expect(ru.verdict, JSON.stringify(ru)).toBe("impossible");
    expect(ru.check).toBeFalsy();
    expect(ru.reason).toMatch(/can't attack/);
    expect(r.body.ruling.status).not.toBe("pending");
  });
});

describe("playtest round 4: heal spells heal hit points, never 'rested'", () => {
  it("'cast healing-word to heal Bram' rolls the healing and restores HP; a referee 'rested' condition is never applied", async () => {
    const RESTED = () => JSON.stringify({ verdict: "feasible", summary: "heal Bram", reason: "Tamsin heals him.", mode: "normal", time: { cost: "bonus_action" }, onSuccess: "Bram feels better.", onFailure: "", onFailBy5: "", effects: { always: [{ type: "condition", target: { token: "Bram Oakhand" }, condition: "rested" }], success: [], failure: [], failBy5: [] } });
    const s = await setup(RESTED);
    updateCharacterHp(s.db, s.bram.ch.id, -6);
    const before = getCharacter(s.db, s.bram.ch.id)!.sheet.currentHp;
    const r = await s.rule(s.tamsin, "Oh no, Bram is bleeding! I'll cast healing-word to heal Bram");
    expect(r.body.ruling.ruling.onSuccess, JSON.stringify(r.body.ruling.ruling)).toMatch(/regains \d+ hit points/);
    const after = getCharacter(s.db, s.bram.ch.id)!.sheet.currentHp;
    expect(after).toBeGreaterThan(before);
    const evs = await s.events(s.dm.token);
    expect(JSON.stringify(evs.filter((e) => e.kind === "dm_world"))).not.toMatch(/is rested/);
    // A referee ruling with no spell named still never applies "rested" as a condition.
    const plain = await s.rule(s.nix, "I pat Bram on the back and tell him he'll be fine");
    expect(JSON.stringify(plain.body.ruling)).not.toMatch(/"condition":"rested"/);
  });
});

describe("playtest round 4: 'heal someone with a spell?' gets an answer, not a Medicine check", () => {
  it("the cleric's question lists Healing Word with her numbers and resolves on the spot", async () => {
    const s = await setup(() => EDGE_CHECK("Medicine", "wis"));
    const before = s.llm.calls.length;
    const r = await s.rule(s.tamsin, "Tamsin Brightwell: heal someone with a spell?");
    const ru = r.body.ruling.ruling;
    expect(ru.verdict, JSON.stringify(ru)).toBe("feasible");
    expect(ru.check).toBeFalsy();
    expect(ru.onSuccess).toMatch(/Healing Word — a bonus action/);
    expect(ru.onSuccess).toMatch(/1d4( [+−] \d)? hit points/);
    expect(r.body.ruling.status).not.toBe("pending");
    expect(s.llm.calls.length).toBe(before); // no referee call for a rules question
  });
});

describe("playtest round 5: Healing Word on a full-HP ally", () => {
  it("isn't cast (slot kept) with a better suggestion; 'anyway' casts it", async () => {
    const s = await setup(() => EDGE_CHECK("Medicine", "wis"));
    const r = await s.rule(s.tamsin, "I cast Healing Word on Bram");
    expect(r.body.ruling.ruling.verdict, JSON.stringify(r.body.ruling.ruling)).toBe("impossible");
    expect(r.body.ruling.ruling.reason).toMatch(/already at full hit points/);
    const sb1 = (await s.req("GET", `/characters/${s.tamsin.ch.id}/spellbook`, s.tamsin.u.token)).body;
    const r2 = await s.rule(s.tamsin, "I cast Healing Word on Bram anyway");
    expect(r2.body.ruling.ruling.verdict).toBe("feasible");
    const sb2 = (await s.req("GET", `/characters/${s.tamsin.ch.id}/spellbook`, s.tamsin.u.token)).body;
    expect(JSON.stringify(sb2)).not.toBe(JSON.stringify(sb1)); // the insisted cast spends the slot; the refused one didn't
  });
});

describe("playtest round 6: the referee's guards bind the AI DM's own tool calls", () => {
  it("request_check: a sword swing at a foe becomes an attack roll; Mage Hand needs/gets no roll", async () => {
    const { requestCheckTool } = await import("../src/ai/check-tools");
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.rule(s.bram, "I swing my sword at the rats");
    const fight: any = activeCombat(s.campaign.id);
    for (let i = 0; i < 8; i++) {
      const st: any = activeCombat(s.campaign.id);
      if (st.combatants[st.turnIndex].name === "Bram Oakhand") break;
      await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
    }
    const ctx: any = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, db: s.db };
    const foe = fight.combatants.filter((c: any) => !c.isPc).map((c: any) => c.name).at(-1);
    const out = requestCheckTool({ character: "Bram Oakhand", check: "Athletics", dc: 15, reason: `Bram swings his sword at ${foe}` }, ctx, "ai") as any;
    const said = JSON.stringify(out);
    expect(said).not.toMatch(/Athletics check DC 15/);
    expect(said).toMatch(new RegExp(`attack vs ${foe}`));
    expect(out.data.note).toMatch(/attack roll against its AC/);
    const hand = requestCheckTool({ character: "Pip Fizzlewick", check: "Arcana", dc: 13, reason: "Pip uses Mage Hand to grab the giant rat by its tail" }, ctx, "ai") as any;
    expect(hand.data.noRoll).toBe(true);
    expect(hand.data.instruction).toMatch(/Mage Hand can't do that/);
    const lever = requestCheckTool({ character: "Pip Fizzlewick", check: "Arcana", dc: 12, reason: "Mage Hand pulls the lever on the far wall" }, ctx, "ai") as any;
    expect(lever.data.noRoll).toBe(true);
    // A save stays a save.
    const save = requestCheckTool({ character: "Bram Oakhand", check: "Dexterity save", dc: 12, reason: "the rat lunges and Bram swings his shield up" }, ctx, "ai") as any;
    expect(JSON.stringify(save)).toMatch(/(?:dex|Dexterity) save DC 12|already on/i);
  });

  it("cast_spell: Healing Word on a full-HP ally (named in the player's words or args) is not cast", async () => {
    const { aiHealWaste } = await import("../src/ai/tools");
    const s = await setup(() => EDGE_CHECK("Medicine", "wis"));
    const ctx: any = { rng: Math.random, characterId: s.tamsin.ch.id, userId: s.tamsin.u.user.id, campaignId: s.campaign.id, sessionId: s.session.id, db: s.db, playerText: "I cast Healing Word on Bram" };
    expect(aiHealWaste(ctx, s.tamsin.ch.id, "healing-word", "Healing Word", {})).toMatch(/Bram Oakhand is already at full hit points/);
    expect(aiHealWaste({ ...ctx, playerText: "" }, s.tamsin.ch.id, "healing-word", "Healing Word", { target: "myself" })).toMatch(/Tamsin Brightwell is already at full/);
    expect(aiHealWaste({ ...ctx, playerText: "I cast Healing Word on Bram anyway" }, s.tamsin.ch.id, "healing-word", "Healing Word", {})).toBeNull();
    updateCharacterHp(s.db, s.bram.ch.id, -5);
    expect(aiHealWaste(ctx, s.tamsin.ch.id, "healing-word", "Healing Word", {})).toBeNull();
    // Unknown target (no args, spell not in the player's words): no guess.
    expect(aiHealWaste({ ...ctx, playerText: "what now?" }, s.tamsin.ch.id, "healing-word", "Healing Word", {})).toBeNull();
  });
});

describe("playtest round 7: a plain attack in chat starts the outline's fight on the engine", () => {
  it("'I attack the nearest rat' outside a fight starts it; 'I punch him' doesn't", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    const no = await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I punch him in the nose!" });
    expect(no.status).toBeLessThan(300);
    expect(activeCombat(s.campaign.id)).toBeFalsy();
    const r = await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    expect(r.status).toBeLessThan(300);
    const fight: any = activeCombat(s.campaign.id);
    expect(fight).toBeTruthy();
    expect(fight.combatants.filter((c: any) => !c.isPc).map((c: any) => c.monsterSlug)).toEqual(["giant-rat", "giant-rat"]);
    const evs = await s.events(s.dm.token);
    expect(evs.some((e) => e.kind === "dm_world" && /Engine started the fight/.test(e.payload.label))).toBe(true);
  });
});

describe("playtest round 7: in a fight, a plain attack in chat puts the attack card up on the engine", () => {
  it("on the attacker's turn: an attack card vs the rat's AC; off turn: no card", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    const fight: any = activeCombat(s.campaign.id);
    expect(fight).toBeTruthy();
    for (let i = 0; i < 8; i++) {
      const st: any = activeCombat(s.campaign.id);
      if (st.combatants[st.turnIndex].name === "Bram Oakhand") break;
      await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
    }
    const st: any = activeCombat(s.campaign.id);
    const other = st.combatants.find((c: any) => c.isPc && c.name !== "Bram Oakhand");
    const offTurn = other.name === "Nix Quickfingers" ? s.nix : other.name === "Pip Fizzlewick" ? s.pip : s.tamsin;
    await s.req("POST", `/sessions/${s.session.id}/chat`, offTurn.u.token, { message: "I stab the giant rat with my dagger!" });
    const pend0 = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending ?? [];
    expect(pend0.filter((r: any) => r.characterName === other.name && r.ruling?.attack).length).toBe(0);
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the giant rat with my longsword!" });
    const pend = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending ?? [];
    const card = pend.find((r: any) => r.characterName === "Bram Oakhand" && r.ruling?.attack);
    expect(card, JSON.stringify(pend).slice(0, 400)).toBeTruthy();
    expect(card.ruling.attack.targetName).toMatch(/Giant Rat/);
  });
});

describe("playtest round 8: no attack result before the roll resolves; narrate-only turns are capped", () => {
  it("the fight-start turn and the attack-card turn drop hit/miss/damage lines; the card turn is capped", async () => {
    const beats = ["The second rat hisses and circles toward Pip, eyes glinting.", "Grain dust swirls as the scruffy rat circles toward Pip again, teeth bared.", "The cellar echoes with squeaks while the rats circle toward Pip once more."];
    let n = 0;
    const OUTCOME_REPLY = () => `Bram, your steel blade whistles through the damp air, narrowly missing the first rat. ${beats[Math.min(n++, beats.length - 1)]} What do you do?`;
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE }, { dmReply: OUTCOME_REPLY });
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    const fight: any = activeCombat(s.campaign.id);
    expect(fight).toBeTruthy();
    const said = async () => (await s.events(s.dm.token)).filter((e: any) => e.kind === "assistant_message").map((e: any) => String(e.payload?.text ?? ""));
    const first = (await said()).at(-1)!;
    expect(first).not.toMatch(/missing|whistles/);
    expect(first).toMatch(/circles toward Pip/);
    for (let i = 0; i < 8; i++) {
      const st: any = activeCombat(s.campaign.id);
      if (st.combatants[st.turnIndex].name === "Bram Oakhand") break;
      await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
    }
    const before = s.llm.calls.length;
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the giant rat with my longsword!" });
    const dmCalls = s.llm.calls.slice(before).filter((c) => !c.system.startsWith("You are the REFEREE"));
    expect(dmCalls.length).toBeGreaterThan(0);
    // Round 9: the tools stay in the prompt (same cached prefix as every fight turn); the token cap still applies.
    expect(dmCalls[0].maxTokens).toBe(NARRATE_ONLY_MAX_TOKENS);
    const second = (await said()).at(-1)!;
    expect(second).not.toMatch(/missing/);
    expect(second).toMatch(/circles? toward Pip/);
  });
});

/** Round 9 helper: run the fight until it's this PC's turn. */
async function untilTurn(s: Awaited<ReturnType<typeof setup>>, name: string) {
  const fight: any = activeCombat(s.campaign.id);
  for (let i = 0; i < 10; i++) {
    const st: any = activeCombat(s.campaign.id);
    if (st.combatants[st.turnIndex].name === name) return st;
    await s.req("POST", `/combat/${fight.id}/next`, s.dm.token, {});
  }
  throw new Error(`${name} never came up`);
}

describe("playtest round 9: spells typed in chat go through the engine", () => {
  it("Fire Bolt on Pip's turn puts up a spell attack card vs the rat's AC (spell attack bonus, 1d10 fire); off turn there's no card", async () => {
    const s = await setup(() => EDGE_CHECK("Arcana", "int"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE }, { dmReply: () => "Pip's spark hits the rat squarely and it burns. The cellar fills with smoke — what next?" });
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    expect(activeCombat(s.campaign.id)).toBeTruthy();
    await untilTurn(s, "Bram Oakhand");
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.pip.u.token, { message: "I cast Fire Bolt at the rat!" });
    let pend = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending ?? [];
    expect(pend.filter((r: any) => r.characterName === "Pip Fizzlewick" && r.ruling?.attack).length).toBe(0);
    await untilTurn(s, "Pip Fizzlewick");
    const before = s.llm.calls.length;
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.pip.u.token, { message: "I cast Fire Bolt at the rat!" });
    pend = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending ?? [];
    const card = pend.find((r: any) => r.characterName === "Pip Fizzlewick" && r.ruling?.attack);
    expect(card, JSON.stringify(pend).slice(0, 400)).toBeTruthy();
    expect(card.ruling.attack.weapon).toBe("Fire Bolt");
    expect(card.ruling.attack.targetName).toMatch(/Giant Rat/);
    expect(card.ruling.attack.damage).toBe("1d10");
    expect(card.ruling.attack.damageType).toBe("fire");
    const pip: any = getCharacter(s.db, s.pip.ch.id);
    const intMod = Math.floor(((pip.sheet.abilities?.int ?? 10) - 10) / 2);
    expect(card.ruling.attack.attackBonus).toBe(intMod + 2);
    // The DM only narrates the attempt: no hit before the roll.
    const dmCalls = s.llm.calls.slice(before).filter((c) => !c.system.startsWith("You are the REFEREE"));
    expect(dmCalls[0].maxTokens).toBe(NARRATE_ONLY_MAX_TOKENS);
    expect(dmCalls[0].user).toMatch(/Fire Bolt attack vs Giant Rat/);
    const said = (await s.events(s.dm.token)).filter((e: any) => e.kind === "assistant_message").map((e: any) => String(e.payload?.text ?? "")).at(-1)!;
    expect(said).not.toMatch(/hits the rat squarely/);
  });

  it("Sacred Flame rolls the rat's Dexterity save on the engine and applies the damage; the question about it doesn't cast", async () => {
    const s = await setup(() => EDGE_CHECK("Religion", "wis"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    await untilTurn(s, "Tamsin Brightwell");
    const q0 = (await s.events(s.dm.token)).length;
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.tamsin.u.token, { message: "What does Sacred Flame do?" });
    expect((await s.events(s.dm.token)).slice(q0).some((e: any) => e.kind === "tool_result" && e.payload?.by === "engine")).toBe(false);
    const before = s.llm.calls.length;
    const e0 = (await s.events(s.dm.token)).length;
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.tamsin.u.token, { message: "I cast Sacred Flame at the rat!" });
    const evs = (await s.events(s.dm.token)).slice(e0);
    const engine = evs.find((e: any) => e.kind === "tool_result" && e.payload?.by === "engine" && e.payload?.name === "cast_spell");
    expect(engine, JSON.stringify(evs.map((e: any) => e.kind))).toBeTruthy();
    const lines: string[] = engine.payload.result.data.lines;
    expect(lines.join(" ")).toMatch(/Giant Rat/);
    const dmCalls = s.llm.calls.slice(before).filter((c) => !c.system.startsWith("You are the REFEREE"));
    expect(dmCalls[0].maxTokens).toBe(NARRATE_ONLY_MAX_TOKENS);
    expect(dmCalls[0].user).toMatch(/already rolled Giant Rat \d+'s saving throw/);
    expect(dmCalls[0].user).toMatch(/Result: Giant Rat \d+ (is unharmed|takes \d+ damage and is still up|drops)/);
  });
});

describe("playtest round 9: the DM prompt prefix is the same every turn of a mode", () => {
  it("a normal fight turn, a rules question and an engine-narration turn send the same head and lead with the same tools in the same order", async () => {
    // A window with room for every schema (a full 16k one drops the largest optional schemas, turn by turn).
    const prevCtx = process.env.TF_NUM_CTX;
    process.env.TF_NUM_CTX = "32768";
    cleanups.push(() => (prevCtx === undefined ? delete process.env.TF_NUM_CTX : (process.env.TF_NUM_CTX = prevCtx)));
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE });
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    await untilTurn(s, "Bram Oakhand");
    const dmFirst = async (who: any, message: string) => {
      const before = s.llm.calls.length;
      await s.req("POST", `/sessions/${s.session.id}/chat`, who.u.token, { message });
      return s.llm.calls.slice(before).find((c) => !c.system.startsWith("You are the REFEREE"))!;
    };
    const plain = await dmFirst(s.bram, "I look around the cellar for anything useful.");
    const info = await dmFirst(s.pip, "How does Mage Hand work?");
    const card = await dmFirst(s.bram, "I attack the giant rat with my longsword!");
    // The fight's base tools (core + combat + map + memory) lead every request in the same order; a normal turn
    // may append situational ones after them, which leaves the cached prefix intact.
    expect(info.tools).toBeGreaterThan(20);
    expect(card.toolNames).toBe(info.toolNames);
    expect(plain.toolNames.startsWith(info.toolNames)).toBe(true);
    expect(info.toolNames).toMatch(/apply_damage.*next_turn/);
    expect(info.system).toBe(plain.system);
    expect(card.system).toBe(plain.system);
  });
});

describe("playtest round 10: an attack or a spell out of turn gets a fixed engine line, no model call", () => {
  it("Pip's Fire Bolt and Nix's stab on Bram's turn: 'hold that thought — it's Bram Oakhand's turn', no DM call, no card", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE }, { dmReply: () => "Pip's spark hits the rat squarely. What next?" });
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    await untilTurn(s, "Bram Oakhand");
    const said = async () => (await s.events(s.dm.token)).filter((e: any) => e.kind === "assistant_message").map((e: any) => String(e.payload?.text ?? "")).at(-1);
    for (const [who, msg] of [[s.pip, "I cast Fire Bolt at the rat!"], [s.nix, "I stab the giant rat with my dagger!"]] as const) {
      const before = s.llm.calls.length;
      const r = await s.req("POST", `/sessions/${s.session.id}/chat`, who.u.token, { message: msg });
      expect(r.status).toBeLessThan(300);
      expect(s.llm.calls.length).toBe(before);
      expect(await said()).toBe(`${who.ch.name.split(" ")[0]}, hold that thought — it's Bram Oakhand's turn.`);
    }
    const pend = (await s.req("GET", `/sessions/${s.session.id}/rulings`, s.dm.token)).body.pending ?? [];
    expect(pend.filter((r: any) => r.ruling?.attack && r.characterName !== "Bram Oakhand").length).toBe(0);
  });
});

describe("playtest round 11: the fight's tool prefix extends the exploring one (the cached prefix survives a fight starting)", () => {
  it("a rules question in a fight offers the exploring base tools first, in the same order, then the combat/map ones", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE }, { dmReply: () => "The rat squeaks. What next?" });
    const ask = async (who: any, q: string) => {
      const n = s.llm.calls.length;
      await s.req("POST", `/sessions/${s.session.id}/chat`, who.u.token, { message: q });
      return s.llm.calls.slice(n).find((c) => c.tools > 0)!.toolNames.split(",");
    };
    const explore = await ask(s.pip, "How does Mage Hand work?");
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    await untilTurn(s, "Bram Oakhand");
    const fight = await ask(s.tamsin, "What does Sacred Flame do?");
    expect(fight.length).toBeGreaterThan(explore.length);
    expect(fight.slice(0, explore.length)).toEqual(explore);
  });
  it("the out-of-turn line uses a plain apostrophe after a name ending in s", async () => {
    const s = await setup(() => EDGE_CHECK("Athletics", "str"), { dmMode: "ai_outline", outlineMarkdown: OUTLINE }, { dmReply: () => "The rat squeaks." });
    await s.req("POST", `/sessions/${s.session.id}/chat`, s.bram.u.token, { message: "I attack the nearest rat with my longsword!" });
    await untilTurn(s, "Nix Quickfingers");
    const r = await s.req("POST", `/sessions/${s.session.id}/chat`, s.pip.u.token, { message: "I cast Fire Bolt at the rat!" });
    expect(r.body.assistantText).toBe("Pip, hold that thought — it's Nix Quickfingers' turn.");
  });
});
