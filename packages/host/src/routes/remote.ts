import { Hono } from "hono";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { joinCodes } from "../db/schema.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm } from "../services/characters.js";
import { getCampaign } from "../services/campaigns.js";
import { issueJoinCode } from "../services/join-codes.js";
import { CLOUDFLARED_INSTALL, isRemoteRequest, type RemoteTunnel } from "../services/remote.js";
import { clientBuildInfo, defaultClientDist } from "../services/static-client.js";

const isDmAnywhere = (db: Db, userId: string) =>
  Boolean(db.$client.prepare("SELECT 1 FROM campaigns c LEFT JOIN campaign_members m ON m.campaign_id = c.id AND m.user_id = ? AND m.role = 'dm' WHERE c.created_by = ? OR m.user_id IS NOT NULL LIMIT 1").get(userId, userId));

/** Builds the client once for remote play (the tunnel serves the host's built app, never Vite). */
function createClientBuilder(dist: string) {
  const st = { building: false, error: null as string | null, log: [] as string[] };
  let pending: Promise<boolean> | null = null;
  function build(): Promise<boolean> {
    if (pending) return pending;
    const clientDir = path.resolve(dist, "..");
    const vite = path.join(clientDir, "node_modules/vite/bin/vite.js");
    if (!fs.existsSync(vite)) {
      st.error = "Can't build the player app here (vite missing). Run: pnpm --filter @tableforge/client build";
      return Promise.resolve(false);
    }
    Object.assign(st, { building: true, error: null, log: [] });
    pending = new Promise<boolean>((resolve) => {
      const env = { ...process.env };
      delete env.TF_LLM_API_KEY;
      delete env.DREAMCATCHER_GROK_API_KEY;
      const p = spawn(process.execPath, [vite, "build", "--outDir", dist, "--emptyOutDir"], { cwd: clientDir, env, stdio: ["ignore", "pipe", "pipe"] });
      const take = (b: Buffer) => st.log.push(...b.toString().split(/\r?\n/).filter(Boolean).slice(-5));
      p.stdout.on("data", take);
      p.stderr.on("data", take);
      p.on("exit", (code) => {
        st.building = false;
        if (code !== 0) st.error = `Building the player app failed (exit ${code}). Run: pnpm --filter @tableforge/client build`;
        pending = null;
        resolve(code === 0);
      });
      p.on("error", (e) => {
        st.building = false;
        st.error = e.message;
        pending = null;
        resolve(false);
      });
    });
    return pending;
  }
  return { build, state: () => ({ ...st, log: st.log.slice(-6) }) };
}

export function createRemoteRoutes(db: Db, sessionSecret: string, tunnel: RemoteTunnel, opts: { clientDist?: string; autoBuild?: boolean } = {}) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const dist = opts.clientDist ?? defaultClientDist();
  const builder = createClientBuilder(dist);
  let phase: "idle" | "building" | "connecting" = "idle";

  const full = (c: any) => {
    const s = tunnel.status();
    const b = builder.state();
    const info = clientBuildInfo(dist);
    return {
      ...s,
      phase: s.state === "on" ? "idle" : phase,
      state: phase !== "idle" && s.state !== "on" && s.state !== "error" ? "starting" : s.state,
      error: s.error ?? b.error,
      client: { ...info, building: b.building },
      install: CLOUDFLARED_INSTALL,
      viaRemote: Boolean(c.get("remote") ?? isRemoteRequest(c, tunnel.publicHost())),
    };
  };

  app.get("/remote", auth, (c) => {
    if (!isDmAnywhere(db, c.get("userId"))) {
      const s = tunnel.status();
      return c.json({ state: s.state === "on" ? "on" : "off", url: s.state === "on" ? s.url : null });
    }
    return c.json(full(c));
  });

  /** For every signed-in player: is there an HTTPS link for the table? (QR on the TV, mic hint.) */
  app.get("/remote/public", auth, (c) => {
    const s = tunnel.status();
    return c.json({ on: s.state === "on", url: s.state === "on" ? s.url : null });
  });

  app.post("/remote/start", auth, async (c) => {
    if (!isDmAnywhere(db, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    if (c.get("remote" as any)) return c.json({ error: "Turn remote play on from the host computer" }, 403);
    const body = await c.req.json<{ mode?: "quick" | "named" }>().catch(() => ({}) as { mode?: "quick" | "named" });
    const mode = body.mode === "named" ? "named" : "quick";
    const s = tunnel.status();
    if (!s.installed) return c.json(full(c), 200);
    if (s.state === "on" || phase !== "idle") return c.json(full(c));
    void (async () => {
      try {
        const info = clientBuildInfo(dist);
        if ((!info.built || info.stale) && opts.autoBuild !== false) {
          phase = "building";
          const ok = await builder.build();
          if (!ok && !clientBuildInfo(dist).built) return;
        }
        phase = "connecting";
        await tunnel.start(mode);
      } finally {
        phase = "idle";
      }
    })();
    await new Promise((r) => setTimeout(r, 50));
    return c.json(full(c), 202);
  });

  app.post("/remote/stop", auth, (c) => {
    if (!isDmAnywhere(db, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    tunnel.stop();
    return c.json(full(c));
  });

  /** DM: retire every join code for this table and issue a fresh one (e.g. after sharing a link publicly). */
  app.post("/campaigns/:id/join-code/rotate", auth, (c) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    db.delete(joinCodes).where(eq(joinCodes.campaignId, id)).run();
    return c.json(issueJoinCode(db, id), 201);
  });

  return app;
}
