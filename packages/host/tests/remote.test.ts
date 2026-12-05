import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { createRemoteTunnel, isRemoteRequest } from "../src/services/remote";
import { createLimiter } from "../src/services/rate-limit";

const FAKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures/fake-cloudflared.sh");
const J = { "content-type": "application/json" };
const H = (token: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...J, ...extra });
const REMOTE = { "cf-connecting-ip": "203.0.113.7", "cf-ray": "8c1-ORD", host: "brave-otter-lantern.trycloudflare.com", "x-forwarded-proto": "https" };

async function table() {
  const t = createTestApp();
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  return { ...t, dm, player, campaign, code };
}

describe("remote play: exposure guard", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("through the tunnel players can join and play, but admin endpoints refuse non-DMs (and some refuse everyone)", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const R = (tok: string) => H(tok, REMOTE);
    // Joining with a code works remotely.
    const joined = await s.app.request(`/api/join`, { method: "POST", headers: R(s.player.token), body: JSON.stringify({ code: s.code }) });
    expect(joined.status).toBe(200);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/table-state`, { headers: R(s.player.token) })).status).toBe(200);
    // DM-only campaign admin: player refused remotely, DM allowed.
    for (const p of ["backups", "bundle", "export", "secrets"]) {
      const r = await s.app.request(`/api/campaigns/${s.campaign.id}/${p}`, { headers: R(s.player.token) });
      expect(r.status, p).toBe(403);
      expect((await r.json()).error).toMatch(/DM only/);
    }
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/backups`, { headers: R(s.dm.token) })).status).toBe(200);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/settings`, { method: "PATCH", headers: R(s.player.token), body: JSON.stringify({ sellRate: 1 }) })).status).toBe(403);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/join-code/rotate`, { method: "POST", headers: R(s.player.token) })).status).toBe(403);
    // Host-only actions refuse even the DM through the tunnel…
    for (const [p, m] of [["/api/campaign-import", "POST"], ["/api/campaigns", "POST"], ["/api/remote/start", "POST"]] as const) {
      const r = await s.app.request(p, { method: m, headers: R(s.dm.token), body: "{}" });
      expect(r.status, p).toBe(403);
      expect((await r.json()).error).toMatch(/not available through remote play/);
    }
    // …but work locally.
    expect((await s.app.request(`/api/campaigns`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ name: "Local", catalogId: "dnd.srd521.ccby.v1", dmMode: "ai_alone" }) })).status).toBe(201);
    // Instance admin: DM anywhere only.
    expect((await s.app.request(`/api/remote`, { headers: R(s.player.token) })).status).toBe(403);
    expect((await s.app.request(`/api/art/upload`, { method: "POST", headers: R(s.player.token) })).status).toBe(403);
    // No token → 401, not a leak.
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/backups`, { headers: REMOTE })).status).toBe(401);
    // Health through the tunnel reveals nothing about models/hosts.
    const h = await (await s.app.request(`/api/health`, { headers: REMOTE })).json();
    expect(h).toEqual({ ok: true, remote: true });
    // Security headers; HSTS only over HTTPS.
    const hr = await s.app.request(`/api/health`, { headers: REMOTE });
    expect(hr.headers.get("strict-transport-security")).toMatch(/max-age/);
    expect(hr.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("join codes: only the DM issues or rotates them; rotating retires old codes", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    await s.app.request(`/api/join`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ code: s.code }) });
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/join-code`, { method: "POST", headers: H(s.player.token) })).status).toBe(403);
    const fresh = await (await s.app.request(`/api/campaigns/${s.campaign.id}/join-code/rotate`, { method: "POST", headers: H(s.dm.token) })).json();
    expect(fresh.code).not.toBe(s.code);
    expect((await s.app.request(`/api/join-preview/${s.code}`)).status).toBe(404);
    expect((await s.app.request(`/api/join-preview/${fresh.code}`)).status).toBe(200);
  });

  it("rate-limits failed logins per network and per email, join-code guesses and lookups", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const login = (email: string, ip: string, password = "wrong-password") =>
      s.app.request(`/api/auth/login`, { method: "POST", headers: { ...J, "cf-connecting-ip": ip }, body: JSON.stringify({ email, password }) });
    for (let i = 0; i < 10; i++) expect((await login(`nobody${i}@x.co`, "198.51.100.1")).status).toBe(401);
    const blocked = await login("nobody@x.co", "198.51.100.1");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    // Same email from many networks is throttled too.
    for (let i = 0; i < 8; i++) await login(s.dm.email, `198.51.100.${10 + i}`);
    expect((await login(s.dm.email, "198.51.100.99", s.dm.password)).status).toBe(429);
    // Another network, another account: fine.
    expect((await login(s.player.email, "198.51.100.50", s.player.password)).status).toBe(200);
    // Join-code guessing.
    const guess = (code: string) => s.app.request(`/api/join`, { method: "POST", headers: H(s.player.token, { "cf-connecting-ip": "192.0.2.5" }), body: JSON.stringify({ code }) });
    for (let i = 0; i < 10; i++) expect((await guess(`ZZZZZ${i}`)).status).toBe(400);
    expect((await guess(s.code)).status).toBe(429);
    for (let i = 0; i < 30; i++) await s.app.request(`/api/join-preview/QQQQ${i}`, { headers: { "cf-connecting-ip": "192.0.2.9" } });
    expect((await s.app.request(`/api/join-preview/${s.code}`, { headers: { "cf-connecting-ip": "192.0.2.9" } })).status).toBe(429);
    expect((await s.app.request(`/api/join-preview/${s.code}`, { headers: { "cf-connecting-ip": "192.0.2.10" } })).status).toBe(200);
  });

  it("limiter windows expire", () => {
    const l = createLimiter({ windowMs: 1000, max: 2 });
    l.hit("a", 0);
    l.hit("a", 100);
    expect(l.blockedFor("a", 200)).toBe(1);
    expect(l.blockedFor("a", 1101)).toBe(0);
  });

  it("media cookie is Secure over HTTPS only", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const plain = await s.app.request(`/api/media-session`, { method: "POST", headers: H(s.dm.token) });
    expect(plain.headers.get("set-cookie")).not.toMatch(/Secure/);
    const tls = await s.app.request(`/api/media-session`, { method: "POST", headers: H(s.dm.token, { "x-forwarded-proto": "https" }) });
    expect(tls.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax;.*Secure/);
  });
});

