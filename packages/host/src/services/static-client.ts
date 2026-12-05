import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Serve the built client (packages/client/dist) from the host, so remote play exposes one
 * hardened origin instead of the Vite dev server. SPA routes (/j/CODE, /?c=…) fall back to
 * index.html; hashed assets are cached for a year.
 */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav",
  ".webm": "video/webm", ".mp4": "video/mp4", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".webmanifest": "application/manifest+json",
};

export function defaultClientDist() {
  return process.env.TF_CLIENT_DIST ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../client/dist");
}

export function clientBuildInfo(dist = defaultClientDist()) {
  const index = path.join(dist, "index.html");
  if (!fs.existsSync(index)) return { built: false, builtAt: null as string | null, stale: true };
  const builtAt = fs.statSync(index).mtimeMs;
  // Stale when any client source file is newer than the build.
  const src = path.resolve(dist, "../src");
  let newest = 0;
  const walk = (d: string) => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else newest = Math.max(newest, fs.statSync(p).mtimeMs);
    }
  };
  try {
    walk(src);
  } catch {
    /* no sources next to the build (packaged) */
  }
  return { built: true, builtAt: new Date(builtAt).toISOString(), stale: newest > builtAt };
}

export function staticClient(dist = defaultClientDist()) {
  const root = path.resolve(dist);
  return async (c: any, next: () => Promise<void>) => {
    const p: string = c.req.path;
    if ((c.req.method !== "GET" && c.req.method !== "HEAD") || p.startsWith("/api/") || p === "/api") return next();
    if (!fs.existsSync(path.join(root, "index.html"))) {
      if (c.get?.("remote")) return c.html(`<!doctype html><meta charset="utf-8"><title>Tableforge</title><body style="font-family:Georgia,serif;background:#1a1410;color:#f4e4c1;display:grid;place-items:center;min-height:100vh"><p>The table is waking up. Ask your DM to try again in a minute.</p>`, 503);
      return next();
    }
    let rel = decodeURIComponent(p).replace(/^\/+/, "");
    let file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep) && file !== root) return c.text("Not found", 404);
    let isFallback = false;
    if (!rel || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (path.extname(rel) && rel !== "index.html") return c.text("Not found", 404); // a missing asset, not a route
      file = path.join(root, "index.html");
      rel = "index.html";
      isFallback = true;
    }
    const ext = path.extname(file).toLowerCase();
    const headers: Record<string, string> = { "content-type": MIME[ext] ?? "application/octet-stream" };
    // SW + manifest must revalidate so installs and updates pick up new shells; hashed assets stay immutable.
    if (isFallback || ext === ".html" || rel === "sw.js" || ext === ".webmanifest") headers["cache-control"] = "no-cache";
    else if (rel.startsWith("assets/")) headers["cache-control"] = "public, max-age=31536000, immutable";
    else headers["cache-control"] = "public, max-age=3600";
    return new Response(c.req.method === "HEAD" ? null : fs.readFileSync(file), { headers });
  };
}
