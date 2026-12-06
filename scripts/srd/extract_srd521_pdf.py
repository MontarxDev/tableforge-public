#!/usr/bin/env python3
"""Extract rules text chunks + verification indexes from the official SRD 5.2.1 PDF.

Source: https://media.online-sheet.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf
(linked from https://www.online-sheet.com/srd). CC-BY-4.0, Wizards of the Coast LLC.

Requires: pymupdf (pip install pymupdf). Usage:
  python3 extract_srd521_pdf.py <pdf> <out_dir>
Writes:
  rules.json         - rules text chunks with section breadcrumbs + page numbers
  pdf-index.json     - spell / magic item / monster stat block names (+AC/HP/CR) for cross-checks
"""
import json, re, sys
import pymupdf

PDF, OUT = sys.argv[1], sys.argv[2]
doc = pymupdf.open(PDF)
MID = 297

# Page ranges (1-based, inclusive) whose prose becomes rules chunks.
RULE_RANGES = [(5, 106), (176, 208), (254, 257)]
SPELL_RANGE = (107, 175)
ITEM_RANGE = (209, 253)
MONSTER_RANGE = (258, 364)


def lines_of(pno):
    page = doc[pno - 1]
    out = []
    for b in page.get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            spans = [s for s in l["spans"] if s["text"]]
            if not spans:
                continue
            for s in spans:
                s["text"] = s["text"].replace("\u00ad", "")
            text = "".join(s["text"] for s in spans).replace("\t", " ")
            if not text.strip():
                continue
            x0, y0 = l["bbox"][0], l["bbox"][1]
            if y0 > 735 and ("System Reference Document" in text or text.strip().isdigit()):
                continue
            size = max(round(s["size"], 1) for s in spans)
            font = spans[-1]["font"] if size < 11 else spans[0]["font"]
            first = spans[0]
            # Run-in bold-italic heading inside a paragraph, e.g. "Opportunity Attacks."
            md = ""
            for s in spans:
                t = s["text"].replace("\t", " ")
                if ("BoldItalic" in s["font"] or "Bold" in s["font"]) and t.strip() and s["size"] <= 10.5:
                    md += f"**{t.strip()}** " if t.strip() else t
                else:
                    md += t
            out.append({
                "col": 0 if x0 < MID else 1, "x": x0, "y": y0, "size": size,
                "font": first["font"], "text": text.strip(), "md": re.sub(r"\s+", " ", md).strip(),
                "allitalic": all("Italic" in s["font"] and "Bold" not in s["font"] for s in spans if s["text"].strip()),
                "smallcaps": "SC700" in first["font"] and "Bold" in first["font"],
                "newpara": text.startswith("\t") or (first["text"].strip() == "" and len(spans) > 1),
            })
    # Content-stream order follows the InDesign story flow (verified better than y-sorting).
    pass
    return out


def level_of(line):
    s, f = line["size"], line["font"]
    if "SemiBold" not in f and not line["smallcaps"]:
        return None
    if s >= 25:
        return 1
    if 17.5 <= s <= 18.5:
        return 2
    if 13.5 <= s <= 14.5:
        return 3
    if 14.6 <= s <= 15.0:
        return 3  # stat block titles
    if 11.8 <= s <= 12.2:
        return 4
    return None


def join_text(parts):
    txt = ""
    for p in parts:
        if txt.endswith("-") and p and p[0].islower():
            txt = txt[:-1] + p
        elif txt:
            txt += " " + p
        else:
            txt = p
    return txt


# ---------- rules chunks ----------
chunks = []
crumbs = {1: "", 2: "", 3: "", 4: ""}
cur = None


def flush():
    global cur
    if cur and cur["paras"]:
        body = "\n\n".join(join_text(p) for p in cur["paras"] if p).strip()
        if len(body) > 30:
            chunks.append({"path": cur["path"], "page": cur["page"], "text": body})
    cur = None


def start(page):
    global cur
    path = [crumbs[i] for i in (1, 2, 3, 4) if crumbs[i]]
    cur = {"path": path, "page": page, "paras": [[]]}


for lo, hi in RULE_RANGES:
    for pno in range(lo, hi + 1):
        prev_heading_parts = None
        for ln in lines_of(pno):
            lvl = level_of(ln)
            if lvl:
                # merge multi-line headings (e.g. "Barbarian Subclass:" + "Path of the Berserker")
                if prev_heading_parts and prev_heading_parts[0] == lvl:
                    crumbs[lvl] = (crumbs[lvl] + " " + ln["text"]).strip()
                    cur["path"] = [crumbs[i] for i in (1, 2, 3, 4) if crumbs[i]]
                    continue
                flush()
                crumbs[lvl] = ln["text"].strip()
                for k in range(lvl + 1, 5):
                    crumbs[k] = ""
                start(pno)
                prev_heading_parts = (lvl,)
                continue
            prev_heading_parts = None
            if cur is None:
                start(pno)
            if ln["smallcaps"] or (10.4 <= ln["size"] <= 10.6 and "SemiBold" in ln["font"]):
                cur["paras"].append([f"[{ln['text']}]"])
                cur["paras"].append([])
                continue
            if ln["newpara"] or ln["md"].startswith("**"):
                cur["paras"].append([])
            cur["paras"][-1].append(ln["md"])
        # keep chunk open across pages
flush()

