import { Hono } from "hono";
import { cors } from "hono/cors";

/** Origins of the bundled store app (Capacitor WebView). */
export const APP_ORIGINS = new Set(["https://localhost", "capacitor://localhost"]);
import type { Db } from "./db/client.js";
import { migrate } from "./db/client.js";
import { createAuthRoutes, requireAuth } from "./routes/auth.js";
import { createCampaignRoutes, createJoinRoute } from "./routes/campaigns.js";
import { createCharacterRoutes } from "./routes/characters.js";
import { createSpellbookRoutes } from "./routes/spellbook.js";
import { createProgressionRoutes } from "./routes/progression.js";
import { createEconomyRoutes } from "./routes/economy.js";
import { createHandoutRoutes } from "./routes/handouts.js";
import { createAdventureRoutes } from "./routes/adventures.js";
import { createBackupRoutes } from "./routes/backups.js";
import { createRemoteRoutes } from "./routes/remote.js";
import { createTutorialRoutes } from "./routes/tutorial.js";
import { createTutorialDirector } from "./services/tutorial.js";
import { createRulebookRoutes } from "./routes/rulebooks.js";
import { createRulebookService, defaultRulebookDirs } from "./rulebooks/service.js";
import { createRateLimits, rateGuard, remoteGuard, securityHeaders } from "./routes/remote-guard.js";
import { createRemoteTunnel, type RemoteTunnel } from "./services/remote.js";
import { defaultClientDist, staticClient } from "./services/static-client.js";
import { backupConfigFromEnv, type BackupConfig } from "./services/backups.js";
import { createTableRoutes, realtimeMiddleware } from "./routes/table.js";
import { createTablePlayRoutes } from "./routes/table-play.js";
import { createSessionRoutes } from "./routes/sessions.js";
import { createChatRoutes } from "./routes/chat.js";
import { createTableRulesRoutes } from "./routes/table-rules.js";
import { createOverrideRoutes } from "./routes/overrides.js";
import { createMapRoutes } from "./routes/maps.js";
import { createHealthRoutes } from "./routes/health.js";
import { createExportRoutes } from "./routes/export.js";
import { createCombatRoutes } from "./routes/combat.js";
import { createSimultaneousRoutes } from "./routes/simultaneous.js";
import { createMapGenRoutes } from "./routes/mapgen.js";
import { createMemoryRoutes } from "./routes/memory.js";
import { createThemeRoutes } from "./routes/themes.js";
import { createCatalogRoutes } from "./routes/catalogs.js";
import { createCopilotRoutes } from "./routes/copilot.js";
import { createUtilityRoutes } from "./routes/utility.js";
import { createImportRoutes } from "./routes/import.js";
import { createVoiceRoutes } from "./routes/voice.js";
import { createUploadRoutes } from "./routes/uploads.js";
import { createArtRoutes } from "./routes/art.js";
import { createSceneRoutes } from "./routes/scenes.js";
import { createSceneService } from "./services/scene-art.js";
import { createImageSettingsStore } from "./services/image-settings.js";
import { createLookaheadService } from "./services/lookahead.js";
import { createArtLibrary } from "./services/art-library.js";
import { createImageSettingsRoutes } from "./routes/image-settings.js";
import { createOllamaSettingsRoutes } from "./routes/ollama-settings.js";
import { createOllamaSettingsStore, defaultRuntime } from "./services/ollama-settings.js";
import { createLookaheadRoutes } from "./routes/lookahead.js";
import { createArtLibraryRoutes } from "./routes/art-library.js";
import { createCodexService, registerCodexService } from "./services/codex.js";
import { registerCanon } from "./services/canon.js";
import { watchPrivateMemories } from "./ai/memory/service.js";
import { addMomentSink } from "./services/moments.js";
import { createMediaRoutes } from "./routes/media.js";
import { createLibraryRoutes } from "./routes/library.js";
import { createCodexRoutes } from "./routes/codex.js";
import { createCanonRoutes } from "./routes/canon.js";
import { createCompanionRoutes } from "./routes/companion.js";
import { createPlaytestRoutes } from "./routes/playtest.js";
import { captureContext, ptLogContext, registerPlaytest, setPlaytestPlayers, wrapLlmForCapture } from "./services/playtest.js";
import { tablePlayers } from "./services/companion.js";
import type { ImageGenClient } from "./services/image-gen.js";
import { ensureUploadDir } from "./services/uploads.js";
import { defaultArtRoot } from "./services/art.js";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAudioRoutes } from "./routes/audio.js";
import { createBattlemapRoutes, entityBySlug } from "./routes/battlemap.js";
import { accessGuard } from "./routes/access.js";
import { setEntityLookup } from "./services/battlemap.js";
import { resumeRealtimeTimers } from "./services/map-timers.js";
import { createTtsService, type TtsService } from "./services/tts.js";
import { createSttService, type SttService } from "./services/stt.js";
import { getSession } from "./services/sessions.js";
import { getCampaign } from "./services/campaigns.js";
import { appendEvent } from "./services/event-log.js";
import { listCharactersForCampaign } from "./services/characters.js";
import { touchSession } from "./services/sessions.js";
import { runDmTurn } from "./ai/loop.js";
import { describeCharacter, recentTableLog } from "./ai/character-summary.js";
import { bootCatalogs, resolveCatalogRoot } from "./boot.js";
import type { CatalogRegistry } from "./catalog/loader.js";
import type { OllamaClient } from "./ai/ollama.js";
import { createLlmClient } from "./ai/ollama.js";
import { withPrefixKeeper } from "./ai/prefix-cache.js";

