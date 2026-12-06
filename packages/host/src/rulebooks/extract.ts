/**
 * Turn a rulebook file the user owns into plain blocks (headings, lines, table rows), entirely offline.
 * PDF → poppler `pdftohtml -xml` for headings by font size, else `pdftotext` (OCR via `pdftoppm` + `tesseract` when the PDF has no text layer);
 * photos/scans → `tesseract`; Markdown / HTML / text are parsed in-process.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Block = { kind: "h"; level: number; text: string } | { kind: "p"; text: string } | { kind: "row"; cells: string[] };
export type Extracted = { format: BookFormat; blocks: Block[]; warnings: string[] };
export type BookFormat = "pdf" | "markdown" | "html" | "text" | "image";

export const FORMAT_BY_EXT: Record<string, BookFormat> = {
  ".pdf": "pdf",
  ".md": "markdown",
  ".markdown": "markdown",
  ".html": "html",
  ".htm": "html",
  ".txt": "text",
  ".text": "text",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".tif": "image",
  ".tiff": "image",
};

export function formatOf(file: string): BookFormat | null {
  return FORMAT_BY_EXT[path.extname(file).toLowerCase()] ?? null;
}

/** A plain-language problem the Rulebooks page shows as-is. */
export class BookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookError";
  }
}

type Run = (cmd: string, args: string[], opts?: { timeoutMs?: number }) => Promise<string>;

const runTool: Run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeoutMs ?? 180_000, maxBuffer: 256 * 1024 * 1024, encoding: "utf8" }, (err, stdout, stderr) => {
      if (err) {
        (err as any).stderr = String(stderr ?? "");
        reject(err);
      } else resolve(String(stdout));
    });
  });

const missing = (e: any) => e?.code === "ENOENT";

// ── Text cleanup ───────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…", times: "×", minus: "−", deg: "°", frac12: "½", frac14: "¼", frac34: "¾" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Markdown inline markup → plain text (keeps the words). */
export function stripInline(s: string): string {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*\*|\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+?)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[ \t\u00a0]+/g, " ")
    .trim();
}

// ── Markdown ───────────────────────────────────────────────────────────────

