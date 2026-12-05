#!/usr/bin/env bash
# Full DM gate (local Ollama only, no cloud keys). Run only with an idle GPU.
#   MODEL=tableforge-dm scripts/dm-gate.sh [OUT]
# Fails (exit 1) on any regression: rules 15/15, tools >=14/15, shenanigans >=40/40, long-session memory
# (answers >=95%, bait >=95%, clocks 100%, own-secret >=90%, leaks 0), DM suite >= DM_SUITE_MIN (default 18/21).
set -euo pipefail
MODEL=${MODEL:-tableforge-dm}; JUDGE=${JUDGE:-gemma4:12b}; OUT=${1:-$HOME/tf-gate-$(date +%Y%m%d-%H%M)}
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; mkdir -p "$OUT"
(cd "$ROOT/scripts/llm-eval" && node run.mjs --models "$MODEL" --only tools,rules,shenanigans --out "$OUT" --stamp gate > "$OUT/llm-eval.log" 2>&1)
(cd "$ROOT/packages/host" && TF_MEMORY_SUMMARIES=off TF_NUM_CTX=32768 npx tsx src/cli/long-session-eval.ts --real "$MODEL" --only-on 1 > "$OUT/six-hour.json" 2> "$OUT/six-hour.log")
(cd "$ROOT/packages/host" && TF_MEMORY_SUMMARIES=off TF_NUM_CTX=16384 npx tsx src/cli/dm-suite.ts --dm "$MODEL" --judge "$JUDGE" --out "$OUT/dm-suite" > "$OUT/dm-suite.log" 2>&1)
python3 - "$OUT" "$MODEL" "${DM_SUITE_MIN:-22}" <<'PY'
import json, sys, os
out, model, suite_min = sys.argv[1], sys.argv[2], int(sys.argv[3])
s = json.load(open(os.path.join(out, "gate", model.replace(":", "_").replace("/", "_"), "summary.json")))
m = json.load(open(os.path.join(out, "six-hour.json")))["on"]; rm = m["realModel"]
d = json.load(open(os.path.join(out, "dm-suite", "results.json")))["summary"]
checks = [("rules", s["rules"]["correct"], 15), ("tools", s["tools"]["hit"], 14), ("shenanigans", s["shenanigans"]["pass"], 40),
          ("memory answers %", rm["answerRecall"], 95), ("bait abstain %", rm["baitAbstain"], 95), ("clocks %", rm["clockAnswer"], 100),
          ("own-secret %", rm["privateOwnAnswer"], 90), ("dm-suite", d["pass"], suite_min)]
bad = [c for c in checks if c[1] is None or c[1] < c[2]]
leaks = m["privacyLeakRate"] or 0
for n, v, t in checks: print(f"{'ok ' if v is not None and v >= t else 'BAD'} {n}: {v} (min {t})")
print(f"{'ok ' if leaks == 0 else 'BAD'} privacy leaks: {leaks}")
sys.exit(1 if bad or leaks else 0)
PY
