"""Corpus → tokenized SFT set (Gemma 4 chat template with tools; loss on the DM's turns only).

Extra post-filters on top of gen-corpus validators:
  * stakes lines after request_check must be short (<= 2 sentences, <= 45 words)
  * no "you focus / you try / you decide ..." choice-puppeting in any assistant prose
Usage: venv/bin/python prep.py raw.jsonl out_dir [max_len]
"""
import json, re, sys, random, collections, os
from transformers import AutoTokenizer
from dedup import dedup

raw, out = sys.argv[1], sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 16384
BASE = os.environ.get("TF_BASE", os.path.expanduser("~/tf-train/base/gemma-4-12b-it"))
tok = AutoTokenizer.from_pretrained(BASE)
PUPPET = re.compile(r"\byou (focus|try|decide|choose|attempt|resolve|reach for|draw your|begin to|start to|manage to|feel (a|the|your)|steel yourself|grit your|sense that you)\b", re.I)
SENT = re.compile(r"[.!?](\s|$)")

# v4 options (env; defaults keep v1-v3 behavior):
#   PREP_TRIM_STAKES=1  trim an over-long stakes line to its first 2 (or 1) sentences instead of rejecting the example
#   PREP_DROP_TASKS=a,b drop these corpus tasks (prose-only labels that contradict the eval's expected engine tool)
TRIM = os.environ.get("PREP_TRIM_STAKES") == "1"
DROP = {t for t in os.environ.get("PREP_DROP_TASKS", "").split(",") if t}

def short(t):
    return len(SENT.findall(t)) <= 2 and len(t.split()) <= 45

def trim(t):
    parts = re.split(r"(?<=[.!?])\s+", t.strip())
    for k in (2, 1):
        c = " ".join(parts[:k]).strip()
        if c and short(c):
            return c
    return None

def ok(ex):
    if ex["task"] in DROP:
        return "dropped-task"
    msgs = ex["messages"]
    for i, m in enumerate(msgs):
        if m["role"] != "assistant" or not m.get("content"):
            continue
        t = m["content"]
        if ex["task"] != "referee" and PUPPET.search(t):
            return "puppet"
        prev = msgs[i - 1] if i else None
        if prev and prev["role"] == "tool" and "set up the stakes" in prev.get("content", ""):
            if not short(t):
                c = trim(t) if TRIM else None
                if not c:
                    return "stakes-long"
                m["content"] = c
                ex["_trimmed"] = True
    return None

def render(msgs, tools, gen=False):
    return tok.apply_chat_template(msgs, tools=tools or None, tokenize=False, add_generation_prompt=gen)


HDR = "<|turn>model\n"

def encode(msgs, tools):
    """Token ids + labels aligned to what Ollama sends at inference (v2; v1 had an off-by-4 mask bug).

    Ollama's gemma4 renderer ends the generation prompt of a fresh model turn with an empty thought channel
    (`<|turn>model\n<|channel>thought\n<channel|>`); the HF template omits it from history renders. v1 measured the label
    start on the generation-prompt render but cut it out of the history render, so the first ~4 tokens of every
    first assistant turn (including `<|tool_call>call:`) were never supervised and the model never saw the empty
    thought channel -> it stopped calling tools (2/15 vs stock 13/15). Here the thought channel is inserted into the
    text, masked, and only the real response (from its first token to <turn|>) is supervised.
    """
    full = render(msgs, None if not tools else tools)
    spans = []  # (start, end) char ranges in `full` to supervise
    inserts = []  # char positions in `full` where the empty thought channel goes
    for i, m in enumerate(msgs):
        if m["role"] != "assistant":
            continue
        base = render(msgs[:i], tools)
        upto = render(msgs[: i + 1], tools)
        assert upto.startswith(base) and full.startswith(upto), "non-prefix render"
        gen_suffix = render(msgs[:i], tools, gen=True)[len(base):]
        a = len(base)
        if upto[a:].startswith(HDR):
            a += len(HDR)
            if gen_suffix.startswith(HDR) and len(gen_suffix) > len(HDR):
                inserts.append((a, gen_suffix[len(HDR):]))
        spans.append((a, len(upto)))
    text, shift, cuts = full, 0, []
    for pos, ins in inserts:
        text = text[: pos + shift] + ins + text[pos + shift:]
        cuts.append((pos, len(ins)))
        shift += len(ins)
    def mapc(c):  # char in `full` -> char in `text` (labeled spans start AFTER the inserted thought channel)
        return c + sum(l for p, l in cuts if p <= c)
    enc = tok(text, add_special_tokens=False, return_offsets_mapping=True)
    ids = enc["input_ids"]
    rng = [(mapc(a), mapc(b - 1) + 1) for a, b in spans]
    labels = [-100] * len(ids)
    for k, (cs, ce) in enumerate(enc["offset_mapping"]):
        if any(cs >= a and ce <= b for a, b in rng):
            labels[k] = ids[k]
    return ids, labels

rows, rej, trimmed = [], collections.Counter(), 0
lines = [json.loads(l) for l in open(raw) if l.strip()]
lines, n_dup = dedup(lines, threshold=float(os.environ.get("PREP_DEDUP_JACCARD", "0.85")))
print(f"near-duplicates removed: {n_dup}", flush=True)
if n_dup:
    rej["near-dup"] += n_dup
for ex in lines:
    why = ok(ex)
    if why:
        rej[why] += 1
        continue
    trimmed += bool(ex.get("_trimmed"))
    msgs, tools = ex["messages"], ex.get("tools")
    ids, labels = encode(msgs, tools)
    if len(ids) > MAX:
        rej["too-long"] += 1
        continue
    if all(x == -100 for x in labels):
        rej["no-labels"] += 1
        continue
    rows.append({"task": ex["task"], "input_ids": ids, "labels": labels})

random.seed(7)
random.shuffle(rows)
n_eval = max(20, len(rows) // 20)
os.makedirs(out, exist_ok=True)
for name, part in (("eval", rows[:n_eval]), ("train", rows[n_eval:])):
    with open(f"{out}/{name}.jsonl", "w") as f:
        for r in part:
            f.write(json.dumps(r) + "\n")
lens = sorted(len(r["input_ids"]) for r in rows)
stats = {"kept": len(rows), "trimmed_stakes": trimmed, "rejected": dict(rej), "tasks": dict(collections.Counter(r["task"] for r in rows)), "len_p50": lens[len(lens) // 2] if lens else 0, "len_p95": lens[int(len(lens) * 0.95)] if lens else 0, "len_max": lens[-1] if lens else 0}
json.dump(stats, open(f"{out}/stats.json", "w"), indent=1)
print(json.dumps(stats, indent=1))
# Sanity: show one supervised span.
r = rows[0]
print(repr(tok.decode([t for t, l in zip(r["input_ids"], r["labels"]) if l != -100])[:600]))
