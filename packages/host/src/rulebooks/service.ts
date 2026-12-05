/**
 * Rulebook importer: watches the user's Books folder, turns each owned book into a private
 * catalog (manifest.json + entities/*.json + rules.json per edition, in the user data dir —
 * never the repo), and layers it over the matching SRD catalog. Everything stays on this computer.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toSlug } from "@tableforge/shared";
import type { CatalogRegistry } from "../catalog/loader.js";
import { overlayCatalog } from "../catalog/overlay.js";
import type { Embedder } from "../rules/embedder.js";
import type { RuleChunk } from "../rules/rules-index.js";
import { BookError, extractFile, formatOf, type Block, type ExtractOpts } from "./extract.js";
import { detectEdition, parseBook, type BookEntity, type Edition } from "./parse.js";

export const EDITION_BASE: Record<Edition, string> = { "2014": "dnd.srd51.ccby.v1", "2024": "dnd.srd521.ccby.v1" };
export const SUPPORTED_EXTENSIONS = [".pdf", ".md", ".markdown", ".html", ".htm", ".txt", ".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"];

export type EditionSource = "user" | "folder" | "filename" | "content" | "guess";
export type BookStatus = "queued" | "importing" | "ok" | "error" | "removed";
export type BookRecord = {
  id: string;
  title: string;
  source: string;
  files: string[];
  bytes: number;
  fingerprint: string;
  edition: Edition;
  editionSource: EditionSource;
  status: BookStatus;
  progress?: string | null;
  error?: string | null;
  warnings: string[];
  counts: Record<string, number>;
  importedAt?: string | null;
  order: number;
};
type State = { version: 1; booksDir?: string; books: Record<string, BookRecord>; editionOverrides: Record<string, Edition> };
type Unit = { id: string; title: string; source: string; files: string[]; bytes: number; fingerprint: string; editionHint: Edition | null; editionHintSource: EditionSource | null; youngestMs: number };

export type RulebookOpts = {
  registry: CatalogRegistry;
  /** Where the user drops books (default ~/Tableforge/Books, or TF_BOOKS_DIR). */
  booksDir: string;
  /** Private output (default <user data>/rulebooks, or TF_RULEBOOKS_DIR). */
  dataDir: string;
  watch?: boolean;
  extract?: ExtractOpts;
  /** Treat files modified this recently as still copying (ms). */
  settleMs?: number;
  log?: (msg: string) => void;
};

export function defaultRulebookDirs(env: NodeJS.ProcessEnv = process.env) {
  const home = os.homedir();
  const data = env.TF_USER_DATA || path.join(env.XDG_DATA_HOME || path.join(home, ".local/share"), "tableforge");
  return {
    booksDir: env.TF_BOOKS_DIR || path.join(home, "Tableforge", "Books"),
    dataDir: env.TF_RULEBOOKS_DIR || path.join(data, "rulebooks"),
  };
}

const EDITION_DIR = /^(?:5e[-_ ]?)?(2014|2024)$|^(5\.5e|one ?d&d)$/i;
function editionFromName(name: string): Edition | null {
  if (/\b(2024|5\.5e|5\.2(?:\.1)?)\b/i.test(name) || /\bone ?d&?d\b/i.test(name)) return "2024";
  if (/\b(2014|5\.1)\b/i.test(name)) return "2014";
  return null;
}
function titleFromName(name: string): string {
  const t = name
    .replace(/\.[a-z0-9]{2,8}$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/[([{]\s*(?:5e[- ]?)?(?:2014|2024)\s*[)\]}]/gi, " ")
    .replace(/\s+-?\s*(?:5e[- ]?)?(?:2014|2024)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return t || name;
}
const atomicWrite = (file: string, data: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
};
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);

