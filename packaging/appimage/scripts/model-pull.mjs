#!/usr/bin/env node
/**
 * First-run model fetch with JSON status for the setup UI.
 * Does NOT ship weights — pulls via Ollama into the user's Ollama store.
 *
 * Usage:
 *   node model-pull.mjs status
 *   node model-pull.mjs pull --models gemma4:12b,nomic-embed-text
 *   node model-pull.mjs cancel
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";

const dataDir = process.env.TF_USER_DATA || path.join(os.homedir(), ".local/share/tableforge");
const statusPath = path.join(dataDir, "setup-status.json");
const pidPath = path.join(dataDir, "setup-pull.pid");
fs.mkdirSync(dataDir, { recursive: true });

const CHOICES = {
  "gemma4:12b": { label: "Smart DM (gemma4:12b)", approx: "~8 GB", role: "smart" },
  "nomic-embed-text": { label: "Rules search embeddings", approx: "~274 MB", role: "embed" },
};

function writeStatus(patch) {
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(statusPath, "utf8")); } catch {}
  const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  fs.writeFileSync(statusPath, JSON.stringify(next, null, 2));
  return next;
}

function readStatus() {
  try { return JSON.parse(fs.readFileSync(statusPath, "utf8")); } catch {
    return { phase: "idle", models: [], current: null, percent: null, detail: "", error: null };
  }
}

function ollamaBin() {
  const candidates = [
    process.env.OLLAMA_BIN,
    path.join(dataDir, "ollama/bin/ollama"),
    "ollama",
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (c === "ollama") return c;
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {}
  }
  return null;
}

async function listTags() {
  try {
    const res = await fetch("http://127.0.0.1:11434/api/tags");
    if (!res.ok) return [];
    const j = await res.json();
    return (j.models || []).map((m) => m.name);
  } catch {
    return [];
  }
}

function parseArgs(argv) {
  const out = { cmd: argv[2] || "status", models: [], serveUi: false, port: 8790 };
  for (let i = 3; i < argv.length; i++) {
    if (argv[i] === "--models" && argv[i + 1]) out.models = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    if (argv[i] === "--ui") out.serveUi = true;
    if (argv[i] === "--port" && argv[i + 1]) out.port = Number(argv[++i]);
  }
  if (!out.models.length) out.models = ["gemma4:12b", "nomic-embed-text"];
  return out;
}

async function ensureOllamaUp(bin) {
  const tags = await listTags();
  if (tags) {
    try {
      const r = await fetch("http://127.0.0.1:11434/api/tags");
      if (r.ok) return true;
    } catch {}
  }
  if (!bin) return false;
  const child = spawn(bin, ["serve"], { detached: true, stdio: "ignore" });
  child.unref();
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch("http://127.0.0.1:11434/api/tags");
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function pullOne(bin, model) {
  return new Promise((resolve, reject) => {
    writeStatus({
      phase: "downloading",
      current: model,
      percent: 0,
      detail: `Starting ${model}…`,
      error: null,
      choice: CHOICES[model] || { label: model, approx: "?", role: "other" },
    });
    const child = spawn(bin, ["pull", model], { stdio: ["ignore", "pipe", "pipe"] });
    fs.writeFileSync(pidPath, String(child.pid));
    let last = "";
    const onChunk = (buf) => {
      const t = buf.toString();
      last = t;
      // ollama prints lines like "pulling manifest" / "downloading … 45%"
      const m = t.match(/(\d+(?:\.\d+)?)%/);
      const pct = m ? Number(m[1]) : null;
      const size = t.match(/(\d+(?:\.\d+)?\s*[KMGT]B)/i)?.[1];
      writeStatus({
        phase: "downloading",
        current: model,
        percent: pct,
        detail: t.trim().split("\n").filter(Boolean).slice(-1)[0] || last.slice(-120),
        bytesHint: size || null,
      });
    };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    child.on("error", reject);
    child.on("close", (code) => {
      try { fs.unlinkSync(pidPath); } catch {}
      if (code === 0) resolve();
      else reject(new Error(`ollama pull ${model} exited ${code}`));
    });
  });
}

async function runPull(models) {
  const bin = ollamaBin();
  if (!bin) {
    writeStatus({ phase: "error", error: "Ollama binary not found. Run first-run-setup.sh or install Ollama.", percent: null });
    process.exit(2);
  }
  writeStatus({ phase: "starting", models, detail: "Starting Ollama…", error: null, cancelRequested: false });
  const up = await ensureOllamaUp(bin);
  if (!up) {
    writeStatus({ phase: "error", error: "Could not start Ollama (is the port free?)." });
    process.exit(3);
  }
  const have = await listTags();
  for (const model of models) {
    const st = readStatus();
    if (st.cancelRequested) {
      writeStatus({ phase: "cancelled", detail: "Cancelled by user", current: model });
      process.exit(0);
    }
    const present = have.some((n) => n === model || n.startsWith(model + ":") || n.startsWith(model.split(":")[0]));
    // tags are like "qwen3:8b"
    if (have.includes(model) || have.some((n) => n.split(":")[0] === model.split(":")[0] && n.includes(model.split(":")[1] || ""))) {
      writeStatus({ phase: "skipping", current: model, percent: 100, detail: `${model} already installed` });
      continue;
    }
    try {
      await pullOne(bin, model);
      writeStatus({ phase: "done_one", current: model, percent: 100, detail: `${model} ready` });
    } catch (e) {
      writeStatus({ phase: "error", current: model, error: String(e.message || e), detail: "Pull failed — retry from the setup UI" });
      process.exit(4);
    }
  }
  writeStatus({ phase: "complete", current: null, percent: 100, detail: "All selected models ready", error: null });
  try { fs.writeFileSync(path.join(dataDir, ".setup-ok"), new Date().toISOString()); } catch {}
}

function cancel() {
  writeStatus({ cancelRequested: true, phase: "cancelling", detail: "Cancel requested…" });
  try {
    const pid = Number(fs.readFileSync(pidPath, "utf8"));
    if (pid) process.kill(pid, "SIGTERM");
  } catch {}
  console.log("cancel signalled");
}

function serveUi(port, uiDir) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    if (url.pathname === "/api/status") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(readStatus()));
      return;
    }
    if (url.pathname === "/api/choices") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(CHOICES));
      return;
    }
    if (url.pathname === "/api/pull" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let models = ["gemma4:12b", "nomic-embed-text"];
        try {
          const j = JSON.parse(body || "{}");
          if (Array.isArray(j.models) && j.models.length) models = j.models;
        } catch {}
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "pull", "--models", models.join(",")], {
          detached: true,
          stdio: "ignore",
          env: process.env,
        });
        child.unref();
        res.writeHead(202, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, models }));
      });
      return;
    }
    if (url.pathname === "/api/cancel" && req.method === "POST") {
      cancel();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    let file = url.pathname === "/" ? "/index.html" : url.pathname;
    const fp = path.join(uiDir, path.normalize(file).replace(/^(\.\.[/\\])+/, ""));
    if (!fp.startsWith(uiDir) || !fs.existsSync(fp)) {
      res.writeHead(404); res.end("not found"); return;
    }
    const ext = path.extname(fp);
    const type = ext === ".html" ? "text/html" : ext === ".css" ? "text/css" : ext === ".js" ? "text/javascript" : "text/plain";
    res.writeHead(200, { "content-type": type });
    fs.createReadStream(fp).pipe(res);
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Setup UI http://127.0.0.1:${port}/`);
    writeStatus({ phase: readStatus().phase || "idle", ui: `http://127.0.0.1:${port}/` });
  });
}

import { fileURLToPath } from "node:url";
const args = parseArgs(process.argv);
if (args.cmd === "status") {
  console.log(JSON.stringify(readStatus(), null, 2));
} else if (args.cmd === "cancel") {
  cancel();
} else if (args.cmd === "pull") {
  await runPull(args.models);
} else if (args.cmd === "ui") {
  const uiDir = process.env.TF_SETUP_UI || path.join(path.dirname(fileURLToPath(import.meta.url)), "../setup-ui");
  serveUi(args.port, uiDir);
} else {
  console.error("Unknown command", args.cmd);
  process.exit(1);
}