describe("remote play: tunnel + built client", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("starts a quick tunnel, learns its URL, treats that host as remote, and stops the child", async () => {
    const t = createRemoteTunnel({ port: 8787, bin: FAKE, startTimeoutMs: 5000 });
    cleanups.push(() => t.stop());
    expect(t.status()).toMatchObject({ state: "off", installed: true, version: "2026.9.1", target: "http://127.0.0.1:8787" });
    const s = await t.start("quick");
    expect(s.state).toBe("on");
    expect(s.url).toBe("https://brave-otter-lantern.trycloudflare.com");
    expect(t.publicHost()).toBe("brave-otter-lantern.trycloudflare.com");
    expect(t.running).toBe(true);
    const fake = (h: Record<string, string>) => ({ req: { header: (n: string) => h[n], url: "http://127.0.0.1:8787/" } });
    expect(isRemoteRequest(fake({ host: "brave-otter-lantern.trycloudflare.com" }), t.publicHost())).toBe(true);
    expect(isRemoteRequest(fake({ host: "192.168.1.20:5173" }), t.publicHost())).toBe(false);
    expect(t.stop().state).toBe("off");
    await new Promise((r) => setTimeout(r, 100));
    expect(t.running).toBe(false);
  });

  it("reports a missing cloudflared and an unconfigured named tunnel", async () => {
    const t = createRemoteTunnel({ port: 8787, bin: "/nonexistent/cloudflared" });
    expect((await t.start()).error).toMatch(/not installed/);
    const n = createRemoteTunnel({ port: 8787, bin: FAKE, env: {} });
    expect((await n.start("named")).error).toMatch(/isn't configured/);
  });

  it("DM toggles remote play through the API; the host serves the built client (never Vite)", async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), "tf-dist-"));
    fs.mkdirSync(path.join(dist, "assets"));
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Tableforge</title>");
    fs.writeFileSync(path.join(dist, "assets/app-abc.js"), "console.log(1)");
    const tunnel = createRemoteTunnel({ port: 8787, bin: FAKE, startTimeoutMs: 5000 });
    const t = createTestApp({ remote: tunnel, clientDist: dist });
    cleanups.push(() => (tunnel.stop(), t.cleanup(), fs.rmSync(dist, { recursive: true, force: true })));
    const dm = await registerUser(t.app, { displayName: "DM" });
    const pl = await registerUser(t.app, { displayName: "Pat" });
    await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
    expect((await t.app.request(`/api/remote/start`, { method: "POST", headers: H(pl.token) })).status).toBe(403);
    const r = await t.app.request(`/api/remote/start`, { method: "POST", headers: H(dm.token), body: "{}" });
    expect(r.status).toBe(202);
    let st: any;
    for (let i = 0; i < 40; i++) {
      st = await (await t.app.request(`/api/remote`, { headers: H(dm.token) })).json();
      if (st.state === "on") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(st).toMatchObject({ state: "on", url: "https://brave-otter-lantern.trycloudflare.com", installed: true, client: { built: true } });
    expect(await (await t.app.request(`/api/remote/public`, { headers: H(pl.token) })).json()).toEqual({ on: true, url: "https://brave-otter-lantern.trycloudflare.com" });
    // Built client served by the host, SPA fallback for /j/CODE, immutable assets, 404 for missing files.
    const home = await t.app.request(`/j/ABC123`);
    expect(home.status).toBe(200);
    expect(home.headers.get("cache-control")).toBe("no-cache");
    expect(await home.text()).toContain("Tableforge");
    expect((await t.app.request(`/assets/app-abc.js`)).headers.get("cache-control")).toMatch(/immutable/);
    expect((await t.app.request(`/assets/missing.js`)).status).toBe(404);
    expect(await (await t.app.request(`/../../etc/passwd`)).text()).not.toMatch(/root:/);
    expect(await (await t.app.request(`/%2e%2e/%2e%2e/etc/passwd`)).text()).not.toMatch(/root:/);
    expect((await t.app.request(`/assets/..%2f..%2f..%2f..%2fetc%2fpasswd`)).status).toBe(404);
    const off = await (await t.app.request(`/api/remote/stop`, { method: "POST", headers: H(dm.token) })).json();
    expect(off.state).toBe("off");
  });
});
