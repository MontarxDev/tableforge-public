import { apiUrl, getToken } from "../../api";

/**
 * Debug-capture device log: console output, uncaught errors and light perf numbers from this device
 * (phones included), batched to the host only while debug capture is on for the current session.
 */
type Entry = { level: string; msg: string; stack?: string; at: string; url?: string; perf?: Record<string, unknown> };
let target: string | null = null;
let buf: Entry[] = [];
let installed = false;
const MAX = 500;

const str = (a: unknown) => {
  if (a instanceof Error) return `${a.name}: ${a.message}`;
  if (typeof a === "string") return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
};
const push = (e: Entry) => {
  if (!target) return;
  buf.push(e);
  if (buf.length > MAX) buf = buf.slice(-MAX);
};

export function installPlaytestLogger() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  for (const level of ["log", "info", "warn", "error"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        push({ level, msg: args.map(str).join(" ").slice(0, 4000), at: new Date().toISOString(), url: location.pathname, stack: args.find((a) => a instanceof Error) ? (args.find((a) => a instanceof Error) as Error).stack : undefined });
      } catch {}
      orig(...args);
    };
  }
  window.addEventListener("error", (e) => push({ level: "error", msg: `Uncaught: ${e.message} @ ${e.filename}:${e.lineno}`, stack: e.error?.stack, at: new Date().toISOString(), url: location.pathname }));
  window.addEventListener("unhandledrejection", (e) => push({ level: "error", msg: `Unhandled rejection: ${str(e.reason)}`, stack: (e.reason as any)?.stack, at: new Date().toISOString(), url: location.pathname }));
  setInterval(() => {
    const mem = (performance as any).memory;
    push({ level: "perf", msg: "perf", at: new Date().toISOString(), perf: { jsHeapMb: mem ? Math.round(mem.usedJSHeapSize / 1e6) : null, online: navigator.onLine, conn: (navigator as any).connection?.effectiveType ?? null, visible: document.visibilityState } });
  }, 30_000);
  setInterval(flush, 5_000);
}

export function setPlaytestLogTarget(sessionId: string | null) {
  target = sessionId;
  if (!sessionId) buf = [];
}

async function flush() {
  if (!target || !buf.length) return;
  const entries = buf;
  buf = [];
  const token = getToken();
  try {
    await fetch(apiUrl(`/api/sessions/${target}/playtest/client-log`), {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ device: `${navigator.userAgent} ${screen.width}x${screen.height}`, entries }),
    });
  } catch {
    buf = [...entries, ...buf].slice(-MAX);
  }
}
