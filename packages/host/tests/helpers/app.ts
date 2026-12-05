import { createOllamaSettingsStore, type OllamaSettingsStore } from "../../src/services/ollama-settings.js";
import { configureSimDriver } from "../../src/services/sim-driver.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, type Db } from "../../src/db/client.js";
import { createApp } from "../../src/app.js";
import type { OllamaClient } from "../../src/ai/ollama.js";
import type { ImageGenClient } from "../../src/services/image-gen.js";
import type { ImageSettingsStore } from "../../src/services/image-settings.js";
import type { TtsService } from "../../src/services/tts.js";
import type { SttService } from "../../src/services/stt.js";

const catalogRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../data/catalogs");

export function createTestApp(opts?: {
  dbPath?: string;
  ollama?: OllamaClient;
  imageGen?: ImageGenClient | null;
  imageSettings?: ImageSettingsStore;
  tts?: TtsService;
  stt?: SttService;
  backupRoot?: string;
  remote?: import("../../src/services/remote.js").RemoteTunnel;
  clientDist?: string;
  rulebooks?: { booksDir: string; dataDir: string; watch?: boolean; settleMs?: number };
  ollamaSettings?: OllamaSettingsStore;
}) {
  const dbPath =
    opts?.dbPath ??
    path.join(os.tmpdir(), `tf-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
  const db = createDb(dbPath);
  const stubOllama: OllamaClient = opts?.ollama ?? {
    chatCompletion: async () => ({
      choices: [{ message: { role: "assistant", content: "The scene is quiet." } }],
    }),
  };
  const uploadRoot = path.join(os.tmpdir(), `tf-uploads-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.mkdirSync(uploadRoot, { recursive: true });
  const app = createApp({
    db,
    sessionSecret: "test-secret",
    catalogRoot,
    uploadRoot,
    ollama: stubOllama,
    imageGen: opts?.imageGen ?? null,
    imageSettings: opts?.imageSettings,
    tts: opts?.tts,
    stt: opts?.stt,
    remote: opts?.remote,
    clientDist: opts?.clientDist ?? path.join(os.tmpdir(), "tf-no-client-dist"),
    rulebooks: opts?.rulebooks,
    // Tests never manage a real Ollama, whatever TF_OLLAMA_PIDFILE says.
    ollamaSettings:
      opts?.ollamaSettings ??
      createOllamaSettingsStore({
        filePath: path.join(uploadRoot, "ollama-settings.json"),
        pidFile: null,
        runtime: { cmdline: () => null, envOf: () => undefined, kill: () => {}, alive: () => false, start: () => 0, ready: async () => false, warm: async () => false, warmEmbed: async () => false, sleep: async () => {} },
      }),
    backups: { root: opts?.backupRoot ?? `${uploadRoot}-backups`, uploadRoot, keep: 3, keepPreUpgrade: 2 },
  });
  return {
    app,
    db,
    dbPath,
    uploadRoot,
    cleanup: () => {
      configureSimDriver(null);
      cleanupDb(db, dbPath);
      try {
        fs.rmSync(uploadRoot, { recursive: true, force: true });
        fs.rmSync(`${uploadRoot}-backups`, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    },
  };
}

export function cleanupDb(db: Db, dbPath: string) {
  try {
    db.$client.close();
  } catch {
    /* ignore */
  }
  for (const p of [dbPath, dbPath + "-wal", dbPath + "-shm"]) {
    try {
      fs.unlinkSync(p);
    } catch {
      /* ignore */
    }
  }
}

export async function registerUser(
  app: { request: typeof createApp extends (...a: any) => infer R ? R["request"] : never },
  overrides?: Partial<{ email: string; password: string; displayName: string }>,
) {
  const email = overrides?.email ?? `u-${Math.random().toString(16).slice(2)}@test.co`;
  const password = overrides?.password ?? "password123";
  const displayName = overrides?.displayName ?? "Tester";
  const res = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, displayName }),
  });
  const body = await res.json();
  return { token: body.token as string, user: body.user, email, password };
}

export async function createCampaign(
  app: { request: Function },
  token: string,
  overrides?: Record<string, unknown>,
) {
  const res = await app.request("/api/campaigns", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      name: "Test Campaign",
      catalogId: "dnd.srd51.ccby.v1",
      dmMode: "ai_alone",
      ...overrides,
    }),
  });
  return res.json();
}
