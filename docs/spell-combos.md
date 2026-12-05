# Spell / effect combos

When two or more tagged effects **overlap in space** in the same resolve beat (or round), Tableforge derives a secondary effect from an extensible alchemy table grounded in SRD text.

## Built-in pairs

| Combo | Tags | Result |
|-------|------|--------|
| Steam cloud | water + fire | Heavily obscured steam; scalding note in confined spaces |
| Ignited grease | grease + fire | Grease catches fire |
| Shocked water | lightning + water | Shock hazard along water cells |
| Burning webs | web + fire | Web burns away (SRD Web is flammable) |
| Contested light | darkness + daylight | Contested / dispel where they overlap (SRD Daylight) |
| Flash freeze | cold + water | Ice / difficult terrain |
| Dissolved webs | acid + web | Web dissolved |
| Burning undergrowth | fire + plant | Plants ignite |

## Spatial rule (no bogus combos)

Sources must share at least one grid cell. A Fireball across the map **does not** interact with a Create Water puddle elsewhere.

## Integration

- Simultaneous resolve (`buildResolve`) detects combos among cast intents + existing map hazards.
- Freeform referee / `cast_spell` can pass the same `findCombos` helper.
- Rulings cite the combo’s `cite` string; the AI narrates `narrate`.

Data: `packages/shared/src/spell-combos.ts` (`SPELL_COMBOS`, `EFFECT_TAGS`). Extend by adding tags and rules.
