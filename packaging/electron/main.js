// Tableforge one-app shell (Electron). One icon: launching starts what the table needs (Ollama if not
// already running, faster-whisper STT, the host serving the built client; Piper runs per line inside the
// host), shows progress, and closing the window stops every process it started (Ollama only if it started it).
"use strict";
const { app, BrowserWindow, Tray, Menu, clipboard, nativeImage, shell, Notification, screen } = require("electron");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { stopRestartedOllama } = require("./ollama-reap.js");
const http = require("node:http");

const LIB = process.env.TF_APP_LIB || path.resolve(__dirname, "..");
const HOME = os.homedir();
const DATA = process.env.TF_USER_DATA || path.join(process.env.XDG_DATA_HOME || path.join(HOME, ".local/share"), "tableforge");
const CONF = path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, ".config"), "tableforge", "app.env");
const LOGS = path.join(DATA, "logs");
const PIDFILE = path.join(DATA, "app-children.json");
for (const d of [DATA, LOGS, path.join(DATA, "uploads"), path.join(DATA, "voices")]) fs.mkdirSync(d, { recursive: true });

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
// The table UI is light; GPU compositing in a sandboxless AppImage crashes on some iGPUs (Intel ENOMEM) and
// competes with the local model for VRAM. Software rendering is the safe default (TF_APP_GPU=1 to opt in).
if (process.env.TF_APP_GPU !== "1") app.disableHardwareAcceleration();

