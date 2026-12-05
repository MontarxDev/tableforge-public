/** Tiny pub/sub so table events (shop_*, loot_*, character updates) refresh every economy view. */
type Fn = () => void;
const subs = new Set<Fn>();
export const economyBus = {
  poke() {
    for (const f of subs) f();
  },
  subscribe(f: Fn) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};
