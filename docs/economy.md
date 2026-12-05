# Coins, shops and treasure

## Coin purse
Each sheet has `coins: { cp, sp, ep, gp, pp }` (`packages/shared/src/coins.ts`). The legacy `gold` field mirrors the purse's total value in gp, so older code keeps working. When an old sheet is first loaded, its `gold` becomes coins (gp/sp/cp). A legacy writer that changes `gold` has the difference applied to the purse (`normalizeSheet` → `reconcilePurse`). New code changes coins with `withPurse`, `adjustCoins`, `spendCp` and `receiveCp`.

- **Paying** (`payFromPurse`): small coins are used first. If exact coins don't cover it, one larger coin is broken and the change comes back in gp/sp/cp (electrum is never given as change).
- **Tidy coins** (Bag): trades small coins up into larger ones without losing value.
- `POST /api/characters/:id/gold` accepts `{ coins: { gp: 3, sp: -2 } }` or the legacy `{ delta }` in gp. The DM version can be secret, as before.

## Shops
`services/shops.ts`, routes in `routes/economy.ts` (`/api/campaigns/:id/shops…`, member-guarded; writes are DM-only).

| Type | Stock (SRD catalog of the campaign's edition) |
|---|---|
| general | adventuring gear, packs, tools, ammunition, simple weapons |
| blacksmith | weapons, armor, shields, ammunition, smith's tools |
| alchemist | potions, acid, alchemist's fire, antitoxin, herbalism/poisoner's kits, oils |
| magic | magic items up to the DM's rarity cap (default uncommon) |
| tavern | SRD Food, Drink & Lodging (5.2.1 p.101) as services |

- Mundane items use their SRD cost. Magic items use SRD *Magic Item Values by Rarity* (5.2.1 p.205: 100 / 400 / 4,000 / 40,000 / 200,000 gp); consumables cost half, except spell scrolls.
- **Selling** pays half price by default (the DM can set 25–100% per shop). Gems and art sell at full value. Only a magic shop buys magic items, and taverns buy nothing.
- **Haggling**: one Persuasion check per character per shop (DC 15, DM-adjustable). It rolls the 3D dice. Success gives 10% off purchases and 10% more on sales at that shop.
- The DM can change prices (`priceMod`), the buy-back rate and the haggle DC, edit stock, and open or close a shop.
- **AI DM**: `open_shop {type, name, keeper, rarity_max, price_mod}` opens a shop; `open_shop {close:true, name}` closes it.

## Treasure
The SRD (5.1 and 5.2.1) has **no treasure tables**. Tableforge ships its own tables (`packages/shared/src/loot.ts`, labelled "Tableforge …" on every loot card):

- **Individual** treasure by CR band (0–4, 5–10, 11–16, 17+): coins only.
- **Hoard** by CR band: coins, gems (10–5,000 gp), art objects (25–7,500 gp) and magic items. Rarity weights scale with the band and never exceed the band's cap or the DM's `maxRarity`. Items come from the campaign's SRD catalog.

Flow: the DM rolls a preview (`POST /loot/generate`), edits it (removes or adds items, changes coins), then awards it (`POST /loot`). The AI DM uses `award_loot {kind, cr, source, items?, gp?, max_rarity?}`.

Players see a **Loot card** on their phones, both as a banner on every tab and in the Bag:
- Claim the items you want.
- **Divide the spoils**: coins split evenly (`splitCoins`, with remainders broken down into smaller coins). Each claimed item goes to its claimant, and a d20 roll-off settles ties. Unclaimed items stay in the pile.
- The DM can hand any item straight to a character, or clear the pile.

Rare or better items trigger the rare-loot cinematic, with the item art as the inset.

## Item art
See docs/art-pipeline.md → *Item art* and docs/ART_CREDITS.md. Every inventory, shop and loot row shows an illustration, falling back to a category picture.
