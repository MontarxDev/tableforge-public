/**
 * Phase 5 Utility: character import/export + pregens, PDF sheet / recap, equip → AC, stand from
 * Prone, encounter builder (XP budget), homebrew (monster/item/spell), notes → scene cards.
 * Every mechanic here is the engine's; the LLM is never asked.
 */
import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import {
  armorClassFromGear,
  setEquipped,
  parseCharacterImport,
  exportCharacter,
  notesToSceneCards,
  buildOneShot,
  parseMonsterMention,
  validateHomebrew,
  encounterPreview,
  suggestEncounter,
  standUpCost,
  getEntity,
  listEntities,
  TUTORIAL_PREGENS,
  modOf,
  removeCondition,
  spendMovement,
  type ArmorData,
  type BuilderFoe,
  type HomebrewKind,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { getCampaign, listCampaignMembers } from "../services/campaigns.js";
import * as characterService from "../services/characters.js";
import { createFromBuilder } from "../services/creation.js";
import { appendEvent, listEvents } from "../services/event-log.js";
import { getSession } from "../services/sessions.js";
import { codexFor } from "../services/codex.js";
import { tableCanon } from "../services/canon.js";
import { partyLevels } from "../services/adventures.js";
import { editionOf } from "../catalog/edition-check.js";
import * as combatService from "../services/combat.js";
import { withSpeeds } from "../services/combat-art.js";
import { PdfDoc } from "../services/pdf.js";
import { recordCombat } from "./table.js";

function ensureTables(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS homebrew (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, kind TEXT NOT NULL, slug TEXT NOT NULL, name TEXT NOT NULL, data_json TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(campaign_id, kind, slug))`);
  db.$client.exec(`CREATE TABLE IF NOT EXISTS scene_cards (campaign_id TEXT PRIMARY KEY, cards_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
}

export function listHomebrew(db: Db, campaignId: string, kind?: string) {
  ensureTables(db);
  const rows = (kind ? db.$client.prepare(`SELECT * FROM homebrew WHERE campaign_id = ? AND kind = ? ORDER BY name`).all(campaignId, kind) : db.$client.prepare(`SELECT * FROM homebrew WHERE campaign_id = ? ORDER BY kind, name`).all(campaignId)) as any[];
  return rows.map((r) => ({ id: r.id, kind: r.kind, slug: r.slug, name: r.name, data: JSON.parse(r.data_json), createdAt: r.created_at }));
}

const cap = (s: string) => s.replace(/(^|[-\s])(\w)/g, (_m, a, b) => (a === "-" ? " " : a) + b.toUpperCase());

export function createUtilityRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  ensureTables(db);
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const isDm = (campaignId: string, userId: string) => characterService.isCampaignDm(db, campaignId, userId);
  const armorLookup = (catalogId: string, campaignId: string) => {
    const hb = new Map(listHomebrew(db, campaignId, "item").map((h) => [h.slug, h.data]));
    return (slug: string): ArmorData | null => {
      if (hb.has(slug)) return hb.get(slug);
      try {
        return getEntity(registry.get(catalogId).index, catalogId, "item", slug).data as any;
      } catch {
        return null;
      }
    };
  };
  const recomputeAc = (chId: string) => {
    const ch = characterService.getCharacter(db, chId)!;
    const r = armorClassFromGear(ch.sheet, armorLookup(ch.catalogId, ch.campaignId));
    const sheet = characterService.saveSheet(db, chId, { ...ch.sheet, ac: r.ac });
    return { sheet, ac: r };
  };

  app.get("/campaigns/:id/members", auth, (c) => {
    const id = c.req.param("id");
    if (!isDm(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return c.json({ members: listCampaignMembers(db, id) });
  });

  app.post("/campaigns/:id/characters/:cid/reassign", auth, async (c) => {
    const campaignId = c.req.param("id");
    const userId = c.get("userId");
    if (!isDm(campaignId, userId)) return c.json({ error: "DM only" }, 403);
    const ch = characterService.getCharacter(db, c.req.param("cid"));
    if (!ch || ch.campaignId !== campaignId) return c.json({ error: "Character not found" }, 404);
    const body = await c.req.json<{ toUserId?: string }>().catch(() => ({}) as { toUserId?: string });
    const toUserId = String(body.toUserId ?? "").trim();
    if (!toUserId) return c.json({ error: "Pick a player to give this seat to" }, 400);
    const members = listCampaignMembers(db, campaignId);
    if (!members.some((m) => m.userId === toUserId)) return c.json({ error: "That person is not at this table" }, 400);
    const next = characterService.setCharacterOwner(db, ch.id, toUserId);
    return c.json({ character: next });
  });

  /* ---------------- pregens + import/export ---------------- */
  app.get("/pregens", (c) => c.json({ pregens: TUTORIAL_PREGENS.map(({ id, name, role, blurb, caster, portrait }) => ({ id, name, role, blurb, caster, portrait })) }));

  app.post("/campaigns/:id/characters/pregen", auth, async (c) => {
    const body = await c.req.json<{ pregenId?: string; name?: string }>().catch(() => ({}) as any);
    const p = TUTORIAL_PREGENS.find((x) => x.id === body.pregenId);
    if (!p) return c.json({ error: "Unknown pregen" }, 400);
    try {
      const ch = createFromBuilder(db, registry, c.req.param("id"), c.get("userId"), { ...p.build, name: String(body.name || p.name).slice(0, 60) });
      return c.json(ch, 201);
    } catch (e: any) {
      return c.json({ error: e.errors?.[0] ?? e.message ?? "Failed" }, 400);
    }
  });

  app.post("/campaigns/:id/characters/import", auth, async (c) => {
    const campaignId = c.req.param("id");
    const campaign = getCampaign(db, campaignId);
    if (!campaign) return c.json({ error: "Not found" }, 404);
    const body = await c.req.json<any>().catch(() => null);
    let im;
    try {
      im = parseCharacterImport(body?.data ?? body);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
    const { index } = registry.get(campaign.catalogId);
    const has = (type: any, slug?: string) => {
      if (!slug) return false;
      try {
        getEntity(index, campaign.catalogId, type, slug);
        return true;
      } catch {
        return false;
      }
    };
    const warnings = [...im.warnings];
    if (!has("class", im.classSlug)) return c.json({ error: `Class "${im.classSlug}" isn't in this table's rules (${campaign.catalogId})` }, 400);
    let species = im.speciesSlug;
    if (species && !has("species", species)) {
      const base = species.split("-").find((p) => has("species", p));
      warnings.push(`Species "${species}" not in the SRD — ${base ? `using ${base}` : "using human"}.`);
      species = base ?? "human";
    }
    const bg = im.backgroundSlug && has("background", im.backgroundSlug) ? im.backgroundSlug : undefined;
    const inventory: any[] = [];
    for (const it of im.inventory ?? []) {
      if (has("item", it.slug)) inventory.push({ slug: getEntity(index, campaign.catalogId, "item", it.slug).slug, name: it.name, qty: it.qty, equipped: it.equipped });
      else warnings.push(`Skipped non-SRD item "${it.name}".`);
    }
    try {
      const ch = characterService.createCharacter(db, registry, {
        campaignId,
        ownerUserId: c.get("userId"),
        name: im.name,
        classSlug: im.classSlug,
        level: Math.max(1, Math.min(20, im.level)),
        maxHp: Math.max(1, im.maxHp),
        currentHp: im.currentHp ?? im.maxHp,
        ac: im.ac ?? 10,
        abilities: im.abilities,
        gold: im.gold,
        inventory,
        srd: { speciesSlug: species, backgroundSlug: bg, skills: im.skills?.length ? im.skills.map(cap) : undefined },
      });
      const out = inventory.some((i) => i.equipped) || im.ac == null ? recomputeAc(ch.id) : null;
      return c.json({ character: characterService.getCharacter(db, ch.id), source: im.source, warnings, ac: out?.ac ?? null }, 201);
    } catch (e: any) {
      return c.json({ error: e.errors?.[0] ?? e.message ?? "Import failed", warnings }, 400);
    }
  });

  app.get("/characters/:id/export", auth, (c) => {
    const ch = characterService.getCharacter(db, c.req.param("id"));
    if (!ch) return c.json({ error: "Not found" }, 404);
    if (ch.ownerUserId !== c.get("userId") && !isDm(ch.campaignId, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    c.header("content-disposition", `attachment; filename="${ch.name.replace(/[^\w-]+/g, "_")}.tfchar.json"`);
    return c.json(exportCharacter(ch));
  });

  /* ---------------- equip → AC, stand from prone ---------------- */
  app.post("/characters/:id/equip", auth, async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json<{ slug?: string; equipped?: boolean; sessionId?: string }>().catch(() => ({}) as any);
    try {
      characterService.assertCanEditCharacter(db, id, c.get("userId"));
      const ch = characterService.getCharacter(db, id)!;
      const look = armorLookup(ch.catalogId, ch.campaignId);
      characterService.saveSheet(db, id, setEquipped(ch.sheet, String(body.slug), body.equipped !== false, look));
      const r = recomputeAc(id);
      if (body.sessionId) appendEvent(db, body.sessionId, "equip_change", { characterId: id, slug: body.slug, equipped: body.equipped !== false, ac: r.ac.ac, breakdown: r.ac.parts });
      return c.json({ sheet: r.sheet, ac: r.ac });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, e?.message === "Not allowed" ? 403 : 400);
    }
  });

  app.get("/characters/:id/ac", auth, (c) => {
    const ch = characterService.getCharacter(db, c.req.param("id"));
    if (!ch) return c.json({ error: "Not found" }, 404);
    return c.json(armorClassFromGear(ch.sheet, armorLookup(ch.catalogId, ch.campaignId)));
  });

  app.post("/characters/:id/stand", auth, async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json<{ sessionId?: string }>().catch(() => ({}) as any);
    try {
      characterService.assertCanEditCharacter(db, id, c.get("userId"));
      const ch = characterService.getCharacter(db, id)!;
      if (!(ch.sheet.conditions ?? []).includes("prone")) return c.json({ error: `${ch.name} isn't prone` }, 409);
      const sheet = characterService.characterRemoveCondition(db, id, "prone");
      const cost = standUpCost(ch.sheet.speed);
      // In a fight, standing costs half Speed on the tracker.
      for (const st of combatService.listCombats()) {
        if (st.status !== "ended" && st.combatants.some((x: any) => x.id === id)) {
          try {
            combatService.mutateCombat(st.id, (s) => {
              const r = removeCondition(s, id, "prone");
              try {
                return spendMovement(r, id, cost);
              } catch {
                return r;
              }
            });
          } catch {
            /* fight just ended */
          }
        }
      }
      if (body.sessionId) appendEvent(db, body.sessionId, "condition_change", { characterId: id, action: "remove", slug: "prone", reason: `stood up (${cost} ft of movement)` });
      return c.json({ sheet, movementCost: cost });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, e?.message === "Not allowed" ? 403 : 400);
    }
  });

  /* ---------------- PDFs ---------------- */
  app.get("/characters/:id/sheet.pdf", auth, (c) => {
    const ch = characterService.getCharacter(db, c.req.param("id"));
    if (!ch) return c.json({ error: "Not found" }, 404);
    if (ch.ownerUserId !== c.get("userId") && !isDm(ch.campaignId, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    const s = ch.sheet;
    const campaign = getCampaign(db, ch.campaignId);
    const pdf = new PdfDoc(`${ch.name} - character sheet`);
    pdf.text(ch.name, { size: 24, font: "F2", color: [0.35, 0.12, 0.04] });
    pdf.text(`${cap(s.speciesSlug ?? "human")} ${((s.classes?.length ?? 0) > 1 ? s.classes!.map((x: any) => `${cap(x.slug)} ${x.level}`).join(" / ") : `${cap(s.classSlug)} ${s.level}`)}${s.backgroundSlug ? ` - ${cap(s.backgroundSlug)}` : ""} - ${campaign?.name ?? ""}`, { size: 11, font: "F3" });
    pdf.gap(4);
    const ac = armorClassFromGear(s, armorLookup(ch.catalogId, ch.campaignId));
    pdf.grid([["Armor Class", String(s.ac)], ["Hit Points", `${s.currentHp} / ${s.maxHp}`], ["Speed", `${s.speed ?? 30} ft`], ["Proficiency", `+${s.proficiencyBonus ?? 2}`], ["Hit Die", `d${s.hitDie ?? 8}`], ["Coins", `${(s.gold ?? 0).toFixed(2).replace(/\.00$/, "")} gp`]]);
    pdf.para(`AC: ${ac.parts.join(" + ")}`, { size: 9 });
    pdf.heading("Abilities");
    pdf.grid((["str", "dex", "con", "int", "wis", "cha"] as const).map((a) => [a.toUpperCase(), `${s.abilities?.[a] ?? 10} (${modOf(s.abilities?.[a] ?? 10) >= 0 ? "+" : ""}${modOf(s.abilities?.[a] ?? 10)})`] as [string, string]), 6);
    if (s.savingThrows?.length) pdf.para(`Saving throws: ${s.savingThrows.map(cap).join(", ")}`);
    if (s.skills?.length) pdf.para(`Skills: ${s.skills.map(cap).join(", ")}${s.expertise?.length ? ` (expertise: ${s.expertise.map(cap).join(", ")})` : ""}`);
    if (s.feats?.length) pdf.para(`Feats: ${s.feats.map(cap).join(", ")}`);
    if (s.conditions?.length) pdf.para(`Conditions: ${s.conditions.map(cap).join(", ")}`);
    pdf.heading("Equipment");
    for (const i of s.inventory ?? []) pdf.para(`${i.equipped ? "[worn] " : ""}${i.name}${i.qty > 1 ? ` x${i.qty}` : ""}${i.note ? ` - ${i.note}` : ""}`, { size: 10, indent: 8 });
    if (!(s.inventory ?? []).length) pdf.para("(nothing carried)", { size: 10 });
    const book: any = s.spellbook;
    const spells = [...(book?.cantrips ?? []), ...(book?.prepared ?? book?.known ?? []), ...(s.spells ?? [])];
    if (spells.length) {
      pdf.heading("Spells");
      pdf.para([...new Set(spells.map((x: any) => cap(String(x))))].join(", "), { size: 10 });
    }
    pdf.gap(10);
    pdf.para("Rules text: SRD 5.2.1 (CC BY 4.0, Wizards of the Coast). Generated offline by Tableforge.", { size: 8, font: "F3" });
    c.header("content-type", "application/pdf");
    c.header("content-disposition", `inline; filename="${ch.name.replace(/[^\w-]+/g, "_")}-sheet.pdf"`);
    return c.body(new Uint8Array(pdf.toBuffer()));
  });

  app.get("/sessions/:id/recap.pdf", auth, (c) => {
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Not found" }, 404);
    const campaign = getCampaign(db, session.campaignId);
    const dm = isDm(session.campaignId, c.get("userId"));
    const recap = codexFor(db)?.recapFor(session.id, { isDm: false }) ?? null;
    const pdf = new PdfDoc(`${campaign?.name ?? "Session"} - recap`);
    pdf.text(campaign?.name ?? "Session recap", { size: 22, font: "F2", color: [0.35, 0.12, 0.04] });
    pdf.text(`Session of ${new Date(session.createdAt).toLocaleDateString("en-US", { dateStyle: "long" })}`, { size: 11, font: "F3" });
    if (recap) {
      pdf.heading(recap.title || "Previously on...");
      for (const b of recap.beats ?? []) {
        pdf.text(b.title, { size: 12, font: "F2" });
        pdf.para(b.text, { size: 10.5 });
        pdf.gap(4);
      }
    }
    pdf.heading("What the table knows");
    const facts = tableCanon(db, session.campaignId).slice(-40);
    if (facts.length) for (const f of facts) pdf.para(`- ${f.text}`, { size: 10, indent: 6 });
    else pdf.para("(no recorded facts yet)", { size: 10 });
    pdf.heading("The story so far");
    const evs = listEvents(db, session.id).filter((e) => e.kind === "assistant_message" || e.kind === "player_message");
    for (const e of evs.slice(-60)) {
      const t = String(e.payload?.text ?? "").trim();
      if (!t) continue;
      pdf.para(e.kind === "player_message" ? `> ${t}` : t, { size: 10, font: e.kind === "player_message" ? "F3" : "F1" });
      pdf.gap(2);
    }
    pdf.gap(8);
    pdf.para(`${dm ? "DM copy" : "Player copy"} - secrets the party hasn't found are never printed.`, { size: 8, font: "F3" });
    c.header("content-type", "application/pdf");
    c.header("content-disposition", `inline; filename="recap-${session.id.slice(0, 8)}.pdf"`);
    return c.body(new Uint8Array(pdf.toBuffer()));
  });

  /* ---------------- encounter builder ---------------- */
  const monsterPool = (campaignId: string, catalogId: string) => {
    const srd = listEntities(registry.get(catalogId).index, "monster")
      .filter((e) => e.catalogId === catalogId)
      .map((e) => ({ slug: e.slug, name: e.name, xp: Number((e.data as any).xp) || 0, cr: String((e.data as any).cr ?? ""), ac: Number((e.data as any).ac) || 10, hp: Number((e.data as any).hp) || 1, dex: Number((e.data as any).abilities?.dex) || 10, homebrew: false }));
    const hb = listHomebrew(db, campaignId, "monster").map((h) => ({ slug: h.slug, name: h.name, xp: Number(h.data.xp) || 0, cr: String(h.data.cr ?? ""), ac: Number(h.data.ac) || 10, hp: Number(h.data.hp) || 1, dex: 10, homebrew: true }));
    return [...hb, ...srd];
  };
  const resolveFoes = (campaignId: string, catalogId: string, list: Array<{ slug?: string; name?: string; count?: number }>) => {
    const pool = monsterPool(campaignId, catalogId);
    const out: Array<BuilderFoe & { ac: number; hp: number; dex: number }> = [];
    const missing: string[] = [];
    for (const m of list ?? []) {
      const want = String(m.slug ?? m.name ?? "").toLowerCase().trim();
      const hit = pool.find((p) => p.slug === want) ?? pool.find((p) => p.name.toLowerCase() === want) ?? pool.filter((p) => p.name.toLowerCase().startsWith(want + " ") || p.name.toLowerCase().startsWith(want)).sort((a, b) => a.xp - b.xp)[0] ?? pool.find((p) => p.slug.includes(want.replace(/\s+/g, "-")));
      if (!hit) { missing.push(want); continue; }
      const n = Math.max(1, Math.min(20, Number(m.count) || 1));
      const prev = out.find((o) => o.slug === hit.slug);
      if (prev) prev.count += n;
      else out.push({ slug: hit.slug, name: hit.name, xp: hit.xp, count: n, homebrew: hit.homebrew, ac: hit.ac, hp: hit.hp, dex: hit.dex });
    }
    return { foes: out, missing };
  };
  const levelsOf = (campaignId: string, body: any) => (Array.isArray(body?.levels) && body.levels.length ? body.levels.map((n: any) => Math.max(1, Math.min(20, Number(n) || 1))) : partyLevels(db, campaignId));

  app.get("/campaigns/:id/encounter/monsters", auth, (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isDm(campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const q = String(c.req.query("q") ?? "").toLowerCase();
    const pool = monsterPool(campaign.id, campaign.catalogId).filter((m) => !q || m.name.toLowerCase().includes(q)).slice(0, 60);
    return c.json({ monsters: pool });
  });
  app.post("/campaigns/:id/encounter/preview", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isDm(campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    const levels = levelsOf(campaign.id, body);
    const { foes, missing } = resolveFoes(campaign.id, campaign.catalogId, body.monsters ?? []);
    return c.json({ ...encounterPreview(foes, levels), foes, missing, levels });
  });
  app.post("/campaigns/:id/encounter/suggest", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isDm(campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    const levels = levelsOf(campaign.id, body);
    const d = ["easy", "medium", "hard", "deadly"].includes(body.difficulty) ? body.difficulty : "medium";
    let pool = monsterPool(campaign.id, campaign.catalogId);
    if (Array.isArray(body.from) && body.from.length) pool = resolveFoes(campaign.id, campaign.catalogId, body.from.map((n: string) => ({ name: n }))).foes as any;
    else if (body.theme) pool = pool.filter((m) => m.name.toLowerCase().includes(String(body.theme).toLowerCase()));
    const foes = suggestEncounter(pool, levels, d);
    return c.json({ ...encounterPreview(foes, levels), foes, levels, difficulty: d });
  });
  app.post("/campaigns/:id/encounter/start", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isDm(campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    const session = body.sessionId ? getSession(db, body.sessionId) : null;
    if (!session || session.campaignId !== campaign.id) return c.json({ error: "sessionId required" }, 400);
    const { foes, missing } = resolveFoes(campaign.id, campaign.catalogId, body.monsters ?? []);
    if (!foes.length) return c.json({ error: "No monsters", missing }, 400);
    const d20 = () => 1 + Math.floor(Math.random() * 20);
    const pcs = characterService.listCharactersForCampaign(db, campaign.id).map((ch) => ({ id: ch.id, name: ch.name, initiative: d20() + modOf(ch.sheet.abilities?.dex ?? 10), hp: ch.sheet.currentHp, maxHp: ch.sheet.maxHp, isPc: true }));
    const mons = foes.flatMap((f) => Array.from({ length: f.count }, (_v, i) => ({ id: `m-${randomUUID().slice(0, 8)}`, name: f.count > 1 ? `${f.name} ${i + 1}` : f.name, initiative: d20() + modOf(f.dex), hp: f.hp, maxHp: f.hp, isPc: false, monsterSlug: f.homebrew ? null : f.slug, ac: f.ac } as any)));
    const state = combatService.startCombat(session.id, withSpeeds(db, campaign.id, [...pcs, ...mons]) as any);
    recordCombat(db, campaign.id, state);
    const levels = partyLevels(db, campaign.id);
    const pv = encounterPreview(foes, levels);
    appendEvent(db, session.id, "encounter_built", { foes: foes.map((f) => `${f.count}x ${f.name}`), xp: pv.totalXp, rating: pv.rating, combatId: state.id });
    return c.json({ combat: state, ...pv, missing }, 201);
  });

  /* ---------------- homebrew ---------------- */
  app.get("/campaigns/:id/homebrew", auth, (c) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    return c.json({ homebrew: listHomebrew(db, id, c.req.query("kind") || undefined) });
  });
  app.post("/campaigns/:id/homebrew", auth, async (c) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isDm(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<{ kind?: HomebrewKind; data?: any }>().catch(() => ({}) as any);
    const v = validateHomebrew(body.kind as HomebrewKind, body.data ?? {});
    if (!v.ok) return c.json({ error: v.errors[0], errors: v.errors }, 400);
    const row = { id: randomUUID(), slug: v.value.slug, name: v.value.name };
    db.$client
      .prepare(`INSERT INTO homebrew (id, campaign_id, kind, slug, name, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(campaign_id, kind, slug) DO UPDATE SET name = excluded.name, data_json = excluded.data_json`)
      .run(row.id, id, body.kind, row.slug, row.name, JSON.stringify(v.value), new Date().toISOString());
    return c.json({ homebrew: listHomebrew(db, id, body.kind).find((h) => h.slug === row.slug) }, 201);
  });
  app.delete("/campaigns/:id/homebrew/:hbId", auth, (c) => {
    const id = c.req.param("id");
    if (!isDm(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    db.$client.prepare(`DELETE FROM homebrew WHERE campaign_id = ? AND id = ?`).run(id, c.req.param("hbId"));
    return c.json({ ok: true });
  });

  /* ---------------- notes → scene cards ---------------- */
  app.get("/campaigns/:id/scene-cards", auth, (c) => {
    const id = c.req.param("id");
    if (!isDm(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const row = db.$client.prepare(`SELECT cards_json FROM scene_cards WHERE campaign_id = ?`).get(id) as any;
    return c.json({ cards: row ? JSON.parse(row.cards_json) : [] });
  });
  app.post("/campaigns/:id/scene-cards/import", auth, async (c) => {
    const id = c.req.param("id");
    const campaign = getCampaign(db, id);
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isDm(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<{ markdown?: string; append?: boolean }>().catch(() => ({}) as any);
    const pool = monsterPool(id, campaign.catalogId);
    const names = pool.map((m) => m.name.toLowerCase()).filter((n) => !n.includes(" ") || n.split(" ").length <= 2);
    const cards = notesToSceneCards(String(body.markdown ?? "").slice(0, 100_000), names).map((card) => {
      const enc = resolveFoes(id, campaign.catalogId, card.monsters.map((m) => parseMonsterMention(m)));
      const pv = encounterPreview(enc.foes, partyLevels(db, id));
      return { id: randomUUID(), ...card, encounter: enc.foes.length ? { foes: enc.foes.map((f) => ({ slug: f.slug, name: f.name, count: f.count, xp: f.xp })), xp: pv.totalXp, rating: pv.rating } : null };
    });
    const prev = body.append ? ((db.$client.prepare(`SELECT cards_json FROM scene_cards WHERE campaign_id = ?`).get(id) as any)?.cards_json ?? "[]") : "[]";
    const all = [...JSON.parse(prev), ...cards].slice(0, 80);
    db.$client.prepare(`INSERT INTO scene_cards (campaign_id, cards_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET cards_json = excluded.cards_json, updated_at = excluded.updated_at`).run(id, JSON.stringify(all), new Date().toISOString());
    return c.json({ cards: all, imported: cards.length }, 201);
  });


  app.post("/campaigns/:id/prep/one-shot", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isDm(campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    const levels = levelsOf(campaign.id, body);
    const pool = monsterPool(campaign.id, campaign.catalogId);
    const items = listEntities(registry.get(campaign.catalogId).index, "item").filter((e) => e.catalogId === campaign.catalogId) as any[];
    const d = ["easy", "medium", "hard", "deadly"].includes(body.difficulty) ? body.difficulty : "medium";
    const plan = buildOneShot({
      levels,
      pool,
      items,
      edition: editionOf(campaign.catalogId)?.edition === "2014" ? "2014" : "2024",
      difficulty: d,
      theme: typeof body.theme === "string" ? body.theme : undefined,
      kind: body.kind === "individual" ? "individual" : "hoard",
    });
    if (body.saveCards) {
      const cards = plan.scenes.map((s) => ({
        id: randomUUID(),
        title: s.title,
        readAloud: s.readAloud,
        notes: s.notes,
        monsters: (s.encounter?.foes ?? []).map((f) => `${f.count} ${f.name}`),
        tags: ["one-shot"],
        encounter: s.encounter ?? null,
      }));
      const prev = (db.$client.prepare(`SELECT cards_json FROM scene_cards WHERE campaign_id = ?`).get(campaign.id) as any)?.cards_json ?? "[]";
      const all = [...JSON.parse(prev), ...cards].slice(0, 80);
      db.$client.prepare(`INSERT INTO scene_cards (campaign_id, cards_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET cards_json = excluded.cards_json, updated_at = excluded.updated_at`).run(campaign.id, JSON.stringify(all), new Date().toISOString());
      return c.json({ ...plan, cards: all }, 201);
    }
    return c.json(plan, 201);
  });

  return app;
}
