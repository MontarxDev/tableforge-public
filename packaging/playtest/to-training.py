#!/usr/bin/env python3
"""Turn a playtest folder into (1) candidate DM training examples and (2) a bug list to review.

Usage: to-training.py ~/tableforge-playtests/2026-10-25-my-campaign [--window 90]
Writes in that folder:
  training-candidates.jsonl  one {"messages":[...], "meta":{...}} per DM model call (chat format the
                             tableforge-dm trainer uses). meta.flags explains why a human should look:
                             near_mark (someone pressed Mark moment), slow, tool_error, empty, overruled.
                             meta.keep=false for calls that look broken; review before training.
  bugs.md                    server/client errors, model errors, marked moments with notes, slow model
                             calls, empty transcriptions, nudges the DM always dismissed.
Nothing is sent anywhere; secrets were already redacted when the log was written.
"""
import json, sys, os, argparse, collections

def fmt(ms):
    s = int((ms or 0) / 1000); return f"{s//3600}:{(s%3600)//60:02d}:{s%60:02d}"

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("dir"); ap.add_argument("--window", type=float, default=90, help="seconds around a mark that flag a model call"); ap.add_argument("--slow", type=float, default=20)
    a = ap.parse_args()
    ev = []
    with open(os.path.join(a.dir, "events.jsonl"), encoding="utf8") as f:
        for line in f:
            line = line.strip()
            if line:
                try: ev.append(json.loads(line))
                except json.JSONDecodeError: pass
    marks = [e for e in ev if e.get("type") == "mark"]
    overruled = [e for e in ev if e.get("type") == "realtime" and (e.get("msg") or {}).get("type") == "override"]
    out, bugs = [], collections.defaultdict(list)
    for e in ev:
        t = e.get("type"); ms = e.get("ms", 0)
        if t == "llm":
            msgs = list(e.get("messages") or [])
            choice = (e.get("response") or [{}])[0].get("message") or {}
            content = (choice.get("content") or "").strip()
            flags = []
            near = [m for m in marks if abs(m.get("ms", 0) - ms) <= a.window * 1000]
            if near: flags.append("near_mark")
            if (e.get("latencyMs") or 0) > a.slow * 1000: flags.append("slow")
            if not content and not choice.get("tool_calls"): flags.append("empty")
            if any(m.get("role") == "tool" and "error" in str(m.get("content", "")).lower()[:200] for m in msgs[-4:]): flags.append("tool_error")
            if any(abs(o.get("ms", 0) - ms) < 120_000 and o["ms"] > ms for o in overruled): flags.append("overruled")
            assistant = {"role": "assistant", "content": content}
            if choice.get("tool_calls"): assistant["tool_calls"] = choice["tool_calls"]
            out.append({"messages": msgs + [assistant], "tools": e.get("tools"), "meta": {"at": fmt(ms), "model": e.get("model"), "latencyMs": e.get("latencyMs"), "tokensPerSec": e.get("tokensPerSec"), "flags": flags, "marks": [m.get("note") for m in near], "keep": not ({"empty", "tool_error", "overruled"} & set(flags))}})
            if "slow" in flags: bugs["Slow DM model calls"].append(f"[{fmt(ms)}] {e.get('latencyMs')} ms, {e.get('tokensPerSec')} tok/s")
        elif t in ("server_error", "llm_error"):
            bugs["Server / model errors"].append(f"[{fmt(ms)}] {t} {e.get('path','')} {e.get('message') or e.get('error')}")
        elif t == "client_log" and e.get("level") in ("error", "warn"):
            bugs[f"Client {e.get('level')}s"].append(f"[{fmt(ms)}] {e.get('user')} ({(e.get('device') or '')[:40]}): {(e.get('msg') or '')[:200]}")
        elif t == "mark":
            bugs["Marked moments"].append(f"[{fmt(ms)}] {e.get('by')}: {e.get('note') or '(no note)'}")
        elif t == "stt" and not (e.get("text") or "").strip():
            bugs["Empty transcriptions"].append(f"[{fmt(ms)}] {e.get('source')} {e.get('speaker') or e.get('diarizationLabel')}")
    acts = collections.defaultdict(collections.Counter)
    for e in ev:
        if e.get("type") == "nudge_action": acts[":".join(str(e.get("key", "?")).split(":")[:2])][e.get("action")] += 1
    for k, c in acts.items():
        if c["dismiss"] >= 3 and not c["acted"]: bugs["Nudges the DM keeps dismissing (tune or drop)"].append(f"{k}: dismissed {c['dismiss']}×, used 0×")
    notes = os.path.join(a.dir, "notes.jsonl")
    if os.path.exists(notes):
        for l in open(notes, encoding="utf8"):
            if l.strip(): n = json.loads(l); bugs["Player / DM notes"].append(f"{n.get('by')}: {n.get('text','')[:500]}")
    with open(os.path.join(a.dir, "training-candidates.jsonl"), "w", encoding="utf8") as f:
        for o in out: f.write(json.dumps(o, ensure_ascii=False) + "\n")
    with open(os.path.join(a.dir, "bugs.md"), "w", encoding="utf8") as f:
        f.write(f"# Review list — {os.path.basename(os.path.abspath(a.dir))}\n\n")
        for k, items in bugs.items():
            f.write(f"## {k} ({len(items)})\n\n" + "".join(f"- {i}\n" for i in items[:300]) + "\n")
        if not bugs: f.write("Nothing flagged.\n")
    keep = sum(1 for o in out if o["meta"]["keep"])
    print(json.dumps({"candidates": len(out), "keep": keep, "flagged": sum(1 for o in out if o["meta"]["flags"]), "bugSections": {k: len(v) for k, v in bugs.items()}}))

if __name__ == "__main__":
    main()
