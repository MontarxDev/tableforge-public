/**
 * Host-wide Ollama runtime settings (round 8): flash attention.
 *
 * OLLAMA_FLASH_ATTENTION is read only when `ollama serve` starts, so changing it means restarting Ollama and
 * reloading the DM model. Tableforge does that itself only for the Ollama it launched (the AppImage / omarchy
 * scripts write its PID to TF_OLLAMA_PIDFILE); an Ollama started some other way is never touched — the setting is
 * saved and the UI says how to apply it.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export type FlashMode = "auto" | "on" | "off";
export const FLASH_MODES: FlashMode[] = ["auto", "on", "off"];
export const isFlashMode = (v: unknown): v is FlashMode => v === "auto" || v === "on" || v === "off";

/** The env value for a mode ("auto" leaves the variable unset: Ollama decides per GPU). */
export function flashEnv(mode: FlashMode): string | undefined {
  return mode === "on" ? "1" : mode === "off" ? "0" : undefined;
}

export type OllamaRuntime = {
  /** /proc/<pid>/cmdline (NUL-separated) or null when the process is gone. */
  cmdline(pid: number): string | null;
  /** /proc/<pid>/environ value of one variable, undefined when unset/unreadable. */
  envOf(pid: number, name: string): string | undefined;
  kill(pid: number): void;
  alive(pid: number): boolean;
  /** Start `bin serve` detached with env; returns the new PID. */
  start(bin: string, env: NodeJS.ProcessEnv, logPath: string | null): number;
  /** true once Ollama answers /api/tags. */
  ready(): Promise<boolean>;
  /** Load the model and keep it resident (best-effort). */
  warm(model: string): Promise<boolean>;
  /** Load the embedder on the CPU and keep it resident, as the launchers do (best-effort). */
  warmEmbed(model: string): Promise<boolean>;
  sleep(ms: number): Promise<void>;
};

export type OllamaSettingsView = {
  flashAttention: FlashMode;
  /** Tableforge launched this Ollama and can restart it. */
  managed: boolean;
  pid: number | null;
  /** OLLAMA_FLASH_ATTENTION of the running Ollama, as far as it can be read ("unset" = Ollama's auto). */
  running: string | null;
  /** Plain words for the UI when the setting can't be applied here. */
  note: string | null;
};

export type ApplyResult = OllamaSettingsView & { applied: boolean; restarted: boolean; error?: string };

