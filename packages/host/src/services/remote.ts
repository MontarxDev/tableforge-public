import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Remote play: the host runs `cloudflared` as a child process so friends outside the LAN can
 * reach the table over HTTPS (which also unlocks the phone mic). Two modes:
 *  - quick: a zero-account trycloudflare.com URL, new on every start, gone when stopped;
 *  - named: the user's own tunnel/domain (TF_CF_TUNNEL_TOKEN or TF_CF_TUNNEL_NAME + TF_REMOTE_PUBLIC_URL).
 * The tunnel always points at the host port (which serves the built client), never at Vite.
 */

export type RemoteState = "off" | "starting" | "on" | "error";
export type RemoteStatus = {
  state: RemoteState;
  mode: "quick" | "named";
  url: string | null;
  startedAt: string | null;
  error: string | null;
  installed: boolean;
  version: string | null;
  namedConfigured: boolean;
  target: string;
  log: string[];
};

export type RemoteOptions = {
  port: number;
  bin?: string;
  env?: NodeJS.ProcessEnv;
  /** How long to wait for the public URL before giving up. */
  startTimeoutMs?: number;
};

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const SECRETISH = /(token|eyJ[a-zA-Z0-9_-]{10,})\S*/gi;

export function createRemoteTunnel(opts: RemoteOptions) {
  const env = opts.env ?? process.env;
  const bin = opts.bin ?? env.TF_CLOUDFLARED_BIN ?? "cloudflared";
  const target = `http://127.0.0.1:${opts.port}`;
  const namedUrl = (env.TF_REMOTE_PUBLIC_URL ?? "").replace(/\/+$/, "") || null;
  const namedConfigured = Boolean(namedUrl && (env.TF_CF_TUNNEL_TOKEN || env.TF_CF_TUNNEL_NAME));
  let child: ChildProcess | null = null;
  let quickHome: string | null = null;
  let probe: { installed: boolean; version: string | null; at: number } | null = null;
  const st: Omit<RemoteStatus, "installed" | "version" | "namedConfigured" | "target"> = { state: "off", mode: "quick", url: null, startedAt: null, error: null, log: [] };
  const listeners = new Set<(s: RemoteStatus) => void>();

  function detect() {
    if (probe && Date.now() - probe.at < 30_000) return probe;
    try {
      const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 5000 });
      const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
      probe = { installed: r.status === 0, version: r.status === 0 ? (out.match(/version\s+([\w.\-]+)/i)?.[1] ?? out.trim().slice(0, 40)) : null, at: Date.now() };
    } catch {
      probe = { installed: false, version: null, at: Date.now() };
    }
    return probe;
  }

  const status = (): RemoteStatus => {
    const p = detect();
    return { ...st, log: st.log.slice(-12), installed: p.installed, version: p.version, namedConfigured, target };
  };
  const emit = () => {
    const s = status();
    for (const fn of listeners) fn(s);
  };
  const note = (line: string) => {
    const clean = line.replace(SECRETISH, "[redacted]").replace(/\s+/g, " ").trim();
    if (!clean) return;
    st.log.push(clean.slice(0, 240));
    if (st.log.length > 40) st.log.splice(0, st.log.length - 40);
  };

  function start(mode: "quick" | "named" = "quick"): Promise<RemoteStatus> {
    if (child && (st.state === "on" || st.state === "starting")) return Promise.resolve(status());
    const p = detect();
    if (!p.installed) {
      Object.assign(st, { state: "error", error: "cloudflared is not installed on this computer", url: null });
      return Promise.resolve(status());
    }
    if (mode === "named" && !namedConfigured) {
      Object.assign(st, { state: "error", error: "Named tunnel isn't configured (set TF_REMOTE_PUBLIC_URL and TF_CF_TUNNEL_TOKEN or TF_CF_TUNNEL_NAME)", url: null });
      return Promise.resolve(status());
    }
    Object.assign(st, { state: "starting", mode, url: mode === "named" ? namedUrl : null, error: null, startedAt: new Date().toISOString(), log: [] });
    const childEnv: NodeJS.ProcessEnv = { ...env };
    let args: string[];
    if (mode === "quick") {
      // Quick tunnels refuse to run next to a ~/.cloudflared/config.yml: give the child an empty HOME.
      quickHome = fs.mkdtempSync(path.join(os.tmpdir(), "tf-cloudflared-"));
      childEnv.HOME = quickHome;
      args = ["tunnel", "--no-autoupdate", "--url", target];
    } else if (env.TF_CF_TUNNEL_TOKEN) {
      childEnv.TUNNEL_TOKEN = env.TF_CF_TUNNEL_TOKEN; // via env, never argv (visible in ps)
      args = ["tunnel", "--no-autoupdate", "run"];
    } else {
      args = ["tunnel", "--no-autoupdate", "run", "--url", target, String(env.TF_CF_TUNNEL_NAME)];
    }
    delete childEnv.TF_CF_TUNNEL_TOKEN;
    delete childEnv.TF_LLM_API_KEY;
    delete childEnv.DREAMCATCHER_GROK_API_KEY;
    const proc = spawn(bin, args, { env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    child = proc;
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        emit();
        resolve(status());
      };
      const timer = setTimeout(() => {
        if (st.state === "starting") {
          // Quick tunnels sometimes print the URL before registering; give it the benefit of the doubt.
          if (st.url) st.state = "on";
          else {
            Object.assign(st, { state: "error", error: "cloudflared didn't come up in time (is this computer online?)" });
            proc.kill("SIGTERM");
          }
        }
        done();
      }, opts.startTimeoutMs ?? 25_000);
      const onData = (buf: Buffer) => {
        for (const line of buf.toString("utf8").split(/\r?\n/)) {
          if (!line.trim()) continue;
          note(line);
          const m = line.match(QUICK_URL);
          if (m && mode === "quick" && !st.url) st.url = m[0];
          if (/Registered tunnel connection|Connection [a-f0-9-]+ registered/i.test(line) && st.url) {
            st.state = "on";
            done();
          }
          if (/failed to (request|create) quick tunnel|error parsing tunnel|Unauthorized|invalid token/i.test(line) && st.state === "starting") {
            Object.assign(st, { state: "error", error: line.replace(SECRETISH, "[redacted]").replace(/^.*?(ERR|error)\s*/i, "").slice(0, 200) });
          }
        }
        if (st.state === "on" || st.state === "error") emit();
      };
      proc.stdout?.on("data", onData);
      proc.stderr?.on("data", onData);
      proc.on("error", (e) => {
        Object.assign(st, { state: "error", error: `cloudflared failed to start: ${e.message}` });
        done();
      });
      proc.on("exit", (code, sig) => {
        if (child === proc) child = null;
        cleanupHome();
        if (st.state !== "off") {
          Object.assign(st, st.state === "error" ? {} : { state: "error", error: `cloudflared stopped (${sig ?? `exit ${code}`})` });
          st.url = null;
        }
        done();
        emit();
      });
    });
  }

  function cleanupHome() {
    if (quickHome) fs.rmSync(quickHome, { recursive: true, force: true });
    quickHome = null;
  }

  function stop(): RemoteStatus {
    const proc = child;
    Object.assign(st, { state: "off", url: null, startedAt: null, error: null });
    child = null;
    if (proc && proc.exitCode == null) {
      proc.kill("SIGTERM");
      setTimeout(() => proc.exitCode == null && proc.kill("SIGKILL"), 4000).unref?.();
    }
    cleanupHome();
    emit();
    return status();
  }

  /** The public hostname while a tunnel is up (requests carrying it are remote). */
  const publicHost = () => {
    try {
      return st.url ? new URL(st.url).host.toLowerCase() : null;
    } catch {
      return null;
    }
  };

  return { start, stop, status, publicHost, onChange: (fn: (s: RemoteStatus) => void) => (listeners.add(fn), () => listeners.delete(fn)), get running() { return Boolean(child); } };
}
export type RemoteTunnel = ReturnType<typeof createRemoteTunnel>;

