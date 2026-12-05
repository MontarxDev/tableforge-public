import type { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { buildLinkEntries, createLinker } from "@tableforge/shared";
import { RuleHelpProvider, RichText } from "../src/components/rules/RuleHelp";
import { SpellText } from "../src/components/spellbook/SpellText";

const linker = createLinker(
  buildLinkEntries({
    conditions: [{ slug: "prone", name: "Prone" }],
    spells: [{ slug: "fireball", name: "Fireball" }],
    items: [],
  }),
);

const wrap = (node: ReactNode) =>
  renderToStaticMarkup(
    <RuleHelpProvider catalogId="test" linker={linker}>
      {node}
    </RuleHelpProvider>,
  );

describe("keyword tooltips", () => {
  it("links rules, conditions, damage types and schools in text", () => {
    const html = wrap(<RichText text="You have Advantage if they are Prone. Cast Fireball: it deals 8d6 fire damage (Evocation)." maxPerKey={8} />);
    expect(html).toContain('data-term="Advantage"');
    expect(html).toContain('data-term="prone"');
    expect(html).toContain('data-term="fireball"');
    expect(html).toContain('data-term="Fire damage"');
    expect(html).toContain('data-term="Evocation"');
  });

  it("omits the term already being explained so a tooltip can nest others", () => {
    const html = wrap(<RichText text="Advantage and Disadvantage cancel." maxPerKey={8} omit={["Advantage"]} />);
    expect(html).not.toContain('data-term="Advantage"');
    expect(html).toContain('data-term="Disadvantage"');
  });

  it("links keywords inside spell text", () => {
    const html = wrap(
      <SpellText markdown={"A creature in the area makes a Dexterity saving throw. On a failed save it takes 8d6 fire damage."} renderPlain={(s) => <RichText text={s} maxPerKey={8} />} />,
    );
    expect(html).toContain('data-term="Fire damage"');
    expect(html).toContain('data-term="Saving Throw"');
  });
});
