/** Local media library: what a dropped file is, and what it should be used for. */

export const DM_ONLY_NPC = "Only the Dungeon Master can upload NPC and enemy images.";
export const PLAYER_MEDIA =
  "You can upload your own portrait. The Dungeon Master adds NPC and enemy images, maps, music, and other files.";

export const IMAGE_LIMIT = 12 * 1024 * 1024;
export const AUDIO_LIMIT = 40 * 1024 * 1024;
export const VIDEO_LIMIT = 80 * 1024 * 1024;
export const PDF_LIMIT = 16 * 1024 * 1024;

export type MediaKind = "image" | "audio" | "video" | "pdf";
export type MediaUse =
  | "portrait"
  | "token"
  | "map"
  | "scene"
  | "handout"
  | "music"
  | "ambiance"
  | "sfx"
  | "video"
  | "document";

export type MediaWho = "dm" | "player";

const IMAGE_USES: MediaUse[] = ["portrait", "token", "map", "scene", "handout"];
const AUDIO_USES: MediaUse[] = ["music", "ambiance", "sfx"];

export const MEDIA_USES: Record<MediaKind, { id: MediaUse; label: string }[]> = {
  image: [
    { id: "portrait", label: "Portrait" },
    { id: "token", label: "Token" },
    { id: "map", label: "Map" },
    { id: "scene", label: "Scene art" },
    { id: "handout", label: "Handout" },
  ],
  audio: [
    { id: "music", label: "Music" },
    { id: "ambiance", label: "Ambiance" },
    { id: "sfx", label: "Sound effect" },
  ],
  video: [{ id: "video", label: "Video" }],
  pdf: [{ id: "document", label: "Handout" }],
};

export function usesFor(kind: MediaKind) {
  return MEDIA_USES[kind];
}

export function limitFor(kind: MediaKind): number {
  if (kind === "image") return IMAGE_LIMIT;
  if (kind === "audio") return AUDIO_LIMIT;
  if (kind === "video") return VIDEO_LIMIT;
  return PDF_LIMIT;
}

export function usesForKind(kind: MediaKind): readonly MediaUse[] {
  if (kind === "image") return IMAGE_USES;
  if (kind === "audio") return AUDIO_USES;
  if (kind === "video") return ["video"];
  return ["document"];
}

export function defaultUse(kind: MediaKind, filename: string, who: MediaWho): MediaUse {
  if (who === "player") return "portrait";
  const n = filename.toLowerCase();
  if (kind === "pdf") return "document";
  if (kind === "video") return "video";
  if (kind === "audio") {
    if (/\b(sfx|effect|hit|clang|whoosh)\b/.test(n) || n.includes("sfx")) return "sfx";
    if (/\b(ambience|ambient|ambiance|rain|wind|fire|crowd)\b/.test(n)) return "ambiance";
    return "music";
  }
  if (/\b(portrait|bust|headshot)\b/.test(n)) return "portrait";
  if (/\b(token|enemy|monster|foe)\b/.test(n)) return "token";
  if (/\bmap\b/.test(n)) return "map";
  if (/\b(handout|letter|note|scroll)\b/.test(n)) return "handout";
  return "scene";
}

function extOf(filename: string): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(filename.trim());
  return m ? m[1].toLowerCase() : "";
}

function ascii(bytes: Uint8Array, start: number, len: number): string {
  let s = "";
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

function starts(bytes: Uint8Array, sig: number[]): boolean {
  if (bytes.length < sig.length) return false;
  return sig.every((b, i) => bytes[i] === b);
}

function textHead(bytes: Uint8Array): string {
  const n = Math.min(bytes.length, 512);
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[i]!);
  return s.replace(/^\uFEFF/, "").trimStart();
}

function sniffMime(bytes: Uint8Array, ext: string): string | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return "audio/wav";
  if (ascii(bytes, 0, 4) === "OggS") return ext === "ogv" ? "video/ogg" : "audio/ogg";
  if (ascii(bytes, 0, 4) === "fLaC") return "audio/flac";
  if (ascii(bytes, 0, 3) === "ID3") return "audio/mpeg";
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) return "audio/mpeg";
  if (ascii(bytes, 0, 5) === "%PDF-") return "application/pdf";
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 12);
    const audio = ext === "m4a" || ext === "aac" || /M4A|mp42|isom/.test(brand) && (ext === "m4a" || ext === "aac");
    if (ext === "m4a" || ext === "aac" || brand.includes("M4A")) return "audio/mp4";
    if (audio) return "audio/mp4";
    return "video/mp4";
  }
  if (starts(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return ext === "weba" ? "audio/webm" : "video/webm";
  const head = textHead(bytes);
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  return null;
}

function kindOf(mime: string): MediaKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  return "pdf";
}

function unsupported(filename: string): string {
  const name = filename.trim() || "That file";
  return `${name} can't be added. Use a picture (PNG, JPG, WebP, GIF, SVG), a sound (MP3, OGG, WAV, FLAC, M4A), a video (MP4, WebM), or a PDF handout.`;
}

function tooBig(filename: string, size: number, kind: MediaKind): string {
  const mb = (size / (1024 * 1024)).toFixed(1);
  const cap = Math.round(limitFor(kind) / (1024 * 1024));
  const noun = kind === "image" ? "Pictures" : kind === "audio" ? "Sounds" : kind === "video" ? "Videos" : "PDFs";
  return `${filename || "That file"} is too big (${mb} MB). ${noun} can be up to ${cap} MB. Pictures can be up to 12 MB, sounds up to 40 MB, video up to 80 MB, and PDFs up to 16 MB.`;
}

function svgUnsafe(bytes: Uint8Array): boolean {
  const text = textHead(bytes).slice(0, 8000);
  return /<script/i.test(text) || /javascript:/i.test(text) || /\son\w+\s*=/i.test(text);
}

export function resolveUpload(input: {
  bytes: Uint8Array;
  filename: string;
  who: MediaWho;
  requestedUse?: string | null;
}): { kind: MediaKind; mime: string; use: MediaUse } | { error: string } {
  const filename = input.filename || "file";
  if (input.bytes.length === 0) return { error: "That file is empty." };
  const mime = sniffMime(input.bytes, extOf(filename));
  if (!mime) return { error: unsupported(filename) };
  if (mime === "image/svg+xml" && svgUnsafe(input.bytes)) {
    return { error: "That SVG isn't safe to show (it contains a script). Export a plain drawing and try again." };
  }
  const kind = kindOf(mime);
  if (input.bytes.length > limitFor(kind)) return { error: tooBig(filename, input.bytes.length, kind) };
  const requested = input.requestedUse?.trim() || null;
  if (input.who === "player") {
    if (kind !== "image") return { error: PLAYER_MEDIA };
    if (requested && requested !== "portrait") return { error: requested === "token" ? DM_ONLY_NPC : PLAYER_MEDIA };
    return { kind, mime, use: "portrait" };
  }
  if (requested) {
    if (!usesForKind(kind).includes(requested as MediaUse)) {
      return { error: `${filename} can't be used as ${requested}. Pick one of the choices under the file.` };
    }
    return { kind, mime, use: requested as MediaUse };
  }
  return { kind, mime, use: defaultUse(kind, filename, "dm") };
}

/** Players may set their own character portrait. NPC, enemy, scene, and table audio stay with the DM. */
export function playerAssignError(targetType: string, role: string): string | null {
  if (targetType === "npc" || role === "token") return DM_ONLY_NPC;
  if (targetType === "character" && role === "portrait") return null;
  return PLAYER_MEDIA;
}
