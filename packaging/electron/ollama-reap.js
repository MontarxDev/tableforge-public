"use strict";
// Quit path (round 9): stop the Ollama the host restarted for the flash-attention setting. That process isn't one
// of the launcher's children (the host spawned it, detached), so the launcher finds it through TF_OLLAMA_PIDFILE —
// and only stops it while that PID is still an `ollama serve` process. Plain Node, no Electron: tested end to end.
const fs = require("node:fs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isOllamaServe(pid) {
  try {
    const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
    return /ollama$/.test(argv[0] || "") && argv.includes("serve");
  } catch {
    return false;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop the Ollama named in pidFile unless it's one of skipPids (the launcher's own children, already handled).
 * SIGTERM, wait up to waitMs, then SIGKILL. Removes the pid file. Never touches a PID that isn't `ollama serve`.
 */
async function stopRestartedOllama(pidFile, opts = {}) {
  const skip = new Set(opts.skipPids || []);
  const log = opts.log || (() => {});
  const waitMs = opts.waitMs == null ? 5000 : opts.waitMs;
  let pid = 0;
  try {
    pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  } catch {
    return { pid: null, stopped: false, reason: "no pid file" };
  }
  try {
    fs.unlinkSync(pidFile);
  } catch {}
  if (!Number.isInteger(pid) || pid <= 1) return { pid: null, stopped: false, reason: "bad pid" };
  if (skip.has(pid)) return { pid, stopped: false, reason: "launcher child" };
  if (!isOllamaServe(pid)) return { pid, stopped: false, reason: "not ollama serve" };
  log(`SIGTERM restarted ollama ${pid}`);
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
  const t0 = Date.now();
  while (alive(pid) && isOllamaServe(pid) && Date.now() - t0 < waitMs) await sleep(100);
  if (alive(pid) && isOllamaServe(pid)) {
    log(`SIGKILL restarted ollama ${pid}`);
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  return { pid, stopped: true, reason: "stopped" };
}

module.exports = { stopRestartedOllama, isOllamaServe };