/** Round 9: prime the DM prefix in Ollama's KV cache between turns (TF_PREFIX_PRIME=0 turns it off). */
function keepPrefixWarm(client: OllamaClient): OllamaClient {
  if (process.env.TF_PREFIX_PRIME === "0") return client;
  return withPrefixKeeper(client, { log: process.env.TF_LLM_TIMING ? (l) => console.log(l) : undefined });
}

export type AppDeps = {
  db: Db;
  sessionSecret: string;
  catalogRoot?: string;
  uploadRoot?: string;
  artRoot?: string;
  ollama?: OllamaClient;
  registry?: CatalogRegistry;
  /** Cloud image generation for living scene art; null/undefined → curated offline backdrops. */
  imageGen?: ImageGenClient | null;
  /** Host image settings store (tests inject; live host creates from uploadRoot). */
  imageSettings?: ReturnType<typeof createImageSettingsStore>;
  /** Ollama runtime settings (flash attention); tests inject a fake runtime. */
  ollamaSettings?: ReturnType<typeof createOllamaSettingsStore>;
  artLibrary?: ReturnType<typeof createArtLibrary>;
  tts?: TtsService;
  stt?: SttService;
  /** Backup folder + retention; defaults to <data>/backups next to the uploads. */
  backups?: BackupConfig;
  backupIntervalHours?: number;
  /** Remote play (cloudflared child process); defaults to one aimed at TF_PORT. */
  remote?: RemoteTunnel;
  /** Built client served by the host (remote play); defaults to packages/client/dist. */
  clientDist?: string;
  /** Rulebook importer folders; false turns it off. Defaults: ~/Tableforge/Books → <user data>/rulebooks (tests: a temp dir, no watching). */
  rulebooks?: { booksDir: string; dataDir: string; watch?: boolean; settleMs?: number } | false;
};

export type AppVariables = { userId: string };

function rulebookDirs(opt: { booksDir: string; dataDir: string; watch?: boolean; settleMs?: number } | undefined) {
  if (opt) return opt;
  if (process.env.VITEST) {
    const tmp = path.join(os.tmpdir(), `tf-rulebooks-${process.pid}-${Math.random().toString(16).slice(2)}`);
    return { booksDir: path.join(tmp, "Books"), dataDir: path.join(tmp, "data"), watch: false };
  }
  return { ...defaultRulebookDirs(), watch: process.env.TF_BOOKS_WATCH !== "0" };
}