// ---------- environment ----------
function readEnvFile(p) {
  const out = {};
  try {
    for (const line of fs.readFileSync(p, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^["']|["']$/g, "").replace(/^~(?=\/)/, HOME);
    }
  } catch {}
  return out;
}
const user = readEnvFile(CONF);
const E = { ...process.env, ...user };
// Local-only: cloud keys never reach the host (no opt-in).
for (const k of ["TF_LLM_API_KEY", "DREAMCATCHER_GROK_API_KEY", "XAI_API_KEY", "TF_XAI_API_KEY"]) delete E[k];
const def = (k, v) => { if (!E[k]) E[k] = v; };
const RUNTIME = path.join(LIB, "runtime");
def("TF_BIND_HOST", "0.0.0.0"); def("TF_PORT", "8787");
def("TF_DB_PATH", path.join(DATA, "tableforge.db")); def("TF_UPLOAD_ROOT", path.join(DATA, "uploads"));
def("TF_CATALOG_ROOT", path.join(LIB, "data/catalogs")); def("TF_THEME_ROOT", path.join(LIB, "data/themes")); def("TF_ART_ROOT", path.join(LIB, "data/art"));
def("TF_CLIENT_DIST", path.join(LIB, "client-dist"));
def("TF_LLM_BASE_URL", "http://127.0.0.1:11434/v1"); def("TF_LLM_MODEL", "gemma4:12b"); // Smart-only DM: no Fast model is configured or downloaded.
def("TF_EMBED_BASE_URL", "http://127.0.0.1:11434"); def("TF_EMBED_MODEL", "nomic-embed-text");
// Read only when `ollama serve` starts. Flash attention is left to Ollama ("auto" turns it on where the GPU
// supports it) and the KV cache stays f16 (q8_0 costs DM quality); see docs/omarchy-runbook.md.
def("OLLAMA_CONTEXT_LENGTH", "16384");
def("OLLAMA_NUM_PARALLEL", "1");
def("OLLAMA_MAX_LOADED_MODELS", "2");
def("OLLAMA_KEEP_ALIVE", "-1");
def("TF_NUM_CTX", "16384");
def("TF_OLLAMA_KEEP_ALIVE", "-1");
const bundledPiper = path.join(RUNTIME, "piper/piper");
const venvPiper = path.join(DATA, "piper-venv/bin/piper");
if (!E.TF_PIPER_BIN) { if (fs.existsSync(venvPiper)) E.TF_PIPER_BIN = venvPiper; else if (fs.existsSync(bundledPiper)) E.TF_PIPER_BIN = bundledPiper; }
if (!E.TF_PIPER_VOICES_DIR) for (const d of [path.join(DATA, "piper-voices"), path.join(RUNTIME, "piper/voices"), path.join(DATA, "voices")]) if (fs.existsSync(d) && fs.readdirSync(d).some((f) => f.endsWith(".onnx"))) { E.TF_PIPER_VOICES_DIR = d; break; }
def("TF_TTS_PROVIDER", "auto"); def("TF_STT_PROVIDER", "auto"); def("TF_WHISPER_URL", "http://127.0.0.1:8178");
E.PATH = `${path.join(RUNTIME, "node/bin")}:${path.join(RUNTIME, "piper")}:${path.join(DATA, "ollama/bin")}:${path.join(HOME, ".local/ollama/bin")}:${path.join(HOME, ".local/bin")}:/usr/local/bin:${E.PATH || "/usr/bin:/bin"}`;
const PORT = Number(E.TF_PORT);
const HOST_URL = `http://127.0.0.1:${PORT}/`;

// ---------- Ollama settings (round 8) ----------
const OLLAMA_SETTINGS = E.TF_OLLAMA_SETTINGS || path.join(DATA, "ollama-settings.json");
E.TF_OLLAMA_SETTINGS = OLLAMA_SETTINGS;
const OLLAMA_PIDFILE = path.join(DATA, "ollama.pid");
function flashSetting() { try { const v = JSON.parse(fs.readFileSync(OLLAMA_SETTINGS, "utf8")).flashAttention; return v === "on" || v === "off" ? v : "auto"; } catch { return "auto"; } }

// ---------- children ----------
const children = []; // { name, pid, child }
function savePids() { try { fs.writeFileSync(PIDFILE, JSON.stringify(children.map((c) => ({ name: c.name, pid: c.pid, cmd: c.cmd })), null, 1)); } catch {} }
function startChild(name, cmd, args, opts = {}) {
  const log = fs.openSync(path.join(LOGS, `${name}.log`), "a");
  const child = spawn(cmd, args, { env: opts.env || E, cwd: opts.cwd || LIB, detached: true, stdio: ["ignore", log, log] });
  const rec = { name, pid: child.pid, child, cmd: [cmd, ...args].join(" ") };
  children.push(rec); savePids();
  child.on("exit", (code, sig) => { rec.exited = true; fs.appendFileSync(path.join(LOGS, "app.log"), `${new Date().toISOString()} ${name} exited ${sig || code}\n`); });
  return rec;
}
const alog = (m) => { try { fs.appendFileSync(path.join(LOGS, "app.log"), `${new Date().toISOString()} ${m}\n`); } catch {} };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function stopAll() {
  alog(`stopping ${children.map((c) => `${c.name}:${c.pid}`).join(" ")}`);
  // Reverse start order: host first (it closes its tunnel / piper children), then STT, then Ollama.
  for (const c of [...children].reverse()) {
    if (!alive(c.pid)) continue;
    alog(`SIGTERM ${c.name} ${c.pid}`);
    try { process.kill(-c.pid, "SIGTERM"); } catch { try { process.kill(c.pid, "SIGTERM"); } catch {} }
    for (let i = 0; i < 50 && alive(c.pid); i++) await sleep(100);
    if (alive(c.pid)) { try { process.kill(-c.pid, "SIGKILL"); } catch { try { process.kill(c.pid, "SIGKILL"); } catch {} } }
  }
  // An Ollama the host restarted (flash-attention setting) isn't in children: stop it too, if it's still ours.
  try { await stopRestartedOllama(OLLAMA_PIDFILE, { skipPids: children.map((c) => c.pid), log: alog }); } catch {}
  // Grandchildren that slipped their group (e.g. cloudflared): anything still in our groups.
  for (const c of children) { try { process.kill(-c.pid, "SIGKILL"); } catch {} }
  alog(`stopped; still alive: ${children.filter((c) => alive(c.pid)).map((c) => c.pid).join(",") || "none"}`);
  children.length = 0;
  try { fs.unlinkSync(PIDFILE); } catch {}
}
// A crash last time left children behind: reap them if they're still ours.
function reapStale() {
  let old = [];
  try { old = JSON.parse(fs.readFileSync(PIDFILE, "utf8")); } catch { return; }
  for (const o of old) {
    let cmdline = "";
    try { cmdline = fs.readFileSync(`/proc/${o.pid}/cmdline`, "utf8").replace(/\0/g, " ").trim(); } catch { continue; }
    if (o.cmd && cmdline.startsWith(o.cmd.split(" ")[0])) { try { process.kill(-o.pid, "SIGTERM"); } catch { try { process.kill(o.pid, "SIGTERM"); } catch {} } }
  }
  try { fs.unlinkSync(PIDFILE); } catch {}
}

// ---------- helpers ----------
function get(url, timeout = 2000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout }, (res) => { let b = ""; res.on("data", (d) => (b += d)); res.on("end", () => resolve({ status: res.statusCode, body: b })); });
    req.on("error", () => resolve(null)); req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}
