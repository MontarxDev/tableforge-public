"""Near-duplicate removal for the SFT corpus: MinHash LSH over word 3-shingles of the non-system message text (the shared system prompt would make everything look alike) (datasketch, MIT)."""
from datasketch import MinHash, MinHashLSH

def _minhash(ex, num_perm):
    words = " ".join(str(m.get("content") or "") for m in ex["messages"] if m.get("role") != "system").lower().split()
    sh = {" ".join(words[i:i + 3]) for i in range(max(1, len(words) - 2))}
    h = MinHash(num_perm=num_perm)
    for s in sh:
        h.update(s.encode("utf8"))
    return h

def dedup(examples, threshold=0.85, num_perm=128):
    """Keep the first of each near-duplicate group (est. Jaccard >= threshold). Returns (kept, removed_count)."""
    lsh, kept = MinHashLSH(threshold=threshold, num_perm=num_perm), []
    for i, ex in enumerate(examples):
        h = _minhash(ex, num_perm)
        if lsh.query(h):
            continue
        lsh.insert(str(i), h)
        kept.append(ex)
    return kept, len(examples) - len(kept)