export function createRulebookService(opts: RulebookOpts) {
  const log = opts.log ?? ((m: string) => console.log(`Rulebooks: ${m}`));
  const settleMs = opts.settleMs ?? 4000;
  const stateFile = path.join(opts.dataDir, "state.json");
  let state: State = { version: 1, books: {}, editionOverrides: {} };
  try {
    state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, "utf8")) };
  } catch {
    /* first run */
  }
  // An import interrupted by a restart is retried on the next scan.
  for (const b of Object.values(state.books)) if (b.status === "importing" || b.status === "queued") Object.assign(b, { status: "error", error: "The import was interrupted. Press Re-import.", fingerprint: "" });
  let booksDir = state.booksDir || opts.booksDir;
  let skipped: Array<{ source: string; reason: string }> = [];
  let queue: Promise<void> = Promise.resolve();
  let pending = 0;
  let embed: { embedder: Embedder; cacheDir: string } | null = null;
  let watcher: fs.FSWatcher | null = null;
  let timer: NodeJS.Timeout | null = null;
  let lastScanError: string | null = null;

  const save = () => atomicWrite(stateFile, JSON.stringify(state, null, 1));
  const bookFile = (id: string) => path.join(opts.dataDir, "books", id, "book.json");

  function ensureBooksDir() {
    try {
      fs.mkdirSync(booksDir, { recursive: true });
      lastScanError = null;
      return true;
    } catch (e: any) {
      lastScanError = `Tableforge couldn't open the Books folder ${booksDir} (${e?.code ?? "error"}).`;
      return false;
    }
  }

  function discover(): Unit[] {
    const units: Unit[] = [];
    skipped = [];
    if (!ensureBooksDir()) return units;
    const ignore = (n: string) => n.startsWith(".") || /\.(crdownload|part|partial|tmp|download)$/i.test(n) || /^readme/i.test(n);
    const filesUnder = (dir: string, depth = 0): string[] => {
      if (depth > 4) return [];
      const out: string[] = [];
      for (const n of fs.readdirSync(dir).sort()) {
        if (ignore(n)) continue;
        const p = path.join(dir, n);
        const st = fs.statSync(p, { throwIfNoEntry: false });
        if (!st) continue;
        if (st.isDirectory()) out.push(...filesUnder(p, depth + 1));
        else if (formatOf(p)) out.push(p);
        else skipped.push({ source: path.relative(booksDir, p), reason: `Tableforge can't read ${path.extname(n) || "this kind of"} files. Use PDF, Markdown, HTML, plain text, or a photo/scan.` });
      }
      return out;
    };
    const unitOf = (rel: string, files: string[], hint: Edition | null, hintSource: EditionSource | null): Unit | null => {
      if (!files.length) return null;
      let bytes = 0;
      let youngest = 0;
      const parts: string[] = [];
      for (const f of files) {
        const st = fs.statSync(f);
        bytes += st.size;
        youngest = Math.max(youngest, st.mtimeMs);
        parts.push(`${path.relative(booksDir, f)}:${st.size}:${Math.round(st.mtimeMs)}`);
      }
      const base = path.basename(rel);
      const nameHint = editionFromName(base);
      return {
        id: toSlug(rel.replace(/\.[a-z0-9]{2,8}$/i, "")) || hash(rel),
        title: titleFromName(base),
        source: rel,
        files,
        bytes,
        fingerprint: hash(parts.join("|")),
        editionHint: hint ?? nameHint,
        editionHintSource: hint ? hintSource : nameHint ? "filename" : null,
        youngestMs: youngest,
      };
    };
    const visit = (dir: string, hint: Edition | null) => {
      for (const n of fs.readdirSync(dir).sort()) {
        if (ignore(n)) continue;
        const p = path.join(dir, n);
        const rel = path.relative(booksDir, p);
        const st = fs.statSync(p, { throwIfNoEntry: false });
        if (!st) continue;
        if (st.isDirectory()) {
          const ed = EDITION_DIR.exec(n);
          if (ed && !hint) {
            visit(p, ed[1] === "2014" ? "2014" : "2024");
            continue;
          }
          const u = unitOf(rel, filesUnder(p), hint, hint ? "folder" : null);
          if (u) units.push(u);
        } else if (formatOf(p)) {
          const u = unitOf(rel, [p], hint, hint ? "folder" : null);
          if (u) units.push(u);
        } else skipped.push({ source: rel, reason: `Tableforge can't read ${path.extname(n) || "this kind of"} files. Use PDF, Markdown, HTML, plain text, or a photo/scan.` });
      }
    };
    visit(booksDir, null);
    return units;
  }

  // ── Building the private per-edition catalogs and layering them over the SRD ──

  function readBook(id: string): { entities: BookEntity[]; rules: RuleChunk[] } | null {
    try {
      return JSON.parse(fs.readFileSync(bookFile(id), "utf8"));
    } catch {
      return null;
    }
  }

  function apply() {
    for (const edition of ["2014", "2024"] as Edition[]) {
      const books = Object.values(state.books)
        .filter((b) => b.status === "ok" && b.edition === edition)
        .sort((a, b) => a.order - b.order);
      const byKey = new Map<string, BookEntity>();
      const rules: RuleChunk[] = [];
      const used: Array<{ id: string; title: string }> = [];
      for (const b of books) {
        const data = readBook(b.id);
        if (!data) continue;
        used.push({ id: b.id, title: b.title });
        for (const e of data.entities) byKey.set(`${e.entityType}:${e.slug}`, e); // later books win
        rules.push(...data.rules);
      }
      const entities = [...byKey.values()];
      const layerHash = hash(books.map((b) => `${b.id}:${b.fingerprint}:${b.edition}`).join("|"));
      writeUserCatalog(edition, entities, rules, used, layerHash);
      if (!opts.registry.has(EDITION_BASE[edition])) continue;
      overlayCatalog(opts.registry, EDITION_BASE[edition], used.length ? { entities, rules, hash: layerHash, books: used } : null);
      const rulesIndex = opts.registry.rules(EDITION_BASE[edition]);
      if (embed && used.length) {
        void rulesIndex.enableEmbeddings(embed.embedder, embed.cacheDir, opts.registry.get(EDITION_BASE[edition]).manifest.content_hash).then((ok) => log(`${edition} rules search ${ok ? "hybrid" : "bm25"} with ${used.length} book(s)`));
      }
    }
  }

  /** The private catalog in the standard layout, so it can be inspected or backed up like any catalog. */
  function writeUserCatalog(edition: Edition, entities: BookEntity[], rules: RuleChunk[], books: Array<{ id: string; title: string }>, layerHash: string) {
    const id = `user.books.${edition}`;
    const dir = path.join(opts.dataDir, "catalogs", id);
    fs.rmSync(path.join(dir, "entities"), { recursive: true, force: true });
    if (!books.length) {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    }
    const byType = new Map<string, unknown[]>();
    for (const e of entities) {
      const arr = byType.get(e.entityType) ?? [];
      arr.push({ catalogId: id, ...e });
      byType.set(e.entityType, arr);
    }
    for (const [t, arr] of byType) atomicWrite(path.join(dir, "entities", `${t}.json`), JSON.stringify(arr));
    atomicWrite(path.join(dir, "rules.json"), JSON.stringify(rules));
    const counts: Record<string, number> = { rule_chunk: rules.length };
    for (const [t, arr] of byType) counts[t] = arr.length;
    atomicWrite(
      path.join(dir, "manifest.json"),
      JSON.stringify(
        {
          catalog_id: id,
          system_id: "dnd",
          edition_id: edition === "2024" ? "5e-2024" : "5e-2014",
          display_name: `Your rulebooks (${edition} rules)`,
          license_spdx: "LicenseRef-Personal-Use-Only",
          attribution: "Imported on this computer from books the owner supplied, for their own games. Not for redistribution.",
          layered_on: EDITION_BASE[edition],
          content_hash: `sha256:${layerHash}`,
          books,
          counts,
        },
        null,
        1,
      ),
    );
  }

  // ── Import ──────────────────────────────────────────────────────────────

  async function importUnit(u: Unit) {
    const rec = state.books[u.id];
    const set = (patch: Partial<BookRecord>) => {
      Object.assign(rec, patch);
      save();
    };
    set({ status: "importing", progress: "Reading…", error: null });
    try {
      const blocks: Block[] = [];
      const warnings: string[] = [];
      for (let i = 0; i < u.files.length; i++) {
        if (u.files.length > 1) set({ progress: `Reading file ${i + 1} of ${u.files.length}…` });
        const ex = await extractFile(u.files[i], { ...opts.extract, onProgress: (m) => set({ progress: m }) });
        blocks.push(...ex.blocks);
        for (const w of ex.warnings) if (!warnings.includes(w)) warnings.push(w);
      }
      let edition: Edition;
      let editionSource: EditionSource;
      const override = state.editionOverrides[u.id];
      if (override) [edition, editionSource] = [override, "user"];
      else if (u.editionHint) [edition, editionSource] = [u.editionHint, u.editionHintSource ?? "filename"];
      else {
        const det = detectEdition(blocks.map((b) => (b.kind === "row" ? b.cells.join(" | ") : b.text)).join("\n"));
        [edition, editionSource] = det.edition ? [det.edition, "content"] : ["2024", "guess"];
      }
      set({ progress: "Finding species, spells, items and rules…" });
      const parsed = parseBook(blocks, { bookId: u.id, title: u.title, edition });
      if (!parsed.entities.length && !parsed.rules.length) throw new BookError("No readable text was found. If it's a scan or photo, make sure the pages are clear and straight.");
      atomicWrite(bookFile(u.id), JSON.stringify({ entities: parsed.entities, rules: parsed.rules }));
      set({ status: "ok", progress: null, edition, editionSource, counts: parsed.counts, warnings: [...warnings, ...parsed.warnings], importedAt: new Date().toISOString(), error: null });
      log(`imported "${u.title}" (${edition}): ${Object.entries(parsed.counts).map(([k, v]) => `${v} ${k}`).join(", ")}`);
    } catch (e: any) {
      const msg = e instanceof BookError ? e.message : `Something went wrong reading this book (${String(e?.message ?? e).slice(0, 160)}). Press Re-import to try again.`;
      fs.rmSync(path.dirname(bookFile(u.id)), { recursive: true, force: true });
      set({ status: "error", progress: null, error: msg, counts: {}, importedAt: null });
      log(`could not import "${u.title}": ${msg}`);
    }
    apply();
  }

  function enqueue(u: Unit) {
    const prev = state.books[u.id];
    state.books[u.id] = {
      id: u.id,
      title: u.title,
      source: u.source,
      files: u.files.map((f) => path.relative(booksDir, f)),
      bytes: u.bytes,
      fingerprint: u.fingerprint,
      edition: state.editionOverrides[u.id] ?? u.editionHint ?? prev?.edition ?? "2024",
      editionSource: prev?.editionSource ?? "guess",
      status: "queued",
      progress: "Waiting…",
      error: null,
      warnings: [],
      counts: prev?.counts ?? {},
      importedAt: prev?.importedAt ?? null,
      order: prev?.order ?? Date.now(),
    };
    save();
    pending++;
    const run = queue.then(() => importUnit(u)).finally(() => pending--);
    queue = run.catch(() => {});
    return run;
  }

  /** Compare the folder with what's imported: import new/changed books, drop books whose files are gone. */
  async function scan(force: string[] = []): Promise<{ queued: string[]; dropped: string[] }> {
    const units = discover();
    const seen = new Set(units.map((u) => u.id));
    const queued: string[] = [];
    const dropped: string[] = [];
    const jobs: Promise<void>[] = [];
    let settling = false;
    for (const u of units) {
      const rec = state.books[u.id];
      if (rec?.status === "removed" && !force.includes(u.id)) continue;
      if (rec && rec.fingerprint === u.fingerprint && rec.status !== "error" && !force.includes(u.id)) continue;
      if (rec && (rec.status === "queued" || rec.status === "importing")) continue;
      if (rec?.status === "error" && rec.fingerprint === u.fingerprint && !force.includes(u.id)) continue;
      if (settleMs > 0 && Date.now() - u.youngestMs < settleMs && !force.includes(u.id)) {
        settling = true; // still being copied in; look again shortly
        continue;
      }
      queued.push(u.id);
      jobs.push(enqueue(u));
    }
    for (const id of Object.keys(state.books)) {
      if (seen.has(id)) continue;
      const rec = state.books[id];
      if (rec.status === "queued" || rec.status === "importing") continue;
      delete state.books[id];
      fs.rmSync(path.join(opts.dataDir, "books", id), { recursive: true, force: true });
      dropped.push(id);
    }
    if (dropped.length) {
      save();
      apply();
    }
    if (settling) schedule(settleMs + 500);
    await Promise.all(jobs);
    return { queued, dropped };
  }

  function schedule(ms = 2500) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void scan().catch((e) => log(`scan failed: ${e?.message ?? e}`));
    }, ms);
    timer.unref?.();
  }

  function startWatching() {
    stopWatching();
    if (!ensureBooksDir()) return;
    try {
      watcher = fs.watch(booksDir, { recursive: true }, () => schedule());
      watcher.on("error", () => stopWatching());
    } catch {
      watcher = null; // the Check folder button still works
    }
  }
  function stopWatching() {
    watcher?.close();
    watcher = null;
  }

  // Layer what was imported last time right away (no re-reading), then catch up with the folder in the background.
  fs.mkdirSync(opts.dataDir, { recursive: true });
  apply();
  if (opts.watch) {
    startWatching();
    schedule(1500);
  }

  const publicBook = (b: BookRecord) => ({ ...b, files: b.files.slice(0, 50) });

  return {
    get booksDir() {
      return booksDir;
    },
    dataDir: opts.dataDir,
    setEmbedder(embedder: Embedder | null, cacheDir: string) {
      embed = embedder ? { embedder, cacheDir } : null;
    },
    list() {
      const books = Object.values(state.books).sort((a, b) => a.order - b.order).map(publicBook);
      const editions = Object.fromEntries(
        (["2014", "2024"] as Edition[]).map((ed) => {
          const id = EDITION_BASE[ed];
          const m: any = opts.registry.has(id) ? opts.registry.get(id).manifest : null;
          return [ed, { catalogId: id, books: books.filter((b) => b.status === "ok" && b.edition === ed).map((b) => b.title), counts: m?.counts ?? {} }];
        }),
      );
      return { booksDir, dataDir: opts.dataDir, watching: Boolean(watcher), busy: pending > 0, books, skipped, editions, error: lastScanError, supported: SUPPORTED_EXTENSIONS };
    },
    scan,
    async reimport(id: string) {
      if (!state.books[id]) throw new BookError("That book isn't in the list any more.");
      state.books[id].fingerprint = "";
      if (state.books[id].status === "removed") state.books[id].status = "error";
      save();
      return scan([id]);
    },
    async restore(id: string) {
      const b = state.books[id];
      if (!b) throw new BookError("That book isn't in the list any more.");
      b.status = "error";
      b.fingerprint = "";
      save();
      return scan([id]);
    },
    remove(id: string) {
      const b = state.books[id];
      if (!b) throw new BookError("That book isn't in the list any more.");
      Object.assign(b, { status: "removed", counts: {}, warnings: [], error: null, progress: null, importedAt: null });
      fs.rmSync(path.join(opts.dataDir, "books", id), { recursive: true, force: true });
      save();
      apply();
    },
    async setEdition(id: string, edition: Edition) {
      if (edition !== "2014" && edition !== "2024") throw new BookError("Edition must be 2014 or 2024.");
      if (!state.books[id]) throw new BookError("That book isn't in the list any more.");
      state.editionOverrides[id] = edition;
      state.books[id].edition = edition;
      state.books[id].editionSource = "user";
      state.books[id].fingerprint = "";
      save();
      return scan([id]);
    },
    async setBooksDir(dir: string) {
      const raw = String(dir ?? "").trim();
      if (!/^(~(?=$|\/)|\/)/.test(raw)) throw new BookError("Use a full folder path, like ~/Tableforge/Books.");
      const p = path.resolve(raw.replace(/^~/, os.homedir()));
      try {
        fs.mkdirSync(p, { recursive: true });
        if (!fs.statSync(p).isDirectory()) throw new Error("not a folder");
      } catch {
        throw new BookError(`Tableforge can't use ${p} as the Books folder. Pick a folder you can write to.`);
      }
      booksDir = p;
      state.booksDir = p;
      save();
      if (opts.watch) startWatching();
      return scan();
    },
    /** Save a file picked in the browser into the Books folder, then import it. */
    async upload(name: string, data: Buffer) {
      const base = path.basename(String(name)).replace(/[\u0000-\u001f/\\:*?"<>|]+/g, " ").trim().slice(0, 160);
      if (!base || base.startsWith(".")) throw new BookError("That file name can't be used.");
      if (!formatOf(base)) throw new BookError(`Tableforge can't read ${path.extname(base) || "this kind of"} files. Use PDF, Markdown, HTML, plain text, or a photo/scan.`);
      if (!ensureBooksDir()) throw new BookError(lastScanError ?? "The Books folder isn't available.");
      const dest = path.join(booksDir, base);
      atomicWrite(dest, data as any);
      const id = toSlug(base.replace(/\.[a-z0-9]{2,8}$/i, ""));
      if (state.books[id]?.status === "removed") state.books[id].status = "error";
      await scan([id]);
      return id;
    },
    stop() {
      stopWatching();
      if (timer) clearTimeout(timer);
    },
    idle: () => queue,
  };
}

export type RulebookService = ReturnType<typeof createRulebookService>;
