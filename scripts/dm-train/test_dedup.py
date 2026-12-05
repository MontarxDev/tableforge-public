from dedup import dedup
base = "the goblin lunges from the shadows and swings a rusty blade at brann who raises his shield just in time to catch the blow"
ex = lambda t: {"messages": [{"role": "user", "content": "attack"}, {"role": "assistant", "content": t}]}
kept, n = dedup([ex(base), ex(base + " ."), ex(base.replace("goblin", "goblin")), ex("a completely different scene about a quiet tavern and a bard tuning her lute by the fire")])
assert n == 2 and len(kept) == 2, (n, len(kept))
print("dedup ok", n)