# split long chunks on paragraph boundaries (~2400 chars)
final = []
for c in chunks:
    paras = c["text"].split("\n\n")
    buf, part = [], 1
    for p in paras:
        if buf and sum(len(x) for x in buf) + len(p) > 2400:
            final.append({**c, "text": "\n\n".join(buf), "part": part})
            buf, part = [], part + 1
        buf.append(p)
    if buf:
        final.append({**c, "text": "\n\n".join(buf), **({"part": part} if part > 1 else {})})


def slug(s):
    s = s.lower().replace("’", "").replace("'", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


seen = {}
for c in final:
    base = slug(" ".join(c["path"][-2:]))
    n = seen.get(base, 0) + 1
    seen[base] = n
    c["id"] = base if n == 1 else f"{base}-{n}"
    c["section"] = " > ".join(c["path"])
    c["title"] = c["path"][-1] if c["path"] else "Rules"

# ---------- verification indexes ----------
spells, items, monsters = [], [], []
for pno in range(SPELL_RANGE[0], SPELL_RANGE[1] + 1):
    L = lines_of(pno)
    for i, ln in enumerate(L[:-1]):
        nxt = next((x for x in L[i + 1:i + 4] if "Italic" in x["font"]), None)
        if nxt and 11.8 <= ln["size"] <= 12.2 and "SemiBold" in ln["font"]:
            m = re.match(r"Level (\d) (\w+)|(\w+) Cantrip", nxt["text"])
            if m:
                spells.append({"name": ln["text"], "level": int(m.group(1)) if m.group(1) else 0,
                               "school": (m.group(2) or m.group(3)), "page": pno, "header": nxt["text"]})
for pno in range(ITEM_RANGE[0], ITEM_RANGE[1] + 1):
    L = lines_of(pno)
    for i, ln in enumerate(L[:-1]):
        nxt = next((x for x in L[i + 1:i + 4] if "Italic" in x["font"]), None)
        if nxt and 11.8 <= ln["size"] <= 12.2 and "SemiBold" in ln["font"]:
            items.append({"name": ln["text"], "page": pno, "header": nxt["text"]})
for pno in range(MONSTER_RANGE[0], MONSTER_RANGE[1] + 1):
    L = lines_of(pno)
    for i, ln in enumerate(L):
        if 14.6 <= ln["size"] <= 15.0:
            blk = " ".join(x["text"] for x in L[i + 1:i + 40])
            ac = re.search(r"\bAC (\d+)", blk)
            hp = re.search(r"\bHP (\d+)", blk)
            cr = re.search(r"\bCR (\d+/\d+|\d+)", blk)
            monsters.append({"name": ln["text"], "page": pno,
                             "ac": int(ac.group(1)) if ac else None,
                             "hp": int(hp.group(1)) if hp else None,
                             "cr": cr.group(1) if cr else None})



def collect_entries(lo, hi, is_head, stop=lambda ln: False):
    """Collect text blocks keyed by heading lines across pages, in reading order."""
    entries, cur = [], None
    for pno in range(lo, hi + 1):
        for ln in lines_of(pno):
            if is_head(ln):
                if cur:
                    entries.append(cur)
                cur = {"name": ln["text"], "page": pno, "lines": [], "header": [],
                       "_inhdr": True}
                continue
            if stop(ln):
                if cur:
                    entries.append(cur)
                cur = None
                continue
            if cur is not None:
                if cur["_inhdr"] and ln["allitalic"] and not cur["lines"]:
                    cur["header"].append(ln["text"])
                else:
                    cur["lines"].append(ln["md"])
    if cur:
        entries.append(cur)
    for e in entries:
        e["text"] = join_text(e.pop("lines"))
        e["header"] = join_text(e["header"])
        for k in ("_inhdr",):
            e.pop(k, None)
    return entries


item_texts = collect_entries(
    ITEM_RANGE[0], ITEM_RANGE[1],
    lambda ln: 11.8 <= ln["size"] <= 12.2 and "SemiBold" in ln["font"],
)
spell_texts = collect_entries(
    SPELL_RANGE[0], SPELL_RANGE[1],
    lambda ln: 11.8 <= ln["size"] <= 12.2 and "SemiBold" in ln["font"],
)
for e in spell_texts:
    # Split "Casting Time: ... Range: ... Components: ... Duration: ..." header from body.
    m = re.match(r"^(.*?Duration: .*?(?:Instantaneous|Special|Until Dispelled(?: or Triggered)?|"
                 r"Concentration, up to [0-9]+ (?:minute|hour|round|day)s?|[0-9]+ (?:minute|hour|round|day)s?))\s+(.*)$",
                 e["text"], re.S)
    if m:
        e["stats"], e["text"] = m.group(1), m.group(2)
monster_texts = collect_entries(
    MONSTER_RANGE[0], MONSTER_RANGE[1],
    lambda ln: 14.6 <= ln["size"] <= 15.0,
    lambda ln: ln["size"] >= 17.5,
)

json.dump(final, open(f"{OUT}/rules.json", "w"), indent=1, ensure_ascii=False)
json.dump({"spells": spells, "magicItems": items, "monsters": monsters,
           "magicItemTexts": item_texts, "spellTexts": spell_texts, "monsterTexts": monster_texts},
          open(f"{OUT}/pdf-index.json", "w"), indent=1, ensure_ascii=False)
print(f"rules chunks={len(final)} spells={len(spells)} magicItems={len(items)} monsters={len(monsters)}")
