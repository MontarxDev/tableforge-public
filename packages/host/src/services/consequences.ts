import { randomUUID } from "node:crypto";
import {
  applyRepDelta,
  attitudeFor,
  clampNotoriety,
  clampRep,
  clampWanted,
  fameLevel,
  repPriceMultiplier,
  rumorActive,
  subjectKey,
  WANTED_LABEL,
  type RepAttitude,
  type SubjectKind,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { appendEvent } from "./event-log.js";
import { publish } from "./realtime.js";

/** Consequences that stick: reputation per faction/settlement/NPC, deeds & notoriety, rumors, bounties, NPC memory. */
export type Reputation = {
  id: string;
  campaignId: string;
  kind: SubjectKind;
  key: string;
  name: string;
  score: number;
  attitude: RepAttitude;
  wanted: number;
  bountyGp: number;
  bountyReason: string;
  /** private = the DM's secret (players never see it). */
  visibility: "public" | "private";
  notes: string;
  updatedAt: string;
};
export type Deed = {
  id: string;
  campaignId: string;
  sessionId: string | null;
  text: string;
  tags: string[];
  notoriety: number;
  visibility: "public" | "private";
  rumor: string;
  witnesses: string[];
  effects: Array<{ key: string; kind: SubjectKind; name: string; delta: number }>;
  source: "ai" | "dm" | "referee";
  createdAt: string;
};

export function ensureConsequences(db: Db) {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS reputation (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0, wanted INTEGER NOT NULL DEFAULT 0, bounty_gp INTEGER NOT NULL DEFAULT 0, bounty_reason TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'public', notes TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL,
      UNIQUE (campaign_id, kind, key)
    );
    CREATE TABLE IF NOT EXISTS deeds (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, session_id TEXT, text TEXT NOT NULL, tags_json TEXT NOT NULL DEFAULT '[]',
      notoriety INTEGER NOT NULL DEFAULT 0, visibility TEXT NOT NULL DEFAULT 'public', rumor TEXT NOT NULL DEFAULT '',
      witnesses_json TEXT NOT NULL DEFAULT '[]', effects_json TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL DEFAULT 'ai', created_at TEXT NOT NULL
    );
  `);
}

const repRow = (r: any): Reputation => ({
  id: r.id,
  campaignId: r.campaign_id,
  kind: r.kind,
  key: r.key,
  name: r.name,
  score: r.score,
  attitude: attitudeFor(r.score),
  wanted: r.wanted,
  bountyGp: r.bounty_gp,
  bountyReason: r.bounty_reason,
  visibility: r.visibility === "private" ? "private" : "public",
  notes: r.notes,
  updatedAt: r.updated_at,
});
const deedRow = (r: any): Deed => ({
  id: r.id,
  campaignId: r.campaign_id,
  sessionId: r.session_id,
  text: r.text,
  tags: JSON.parse(r.tags_json),
  notoriety: r.notoriety,
  visibility: r.visibility === "private" ? "private" : "public",
  rumor: r.rumor,
  witnesses: JSON.parse(r.witnesses_json),
  effects: JSON.parse(r.effects_json),
  source: r.source,
  createdAt: r.created_at,
});

export class ConsequenceError extends Error {
  constructor(msg: string, public status = 400) {
    super(msg);
  }
}

const KINDS: SubjectKind[] = ["faction", "settlement", "npc"];
const clean = (s: unknown, n: number) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

export function listReputation(db: Db, campaignId: string): Reputation[] {
  ensureConsequences(db);
  return (db.$client.prepare("SELECT * FROM reputation WHERE campaign_id = ? ORDER BY kind, name").all(campaignId) as any[]).map(repRow);
}
export function listDeeds(db: Db, campaignId: string): Deed[] {
  ensureConsequences(db);
  return (db.$client.prepare("SELECT * FROM deeds WHERE campaign_id = ? ORDER BY created_at DESC").all(campaignId) as any[]).map(deedRow);
}
export function getReputation(db: Db, campaignId: string, id: string) {
  ensureConsequences(db);
  const r = db.$client.prepare("SELECT * FROM reputation WHERE campaign_id = ? AND id = ?").get(campaignId, id);
  return r ? repRow(r) : null;
}
export function findSubject(db: Db, campaignId: string, name: string, kind?: SubjectKind): Reputation | null {
  ensureConsequences(db);
  const key = subjectKey(name);
  if (!key) return null;
  const r = kind
    ? db.$client.prepare("SELECT * FROM reputation WHERE campaign_id = ? AND kind = ? AND key = ?").get(campaignId, kind, key)
    : db.$client.prepare("SELECT * FROM reputation WHERE campaign_id = ? AND key = ? ORDER BY CASE kind WHEN 'npc' THEN 0 WHEN 'settlement' THEN 1 ELSE 2 END").get(campaignId, key);
  return r ? repRow(r) : null;
}

/** Create-or-get a reputation subject (new subjects start Indifferent at 0). */
export function upsertSubject(db: Db, campaignId: string, input: { name: string; kind: SubjectKind; visibility?: "public" | "private" }): Reputation {
  ensureConsequences(db);
  const name = clean(input.name, 80);
  const kind = KINDS.includes(input.kind) ? input.kind : "npc";
  const key = subjectKey(name);
  if (!key) throw new ConsequenceError("Name the faction, settlement or NPC");
  const hit = findSubject(db, campaignId, name, kind);
  if (hit) return hit;
  const id = randomUUID();
  db.$client
    .prepare("INSERT INTO reputation (id, campaign_id, kind, key, name, score, wanted, bounty_gp, visibility, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)")
    .run(id, campaignId, kind, key, name, input.visibility === "private" ? "private" : "public", new Date().toISOString());
  return getReputation(db, campaignId, id)!;
}

export function updateReputation(db: Db, campaignId: string, id: string, patch: Partial<{ name: string; score: number; wanted: number; bountyGp: number; bountyReason: string; visibility: "public" | "private"; notes: string; kind: SubjectKind }>): Reputation {
  const cur = getReputation(db, campaignId, id);
  if (!cur) throw new ConsequenceError("Not found", 404);
  const next = {
    name: patch.name != null ? clean(patch.name, 80) || cur.name : cur.name,
    kind: patch.kind && KINDS.includes(patch.kind) ? patch.kind : cur.kind,
    score: patch.score != null ? clampRep(Number(patch.score)) : cur.score,
    wanted: patch.wanted != null ? clampWanted(Number(patch.wanted)) : cur.wanted,
    bountyGp: patch.bountyGp != null ? Math.max(0, Math.min(1_000_000, Math.round(Number(patch.bountyGp) || 0))) : cur.bountyGp,
    bountyReason: patch.bountyReason != null ? clean(patch.bountyReason, 160) : cur.bountyReason,
    visibility: patch.visibility ? (patch.visibility === "private" ? "private" : "public") : cur.visibility,
    notes: patch.notes != null ? clean(patch.notes, 600) : cur.notes,
  };
  db.$client
    .prepare("UPDATE reputation SET name=?, kind=?, key=?, score=?, wanted=?, bounty_gp=?, bounty_reason=?, visibility=?, notes=?, updated_at=? WHERE id=?")
    .run(next.name, next.kind, subjectKey(next.name), next.score, next.wanted, next.bountyGp, next.bountyReason, next.visibility, next.notes, new Date().toISOString(), id);
  publish(campaignId, { type: "consequences", at: new Date().toISOString() });
  return getReputation(db, campaignId, id)!;
}

export function deleteReputation(db: Db, campaignId: string, id: string) {
  ensureConsequences(db);
  db.$client.prepare("DELETE FROM reputation WHERE campaign_id = ? AND id = ?").run(campaignId, id);
  publish(campaignId, { type: "consequences", at: new Date().toISOString() });
}

export type DeedInput = {
  text: string;
  tags?: string[];
  notoriety?: number;
  public?: boolean;
  rumor?: string;
  witnesses?: string[];
  reputation?: Array<{ name: string; kind?: SubjectKind; delta: number; private?: boolean }>;
  bounty?: { name: string; kind?: SubjectKind; wanted?: number; gp?: number; reason?: string } | null;
};

/** Record a memorable deed and apply its reputation / wanted / bounty consequences (AI tool, referee, or DM). */
export function recordDeed(db: Db, campaignId: string, sessionId: string | null, input: DeedInput, source: Deed["source"] = "ai") {
  ensureConsequences(db);
  const text = clean(input.text, 200);
  if (!text) throw new ConsequenceError("Describe the deed");
  const isPublic = input.public !== false;
  const effects: Deed["effects"] = [];
  for (const r of (input.reputation ?? []).slice(0, 6)) {
    if (!r?.name) continue;
    const subj = upsertSubject(db, campaignId, { name: r.name, kind: (r.kind as SubjectKind) ?? "npc", visibility: r.private ? "private" : "public" });
    const score = applyRepDelta(subj.score, Number(r.delta));
    db.$client.prepare("UPDATE reputation SET score = ?, updated_at = ? WHERE id = ?").run(score, new Date().toISOString(), subj.id);
    effects.push({ key: subj.key, kind: subj.kind, name: subj.name, delta: score - subj.score });
  }
  if (input.bounty?.name) {
    const subj = upsertSubject(db, campaignId, { name: input.bounty.name, kind: input.bounty.kind ?? "settlement" });
    const wanted = clampWanted(input.bounty.wanted ?? Math.max(subj.wanted, 1));
    const gp = Math.max(subj.bountyGp, Math.max(0, Math.min(100_000, Math.round(Number(input.bounty.gp) || 0))));
    db.$client
      .prepare("UPDATE reputation SET wanted = ?, bounty_gp = ?, bounty_reason = ?, updated_at = ? WHERE id = ?")
      .run(wanted, gp, clean(input.bounty.reason ?? text, 160), new Date().toISOString(), subj.id);
  }
  const deed: Deed = {
    id: randomUUID(),
    campaignId,
    sessionId,
    text,
    tags: [...new Set((input.tags ?? []).map((t) => clean(t, 40).toLowerCase()).filter(Boolean))].slice(0, 5),
    notoriety: clampNotoriety(input.notoriety ?? 1),
    visibility: isPublic ? "public" : "private",
    rumor: clean(input.rumor, 240),
    witnesses: [...new Set((input.witnesses ?? []).map((w) => clean(w, 60)).filter(Boolean))].slice(0, 8),
    effects,
    source,
    createdAt: new Date().toISOString(),
  };
  db.$client
    .prepare("INSERT INTO deeds (id, campaign_id, session_id, text, tags_json, notoriety, visibility, rumor, witnesses_json, effects_json, source, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(deed.id, campaignId, sessionId, deed.text, JSON.stringify(deed.tags), deed.notoriety, deed.visibility, deed.rumor, JSON.stringify(deed.witnesses), JSON.stringify(deed.effects), source, deed.createdAt);
  if (sessionId) {
    // Public deeds show in the story feed and recap; secret ones only on the DM's screen ("dm_" events never reach players).
    appendEvent(db, sessionId, isPublic ? "deed" : "dm_deed", { deedId: deed.id, text: deed.text, tags: deed.tags, notoriety: deed.notoriety, rumor: deed.rumor, ...(isPublic ? {} : { private: true }) });
  }
  publish(campaignId, { type: "consequences", at: deed.createdAt });
  return { deed, reputation: effects };
}

export function updateDeed(db: Db, campaignId: string, id: string, patch: Partial<{ text: string; tags: string[]; notoriety: number; visibility: "public" | "private"; rumor: string; witnesses: string[] }>) {
  ensureConsequences(db);
  const r = db.$client.prepare("SELECT * FROM deeds WHERE campaign_id = ? AND id = ?").get(campaignId, id);
  if (!r) throw new ConsequenceError("Not found", 404);
  const d = deedRow(r);
  const next = {
    text: patch.text != null ? clean(patch.text, 200) || d.text : d.text,
    tags: patch.tags ? patch.tags.map((t) => clean(t, 40).toLowerCase()).filter(Boolean).slice(0, 5) : d.tags,
    notoriety: patch.notoriety != null ? clampNotoriety(patch.notoriety) : d.notoriety,
    visibility: patch.visibility ? (patch.visibility === "private" ? "private" : "public") : d.visibility,
    rumor: patch.rumor != null ? clean(patch.rumor, 240) : d.rumor,
    witnesses: patch.witnesses ? patch.witnesses.map((w) => clean(w, 60)).filter(Boolean).slice(0, 8) : d.witnesses,
  };
  db.$client
    .prepare("UPDATE deeds SET text=?, tags_json=?, notoriety=?, visibility=?, rumor=?, witnesses_json=? WHERE id=?")
    .run(next.text, JSON.stringify(next.tags), next.notoriety, next.visibility, next.rumor, JSON.stringify(next.witnesses), id);
  publish(campaignId, { type: "consequences", at: new Date().toISOString() });
  return deedRow(db.$client.prepare("SELECT * FROM deeds WHERE id = ?").get(id));
}
export function deleteDeed(db: Db, campaignId: string, id: string) {
  ensureConsequences(db);
  db.$client.prepare("DELETE FROM deeds WHERE campaign_id = ? AND id = ?").run(campaignId, id);
  publish(campaignId, { type: "consequences", at: new Date().toISOString() });
}

function sessionIndex(db: Db, campaignId: string): Map<string, number> {
  const rows = db.$client.prepare("SELECT id FROM sessions WHERE campaign_id = ? ORDER BY created_at ASC").all(campaignId) as Array<{ id: string }>;
  return new Map(rows.map((r, i) => [r.id, i]));
}

/** What a viewer may see. Players: public subjects (attitude, not the raw score), public deeds, live rumors, public bounties. */
export function consequencesView(db: Db, campaignId: string, viewer: { isDm: boolean }) {
  const reps = listReputation(db, campaignId);
  const deeds = listDeeds(db, campaignId);
  const idx = sessionIndex(db, campaignId);
  const current = Math.max(0, idx.size - 1);
  const visible = (x: { visibility: string }) => viewer.isDm || x.visibility === "public";
  const pubDeeds = deeds.filter((d) => d.visibility === "public");
  const fameTotal = pubDeeds.reduce((a, d) => a + d.notoriety, 0);
  const rumors = pubDeeds
    .filter((d) => d.rumor && rumorActive(d.sessionId ? idx.get(d.sessionId) ?? current : current, current, d.notoriety))
    .slice(0, 6)
    .map((d) => ({ deedId: d.id, text: d.rumor }));
  const memories = (name: string) => {
    const k = subjectKey(name);
    return deeds.filter((d) => visible(d) && (d.witnesses.some((w) => subjectKey(w) === k) || d.effects.some((e) => e.key === k))).map((d) => d.text).slice(0, 4);
  };
  return {
    fame: { total: fameTotal, ...fameLevel(fameTotal) },
    tags: [...new Set(pubDeeds.flatMap((d) => d.tags))].slice(0, 12),
    reputation: reps.filter(visible).map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      attitude: r.attitude,
      wanted: r.wanted,
      wantedLabel: WANTED_LABEL[r.wanted],
      bountyGp: r.bountyGp,
      bountyReason: r.bountyReason,
      memories: r.kind === "npc" ? memories(r.name) : [],
      ...(viewer.isDm ? { score: r.score, visibility: r.visibility, notes: r.notes } : {}),
    })),
    deeds: deeds.filter(visible).map((d) => ({ id: d.id, text: d.text, tags: d.tags, notoriety: d.notoriety, createdAt: d.createdAt, ...(viewer.isDm ? { visibility: d.visibility, rumor: d.rumor, witnesses: d.witnesses, effects: d.effects, source: d.source } : {}) })),
    rumors,
    bounties: reps.filter((r) => visible(r) && (r.wanted > 0 || r.bountyGp > 0)).map((r) => ({ id: r.id, name: r.name, wanted: r.wanted, wantedLabel: WANTED_LABEL[r.wanted], gp: r.bountyGp, reason: r.bountyReason })),
  };
}

/** AI context: how the world sees the party, what NPCs remember, rumors to bring up. DM-level (secrets marked). */
export function consequencesSummary(db: Db, campaignId: string): string {
  const v = consequencesView(db, campaignId, { isDm: true });
  if (!v.reputation.length && !v.deeds.length) return "";
  const lines: string[] = [];
  if (v.reputation.length)
    lines.push(
      "Reputation (SRD attitudes; NPCs act on them — hostile obstruct or refuse, indifferent need persuading, friendly help): " +
        v.reputation
          .map((r: any) => `${r.name} (${r.kind}) ${r.attitude} ${r.score >= 0 ? "+" : ""}${r.score}${r.wanted ? `, party ${r.wantedLabel}${r.bountyGp ? ` (bounty ${r.bountyGp} gp)` : ""}` : ""}${r.visibility === "private" ? " [secret]" : ""}`)
          .join("; ") +
        ".",
    );
  if (v.tags.length) lines.push(`Party notoriety (${v.fame.label}): ${v.tags.map((t) => `"${t}"`).join(", ")}.`);
  const recent = v.deeds.slice(0, 5);
  if (recent.length) lines.push(`Memorable deeds: ${recent.map((d: any) => `${d.text}${d.visibility === "private" ? " [secret]" : ""}`).join("; ")}.`);
  const mem = v.reputation.filter((r: any) => r.memories?.length);
  if (mem.length) lines.push(`NPC memory: ${mem.map((r: any) => `${r.name} remembers ${r.memories.join(" / ")}`).join("; ")}.`);
  if (v.rumors.length) lines.push(`Rumors going around (NPCs may bring one up unprompted, slightly exaggerated): ${v.rumors.map((r) => `"${r.text}"`).join("; ")}.`);
  lines.push("When the party does something memorable, scandalous or heroic that people would talk about, call record_deed (with reputation shifts and, for crimes, a bounty).");
  return lines.join("\n");
}

/** Shop prices follow the keeper's (or the shop's settlement/faction) attitude and the party's wanted level there. */
export function shopRepModifier(db: Db, campaignId: string, shop: { keeper?: string; settlement?: string | null }) {
  ensureConsequences(db);
  const keeperName = String(shop.keeper ?? "").split(/[,(—-]/)[0].trim();
  const keeper = keeperName ? findSubject(db, campaignId, keeperName, "npc") ?? findSubject(db, campaignId, keeperName.split(/\s+/)[0], "npc") : null;
  const place = shop.settlement ? findSubject(db, campaignId, shop.settlement) : null;
  const att = keeper?.attitude ?? place?.attitude ?? null;
  const wanted = Math.max(keeper?.wanted ?? 0, place?.wanted ?? 0);
  if (!att && !wanted) return { mult: 1, refuse: false, reason: null as string | null };
  return repPriceMultiplier(att, wanted);
}

/**
 * Referee consequences feed reputation: a resolved stunt that made a spectacle (fire, a loud noise, wrecked property,
 * alarmed or frightened people) becomes a public deed with a rumor. Quiet or routine rulings return null.
 */
export function deedFromRuling(r: { characterName: string; ruling: { summary: string; verdict: string; effects: Record<string, any[]> }; result?: { outcome: string } | null }): DeedInput | null {
  const outcome = r.result?.outcome ?? "auto";
  if (r.ruling.verdict === "impossible") return null;
  const branch = outcome === "success" || outcome === "auto" ? "success" : outcome === "fail_by_5" ? "failBy5" : "failure";
  const effects = [...(r.ruling.effects.always ?? []), ...(r.ruling.effects[branch] ?? []), ...(branch === "failBy5" ? r.ruling.effects.failure ?? [] : [])];
  let score = 0;
  const witnesses = new Set<string>();
  const tags = new Set<string>();
  for (const e of effects) {
    if (e?.type === "ignite" || (e?.type === "hazard" && e.kind === "fire")) (score += 2), tags.add("fire-starter");
    if (e?.type === "stimulus" && (e.loudness === "loud" || e.loudness === "very_loud")) (score += 1), tags.add(e.kind === "smell" ? "unforgettable smell" : "made a scene");
    if (e?.type === "prop" && (e.state === "broken" || e.state === "burning")) (score += 1), tags.add("property damage");
    if (e?.type === "attitude" && ["alarmed", "frightened", "hostile"].includes(e.attitude)) {
      score += 1;
      if (e.target?.token) witnesses.add(String(e.target.token));
    }
  }
  if (score < 2) return null;
  const did = outcome === "success" || outcome === "auto" ? `${r.characterName} ${r.ruling.summary}` : `${r.characterName} tried to ${r.ruling.summary} — and it went wrong`;
  return {
    text: did.slice(0, 200),
    tags: [...tags].slice(0, 3),
    notoriety: Math.min(3, score >= 4 ? 2 : 1),
    public: true,
    rumor: `Did you hear? ${did.replace(/^./, (c) => c.toUpperCase())}!`.slice(0, 200),
    witnesses: [...witnesses].slice(0, 4),
  };
}
