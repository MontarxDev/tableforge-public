import { serve } from "@hono/node-server";
import fs from "node:fs";
import path from "node:path";
import { createServer as createHttpsServer } from "node:https";
import { createDb } from "./db/client.js";
import { createApp } from "./app.js";
import { env } from "./env.js";
import { createLlmClient } from "./ai/ollama.js";
import { withPrefixKeeper } from "./ai/prefix-cache.js";
import { resolveCatalogRoot, enableRuleEmbeddings } from "./boot.js";
import { embedderFromEnv } from "./rules/embedder.js";
import { configureMemory } from "./ai/memory/service.js";
import { backupConfigFromEnv, bootBackups, startBackupSchedule } from "./services/backups.js";

// Backups first: apply a staged full restore and snapshot before an upgrade, while the DB is closed.
const backups = backupConfigFromEnv(env.DB_PATH, env.UPLOAD_ROOT);
const backupHours = Number(process.env.TF_BACKUP_INTERVAL_HOURS ?? 24);
try {
  await bootBackups(env.DB_PATH, backups);
} catch (e: any) {
  console.error(`Backups: boot step failed (${e?.message ?? e}); continuing`);
}
const db = createDb(env.DB_PATH);
const catalogRoot = resolveCatalogRoot(env.CATALOG_ROOT);
// Round 9: keep the DM prompt prefix warm in Ollama's KV cache between turns (TF_PREFIX_PRIME=0 turns it off).
const llm = createLlmClient({
  baseUrl: env.LLM_BASE_URL,
  model: env.LLM_MODEL,
});
const ollama = process.env.TF_PREFIX_PRIME === "0" ? llm : withPrefixKeeper(llm, { log: process.env.TF_LLM_TIMING ? (l) => console.log(l) : undefined });
const app = createApp({
  db,
  sessionSecret: env.SESSION_SECRET,
  catalogRoot,
  uploadRoot: env.UPLOAD_ROOT,
  ollama,
  // Image gen: Image settings only (free Pollinations, or a DM-pasted xAI key — never LLM env keys).
  backups,
  backupIntervalHours: backupHours,
});
startBackupSchedule(db, backups, backupHours);
console.log(`Backups: ${backupHours > 0 ? `every ${backupHours}h` : "schedule off"}, keep ${backups.keep} (+${backups.keepPreUpgrade} pre-upgrade) in ${backups.root}`);

const embedder = embedderFromEnv(env.LLM_BASE_URL, env.LLM_PROVIDER);
configureMemory({ embedder });
const embedCache = process.env.TF_EMBED_CACHE ?? path.resolve(catalogRoot, "../cache/rules-embeddings");
console.log(`Rules RAG: ${embedder ? `bm25 now, nomic embeddings warming (${embedder.model})` : "bm25 keyword search (no embedding endpoint)"}`);
void enableRuleEmbeddings((app as any).registry, embedder, embedCache);
(app as any).rulebooks?.setEmbedder(embedder, embedCache);

const bindHost = (process.env.TF_BIND_HOST ?? "0.0.0.0").trim() || "0.0.0.0";
serve({ fetch: app.fetch, port: env.PORT, hostname: bindHost }, (info) => {
  const shown = bindHost === "0.0.0.0" ? "127.0.0.1" : bindHost;
  console.log(`Tableforge host listening on http://${shown}:${info.port} (bind ${bindHost})`);
  console.log(`DB: ${path.resolve(env.DB_PATH)}`);
  // Never log API keys — host + provider + model only.
  const img = (app as any).imageSettings?.publicView?.();
  console.log(`Scene art: ${img?.ready ? `${img.provider} (${img.model})` : "offline curated backdrops (enable free Pollinations or paste a key in Image settings)"}`);
  console.log(`LLM: provider=${env.LLM_PROVIDER} host=${env.LLM_BASE_HOST} model=${env.LLM_MODEL}`);
});

// LAN HTTPS (optional): phones in the room get a secure origin for the mic without a tunnel.
// Cert/key from scripts/lan-cert.sh (mkcert when installed, else self-signed). See docs/remote-play.md.
if (process.env.TF_HTTPS_CERT && process.env.TF_HTTPS_KEY) {
  try {
    const httpsPort = Number(process.env.TF_HTTPS_PORT ?? 8443);
    serve({
      fetch: app.fetch,
      port: httpsPort,
      createServer: createHttpsServer as any,
      serverOptions: { cert: fs.readFileSync(process.env.TF_HTTPS_CERT), key: fs.readFileSync(process.env.TF_HTTPS_KEY) },
    });
    console.log(`LAN HTTPS: https://<this-pc>:${httpsPort} (built client + API)`);
  } catch (e: any) {
    console.error(`LAN HTTPS disabled: ${e?.message ?? e}`);
  }
}

// Remote play: never leave a cloudflared child behind.
const remote = (app as any).remote as { stop: () => void; running: boolean } | undefined;
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(sig, () => {
    // SIGHUP only means "terminal closed" when we have one; under nohup / a service manager keep serving.
    if (sig === "SIGHUP" && !process.stdout.isTTY) {
      console.log("Received SIGHUP without a terminal: still serving");
      return;
    }
    console.log(`Received ${sig}: shutting down${remote?.running ? " (closing the remote-play tunnel)" : ""}`);
    try {
      remote?.stop();
    } finally {
      process.exit(0);
    }
  });
}
process.on("exit", () => {
  if (remote?.running) remote.stop();
});
if (process.env.TF_REMOTE_AUTOSTART === "1") {
  // Opt-in: bring the tunnel up with the host (e.g. a systemd unit for a standing named tunnel).
  setTimeout(() => void (remote as any)?.start?.(process.env.TF_REMOTE_PUBLIC_URL ? "named" : "quick"), 3000);
}
