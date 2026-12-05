import fs from "node:fs";
import path from "node:path";
import { Bm25Index } from "./bm25.js";
import { dot, type Embedder } from "./embedder.js";

type VecTable = { search(v: number[]): any; query(): any };
const sqlQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Open (or create from `rows`) a local LanceDB table; null if LanceDB can't open — callers fall back to in-memory vectors. */
async function openVecTable(dir: string, name: string, rows: () => Promise<Record<string, number[]> | null>): Promise<VecTable | null> {
  try {
    const lancedb = await import("@lancedb/lancedb");
    const db = await lancedb.connect(dir);
    if ((await db.tableNames()).includes(name)) return await db.openTable(name);
    const vecs = await rows();
    if (!vecs || !Object.keys(vecs).length) return null;
    return await db.createTable(name, Object.entries(vecs).map(([id, vector]) => ({ id, vector })));
  } catch {
    return null;
  }
}

export type RuleChunk = {
  id: string;
  title: string;
  section: string;
  path?: string[];
  page?: number;
  text: string;
  /** Human citation, e.g. "SRD 5.2.1 p.15 — Melee Attacks › Opportunity Attacks". */
  cite: string;
};

export type RuleHit = RuleChunk & { score: number; via: "bm25" | "hybrid" };

/** Section priors: core rules beat class/equipment chunks on generic queries. */
function prior(c: RuleChunk): number {
  const top = c.path?.[0] ?? c.section.split(" > ")[0];
  if (top === "Rules Glossary" || top === "Appendix A: Conditions") return 1.25;
  if (top === "Playing the Game" || top === "Spells" || /^(Casting a Spell|The Order of Combat|Making an Attack|Actions in Combat|Damage and Healing|Movement and Position|Cover|Resting|Ability Checks|Saving Throws)$/.test(top))
    return 1.15;
  if (top === "Classes" || top === "Equipment") return 0.9;
  return 1;
}

export class RulesIndex {
  private bm25: Bm25Index;
  private byId = new Map<string, RuleChunk>();
  private vectors: Map<string, number[]> | null = null;
  private embedder: Embedder | null = null;
  private table: VecTable | null = null;
  status: "bm25" | "embedding" | "hybrid" = "bm25";

  constructor(
    public readonly catalogId: string,
    public readonly chunks: RuleChunk[],
  ) {
    for (const c of chunks) this.byId.set(c.id, c);
    this.bm25 = new Bm25Index(
      chunks.map((c) => ({
        id: c.id,
        prior: prior(c),
        fields: [
          { text: c.title, weight: 3 },
          { text: c.section, weight: 1.5 },
          { text: c.text, weight: 1 },
        ],
      })),
    );
  }

  get size() {
    return this.chunks.length;
  }

  get(id: string) {
    return this.byId.get(id) ?? null;
  }

  /**
   * Build or load cached embeddings in the background. Never throws: on failure the index stays BM25-only.
   */
  async enableEmbeddings(embedder: Embedder, cacheDir: string, contentHash: string): Promise<boolean> {
    const file = path.join(cacheDir, `${this.catalogId}-${contentHash.replace(/[^a-z0-9]/gi, "")}-${embedder.model.replace(/[^a-z0-9]/gi, "_")}.json`);
    const build = async () => {
      let vecs: Record<string, number[]> | null = null;
      // One-time migration: an existing JSON vector cache seeds the LanceDB table (the JSON file is left in place).
      if (fs.existsSync(file)) vecs = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!vecs) {
        this.status = "embedding";
        vecs = {};
        const B = 32;
        for (let i = 0; i < this.chunks.length; i += B) {
          const batch = this.chunks.slice(i, i + B);
          const out = await embedder.embed(
            batch.map((c) => `${c.section}\n${c.text}`.slice(0, 6000)),
            "document",
          );
          batch.forEach((c, j) => (vecs![c.id] = out[j]));
        }
      }
      return vecs;
    };
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      let built: Record<string, number[]> | null = null;
      const once = async () => (built ??= await build());
      this.table = await openVecTable(path.join(cacheDir, "lance"), path.basename(file, ".json"), once);
      if (!this.table) {
        // Fallback: the old JSON-file vectors + brute-force cosine.
        const vecs = await once();
        if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(vecs));
        this.vectors = new Map(Object.entries(vecs));
      }
      this.embedder = embedder;
      this.status = "hybrid";
      return true;
    } catch {
      this.status = "bm25";
      this.vectors = null;
      this.table = null;
      this.embedder = null;
      return false;
    }
  }

  async search(query: string, limit = 3): Promise<RuleHit[]> {
    const lexical = this.bm25.search(query, 40);
    if ((!this.vectors && !this.table) || !this.embedder) {
      return lexical.slice(0, limit).map((h) => ({ ...this.byId.get(h.id)!, score: round(h.score), via: "bm25" as const }));
    }
    let qv: number[];
    try {
      [qv] = await this.embedder.embed([query], "query");
    } catch {
      return lexical.slice(0, limit).map((h) => ({ ...this.byId.get(h.id)!, score: round(h.score), via: "bm25" as const }));
    }
    const maxLex = lexical[0]?.score || 1;
    let sem: Array<{ id: string; s: number }> = [];
    let vecOf = (id: string) => this.vectors?.get(id);
    if (this.table) {
      try {
        const rows: any[] = await this.table.search(qv).distanceType("dot").limit(30).toArray();
        sem = rows.map((r) => ({ id: String(r.id), s: 1 - Number(r._distance) }));
        const miss = lexical.filter((h) => !sem.some((x) => x.id === h.id)).map((h) => sqlQuote(h.id));
        const got = new Map<string, number[]>();
        if (miss.length) for (const r of await this.table.query().where(`id IN (${miss.join(",")})`).toArray()) got.set(String(r.id), Array.from(r.vector as ArrayLike<number>));
        vecOf = (id) => got.get(id);
      } catch {
        return lexical.slice(0, limit).map((h) => ({ ...this.byId.get(h.id)!, score: round(h.score), via: "bm25" as const }));
      }
    } else {
      for (const [id, v] of this.vectors!) sem.push({ id, s: dot(qv, v) });
    }
    sem.sort((a, b) => b.s - a.s);
    const cand = new Map<string, number>();
    for (const h of lexical) cand.set(h.id, 0.5 * (h.score / maxLex));
    for (const h of sem.slice(0, 30)) cand.set(h.id, (cand.get(h.id) ?? 0) + 0.5 * Math.max(0, h.s));
    // semantic term for lexical hits not in top-30
    for (const h of lexical) {
      if (!sem.slice(0, 30).some((x) => x.id === h.id)) {
        const v = vecOf(h.id);
        if (v) cand.set(h.id, cand.get(h.id)! + 0.5 * Math.max(0, dot(qv, v)));
      }
    }
    return [...cand.entries()]
      .map(([id, s]) => ({ id, s: s * prior(this.byId.get(id)!) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((h) => ({ ...this.byId.get(h.id)!, score: round(h.s), via: "hybrid" as const }));
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export function loadRulesFromDisk(dir: string, catalogId: string): RulesIndex {
  const p = path.join(dir, "rules.json");
  const chunks: RuleChunk[] = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : [];
  return new RulesIndex(catalogId, chunks);
}
