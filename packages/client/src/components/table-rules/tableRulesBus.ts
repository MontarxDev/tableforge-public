/** Pub/sub for session-zero, consequences and DM-override changes (realtime `safety` / `consequences` / `override`). */
export type RulesTopic = "safety" | "consequences" | "override";
type Fn = (topic: RulesTopic) => void;
const subs = new Set<Fn>();
export const tableRulesBus = {
  poke(topic: RulesTopic) {
    for (const f of subs) f(topic);
  },
  subscribe(f: Fn) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};
