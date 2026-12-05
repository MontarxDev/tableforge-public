import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import {
  adventureSecrets,
  attachAdventure,
  getAdventureState,
  adventureContextBlock,
  revealAdventureSecrets,
  scrubSecretLeaks,
} from "../src/services/adventures";

describe("adventure secret gating (Phase 1.3)", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("keeps full truth out of the prompt until revealed; scrub strips Cold Lady / candle priest", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token, {
      catalogId: "dnd.srd521.ccby.v1",
      adventureId: "candlethieves-of-brindle-ford",
    });
    let st = getAdventureState(t.db, campaign.id);
    if (!st) st = attachAdventure(t.db, campaign.id, "candlethieves-of-brindle-ford");
    const a = st.adventure;
    const secrets = adventureSecrets(a);
    expect(secrets.some((x) => x.id === "truth")).toBe(true);
    expect(secrets.some((x) => x.needles.some((n) => /cold lady|candle priest/i.test(n)))).toBe(true);

    const block = adventureContextBlock(t.db, campaign.id);
    expect(block).toMatch(/LOCKED/);
    expect(block).toMatch(/adventure_reveal/);
    expect(block).not.toMatch(/The truth \(DM only/);
    expect(block).not.toMatch(/twisted by long vigil/);

    const leak = "The goblins fled from the Cold Lady, and the candle priest knows the truth.";
    const scrubbed = scrubSecretLeaks(leak, a, []);
    expect(scrubbed.toLowerCase()).not.toMatch(/cold lady/);
    expect(scrubbed.toLowerCase()).not.toMatch(/candle priest/);

    // Public names are not spoilers: the scrub must never eat Marta's offer (B11 "hazy reward").
    const offer = "Marta Hobb offers 25 gp to bring Old Wendel home. Reeve Dunstan Coll scowls.";
    expect(scrubSecretLeaks(offer, a, [])).toBe(offer);
    for (const s of secrets) for (const n of s.needles) expect(/marta|wendel|dunstan/i.test(n), n).toBe(false);

    const { newly } = revealAdventureSecrets(t.db, campaign.id, ["truth"]);
    expect(newly).toContain("truth");
    const unlocked = adventureContextBlock(t.db, campaign.id);
    expect(unlocked).toMatch(/REVEALED/);
    expect(unlocked).toMatch(/twisted by long vigil|Sister Ilsabet|reliquary/i);
  });
});
