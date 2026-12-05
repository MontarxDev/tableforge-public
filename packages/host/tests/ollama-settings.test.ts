import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createOllamaSettingsStore, flashEnv, type OllamaRuntime } from "../src/services/ollama-settings";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function fake(procs: Record<number, { cmd: string[]; env: Record<string, string> }>) {
  const log: string[] = [];
  let next = 5000;
  const rt: OllamaRuntime = {
    cmdline: (pid) => (procs[pid] ? procs[pid].cmd.join("\0") + "\0" : null),
    envOf: (pid, name) => procs[pid]?.env[name],
    kill: (pid) => (log.push(`kill ${pid}`), delete procs[pid]),
    alive: (pid) => Boolean(procs[pid]),
    start: (bin, env) => {
      const pid = next++;
      procs[pid] = { cmd: [bin, "serve"], env: Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith("OLLAMA_")) as [string, string][]) };
      log.push(`start ${bin} FA=${env.OLLAMA_FLASH_ATTENTION ?? "unset"} CTX=${env.OLLAMA_CONTEXT_LENGTH}`);
      return pid;
    },
    ready: async () => true,
    warm: async (m) => (log.push(`warm ${m}`), true),
    warmEmbed: async (m) => (log.push(`embed-cpu ${m}`), true),
    sleep: async () => {},
  };
  return { rt, log, procs };
}

function setup(pidContent: string | null, procs: Record<number, { cmd: string[]; env: Record<string, string> }>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-ollama-"));
  dirs.push(dir);
  const pidFile = path.join(dir, "ollama.pid");
  if (pidContent != null) fs.writeFileSync(pidFile, pidContent);
  const f = fake(procs);
  const store = createOllamaSettingsStore({ filePath: path.join(dir, "ollama-settings.json"), pidFile, model: "tableforge-dm", embedModel: "nomic-embed-text", runtime: f.rt, env: {} });
  return { ...f, store, pidFile, dir };
}

describe("flash attention setting (round 8)", () => {
  it("maps modes to the env value Ollama reads at start", () => {
    expect(flashEnv("on")).toBe("1");
    expect(flashEnv("off")).toBe("0");
    expect(flashEnv("auto")).toBeUndefined();
  });

  it("restarts the Ollama Tableforge started, keeps its server settings, records the new PID and reloads the DM", async () => {
    const s = setup("4242\n", { 4242: { cmd: ["/usr/bin/ollama", "serve"], env: { OLLAMA_CONTEXT_LENGTH: "16384", OLLAMA_KEEP_ALIVE: "-1" } } });
    expect(s.store.view()).toMatchObject({ flashAttention: "auto", managed: true, pid: 4242, running: "unset" });
    const out = await s.store.apply("on");
    expect(out).toMatchObject({ applied: true, restarted: true, managed: true, pid: 5000, running: "1", flashAttention: "on" });
    expect(s.log).toEqual(["kill 4242", "start /usr/bin/ollama FA=1 CTX=16384", "warm tableforge-dm", "embed-cpu nomic-embed-text"]);
    expect(fs.readFileSync(s.pidFile, "utf8").trim()).toBe("5000");
    expect(s.procs[5000].env.OLLAMA_KEEP_ALIVE).toBe("-1");
    // Same value again: nothing to restart.
    const again = await s.store.apply("on");
    expect(again).toMatchObject({ applied: true, restarted: false });
    // Back to auto: the variable is removed, not set to 0.
    await s.store.apply("auto");
    expect(s.log.at(-3)).toBe("start /usr/bin/ollama FA=unset CTX=16384");
  });

  it("never touches an Ollama it didn't start: the setting is saved and the UI is told how to apply it", async () => {
    const none = setup(null, { 735633: { cmd: ["ollama", "serve"], env: {} } });
    const out = await none.store.apply("on");
    expect(out).toMatchObject({ applied: false, restarted: false, managed: false, flashAttention: "on" });
    expect(out.note).toMatch(/wasn't started by Tableforge/);
    expect(out.note).toMatch(/OLLAMA_FLASH_ATTENTION=1/);
    expect(none.log).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(none.dir, "ollama-settings.json"), "utf8")).flashAttention).toBe("on");
    // A stale PID file pointing at some other process is not "ours".
    const other = setup("777", { 777: { cmd: ["/usr/bin/python3", "server.py"], env: {} } });
    expect((await other.store.apply("off")).managed).toBe(false);
    expect(other.log).toEqual([]);
  });
});

describe("flash attention setting through remote play", () => {
  it("changing it is host-computer only", async () => {
    const { REMOTE_RULES } = await import("../src/routes/remote-guard");
    const rule = REMOTE_RULES.find((r) => r.re.test("/api/host/ollama-settings") && (!r.methods || r.methods.includes("PUT")));
    expect(rule?.need).toBe("local");
    expect(REMOTE_RULES.find((r) => r.re.test("/api/host/ollama-settings") && (!r.methods || r.methods.includes("GET")))).toBeUndefined();
  });
});

describe("flash attention setting routes", () => {
  it("DMs read and change it; players can't; a bad value is refused", async () => {
    const { createTestApp, registerUser, createCampaign } = await import("./helpers/app");
    const t = createTestApp();
    try {
      const H = (tok: string) => ({ authorization: `Bearer ${tok}`, "content-type": "application/json" });
      const dm = await registerUser(t.app, { displayName: "DM" });
      await createCampaign(t.app, dm.token, { catalogId: "dnd.srd51.ccby.v1" });
      const player = await registerUser(t.app, { displayName: "P" });
      const got = await (await t.app.request("/api/host/ollama-settings", { headers: H(dm.token) })).json();
      expect(got).toMatchObject({ flashAttention: "auto", managed: false });
      expect((await t.app.request("/api/host/ollama-settings", { headers: H(player.token) })).status).toBe(403);
      expect((await t.app.request("/api/host/ollama-settings", { method: "PUT", headers: H(dm.token), body: JSON.stringify({ flashAttention: "turbo" }) })).status).toBe(400);
      const put = await (await t.app.request("/api/host/ollama-settings", { method: "PUT", headers: H(dm.token), body: JSON.stringify({ flashAttention: "on" }) })).json();
      expect(put).toMatchObject({ flashAttention: "on", applied: false, managed: false });
      expect(put.note).toMatch(/can't restart it/);
    } finally {
      t.cleanup();
    }
  });
});
