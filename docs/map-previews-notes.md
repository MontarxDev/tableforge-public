# Map previews (tactical-RPG-style aim, movement and turn resources)

Commits: 968804a (shared aim helpers + tests), 2027a07 (host aim/confirm, Dash, aim broadcast, area spell resolution),
56c81ff (client AimLayer overlay, action dock, TV aim mirror, token AC), b557dc9 (range framing, turn banner, confirm test, shots).

## What players see
- **Spells and attacks**: pick a spell/weapon in the action dock (phone, iPad/desktop DM). Area spells draw their SRD template
  (sphere/cube/cone/line/cylinder) with the hit squares; the aim point is clamped to the spell's range (range ring drawn).
  Weapons show normal/long range rings (long = Disadvantage) or melee reach; out-of-reach targets are flagged red.
  The chip shows `N creatures (allies!) · DEX save DC 15 · 80/150 ft` or `Target · 25 ft · attack roll`.
- **Movement**: Move highlights every reachable square (difficult terrain and walls cost-aware); Dash squares are gold.
  Dragging draws the path with its cost in feet and refuses paths over budget. Jump shows the SRD long-jump ring
  (STR score ft running, half standing) capped by movement left.
- **Turn resources**: dock shows movement left, Action, Bonus, Reaction pips, spell slots per level and AC; token card shows AC.
- **Other screens**: TV and DM views mirror live aims (recomputed on their own fog-filtered map, so no hidden-token leaks).

## Engine still adjudicates
Aim is preview-only. `POST /campaigns/:id/combat/aim/confirm` re-validates range/turn/resources on the server, rolls attacks
vs AC and saves, applies damage and spends slots/actions. Simultaneous combat (`mode: "plan"`) records the confirmed aim as the
intent and resolves at reveal; classic turns resolve immediately on the active turn only.

## Tests
`packages/shared/src/aim.test.ts`, `packages/host/tests/map-aim.test.ts` (range clamp, affected count, reachable cells, jump,
resources, confirm spends slot and rolls saves). Full suite at wrap-up: shared 352, host 362, client 59 — all green; tsc clean.

## Shots
`docs/shots/map-previews/01..12-*.png` (phone resource bar, fireball radius + clamp, cone, crossbow bands, dagger out of reach,
move reach, jump, TV mirror, DM desktop, iPad dock, after confirm).

## Known gaps
- Templates are grid approximations (center-of-square inclusion), not true geometry.
- Jump ring uses the SRD running long jump only after 10+ ft moved this turn (standing = half) — fixed at wrap-up.
- No opportunity-attack warning on paths yet.
