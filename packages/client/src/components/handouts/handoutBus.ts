type Fn = () => void;
const subs = new Set<Fn>();
/** Refreshes handout lists when a handout event arrives. */
export const handoutBus = {
  poke: () => subs.forEach((f) => f()),
  subscribe(f: Fn) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};
