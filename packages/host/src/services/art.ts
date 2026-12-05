import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveMonsterArtUrl,
  resolvePortraitUrl,
  themeBackgroundPath,
  normalizeSlug,
} from "@tableforge/shared";

export function defaultArtRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../data/art");
}

export function artFileExists(artRoot: string, relPath: string): boolean {
  const clean = relPath.replace(/^\/+/, "").replace(/\.\./g, "");
  const full = path.resolve(artRoot, clean);
  const root = path.resolve(artRoot);
  if (!full.startsWith(root + path.sep) && full !== root) return false;
  return fs.existsSync(full) && fs.statSync(full).isFile();
}

export function readArtFile(
  artRoot: string,
  relPath: string,
): { path: string; mime: string } | null {
  const clean = relPath.replace(/^\/+/, "").replace(/\.\./g, "");
  if (!/^[a-zA-Z0-9/_.,-]+$/.test(clean)) return null;
  const full = path.resolve(artRoot, clean);
  const root = path.resolve(artRoot);
  if (!full.startsWith(root + path.sep)) return null;
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  const ext = path.extname(full).toLowerCase();
  const mime =
    ext === ".webp"
      ? "image/webp"
      : ext === ".png"
        ? "image/png"
        : ext === ".jpg" || ext === ".jpeg"
          ? "image/jpeg"
          : ext === ".gif"
            ? "image/gif"
            : "application/octet-stream";
  return { path: full, mime };
}

export function portraitForSheet(
  sheet: {
    portraitUrl?: string | null;
    speciesSlug?: string | null;
    raceSlug?: string | null;
    classSlug?: string | null;
  },
  artRoot: string,
): string {
  const preferred = resolvePortraitUrl({
    portraitUrl: sheet.portraitUrl,
    speciesSlug: sheet.speciesSlug,
    raceSlug: sheet.raceSlug,
    classSlug: sheet.classSlug,
  });
  // If it's a default art path, verify file; else return upload URL as-is
  if (preferred.startsWith("/api/art/")) {
    const rel = preferred.replace("/api/art/", "");
    if (artFileExists(artRoot, rel)) return preferred;
    // try human-fighter fallback
    if (artFileExists(artRoot, "portraits/human-fighter.webp")) {
      return "/api/art/portraits/human-fighter.webp";
    }
  }
  return preferred;
}

export function monsterArtFor(
  opts: {
    artUrl?: string | null;
    monsterSlug?: string | null;
    creatureType?: string | null;
    name?: string | null;
  },
  artRoot: string,
): string | null {
  return resolveMonsterArtUrl({
    ...opts,
    artExists: (rel) => artFileExists(artRoot, rel),
  });
}

export function themeBg(themeId: string, artRoot: string): string | null {
  const p = themeBackgroundPath(themeId);
  if (!p) return null;
  const rel = p.replace("/api/art/", "");
  return artFileExists(artRoot, rel) ? p : null;
}

export function listPortraitKeys(artRoot: string): string[] {
  const dir = path.join(artRoot, "portraits");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".webp"))
    .map((f) => f.replace(/\.webp$/, ""));
}

export { normalizeSlug };
