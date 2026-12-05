import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { bootBackups, createBackup, listBackups, pruneBackups, stageFullRestore, type BackupConfig } from "../src/services/backups";
import { decodeBundle, encodeBundle, exportCampaignBundle, importCampaignBundle } from "../src/services/campaign-bundle";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const cfgOf = (t: { uploadRoot: string }): BackupConfig => ({ root: `${t.uploadRoot}-backups`, uploadRoot: t.uploadRoot, keep: 3, keepPreUpgrade: 2 });

async function table() {
  const t = createTestApp();
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1", name: "The Sunken Bell" });
  const req = (token: string, p: string, method = "GET", body?: unknown) => t.app.request(p, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
  const session = await (await req(dm.token, `/api/campaigns/${campaign.id}/sessions`, "POST")).json();
  const { code } = await (await req(dm.token, `/api/campaigns/${campaign.id}/join-code/current`, "POST")).json();
  await req(player.token, `/api/join`, "POST", { code });
  const brann = await (
    await req(player.token, `/api/campaigns/${campaign.id}/characters`, "POST", {
      name: "Brann",
      abilityMethod: "standard",
      baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
      classSlug: "fighter",
      speciesSlug: "human",
      backgroundSlug: "soldier",
      backgroundBonus: { plus2: "str", plus1: "con" },
      skills: ["Perception", "Survival"],
      speciesSkills: ["Insight"],
      originFeat: "skilled",
      featChoices: { skilled: { skills: ["Arcana", "History", "Persuasion"] } },
    })
  ).json();
  const base = `/api/campaigns/${campaign.id}`;
  await req(dm.token, `${base}/handouts`, "POST", { kind: "map", title: "Bell tower map", imageData: PNG, characterIds: [brann.id], sessionId: session.id });
  if ((await req(dm.token, `${base}/shops`, "POST", { type: "general", name: "Dockside Goods" })).status !== 201) throw new Error("shop");
  await req(dm.token, `/api/characters/${brann.id}/gold`, "POST", { coins: { gp: 40 }, sessionId: session.id });
  return { ...t, dm, player, campaign, session, brann, base, req };
}

const gp = (db: any, id: string) => JSON.parse((db.$client.prepare("SELECT sheet_json FROM characters WHERE id = ?").get(id) as any).sheet_json).coins?.gp;

describe("backups + campaign files", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("online backup copies the DB + uploads with a manifest, and retention prunes old ones", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const cfg = cfgOf(s);
    const m = await createBackup(s.db.$client, cfg, "manual");
    expect(m.campaigns.map((c) => c.name)).toEqual(["The Sunken Bell"]);
    expect(m.uploadFiles).toBeGreaterThanOrEqual(1);
    const copy = new Database(path.join(cfg.root, m.id, "tableforge.db"), { readonly: true });
    expect((copy.prepare("SELECT count(*) n FROM characters").get() as any).n).toBe(1);
    copy.close();
    expect(fs.readdirSync(path.join(cfg.root, m.id, "uploads/private/handouts"))).toHaveLength(1);
    for (let i = 0; i < 4; i++) await createBackup(s.db.$client, cfg, "scheduled");
    await createBackup(s.db.$client, cfg, "pre-upgrade");
    const left = listBackups(cfg);
    expect(left.filter((b) => b.reason !== "pre-upgrade")).toHaveLength(3);
    expect(left.some((b) => b.reason === "pre-upgrade")).toBe(true);
    expect(left.some((b) => b.id === m.id)).toBe(false); // oldest regular one pruned
    expect(pruneBackups(cfg)).toEqual([]);
  });

  it("restores one campaign from a backup live, after a safety backup", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const before = gp(s.db, s.brann.id);
    const { backup } = await (await s.req(s.dm.token, `${s.base}/backups`, "POST")).json();
    expect(backup.reason).toBe("manual");
    await s.req(s.dm.token, `/api/characters/${s.brann.id}/gold`, "POST", { coins: { gp: 500 } });
    expect((await s.req(s.dm.token, `${s.base}/shops`, "POST", { type: "blacksmith", name: "Late Forge" })).status).toBe(201);
    expect((await (await s.req(s.dm.token, `${s.base}/shops?all=1`)).json()).shops).toHaveLength(2);
    expect(gp(s.db, s.brann.id)).toBe(before + 500);
    expect((await s.req(s.player.token, `${s.base}/backups`)).status).toBe(403);
    expect((await s.req(s.player.token, `${s.base}/backups/${backup.id}/restore`, "POST")).status).toBe(403);
    const r = await (await s.req(s.dm.token, `${s.base}/backups/${backup.id}/restore`, "POST")).json();
    expect(r.replaced).toBe(true);
    expect(r.safetyBackup).toMatch(/pre-restore/);
    expect(gp(s.db, s.brann.id)).toBe(before);
    const shops = await (await s.req(s.dm.token, `${s.base}/shops?all=1`)).json();
    expect(shops.shops.map((x: any) => x.name)).toEqual(["Dockside Goods"]);
    // The player's character and membership survive (same instance → same users).
    expect((await s.req(s.player.token, `${s.base}/handouts`)).status).toBe(200);
    const list = await (await s.req(s.dm.token, `${s.base}/backups`)).json();
    expect(list.backups.map((b: any) => b.reason)).toEqual(expect.arrayContaining(["manual", "pre-restore"]));
    expect(list.schedule.intervalHours).toBeGreaterThan(0);
  });

  it("exports a .tfcampaign and imports it on another table (importer becomes DM; files come along)", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    expect((await s.req(s.player.token, `${s.base}/bundle`)).status).toBe(403);
    const res = await s.req(s.dm.token, `${s.base}/bundle`);
    expect(res.headers.get("content-disposition")).toMatch(/the-sunken-bell-.*\.tfcampaign/);
    const buf = Buffer.from(await res.arrayBuffer());
    const b = decodeBundle(buf);
    expect(Object.keys(b.tables)).toEqual(expect.arrayContaining(["campaigns", "characters", "sessions", "event_log", "handouts", "shops", "campaign_members"]));
    expect(b.files.some((f) => f.path.startsWith("private/handouts/"))).toBe(true);
    expect(JSON.stringify(b.tables)).not.toContain("password");

    const t2 = createTestApp();
    cleanups.push(t2.cleanup);
    const newDm = await registerUser(t2.app, { displayName: "New DM" });
    const imp = (q = "") => t2.app.request(`/api/campaign-import${q}`, { method: "POST", headers: { authorization: `Bearer ${newDm.token}`, "content-type": "application/octet-stream" }, body: buf });
    const out = await (await imp()).json();
    expect(out).toMatchObject({ campaignId: s.campaign.id, replaced: false });
    expect(out.files).toBeGreaterThanOrEqual(1);
    const H2 = H(newDm.token);
    const camps = await (await t2.app.request(`/api/campaigns`, { headers: H2 })).json();
    expect(JSON.stringify(camps)).toContain("The Sunken Bell");
    const hs = await (await t2.app.request(`/api/campaigns/${s.campaign.id}/handouts`, { headers: H2 })).json();
    expect(hs.handouts).toHaveLength(1);
    const img = await t2.app.request(hs.handouts[0].imageUrl);
    expect(img.status).toBe(200);
    const owner = (t2.db.$client.prepare("SELECT owner_user_id o FROM characters").get() as any).o;
    expect(owner).toBe(newDm.user.id);
    expect((await imp()).status).toBe(409);
    expect((await imp("?replace=1")).status).toBe(200);
    // Someone who isn't its DM can't replace it.
    const stranger = await registerUser(t2.app, { displayName: "Stranger" });
    const r403 = await t2.app.request(`/api/campaign-import?replace=1`, { method: "POST", headers: { authorization: `Bearer ${stranger.token}` }, body: buf });
    expect(r403.status).toBe(403);
    // …but can import it as a separate copy with fresh ids.
    const copy = await (await t2.app.request(`/api/campaign-import?copy=1`, { method: "POST", headers: { authorization: `Bearer ${stranger.token}` }, body: buf })).json();
    expect(copy.campaignId).not.toBe(s.campaign.id);
    expect(copy.name).toBe("The Sunken Bell (copy)");
    const hc = await (await t2.app.request(`/api/campaigns/${copy.campaignId}/handouts`, { headers: H(stranger.token) })).json();
    expect(hc.handouts).toHaveLength(1);
    expect((await t2.app.request(hc.handouts[0].imageUrl)).status).toBe(200);
    expect((t2.db.$client.prepare("SELECT count(*) n FROM characters").get() as any).n).toBe(2);
    expect(t2.db.$client.prepare("SELECT user_id FROM campaign_members WHERE campaign_id = ?").all(copy.campaignId)).toEqual([{ user_id: stranger.user.id }]);
    expect((t2.db.$client.prepare("SELECT count(*) n FROM event_log").get() as any).n).toBe(2 * (b.tables.event_log?.length ?? 0));
    // A tampered file can't smuggle rows into another campaign.
    const evil = JSON.parse(JSON.stringify(b));
    evil.campaign.id = evil.tables.campaigns[0].id = "evil-camp";
    const r400 = await t2.app.request(`/api/campaign-import`, { method: "POST", headers: { authorization: `Bearer ${stranger.token}` }, body: encodeBundle(evil) });
    expect(r400.status).toBe(400);
    expect((await t2.app.request(`/api/campaign-import`, { method: "POST", headers: { authorization: `Bearer ${stranger.token}` }, body: "nope" })).status).toBe(400);
  });

  it("boot: pre-upgrade backup on version change, staged full restore applied before the DB opens", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-boot-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, "tableforge.db");
    const cfg: BackupConfig = { root: path.join(dir, "backups"), uploadRoot: path.join(dir, "uploads"), keep: 3, keepPreUpgrade: 2 };
    fs.mkdirSync(cfg.uploadRoot, { recursive: true });
    const d = new Database(dbPath);
    d.exec("CREATE TABLE campaigns (id TEXT PRIMARY KEY, name TEXT, created_at TEXT); INSERT INTO campaigns VALUES ('c1','First','2026-01-01')");
    d.close();
    await bootBackups(dbPath, cfg, () => {});
    expect(listBackups(cfg)).toHaveLength(0); // first run just records the version
    fs.writeFileSync(path.join(cfg.root, "last-version.txt"), "0.0.1");
    await bootBackups(dbPath, cfg, () => {});
    const [pre] = listBackups(cfg);
    expect(pre.reason).toBe("pre-upgrade");
    const d2 = new Database(dbPath);
    d2.exec("UPDATE campaigns SET name = 'Ruined'");
    d2.close();
    stageFullRestore(cfg, pre.id);
    await bootBackups(dbPath, cfg, () => {});
    const d3 = new Database(dbPath, { readonly: true });
    expect((d3.prepare("SELECT name FROM campaigns").get() as any).name).toBe("First");
    d3.close();
    expect(listBackups(cfg).map((m) => m.reason)).toContain("pre-restore");
    expect(fs.existsSync(path.join(cfg.root, "restore-pending.json"))).toBe(false);
  });

  it("bundle import maps unknown users and drops their memberships", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const b = exportCampaignBundle(s.db.$client, s.uploadRoot, s.campaign.id);
    const gz = encodeBundle(b);
    expect(zlib.gunzipSync(gz).length).toBeGreaterThan(gz.length);
    const t2 = createTestApp();
    cleanups.push(t2.cleanup);
    const me = await registerUser(t2.app, { displayName: "Me" });
    importCampaignBundle(t2.db.$client, t2.uploadRoot, b, { userId: me.user.id });
    const members = t2.db.$client.prepare("SELECT user_id, role FROM campaign_members WHERE campaign_id = ?").all(s.campaign.id) as any[];
    expect(members).toEqual([{ user_id: me.user.id, role: "dm" }]);
    expect((t2.db.$client.prepare("SELECT created_by c FROM campaigns").get() as any).c).toBe(me.user.id);
  });
});