export function defaultRuntime(baseUrl: string): OllamaRuntime {
  const read = (p: string) => {
    try {
      return fs.readFileSync(p, "utf8");
    } catch {
      return null;
    }
  };
  return {
    cmdline: (pid) => read(`/proc/${pid}/cmdline`),
    envOf: (pid, name) => {
      const env = read(`/proc/${pid}/environ`);
      if (env == null) return undefined;
      const hit = env.split("\0").find((l) => l.startsWith(`${name}=`));
      return hit ? hit.slice(name.length + 1) : undefined;
    },
    kill: (pid) => process.kill(pid, "SIGTERM"),
    alive: (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    start: (bin, env, logPath) => {
      const fd = logPath ? fs.openSync(logPath, "a") : "ignore";
      const child = spawn(bin, ["serve"], { env, detached: true, stdio: ["ignore", fd as any, fd as any] });
      child.unref();
      if (typeof fd === "number") fs.closeSync(fd);
      return child.pid ?? 0;
    },
    ready: async () => {
      try {
        return (await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) })).ok;
      } catch {
        return false;
      }
    },
    warm: async (model) => {
      try {
        const r = await fetch(`${baseUrl}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: -1, prompt: "" }), signal: AbortSignal.timeout(180000) });
        return r.ok;
      } catch {
        return false;
      }
    },
    warmEmbed: async (model) => {
      try {
        const r = await fetch(`${baseUrl}/api/embed`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: -1, input: "ready", options: { num_gpu: 0 } }), signal: AbortSignal.timeout(120000) });
        return r.ok;
      } catch {
        return false;
      }
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

export function createOllamaSettingsStore(opts: {
  filePath: string;
  /** Where the launcher wrote the PID of the Ollama it started (TF_OLLAMA_PIDFILE). */
  pidFile?: string | null;
  /** The ollama binary to restart with (TF_OLLAMA_BIN); defaults to the running process's own. */
  bin?: string | null;
  logPath?: string | null;
  /** The DM model to reload after a restart. */
  model?: string | null;
  /** The embedder to reload on the CPU after a restart (otherwise Ollama would load it on the GPU on first use). */
  embedModel?: string | null;
  runtime: OllamaRuntime;
  env?: NodeJS.ProcessEnv;
}) {
  const rt = opts.runtime;
  const load = (): FlashMode => {
    try {
      const v = JSON.parse(fs.readFileSync(opts.filePath, "utf8"))?.flashAttention;
      return isFlashMode(v) ? v : "auto";
    } catch {
      return "auto";
    }
  };
  const save = (mode: FlashMode) => {
    fs.mkdirSync(path.dirname(opts.filePath), { recursive: true });
    fs.writeFileSync(opts.filePath, JSON.stringify({ flashAttention: mode }, null, 2) + "\n");
  };
  /** The managed PID, only if it is still an `ollama serve` process. */
  const managedPid = (): number | null => {
    if (!opts.pidFile) return null;
    let pid = 0;
    try {
      pid = Number(fs.readFileSync(opts.pidFile, "utf8").trim());
    } catch {
      return null;
    }
    if (!Number.isInteger(pid) || pid <= 1) return null;
    const cmd = rt.cmdline(pid);
    if (!cmd) return null;
    const argv = cmd.split("\0").filter(Boolean);
    return /ollama$/.test(argv[0] ?? "") && argv.includes("serve") ? pid : null;
  };
  const view = (): OllamaSettingsView => {
    const mode = load();
    const pid = managedPid();
    const running = pid ? (rt.envOf(pid, "OLLAMA_FLASH_ATTENTION") ?? "unset") : null;
    return {
      flashAttention: mode,
      managed: Boolean(pid),
      pid,
      running,
      note: pid
        ? null
        : "Ollama on this computer wasn't started by Tableforge, so the app can't restart it. The setting is saved and applies the next time Tableforge starts Ollama; to apply it now, restart Ollama yourself with OLLAMA_FLASH_ATTENTION=" + (flashEnv(mode) ?? "(unset)") + ".",
    };
  };

  async function apply(mode: FlashMode): Promise<ApplyResult> {
    save(mode);
    const pid = managedPid();
    if (!pid) return { ...view(), applied: false, restarted: false };
    const want = flashEnv(mode);
    const now = rt.envOf(pid, "OLLAMA_FLASH_ATTENTION");
    if (now === want) return { ...view(), applied: true, restarted: false };
    const argv0 = (rt.cmdline(pid) ?? "").split("\0")[0];
    const bin = opts.bin || argv0 || "ollama";
    // Keep the running server's own OLLAMA_* settings (context, parallel, keep-alive…), change only this one.
    const env: NodeJS.ProcessEnv = { ...(opts.env ?? process.env) };
    for (const k of ["OLLAMA_CONTEXT_LENGTH", "OLLAMA_NUM_PARALLEL", "OLLAMA_MAX_LOADED_MODELS", "OLLAMA_KEEP_ALIVE", "OLLAMA_HOST", "OLLAMA_MODELS", "OLLAMA_KV_CACHE_TYPE"]) {
      const v = rt.envOf(pid, k);
      if (v !== undefined) env[k] = v;
    }
    if (want === undefined) delete env.OLLAMA_FLASH_ATTENTION;
    else env.OLLAMA_FLASH_ATTENTION = want;
    rt.kill(pid);
    for (let i = 0; i < 50 && rt.alive(pid); i++) await rt.sleep(200);
    if (rt.alive(pid)) return { ...view(), applied: false, restarted: false, error: `Ollama (PID ${pid}) didn't stop; nothing was restarted.` };
    const fresh = rt.start(bin, env, opts.logPath ?? null);
    if (opts.pidFile && fresh) fs.writeFileSync(opts.pidFile, `${fresh}\n`);
    let up = false;
    for (let i = 0; i < 60 && !(up = await rt.ready()); i++) await rt.sleep(500);
    if (!up) return { ...view(), applied: false, restarted: true, error: "Ollama restarted but isn't answering yet — check its log." };
    if (opts.model) await rt.warm(opts.model);
    if (opts.embedModel) await rt.warmEmbed(opts.embedModel);
    return { ...view(), applied: true, restarted: true };
  }

  return { view, apply, load };
}
export type OllamaSettingsStore = ReturnType<typeof createOllamaSettingsStore>;
