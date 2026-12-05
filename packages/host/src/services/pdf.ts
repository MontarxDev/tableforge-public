/**
 * Tiny dependency-free PDF writer (Phase 5.1): A4/Letter text pages with the 14 standard fonts
 * (Helvetica / Helvetica-Bold / Times-Italic), headings, wrapped paragraphs, rules and simple
 * two-column rows. Good enough for a character sheet and a session recap; fully offline.
 */
type Font = "F1" | "F2" | "F3";
type Op = { page: number; s: string };

const esc = (t: string) =>
  t
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");

export class PdfDoc {
  readonly W = 612;
  readonly H = 792;
  readonly M = 54;
  private ops: Op[] = [];
  private page = 0;
  y = this.H - this.M;
  constructor(private title = "Tableforge") {}
  private emit(s: string) {
    this.ops.push({ page: this.page, s });
  }
  private width(text: string, size: number, font: Font) {
    // Average Helvetica advance ≈ 0.5em (bold a bit wider): fine for wrapping.
    return text.length * size * (font === "F2" ? 0.56 : 0.5);
  }
  newPage() {
    this.page++;
    this.y = this.H - this.M;
  }
  private need(h: number) {
    if (this.y - h < this.M) this.newPage();
  }
  text(t: string, o: { size?: number; font?: Font; x?: number; color?: [number, number, number] } = {}) {
    const size = o.size ?? 11;
    const font = o.font ?? "F1";
    this.need(size * 1.35);
    this.y -= size * 1.35;
    const [r, g, b] = o.color ?? [0.12, 0.09, 0.07];
    this.emit(`BT ${r} ${g} ${b} rg /${font} ${size} Tf ${o.x ?? this.M} ${this.y.toFixed(1)} Td (${esc(t)}) Tj ET`);
  }
  para(t: string, o: { size?: number; font?: Font; indent?: number } = {}) {
    const size = o.size ?? 11;
    const font = o.font ?? "F1";
    const x = this.M + (o.indent ?? 0);
    const max = this.W - this.M - x;
    for (const block of String(t).split(/\n/)) {
      let line = "";
      for (const w of block.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${w}` : w;
        if (this.width(next, size, font) > max && line) {
          this.text(line, { size, font, x });
          line = w;
        } else line = next;
      }
      if (line) this.text(line, { size, font, x });
    }
  }
  heading(t: string, size = 15) {
    this.gap(6);
    this.text(t, { size, font: "F2", color: [0.45, 0.18, 0.06] });
    this.rule();
  }
  rule() {
    this.need(6);
    this.y -= 4;
    this.emit(`0.6 0.45 0.3 RG 0.6 w ${this.M} ${this.y.toFixed(1)} m ${this.W - this.M} ${this.y.toFixed(1)} l S`);
    this.y -= 2;
  }
  gap(h = 8) {
    this.y -= h;
  }
  /** Label/value pairs in up to 3 columns. */
  grid(pairs: Array<[string, string]>, cols = 3) {
    const colW = (this.W - 2 * this.M) / cols;
    for (let i = 0; i < pairs.length; i += cols) {
      this.need(30);
      const top = this.y;
      pairs.slice(i, i + cols).forEach(([k, v], n) => {
        const x = this.M + n * colW;
        this.emit(`BT 0.45 0.4 0.35 rg /F1 8 Tf ${x} ${(top - 10).toFixed(1)} Td (${esc(k.toUpperCase())}) Tj ET`);
        this.emit(`BT 0.12 0.09 0.07 rg /F2 13 Tf ${x} ${(top - 25).toFixed(1)} Td (${esc(v)}) Tj ET`);
      });
      this.y = top - 32;
    }
  }
  toBuffer(): Buffer {
    const pages = this.page + 1;
    const objs: string[] = [];
    const add = (s: string) => (objs.push(s), objs.length);
    const catalog = add("");
    const pagesObj = add("");
    const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const f3 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic /Encoding /WinAnsiEncoding >>");
    const kids: number[] = [];
    for (let p = 0; p < pages; p++) {
      const footer = `BT 0.5 0.45 0.4 rg /F3 8 Tf ${this.M} 30 Td (${esc(`${this.title} - page ${p + 1} of ${pages} - made with Tableforge`)}) Tj ET`;
      const body = [...this.ops.filter((o) => o.page === p).map((o) => o.s), footer].join("\n");
      const content = add(`<< /Length ${Buffer.byteLength(body, "latin1")} >>\nstream\n${body}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> /Contents ${content} 0 R >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const info = add(`<< /Title (${esc(this.title)}) /Producer (Tableforge) >>`);
    let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(Buffer.byteLength(out, "latin1"));
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, "latin1");
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, "latin1");
  }
}
