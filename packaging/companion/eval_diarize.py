#!/usr/bin/env python3
"""Score diarize.py against a truth JSON: frame accuracy (10 ms) over speech frames with the best
speaker mapping (= 1 - speaker-confusion - missed - false-alarm, a DER-style figure)."""
import json, sys, itertools, subprocess, os
wav, truth = sys.argv[1], json.load(open(sys.argv[2]))
extra = sys.argv[3:]
py = os.environ.get("TF_DIARIZE_PYTHON", "python3")
hyp = json.loads(subprocess.run([py, os.path.join(os.path.dirname(__file__), "diarize.py"), wav, *extra], capture_output=True, text=True, check=True).stdout)["segments"]
end = int(max(t["end"] for t in truth) * 100) + 50
ref = [None] * end; hy = [None] * end
for t in truth:
    for f in range(int(t["start"]*100), min(end, int(t["end"]*100))): ref[f] = t["speaker"]
for h in hyp:
    for f in range(int(h["start"]*100), min(end, int(h["end"]*100))): hy[f] = h["speaker"]
R = sorted({r for r in ref if r}); H = sorted({h for h in hy if h})
best = 0
for perm in itertools.permutations(H + [None] * max(0, len(R) - len(H)), len(R)):
    m = dict(zip(perm, R))
    ok = sum(1 for r, h in zip(ref, hy) if r and h and m.get(h) == r)
    best = max(best, ok)
speech = sum(1 for r in ref if r)
fa = sum(1 for r, h in zip(ref, hy) if h and not r)
print(json.dumps({"truthSpeakers": len(R), "foundSpeakers": len(H), "accuracy": round(best / speech, 3), "errorRate": round((speech - best + fa) / speech, 3)}))
