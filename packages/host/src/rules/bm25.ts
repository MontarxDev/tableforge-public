/** Small dependency-free BM25 index used for rules lookup (and as the no-embeddings fallback). */
const STOP = new Set(
  "a an and are as at be but by can do does for from has have how i if in into is it its of on or that the their them then there these they this to was what when where which while who will with you your can't cannot".split(
    " ",
  ),
);

export function stem(t: string): string {
  if (t.length > 5 && t.endsWith("ing")) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.length > 4 && t.endsWith("ed")) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

export function tokenize(text: string): string[] {
  return String(text)
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}

export type Bm25Doc = { id: string; fields: Array<{ text: string; weight: number }>; prior?: number };

export class Bm25Index {
  private docs: Array<{ id: string; tf: Map<string, number>; len: number; prior: number }> = [];
  private df = new Map<string, number>();
  private avgLen = 0;
  constructor(
    docs: Bm25Doc[],
    private k1 = 1.2,
    private b = 0.6,
  ) {
    let total = 0;
    for (const d of docs) {
      const tf = new Map<string, number>();
      let len = 0;
      for (const f of d.fields) {
        for (const t of tokenize(f.text)) {
          tf.set(t, (tf.get(t) ?? 0) + f.weight);
          len += 1;
        }
      }
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ id: d.id, tf, len, prior: d.prior ?? 1 });
      total += len;
    }
    this.avgLen = this.docs.length ? total / this.docs.length : 0;
  }

  get size() {
    return this.docs.length;
  }

  search(query: string, limit = 10): Array<{ id: string; score: number }> {
    const q = [...new Set(tokenize(query))];
    if (!q.length) return [];
    const N = this.docs.length;
    const out: Array<{ id: string; score: number }> = [];
    for (const d of this.docs) {
      let s = 0;
      let matched = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        matched++;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += (idf * (f * (this.k1 + 1))) / (f + this.k1 * (1 - this.b + (this.b * d.len) / (this.avgLen || 1)));
      }
      if (s > 0) {
        // favour chunks matching more of the query terms
        s *= (0.5 + (0.5 * matched) / q.length) * d.prior;
        out.push({ id: d.id, score: s });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit);
  }
}