export function createApp(deps: AppDeps) {
  migrate(deps.db);
  const catalogRoot = resolveCatalogRoot(deps.catalogRoot);
  const registry = deps.registry ?? bootCatalogs(deps.db, catalogRoot);
  const rulebooks = deps.rulebooks === false ? null : createRulebookService({ registry, ...rulebookDirs(deps.rulebooks) });
  const uploadRoot =
    deps.uploadRoot ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/uploads");
  ensureUploadDir(uploadRoot);
  const artRoot = deps.artRoot ?? defaultArtRoot();
  const ollama = wrapLlmForCapture(
    deps.ollama ??
    keepPrefixWarm(
      createLlmClient({
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "gemma4:12b",
      }),
    ),
  );

  // Ollama runtime settings (round 8): flash attention, applied by restarting the Ollama the launcher started.
  const ollamaSettings =
    deps.ollamaSettings ??
    createOllamaSettingsStore({
      filePath: process.env.TF_OLLAMA_SETTINGS || path.join(uploadRoot, "host-ollama-settings.json"),
      pidFile: process.env.TF_OLLAMA_PIDFILE || null,
      bin: process.env.TF_OLLAMA_BIN || null,
      logPath: process.env.TF_OLLAMA_LOG || null,
      model: process.env.TF_LLM_MODEL_SMART || process.env.TF_LLM_MODEL || null,
      embedModel: process.env.TF_EMBED_MODEL || null,
      runtime: defaultRuntime((process.env.TF_LLM_BASE_URL || "http://127.0.0.1:11434/v1").replace(/\/v1\/?$/, "")),
    });

  // Image settings (user-pasted key only — never LLM env keys) + shared art library.
  const imageSettings = deps.imageSettings ?? createImageSettingsStore({
    filePath: path.join(uploadRoot, "host-image-settings.json"),
    sessionSecret: deps.sessionSecret,
  });
  // Tests inject imageGen (including null) so they never hit a live cloud endpoint.
  // The live host omits it and uses Image settings (Pollinations or a pasted xAI key).
  const imageGenInjected = Object.prototype.hasOwnProperty.call(deps, "imageGen");
  const getImageGen = (): import("./services/image-gen.js").ImageGenClient | null =>
    imageGenInjected ? (deps.imageGen ?? null) : imageSettings.client();
  const artLibrary = deps.artLibrary ?? createArtLibrary({
    rootDir: path.join(uploadRoot, "art-library"),
    getImageGen,
    onGenerated: () => imageSettings.recordGeneration(),
  });

  // Journal/codex + NPC portraits + session recaps; places follow the living scene art.
  const codex = createCodexService({ db: deps.db, uploadRoot, imageGen: getImageGen, registry, ollama, artRoot });
  registerCodexService(deps.db, codex);
  registerCanon(deps.db);
  setPlaytestPlayers(tablePlayers);
  registerPlaytest(deps.db);
  watchPrivateMemories(deps.db);
  // Cinematic cards go into the active session's event log (history only; clients never replay them).
  const activeSessionStmt = deps.db.$client.prepare("SELECT id FROM sessions WHERE campaign_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1");
  addMomentSink((campaignId, moment) => {
    const row = activeSessionStmt.get(campaignId) as { id: string } | undefined;
    if (row) appendEvent(deps.db, row.id, "moment", moment);
  });
  const scenes = createSceneService({
    uploadRoot,
    imageGen: getImageGen,
    onGenerated: () => imageSettings.recordGeneration(),
    onScene: (campaignId, scene) => codex.notePlace(campaignId, scene.sessionId, scene),
  });
  const lookahead = createLookaheadService({
    uploadRoot,
    scenes,
    imageSettings,
    artLibrary,
  });

  // First-time tutorial ("The Lantern at Mossford"): scripted director, no LLM needed.
  const tutorial = createTutorialDirector({ db: deps.db, registry, uploadRoot, scenes });

  const app = new Hono<{ Variables: AppVariables }>();
  const remote = deps.remote ?? createRemoteTunnel({ port: Number(process.env.TF_PORT ?? 8787) });
  const clientDist = deps.clientDist ?? defaultClientDist();
  // The Android/iOS store app runs its bundled UI at https://localhost (Capacitor) and calls the
  // host's API cross-origin with a bearer token. Allow only those app origins.
  app.use(
    "/api/*",
    cors({
      origin: (o) => (APP_ORIGINS.has(o) ? o : null),
      allowHeaders: ["content-type", "authorization", "x-tf-remote"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      credentials: true,
      maxAge: 600,
    }),
  );
  app.use("*", securityHeaders());
  app.use("*", remoteGuard({ db: deps.db, sessionSecret: deps.sessionSecret, publicHost: () => remote.publicHost() }));
  app.use("/api/*", rateGuard(createRateLimits()));
  app.use("/api/*", realtimeMiddleware(deps.db));
  app.use("/api/*", accessGuard(deps.db, deps.sessionSecret));
  // Playtest capture: tag each request with its session/campaign so model calls land in the right log.
  app.use("/api/*", (c, next) => {
    const p = c.req.path;
    const sessionId = p.match(/^\/api\/sessions\/([^/]+)/)?.[1];
    const campaignId = p.match(/^\/api\/campaigns\/([^/]+)/)?.[1];
    return captureContext.run({ sessionId, campaignId }, () => next());
  });
  app.onError((err, c) => {
    ptLogContext("server_error", { method: c.req.method, path: c.req.path, message: String((err as any)?.message ?? err), stack: String((err as any)?.stack ?? "").slice(0, 4000) });
    if ((err as any)?.getResponse) return (err as any).getResponse();
    console.error(err);
    return c.json({ error: "Internal server error" }, 500);
  });
  app.route("/api/auth", createAuthRoutes(deps.db, deps.sessionSecret));
  app.route("/api/campaigns", createCampaignRoutes(deps.db, registry, deps.sessionSecret));
  app.route("/api/join", createJoinRoute(deps.db, deps.sessionSecret));
  app.route("/api", createCharacterRoutes(deps.db, registry, deps.sessionSecret));
  app.route("/api", createSpellbookRoutes(deps.db, registry, deps.sessionSecret));
  app.route("/api", createProgressionRoutes(deps.db, registry, deps.sessionSecret));
  app.route("/api", createEconomyRoutes(deps.db, registry, deps.sessionSecret));
  app.route("/api", createHandoutRoutes(deps.db, registry, deps.sessionSecret, uploadRoot));
  const backups = deps.backups ?? backupConfigFromEnv(path.join(path.dirname(uploadRoot), "tableforge.db"), uploadRoot);
  app.route("/api", createTutorialRoutes(deps.db, registry, deps.sessionSecret, tutorial));
  app.route("/api", createRemoteRoutes(deps.db, deps.sessionSecret, remote, { clientDist }));
  app.route("/api", createBackupRoutes(deps.db, deps.sessionSecret, backups, deps.backupIntervalHours ?? Number(process.env.TF_BACKUP_INTERVAL_HOURS ?? 24)));
  if (rulebooks) app.route("/api", createRulebookRoutes(deps.sessionSecret, rulebooks));
  app.route("/api", createTableRoutes(deps.db, registry, deps.sessionSecret, ollama));
  app.route("/api", createTablePlayRoutes(deps.db, deps.sessionSecret, uploadRoot));
  app.route("/api", createSessionRoutes(deps.db, deps.sessionSecret));
  app.route("/api", createChatRoutes(deps.db, registry, deps.sessionSecret, ollama, scenes, { artLibrary, lookahead }));
  app.route("/api", createTableRulesRoutes(deps.db, deps.sessionSecret, registry));
  app.route("/api", createOverrideRoutes(deps.db, registry, deps.sessionSecret));
  app.route("/api", createMapRoutes(deps.db, deps.sessionSecret));

  app.route("/api", createExportRoutes(deps.db, deps.sessionSecret));
  app.route("/api", createCombatRoutes(deps.sessionSecret, artRoot, deps.db));
  app.route("/api", createSimultaneousRoutes(deps.db, deps.sessionSecret, registry));
  app.route("/api", createMapGenRoutes(deps.db, deps.sessionSecret));
  setEntityLookup((catalogId, type, slug) => entityBySlug(registry, catalogId, type, slug));
  app.route("/api", createBattlemapRoutes(deps.db, registry, deps.sessionSecret, artRoot, uploadRoot, (cid, f) => scenes.readFile(cid, f)));
  // Running "seconds" clocks survive a host restart.
  resumeRealtimeTimers(deps.db);
  app.route("/api", createMemoryRoutes(deps.sessionSecret));
  app.route("/api", createThemeRoutes());
  app.route("/api", createCatalogRoutes(registry));
  app.route("/api", createUploadRoutes(deps.db, deps.sessionSecret, uploadRoot, imageSettings));
  app.route("/api", createLibraryRoutes(deps.db, deps.sessionSecret, uploadRoot, { scenes, codex }));
  app.route("/api", createArtRoutes(deps.db, deps.sessionSecret, artRoot, uploadRoot));
  app.route("/api", createSceneRoutes(deps.db, deps.sessionSecret, scenes));
  app.route("/api", createImageSettingsRoutes(deps.db, deps.sessionSecret, imageSettings));
  app.route("/api", createOllamaSettingsRoutes(deps.db, deps.sessionSecret, ollamaSettings));
  app.route("/api", createLookaheadRoutes(deps.db, deps.sessionSecret, lookahead));
  app.route("/api", createArtLibraryRoutes(deps.db, deps.sessionSecret, artLibrary, { lookahead, scenes }));
  app.route("/api", createAdventureRoutes(deps.db, registry, deps.sessionSecret, scenes));
  app.route("/api", createCodexRoutes(deps.db, deps.sessionSecret, codex));
  app.route("/api", createCanonRoutes(deps.db, deps.sessionSecret));
  app.route("/api", createMediaRoutes(deps.sessionSecret));
  app.route("/api", createCopilotRoutes(deps.sessionSecret));
  app.route("/api", createImportRoutes(deps.db, registry, deps.sessionSecret));
  app.route("/api", createUtilityRoutes(deps.db, registry, deps.sessionSecret));

  const ttsService = deps.tts ?? createTtsService();
  const sttService = deps.stt ?? createSttService(undefined, { xaiReady: async () => (await ttsService.status()).xai.ready });
  app.route("/api", createAudioRoutes(deps.db, deps.sessionSecret, ttsService, sttService));
  app.route("/api", createPlaytestRoutes(deps.db, deps.sessionSecret));
  app.route("/api", createCompanionRoutes(deps.db, deps.sessionSecret, sttService, ollama));
  app.route(
    "/api",
    createHealthRoutes(async () => {
      const [t, s] = await Promise.all([ttsService.status(), sttService.status()]);
      return { piper: t.piper.ready, whisper: s.whisper.ready, tts: t.active, stt: s.active };
    }),
  );
  // Legacy one-shot voice turn: real providers only (no fake audio).
  const stt = {
    available: async () => (await sttService.status()).active !== "off",
    transcribe: (audio: Buffer, mime?: string) => sttService.transcribe(audio, mime),
  };
  const tts = {
    available: async () => ["piper", "xai"].includes((await ttsService.status()).active),
    speak: async (text: string, voice?: string) => (await ttsService.synthBuffer(text, voice)).buf,
  };
  app.route(
    "/api",
    createVoiceRoutes(deps.sessionSecret, stt, tts, async (sessionId, userId, message) => {
      const session = getSession(deps.db, sessionId);
      if (!session) throw new Error("Session not found");
      const campaign = getCampaign(deps.db, session.campaignId);
      if (!campaign) throw new Error("Campaign not found");
      const chars = listCharactersForCampaign(deps.db, campaign.id);
      const owned = chars.find((ch) => ch.ownerUserId === userId) ?? chars[0] ?? null;
      const out = await runDmTurn(
        { sessionId, userId, playerText: message },
        {
          ollama,
          loadContext: async () => ({
            campaignId: campaign.id,
            catalogId: campaign.catalogId,
            dmMode: campaign.dmMode as any,
            outlineMarkdown: campaign.dmDocs.outlineMarkdown,
            bibleMarkdown: campaign.dmDocs.bibleMarkdown,
            sceneSummary: session.sceneSummary,
            characterId: owned?.id ?? null,
            characterSummary: describeCharacter(owned as any, registry),
            tableLog: recentTableLog(deps.db, sessionId),
          }),
          appendEvents: async (events) => {
            for (const e of events) appendEvent(deps.db, sessionId, e.kind, e.payload);
          },
          db: deps.db,
          registry,
        },
      );
      touchSession(deps.db, sessionId, (out.assistantText || session.sceneSummary).slice(0, 500));
      return out.assistantText;
    }),
  );


  // Built client last: only non-/api GETs that nothing else answered.
  app.use("*", staticClient(clientDist));

  (app as any).db = deps.db;
  (app as any).remote = remote;
  (app as any).tutorial = tutorial;
  (app as any).registry = registry;
  (app as any).rulebooks = rulebooks;
  (app as any).sessionSecret = deps.sessionSecret;
  (app as any).ollama = ollama;
  (app as any).scenes = scenes;
  (app as any).imageSettings = imageSettings;
  (app as any).lookahead = lookahead;
  (app as any).artLibrary = artLibrary;
  (app as any).codex = codex;
  (app as any).requireAuth = requireAuth(deps.sessionSecret);

  return app;
}

export type TableforgeApp = ReturnType<typeof createApp>;