/** Install hints shown in the DM panel when cloudflared is missing. */
export const CLOUDFLARED_INSTALL = [
  { os: "Arch / Omarchy", cmd: "sudo pacman -S cloudflared" },
  { os: "Debian / Ubuntu", cmd: "see pkg.cloudflare.com (apt repo) or download the .deb from github.com/cloudflare/cloudflared/releases" },
  { os: "macOS", cmd: "brew install cloudflared" },
  { os: "Windows", cmd: "winget install --id Cloudflare.cloudflared" },
];

// ------------------------------------------------------------------ request classification
type ReqLike = { req: { header: (n: string) => string | undefined; url: string }; env?: any };

/**
 * Did this request come through the tunnel (or, with TF_REMOTE_STRICT=1, from anywhere but this
 * computer)? Cloudflare always adds cf-connecting-ip / cf-ray at its edge and a remote client can't
 * remove them, so spoofing can only make a LAN request *more* restricted.
 */
export function isRemoteRequest(c: ReqLike, publicHost?: string | null, strict = process.env.TF_REMOTE_STRICT === "1") {
  if (c.req.header("cf-connecting-ip") || c.req.header("cf-ray")) return true;
  const host = (c.req.header("host") ?? "").toLowerCase();
  if (publicHost && host === publicHost) return true;
  if (/\.trycloudflare\.com$/.test(host)) return true;
  if (strict) {
    const ip = socketAddress(c);
    if (ip && !/^(127\.|::1$|::ffff:127\.)/.test(ip)) return true;
  }
  return false;
}

export function socketAddress(c: ReqLike): string | null {
  return c.env?.incoming?.socket?.remoteAddress ?? null;
}

/** Best-effort client address for rate limiting. */
export function clientIp(c: ReqLike): string {
  return c.req.header("cf-connecting-ip") ?? (isRemoteRequest(c) ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : null) ?? socketAddress(c) ?? "local";
}

export function isHttps(c: ReqLike): boolean {
  if (c.req.url.startsWith("https:")) return true;
  if ((c.req.header("x-forwarded-proto") ?? "").toLowerCase() === "https") return true;
  return /"scheme"\s*:\s*"https"/.test(c.req.header("cf-visitor") ?? "");
}