export function markdownBlocks(md: string): Block[] {
  const out: Block[] = [];
  const lines = md.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").split("\n");
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*```/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const line = raw.trim();
    if (!line) continue;
    const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (h) {
      const text = stripInline(h[2]);
      if (text) out.push({ kind: "h", level: h[1].length, text });
      continue;
    }
    // Setext headings (Title\n=====)
    const next = (lines[i + 1] ?? "").trim();
    if (/^=+$/.test(next) || (/^-{3,}$/.test(next) && line.length < 80 && !/^[-*|>]/.test(line))) {
      out.push({ kind: "h", level: next[0] === "=" ? 1 : 2, text: stripInline(line) });
      i++;
      continue;
    }
    if (/^\|.*\|$/.test(line) || (/^\|/.test(line) && line.split("|").length > 2)) {
      if (/^\|?\s*:?-{2,}/.test(line.replace(/\s/g, "")) || /^\|[\s:|-]+\|?$/.test(line)) continue;
      const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => stripInline(c));
      if (cells.some(Boolean)) out.push({ kind: "row", cells });
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(line.replace(/\s/g, ""))) continue;
    const quoted = line.replace(/^>\s?/, "").replace(/^>\s?/, "");
    const bullet = quoted.replace(/^([-*+]|\d+[.)])\s+/, "");
    // A short line that is entirely bold is a run-in title some exports use instead of a heading.
    const bold = /^\*\*([^*]{2,70})\*\*$/.exec(bullet);
    if (bold && !/[:.]$/.test(bold[1].trim())) {
      out.push({ kind: "h", level: 5, text: stripInline(bold[1]) });
      continue;
    }
    const text = stripInline(bullet);
    if (text) out.push({ kind: "p", text });
  }
  return out;
}

// ── HTML (online sheet pages saved from the browser, or HTML exports) ─────────

export function htmlToMarkdown(html: string): string {
  let s = html.replace(/\r\n?/g, "\n");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<(script|style|noscript|svg|nav|footer|header|form|button|select|iframe)\b[\s\S]*?<\/\1>/gi, "");
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(s);
  if (body) s = body[1];
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n, t) => `\n${"#".repeat(Number(n))} ${t.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()}\n`);
  s = s.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_m, row: string) => {
    const cells = [...row.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => c[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/\|/g, "/").trim());
    return cells.length ? `\n| ${cells.join(" | ")} |\n` : "\n";
  });
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, t) => (t.replace(/<[^>]+>/g, "").trim() ? `**${t.replace(/<[^>]+>/g, "").trim()}**` : ""));
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, t) => (t.replace(/<[^>]+>/g, "").trim() ? `*${t.replace(/<[^>]+>/g, "").trim()}*` : ""));
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<li\b[^>]*>/gi, "\n- ");
  s = s.replace(/<\/(p|div|li|ul|ol|table|section|article|blockquote|dd|dt|aside)>/gi, "\n");
  s = s.replace(/<(p|div|section|article|blockquote|dd|dt|aside)\b[^>]*>/gi, "\n");
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  return s
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

// ── Plain text (txt, pdftotext output, OCR) ─────────────────────────────────

const SUBTITLE_RE = [
  /^(level [1-9] (abjuration|conjuration|divination|enchantment|evocation|illusion|necromancy|transmutation)|(abjuration|conjuration|divination|enchantment|evocation|illusion|necromancy|transmutation) cantrip)\b/i,
  /^[1-9](st|nd|rd|th)[- ]level (abjuration|conjuration|divination|enchantment|evocation|illusion|necromancy|transmutation)\b/i,
  /^(weapon|armor|wondrous item|ring|rod|staff|wand|potion|scroll|ammunition|shield)\b[^,]{0,40}, (common|uncommon|rare|very rare|legendary|artifact|rarity varies)/i,
  /^(tiny|small|medium|large|huge|gargantuan)\b[^,]{0,50}, [a-z -]+$/i,
  /^(origin|general|fighting style|epic boon) feat\b/i,
];

function isTitleCase(line: string): boolean {
  const words = line.split(/\s+/).filter((w) => /[a-z]/i.test(w));
  if (!words.length || words.length > 9) return false;
  const small = /^(of|the|and|or|a|an|in|on|to|for|with|from|at|by|vs\.?|de|la)$/i;
  const caps = words.filter((w) => small.test(w) || /^[A-Z0-9(“"'‘]/.test(w));
  return caps.length === words.length && /^[A-Z0-9“"'‘(]/.test(words[0]);
}

/** Drop running page headers/footers and page numbers that pdftotext repeats on every page. */
function stripRunningLines(text: string): string[] {
  const pages = text.split("\f");
  if (pages.length < 6) return text.replace(/\f/g, "\n").split("\n");
  const seen = new Map<string, number>();
  for (const p of pages) {
    for (const l of new Set(p.split("\n").map((x) => x.trim()).filter(Boolean))) seen.set(l, (seen.get(l) ?? 0) + 1);
  }
  const limit = Math.max(5, pages.length * 0.3);
  const out: string[] = [];
  for (const p of pages) {
    for (const l of p.split("\n")) {
      const t = l.trim();
      if (t && (seen.get(t) ?? 0) >= limit && t.length < 80) continue;
      out.push(l);
    }
    out.push("");
  }
  return out;
}

export function textBlocks(text: string): Block[] {
  const lines = stripRunningLines(text.replace(/\r\n?/g, "\n")).map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim());
  const out: Block[] = [];
  const nextNonBlank = (i: number) => {
    for (let j = i + 1; j < lines.length; j++) if (lines[j]) return lines[j];
    return "";
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (/^(page )?\d{1,4}$/i.test(line)) continue;
    const prevBlank = i === 0 || !lines[i - 1];
    const next = nextNonBlank(i);
    const short = line.length >= 2 && line.length <= 60 && !/[.,;:!?]$/.test(line) && /^[A-Z0-9“"'‘(]/.test(line);
    const subtitleNext = SUBTITLE_RE.some((re) => re.test(next));
    const allCaps = /^[A-Z0-9 ,:'’&()-]{3,60}$/.test(line) && /[A-Z]{3}/.test(line);
    const chapter = /^(chapter|appendix|part)\s+([0-9]+|[IVX]+|[A-Z])\b/i.test(line);
    if (short && !SUBTITLE_RE.some((re) => re.test(line)) && (subtitleNext || chapter || allCaps || (prevBlank && isTitleCase(line) && !/^[A-Z][a-z]+ [A-Z][a-z]+:/.test(line)))) {
      const level = chapter || (allCaps && line.split(" ").length <= 6 && !subtitleNext) ? 1 : 3;
      out.push({ kind: "h", level, text: allCaps && !chapter ? titleCaseOf(line) : line });
      continue;
    }
    out.push({ kind: "p", text: line });
  }
  return out;
}

// ── PDF with layout (poppler `pdftohtml -xml`): font sizes and bold give real heading levels ──

type XmlSeg = { page: number; top: number; left: number; width: number; size: number; bold: boolean; text: string };

/**
 * Blocks from `pdftohtml -xml -i` output. Body text is the most common font size; larger sizes become
 * headings ranked by size, and a short line that is entirely bold at (or a bit under) body size becomes the lowest heading.
 * Lines repeated on many pages (running headers, footers) and bare page numbers are dropped.
 * Returns [] when the XML has no usable text, so the caller can fall back to plain pdftotext.
 */
export function pdfXmlBlocks(xml: string): Block[] {
  const sizes = new Map<string, number>();
  for (const m of xml.matchAll(/<fontspec\b[^>]*\bid="([^"]+)"[^>]*\bsize="([\d.]+)"/g)) sizes.set(m[1], Number(m[2]));
  const segs: XmlSeg[] = [];
  let page = 0;
  const re = /<page\b[^>]*\bnumber="(\d+)"|<text\b([^>]*)>([\s\S]*?)<\/text>/g;
  for (const m of xml.matchAll(re)) {
    if (m[1]) {
      page = Number(m[1]);
      continue;
    }
    const attrs = m[2];
    const num = (k: string) => Number((attrs.match(new RegExp(`\\b${k}="(-?[\\d.]+)"`)) ?? [])[1] ?? 0);
    const font = (attrs.match(/\bfont="([^"]+)"/) ?? [])[1] ?? "";
    const inner = m[3];
    const text = decodeEntities(inner.replace(/<[^>]+>/g, "")).replace(/[\s\u00a0]+/g, " ");
    if (!text.trim()) continue;
    const plain = inner.replace(/<\/?(i|a)\b[^>]*>/g, "").trim();
    const bold = /^<b>[\s\S]*<\/b>$/.test(plain);
    segs.push({ page, top: num("top"), left: num("left"), width: num("width"), size: sizes.get(font) ?? 0, bold, text });
  }
  if (!segs.length) return [];

  // Group segments into lines (same page, tops within a few points), left to right.
  type Line = { page: number; top: number; size: number; bold: boolean; text: string; cells: string[]; gapped: number };
  const lines: Line[] = [];
  const byPos = [...segs].sort((a, b) => a.page - b.page || a.top - b.top || a.left - b.left);
  let cur: XmlSeg[] = [];
  const flush = () => {
    if (!cur.length) return;
    cur.sort((a, b) => a.left - b.left);
    let text = "";
    let gapped = 0;
    const cells: string[] = [];
    let cell = "";
    for (let i = 0; i < cur.length; i++) {
      const s = cur[i];
      const gap = i ? s.left - (cur[i - 1].left + cur[i - 1].width) : 0;
      if (i && gap > Math.max(12, s.size * 0.9)) {
        gapped++;
        cells.push(cell.trim());
        cell = "";
        text += " ";
      }
      text += s.text;
      cell += s.text;
    }
    cells.push(cell.trim());
    const size = Math.max(...cur.map((s) => s.size));
    lines.push({ page: cur[0].page, top: cur[0].top, size, bold: cur.every((s) => s.bold), text: text.replace(/\s+/g, " ").trim(), cells, gapped });
    cur = [];
  };
  for (const s of byPos) {
    if (cur.length && (s.page !== cur[0].page || Math.abs(s.top - cur[0].top) > 3)) flush();
    cur.push(s);
  }
  flush();

  // Running headers/footers: the same short line on many pages.
  const pages = new Set(lines.map((l) => l.page)).size;
  const seen = new Map<string, Set<number>>();
  for (const l of lines) (seen.get(l.text) ?? seen.set(l.text, new Set()).get(l.text)!).add(l.page);
  const limit = Math.max(5, pages * 0.3);
  const kept = lines.filter((l) => !(pages >= 6 && l.text.length < 80 && (seen.get(l.text)?.size ?? 0) >= limit) && !/^(page )?\d{1,4}$/i.test(l.text));
  if (!kept.length) return [];

  // Body size = the size carrying the most characters.
  const weight = new Map<number, number>();
  for (const l of kept) weight.set(l.size, (weight.get(l.size) ?? 0) + l.text.length);
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const bigger = [...new Set(kept.map((l) => l.size).filter((z) => z > body + 0.5))].sort((a, b) => b - a);
  const levelOf = (z: number) => Math.min(bigger.indexOf(z) + 1, 4);

  const out: Block[] = [];
  for (const l of kept) {
    const headingish = l.text.length <= 80 && !/[.,;:]$/.test(l.text) && /[A-Za-z]/.test(l.text) && l.gapped === 0;
    if (headingish && l.size > body + 0.5) {
      out.push({ kind: "h", level: levelOf(l.size), text: l.text });
      continue;
    }
    // Bold-only short lines at body size (or a little smaller, like a sub-feature name) are the deepest headings.
    if (headingish && l.bold && l.text.length <= 60 && l.size <= body + 0.5 && l.size >= body * 0.7 && !SUBTITLE_RE.some((r) => r.test(l.text))) {
      out.push({ kind: "h", level: Math.min(bigger.length + (l.size < body - 0.5 ? 2 : 1), 6), text: l.text });
      continue;
    }
    if (l.gapped >= 2) {
      out.push({ kind: "row", cells: l.cells });
      continue;
    }
    // Re-join a sentence that wrapped onto the next line.
    const prev = out[out.length - 1];
    if (prev?.kind === "p" && !/[.!?:)”"]$/.test(prev.text) && /^[a-z(]/.test(l.text)) {
      prev.text = `${prev.text} ${l.text}`;
      continue;
    }
    out.push({ kind: "p", text: l.text });
  }
  return out;
}

function titleCaseOf(s: string): string {
  return s.toLowerCase().replace(/(^|[\s(-])([a-z])/g, (_m, a, b) => a + b.toUpperCase()).replace(/\b(Of|The|And|Or|In|On|To|For|With|A|An)\b(?!$)/g, (w, _x, off) => (off === 0 ? w : w.toLowerCase()));
}

// ── File entry points ───────────────────────────────────────────────────────

export type ExtractOpts = { run?: Run; onProgress?: (msg: string) => void; maxOcrPages?: number };

/** Layout-aware PDF read; null when pdftohtml is missing or fails, finds too little text (scans → OCR), or sees no headings. */
async function pdfLayoutBlocks(file: string, opts: ExtractOpts): Promise<Block[] | null> {
  const run = opts.run ?? runTool;
  let xml = "";
  try {
    xml = await run("pdftohtml", ["-xml", "-i", "-q", "-stdout", "-enc", "UTF-8", file]);
  } catch {
    return null;
  }
  const blocks = pdfXmlBlocks(xml);
  const chars = blocks.reduce((n, b) => n + (b.kind === "row" ? b.cells.join("").length : b.text.length), 0);
  // A PDF with one font size everywhere carries no layout headings; the plain-text heuristics do better there.
  const headings = blocks.filter((b) => b.kind === "h").length;
  return chars >= 200 && headings >= 2 ? blocks : null;
}

async function pdfText(file: string, opts: ExtractOpts): Promise<{ text: string; warnings: string[] }> {
  const run = opts.run ?? runTool;
  let text = "";
  try {
    text = await run("pdftotext", ["-enc", "UTF-8", "-q", file, "-"]);
  } catch (e: any) {
    if (missing(e)) throw new BookError("Reading PDFs needs the free pdftotext tool (part of poppler). On Omarchy run: sudo pacman -S poppler — then press Re-import.");
    const msg = String(e?.stderr ?? e?.message ?? "");
    if (/password|encrypt/i.test(msg)) throw new BookError("This PDF is password-protected, so Tableforge can't read it. Save it again without a password.");
    throw new BookError("This PDF couldn't be opened. It may be damaged or still downloading. Try saving it again.");
  }
  if (text.replace(/\s/g, "").length >= 200) return { text, warnings: [] };
  // No text layer: probably scanned pages. OCR it if the tools are here.
  opts.onProgress?.("Reading scanned pages (OCR)…");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-ocr-"));
  try {
    try {
      await run("pdftoppm", ["-r", "200", "-gray", "-png", "-l", String(opts.maxOcrPages ?? 600), file, path.join(dir, "p")], { timeoutMs: 30 * 60_000 });
    } catch (e: any) {
      if (missing(e)) throw new BookError("This PDF has no selectable text (it looks like scanned pages), and the pdftoppm tool needed to read scans isn't installed.");
      throw new BookError("This PDF has no selectable text and its pages couldn't be turned into images for OCR.");
    }
    const pages = fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
    const parts: string[] = [];
    for (let i = 0; i < pages.length; i++) {
      opts.onProgress?.(`Reading scanned page ${i + 1} of ${pages.length} (OCR)…`);
      parts.push(await ocrImage(path.join(dir, pages[i]), opts));
    }
    const ocr = parts.join("\f");
    if (ocr.replace(/\s/g, "").length < 200) throw new BookError("No readable text was found in this PDF, even with OCR.");
    return { text: ocr, warnings: ["This PDF had no text layer, so it was read with OCR. Expect some misread words."] };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function ocrImage(file: string, opts: ExtractOpts): Promise<string> {
  const run = opts.run ?? runTool;
  try {
    return await run("tesseract", [file, "stdout", "-l", "eng", "--psm", "3"], { timeoutMs: 120_000 });
  } catch (e: any) {
    if (missing(e)) throw new BookError("Reading photos and scans needs the free Tesseract OCR tool. On Omarchy run: sudo pacman -S tesseract tesseract-data-eng — then press Re-import.");
    throw new BookError("This image couldn't be read. Try a clearer, straight-on photo.");
  }
}

export async function extractFile(file: string, opts: ExtractOpts = {}): Promise<Extracted> {
  const format = formatOf(file);
  if (!format) throw new BookError(`Tableforge can't read ${path.extname(file) || "this kind of"} files. Use PDF, Markdown, HTML, plain text, or a photo/scan.`);
  if (format === "pdf") {
    const blocks = await pdfLayoutBlocks(file, opts);
    if (blocks) return { format, blocks, warnings: [] };
    const { text, warnings } = await pdfText(file, opts);
    return { format, blocks: textBlocks(text), warnings };
  }
  if (format === "image") {
    const text = await ocrImage(file, opts);
    return { format, blocks: textBlocks(text), warnings: ["Read with OCR from a photo or scan. Expect some misread words."] };
  }
  const raw = fs.readFileSync(file, "utf8");
  if (format === "markdown") return { format, blocks: markdownBlocks(raw), warnings: [] };
  if (format === "html") return { format, blocks: markdownBlocks(htmlToMarkdown(raw)), warnings: [] };
  // .txt that is really Markdown (Markdown Export users sometimes rename) still parses as Markdown.
  const looksMd = (raw.match(/^#{1,6} \S/gm) ?? []).length >= 3;
  return { format, blocks: looksMd ? markdownBlocks(raw) : textBlocks(raw), warnings: [] };
}
