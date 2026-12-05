import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createOllamaSettingsStore, defaultRuntime } from "../src/services/ollama-settings";

/**
 * Round 9, end to end with real processes: the launcher's Ollama is restarted by the host (flash-attention setting),
 * then the Electron quit path (packaging/electron/ollama-reap.js, used by main.js stopAll) stops the restarted one.
 * The fake `ollama` keeps argv[0] ending in "ollama" and a "serve" argument, like the real server.
 */
const ROOT = path.resolve(__dirname, "../../..");
const require_ = createRequire(import.meta.url);
const { stopRestartedOllama } = require_(path.join(ROOT, "packaging/electron/ollama-reap.js"));

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").length > 0; // a zombie has an empty cmdline
  } catch {
    return false;
  }
};
const waitGone = async (pid: number, ms = 5000) => {
  for (let t = 0; t < ms && alive(pid); t += 50) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
};
const spawned: number[] = [];
afterEach(() => {
  for (const pid of spawned.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
});

/** Wait until the wrapper script has exec'd into the long-running process (argv[0] …/ollama, python running). */
async function execd(pid: number) {
  for (let i = 0; i < 100; i++) {
    const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    if (/ollama$/.test(argv[0]) && argv.includes("-c")) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`fake ollama ${pid} never started`);
}

function fakeOllama(dir: string) {
  const bin = path.join(dir, "bin", "ollama");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, `#!/bin/bash\nexec -a "$0" python3 -c 'import time\nwhile True: time.sleep(1)' "$@"\n`, { mode: 0o755 });
  return bin;
}

describe.skipIf(process.platform !== "linux")("round 9: Electron quit stops an Ollama the host restarted", () => {
  it("launcher Ollama → host restart (flash attention on) → quit path stops the restarted PID and clears the pid file", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-reap-"));
    const bin = fakeOllama(dir);
    const pidFile = path.join(dir, "ollama.pid");
    // The launcher's own Ollama (main.js startChild): a child of the launcher.
    const first = spawn(bin, ["serve"], { detached: true, stdio: "ignore" });
    spawned.push(first.pid!);
    fs.writeFileSync(pidFile, `${first.pid}\n`);
    await execd(first.pid!);

    // The host applies the setting: real kill + real spawn of the binary, no HTTP (ready/warm stubbed).
    const rt = { ...defaultRuntime("http://127.0.0.1:1"), ready: async () => true, warm: async () => true, warmEmbed: async () => true };
    const store = createOllamaSettingsStore({ filePath: path.join(dir, "settings.json"), pidFile, bin, logPath: null, model: null, runtime: rt, env: { PATH: process.env.PATH } });
    expect(store.view().managed).toBe(true);
    const res = await store.apply("on");
    expect(res.restarted, JSON.stringify(res)).toBe(true);
    const restarted = Number(fs.readFileSync(pidFile, "utf8").trim());
    spawned.push(restarted);
    expect(restarted).not.toBe(first.pid);
    await execd(restarted);
    expect(await waitGone(first.pid!)).toBe(true);
    expect(alive(restarted)).toBe(true);
    expect(fs.readFileSync(`/proc/${restarted}/environ`, "utf8")).toContain("OLLAMA_FLASH_ATTENTION=1");

    // Quit: the launcher's children (the first Ollama) are already stopped; the restarted one is found by pid file.
    const logs: string[] = [];
    const out = await stopRestartedOllama(pidFile, { skipPids: [first.pid], log: (l: string) => logs.push(l) });
    expect(out).toMatchObject({ pid: restarted, stopped: true });
    expect(await waitGone(restarted)).toBe(true);
    expect(fs.existsSync(pidFile)).toBe(false);
    expect(logs.join("\n")).toMatch(new RegExp(`SIGTERM restarted ollama ${restarted}`));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("never stops a PID that isn't `ollama serve` (a reused PID) or one of the launcher's own children", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-reap-"));
    const pidFile = path.join(dir, "ollama.pid");
    const other = spawn("python3", ["-c", "import time\nwhile True: time.sleep(1)"], { detached: true, stdio: "ignore" });
    spawned.push(other.pid!);
    fs.writeFileSync(pidFile, `${other.pid}\n`);
    expect(await stopRestartedOllama(pidFile, {})).toMatchObject({ stopped: false, reason: "not ollama serve" });
    expect(alive(other.pid!)).toBe(true);
    const bin = fakeOllama(dir);
    const own = spawn(bin, ["serve"], { detached: true, stdio: "ignore" });
    spawned.push(own.pid!);
    await execd(own.pid!);
    fs.writeFileSync(pidFile, `${own.pid}\n`);
    expect(await stopRestartedOllama(pidFile, { skipPids: [own.pid] })).toMatchObject({ stopped: false, reason: "launcher child" });
    expect(alive(own.pid!)).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("main.js stopAll uses the reap module and the AppImage ships it", () => {
    const main = fs.readFileSync(path.join(ROOT, "packaging/electron/main.js"), "utf8");
    expect(main).toMatch(/require\("\.\/ollama-reap\.js"\)/);
    expect(main).toMatch(/stopRestartedOllama\(OLLAMA_PIDFILE, \{ skipPids: children\.map/);
    expect(fs.readFileSync(path.join(ROOT, "packaging/appimage/build.sh"), "utf8")).toMatch(/ollama-reap\.js/);
  });
});