/** Fire-and-wait JSON POST to local Ollama; resolves with the status code (0 on error). */
function postJson(url, obj, timeout = 180000) {
  return new Promise((resolve) => {
    const data = JSON.stringify(obj);
    const req = http.request(url, { method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) }, timeout }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode || 0));
    });
    req.on("error", () => resolve(0));
    req.on("timeout", () => { req.destroy(); resolve(0); });
    req.end(data);
  });
}
async function waitFor(url, ms, ok = (r) => r && r.status < 500) { const t = Date.now(); while (Date.now() - t < ms) { if (ok(await get(url))) return true; await sleep(400); } return false; }
function which(bin) { const r = spawnSync("sh", ["-c", `command -v ${bin}`], { env: E, encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : null; }

let splash = null, win = null, tray = null, quitting = false;
const step = (id, name, state, msg = "", pct = null) => { if (splash && !splash.isDestroyed()) splash.webContents.executeJavaScript(`setStep(${JSON.stringify(id)},${JSON.stringify(name)},${JSON.stringify(state)},${JSON.stringify(msg)},${pct == null ? "null" : pct})`).catch(() => {}); };
const fail = (t) => { if (splash && !splash.isDestroyed()) splash.webContents.executeJavaScript(`setError(${JSON.stringify(t)})`).catch(() => {}); };

async function pullModel(name, id) {
  return new Promise((resolve) => {
    const req = http.request("http://127.0.0.1:11434/api/pull", { method: "POST", headers: { "content-type": "application/json" } }, (res) => {
      let buf = "", okDone = false;
      res.on("data", (d) => {
        buf += d; const lines = buf.split("\n"); buf = lines.pop();
        for (const l of lines) { try { const j = JSON.parse(l); if (j.error) { step(id, `Model ${name}`, "err", j.error); } else if (j.total) step(id, `Downloading ${name}`, "run", `${(j.completed / 1e9 || 0).toFixed(1)} / ${(j.total / 1e9).toFixed(1)} GB`, Math.round((100 * (j.completed || 0)) / j.total)); if (j.status === "success") okDone = true; } catch {} }
      });
      res.on("end", () => resolve(okDone));
    });
    req.on("error", () => resolve(false)); req.end(JSON.stringify({ name, stream: true }));
  });
}

// ---------- boot ----------
async function boot() {
  reapStale();
  // 1. Ollama: reuse a running one, else start it (and own it).
  step("ollama", "Ollama (local AI)", "run", "checking…");
  if (await get("http://127.0.0.1:11434/api/tags")) step("ollama", "Ollama (local AI)", "ok", "already running");
  else {
    let bin = which("ollama") || (fs.existsSync(path.join(DATA, "ollama/bin/ollama")) ? path.join(DATA, "ollama/bin/ollama") : null);
    if (!bin && fs.existsSync(path.join(LIB, "scripts/first-run-setup.sh"))) {
      step("ollama", "Ollama (local AI)", "run", "downloading Ollama (first run)…");
      spawnSync("bash", [path.join(LIB, "scripts/first-run-setup.sh")], { env: { ...E, TF_NO_OLLAMA_SERVE: "1", TF_USER_DATA: DATA }, stdio: "ignore", timeout: 600000 });
      bin = fs.existsSync(path.join(DATA, "ollama/bin/ollama")) ? path.join(DATA, "ollama/bin/ollama") : null;
    }
    if (!bin) { step("ollama", "Ollama (local AI)", "err", "not installed"); fail("Ollama isn't installed and couldn't be downloaded. Install it from ollama.com, then reopen Tableforge."); return; }
    // Flash attention is the user's setting (AI settings → Flash attention); "auto" leaves it to Ollama.
    const flash = flashSetting();
    const oenv = { ...E };
    if (flash === "on") oenv.OLLAMA_FLASH_ATTENTION = "1"; else if (flash === "off") oenv.OLLAMA_FLASH_ATTENTION = "0"; else delete oenv.OLLAMA_FLASH_ATTENTION;
    const orec = startChild("ollama", bin, ["serve"], { cwd: DATA, env: oenv });
    // The host may restart this Ollama to apply the setting: it needs the PID, binary and log.
    try { fs.writeFileSync(OLLAMA_PIDFILE, `${orec.pid}\n`); } catch {}
    E.TF_OLLAMA_PIDFILE = OLLAMA_PIDFILE; E.TF_OLLAMA_BIN = bin; E.TF_OLLAMA_LOG = path.join(LOGS, "ollama.log");
    if (!(await waitFor("http://127.0.0.1:11434/api/tags", 30000))) { step("ollama", "Ollama (local AI)", "err", "didn't start"); fail(`Ollama didn't start — see ${LOGS}/ollama.log`); return; }
    step("ollama", "Ollama (local AI)", "ok", "started");
  }
  // 2. Models: download what's missing (first run). The fine-tuned DM is used when present.
  const tags = JSON.parse((await get("http://127.0.0.1:11434/api/tags"))?.body || "{}").models?.map((m) => m.name) || [];
  const has = (m) => tags.includes(m) || tags.includes(`${m}:latest`);
  if (!E.TF_LLM_MODEL_SMART) E.TF_LLM_MODEL_SMART = has("tableforge-dm") ? "tableforge-dm" : "gemma4:12b";
  def("TF_LLM_MODEL_SMART_FALLBACK", "gemma4:12b");
  const need = [...new Set([E.TF_LLM_MODEL_SMART, E.TF_LLM_MODEL_SMART_FALLBACK, E.TF_EMBED_MODEL])].filter((m) => !has(m) && m !== "tableforge-dm");
  step("models", "AI models", "run", need.length ? `${need.length} to download` : "checking…");
  for (const m of need) if (!(await pullModel(m, "models"))) { step("models", "AI models", "err", `couldn't download ${m}`); fail(`Couldn't download ${m}. Check your internet connection and reopen.`); return; }
  // Load the DM and leave it resident (keep_alive -1 is a JSON number); the embedder lives on the CPU.
  step("models", "AI models", "run", `warming ${E.TF_LLM_MODEL_SMART}…`);
  if (has(E.TF_LLM_MODEL_SMART)) await postJson("http://127.0.0.1:11434/api/generate", { model: E.TF_LLM_MODEL_SMART, keep_alive: -1, prompt: "" });
  if (has(E.TF_EMBED_MODEL)) await postJson("http://127.0.0.1:11434/api/embed", { model: E.TF_EMBED_MODEL, keep_alive: -1, input: "ready", options: { num_gpu: 0 } }, 120000);
  step("models", "AI models", "ok", `DM: ${E.TF_LLM_MODEL_SMART}`);
  // 3. Speech-to-text (optional): faster-whisper venv.
  step("stt", "Voice input (Whisper)", "run", "checking…");
  if (await get(`${E.TF_WHISPER_URL}/`)) step("stt", "Voice input (Whisper)", "ok", "already running");
  else {
    const py = path.join(DATA, "whisper-venv/bin/python");
    const srv = [path.join(LIB, "scripts/stt-server.py"), path.join(LIB, "../../../scripts/stt-server.py")].find((p) => fs.existsSync(p));
    if (fs.existsSync(py) && srv) {
      const u = new URL(E.TF_WHISPER_URL);
      // CPU/int8 keeps the GPU for the DM; offline cache, no Hugging Face telemetry.
      const threads = E.TF_WHISPER_CPU_THREADS ? ["--cpu-threads", String(E.TF_WHISPER_CPU_THREADS)] : [];
      startChild("whisper", py, [srv, "--model", E.TF_WHISPER_MODEL || "base.en", "--host", u.hostname, "--port", u.port || "8178", "--device", "cpu", "--compute-type", "int8", ...threads], { cwd: DATA, env: { ...E, HF_HUB_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1" } });
      step("stt", "Voice input (Whisper)", (await waitFor(`${E.TF_WHISPER_URL}/`, 60000, (r) => !!r)) ? "ok" : "err", "started");
    } else step("stt", "Voice input (Whisper)", "skip", "not installed (typing works)");
  }
  step("tts", "Narration voice (Piper)", E.TF_PIPER_BIN ? "ok" : "skip", E.TF_PIPER_BIN ? "ready" : "not installed");
  // 4. Host (production: serves the built client; no Vite).
  step("host", "Table server", "run", "starting…");
  if ((await get(`${HOST_URL}api/health`))?.status === 200) step("host", "Table server", "ok", `already running on :${PORT}`);
  else {
    const node = fs.existsSync(path.join(RUNTIME, "node/bin/node")) ? path.join(RUNTIME, "node/bin/node") : which("node");
    const tsx = path.join(LIB, "node_modules/tsx/dist/cli.mjs");
    startChild("host", node, [tsx, path.join(LIB, "packages/host/src/index.ts")], { env: { ...E, NODE_PATH: path.join(LIB, "node_modules") } });
    if (!(await waitFor(`${HOST_URL}api/health`, 90000, (r) => r && r.status === 200))) { step("host", "Table server", "err", "didn't start"); fail(`The table server didn't start — see ${LOGS}/host.log`); return; }
    step("host", "Table server", "ok", `on :${PORT}`);
  }
  openTable();
}

function lanUrls() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) for (const a of addrs || []) if (a.family === "IPv4" && !a.internal && !/^(docker|br-|veth|virbr|tailscale|zt)/.test(name)) out.push(`http://${a.address}:${PORT}/`);
  return out;
}
async function copyJoinLink() {
  const lines = lanUrls().map((u) => `Same Wi-Fi: ${u}`);
  try {
    const r = win && !win.isDestroyed() ? await win.webContents.executeJavaScript("fetch('/api/remote/public',{credentials:'include'}).then(r=>r.ok?r.json():null).catch(()=>null)") : null;
    if (r?.on && r.url) lines.unshift(`Anywhere: ${r.url}`);
    else lines.push("(Remote play is off — turn it on in the DM panel for a link that works outside your Wi-Fi.)");
  } catch {}
  const text = lines.join("\n");
  clipboard.writeText(text);
  if (Notification.isSupported()) new Notification({ title: "Join link copied", body: text }).show();
  return text;
}
function iconPath() { return [path.join(__dirname, "icon.png"), path.join(process.env.APPDIR || "", "tableforge.png")].find((p) => p && fs.existsSync(p)); }
function makeTray() {
  try {
    const ic = iconPath();
    tray = new Tray(ic ? nativeImage.createFromPath(ic).resize({ width: 22, height: 22 }) : nativeImage.createEmpty());
    tray.setToolTip("Tableforge");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open the table", click: () => focusWin() },
      { label: "Copy join link (phones)", click: () => void copyJoinLink() },
      { label: "Open logs folder", click: () => void shell.openPath(LOGS) },
      { type: "separator" },
      { label: "Quit Tableforge", click: () => app.quit() },
    ]));
    tray.on("click", () => focusWin());
  } catch (e) { fs.appendFileSync(path.join(LOGS, "app.log"), `tray unavailable: ${e.message}\n`); }
}
function appMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Tableforge", submenu: [{ label: "Copy join link (phones)", accelerator: "CmdOrCtrl+Shift+J", click: () => void copyJoinLink() }, { label: "Open logs folder", click: () => void shell.openPath(LOGS) }, { type: "separator" }, { label: "Quit", accelerator: "CmdOrCtrl+Q", click: () => app.quit() }] },
    { label: "View", submenu: [{ role: "reload" }, { role: "togglefullscreen" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }, { role: "toggleDevTools" }] },
  ]));
}
function focusWin() { const w = win && !win.isDestroyed() ? win : splash; if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } }
const WINDOW_FILE = path.join(DATA, "window.json");
function readWindow() {
  try { return JSON.parse(fs.readFileSync(WINDOW_FILE, "utf8")); } catch { return null; }
}
function boundsOnScreen(b) {
  if (!b || typeof b.width !== "number" || typeof b.x !== "number") return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 80 && b.x + Math.min(b.width, 400) > a.x + 40 && b.y < a.y + a.height - 80 && b.y + 80 > a.y;
  });
}
function rememberWindow() {
  if (!win || win.isDestroyed()) return;
  const b = win.getNormalBounds();
  try { fs.writeFileSync(WINDOW_FILE, JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() })); } catch {}
}
function openTable() {
  const saved = readWindow();
  const restore = saved && saved.maximized === false && boundsOnScreen(saved);
  win = new BrowserWindow({
    width: restore ? saved.width : 1400,
    height: restore ? saved.height : 900,
    x: restore ? saved.x : undefined,
    y: restore ? saved.y : undefined,
    show: false, backgroundColor: "#16121c", title: "Tableforge", icon: iconPath(), autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true },
  });
  const place = () => {
    if (!win || win.isDestroyed()) return;
    if (!saved || saved.maximized !== false) win.maximize();
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(HOST_URL)) { void shell.openExternal(url); return { action: "deny" }; }
    let table = false;
    try { table = new URL(url).pathname.startsWith("/table/"); } catch {}
    if (!table) return { action: "allow" };
    // Second window for a TV or another monitor. Closing it leaves the DM window up.
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        width: 1600, height: 900, fullscreenable: true, backgroundColor: "#1a1410",
        title: "Tableforge — Table", autoHideMenuBar: true,
        webPreferences: { contextIsolation: true, sandbox: true },
      },
    };
  });
  // Mic for voice input from the table window (local host only).
  win.webContents.session.setPermissionRequestHandler((wc, perm, cb) => cb(wc.getURL().startsWith(HOST_URL) && ["media", "clipboard-sanitized-write", "notifications", "fullscreen"].includes(perm)));
  let shown = false;
  const reveal = () => { if (shown || !win || win.isDestroyed()) return; shown = true; place(); win.show(); win.focus(); if (splash && !splash.isDestroyed()) splash.destroy(); splash = null; };
  win.once("ready-to-show", reveal);
  let placeTimer = null;
  const queueRemember = () => { clearTimeout(placeTimer); placeTimer = setTimeout(rememberWindow, 400); };
  win.on("resize", queueRemember);
  win.on("move", queueRemember);
  win.on("close", rememberWindow);
  win.webContents.once("did-finish-load", reveal);
  setTimeout(reveal, 10000);
  win.webContents.on("did-fail-load", (_e, code, desc, url) => { fs.appendFileSync(path.join(LOGS, "app.log"), `load failed ${code} ${desc} ${url}\n`); setTimeout(() => win && !win.isDestroyed() && win.loadURL(HOST_URL), 1500); });
  win.on("closed", () => { alog("window closed"); win = null; app.quit(); });
  void win.loadURL(HOST_URL);
}

