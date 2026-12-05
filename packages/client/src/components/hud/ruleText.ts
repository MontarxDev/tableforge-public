import type { RuleCheck, UndoPlan } from "@tableforge/shared";

/** One line for the Test run result: "Test run: 3 rules checked, 2 would fire, 1 needs a fix. The table was not changed." */
export function summarizeChecks(rules: RuleCheck[]): string {
  if (!rules.length) return "Test run: this map has no rules yet.";
  const fire = rules.filter((r) => r.thenFires || r.elseFires).length;
  const bad = rules.filter((r) => r.problems.length).length;
  return `Test run: ${rules.length} rule${rules.length === 1 ? "" : "s"} checked, ${fire} would fire${bad ? `, ${bad} need${bad === 1 ? "s" : ""} a look` : ""}. The table was not changed.`;
}

/** What an undo actually did, in plain words. */
export function undoNote(name: string, plan?: UndoPlan | null): string {
  if (!plan) return `Undid ${name}.`;
  return `Undid ${name}: ${plan.reverts.join(" · ")}.${plan.keeps.length ? ` Kept later changes: ${plan.keeps.join(", ")}.` : ""}`;
}