// A second launch focuses this window ("--copy-join-link" copies the phone link instead, for scripts/shortcuts).
app.on("second-instance", (_e, argv) => { if (argv.includes("--copy-join-link")) void copyJoinLink().then((t) => alog(`join link copied: ${t.replace(/\n/g, " | ")}`)); else focusWin(); });
app.on("window-all-closed", () => app.quit());
// Every quit path (window close, tray Quit, Ctrl+Q) waits for the children to stop; app.exit() ends it.
app.on("before-quit", (e) => {
  e.preventDefault();
  if (quitting) return;
  quitting = true; alog("quit requested");
  void stopAll().finally(() => app.exit(0));
});
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => {
  alog(`signal ${sig}`); if (!quitting) { quitting = true; void stopAll().finally(() => app.exit(0)); } });

app.whenReady().then(() => {
  appMenu(); makeTray();
  splash = new BrowserWindow({ width: 560, height: 420, title: "Tableforge", icon: iconPath(), autoHideMenuBar: true, resizable: false, webPreferences: { contextIsolation: true, sandbox: true } });
  splash.on("closed", () => { splash = null; if (!win || win.isDestroyed() || !win.isVisible()) app.quit(); });
  void splash.loadFile(path.join(__dirname, "splash.html")).then(() => boot().catch((e) => fail(String(e?.stack || e))));
});

process.on("exit", (code) => alog(`exit ${code}`));
