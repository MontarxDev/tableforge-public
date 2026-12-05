# 3D dice

Physical 3D dice for every roll: the phone dice tray, sheet checks/saves/attacks, spell attack & damage rolls (spellbook), and DM/AI rolls. They show on the **table screen for everyone** and on the **roller's phone** (phones show only their own rolls).

## Server-authoritative

The host rolls; the client only animates. Each `roll` / `tool_result` event carries the dice breakdown. `diceForRoll()` (shared) turns it into a list of dice `{ sides, value, kept }`, covering advantage/disadvantage pairs and d100 as tens + units.

`packages/client/src/dice3d/engine.ts` (three.js + cannon-es, MIT, loaded as a lazy ~570 KB chunk only when the first roll arrives):

1. Throw the dice with a random impulse and **pre-simulate** the full physics run off-screen. This is deterministic and takes a few ms.
2. Read which face ended up on top for each die.
3. **Relabel** that die's face textures so the top face shows the server's value; the other faces are permuted consistently.
4. Play the recorded trajectory back at 60 fps.

The die therefore always lands on the real result, with real physics. After landing, a result card shows total, label and kept/discarded detail. A die discarded by advantage/disadvantage is dimmed.

## Dice tray

- Dice roll inside a **felt tray** in the lower middle of the screen. On the table screen it is 38–40% of the width and 42–86% of the height, clear of the initiative list, join card and party row. On phones and portrait screens it spans the width at 44–80% of the height.
- The physics walls are the tray's rectangle on the floor (computed by unprojecting the tray corners, inset by half a die), so dice can't roam over the UI. Throw speed scales down with tray size.
- The result card sits just above the tray.
- **About 2 s after the result shows**, the dice and tray fade out (CSS), then the scene is cleared. The card stays a little longer: 3.6 s on the TV, 3 s on phones.
- `trayFor(variant, w, h)` in `Dice3DLayer.tsx` defines the tray; `DICE_LINGER_MS` sets the delay.

## Look

- Geometry: d4, d6, d8, d10 (pentagonal trapezohedron), d12, d20. Numbers are rendered as canvas textures.
- d100 is a percentile pair. The tens die reads 00–90 and the units die reads **0–9** (a plain d10 reads 1–10). 00 + 0 = 100.
- Themed palettes follow the active table theme. **Parchment** = ivory body + bronze numerals. Other themes have their own palette (`PALETTES` in `engine.ts`).
- **Crit/fumble flourish**: a nat 20 gets a gold ring + emissive glow, a nat 1 a red one. The existing cinematic card and SFX are delayed until the dice land (`diceBus.afterLanding`), so the reveal happens in sync. The dice-roll sound plays immediately.

## Settings and accessibility

- **Quick roll** toggle (dice strip on the table, dice tray on phones). It skips the animation and shows the result card at once. Stored in `localStorage["tf.dice.quick"]`.
- `prefers-reduced-motion: reduce` also forces quick roll.
- Performance: physics is pre-computed once per throw (playback is only transform updates), the device pixel ratio is capped at 1.75, the three.js chunk loads only on the first roll, and the engine is disposed with the layer.

## Test hook

After landing, `document.documentElement.dataset.diceTop` holds the labels facing up (e.g. `"17,5"`), and `dataset.diceAt` holds each die's resting point in CSS px (`"x:y,…"`, used to check that dice stay in the tray). The Playwright verification (`maps.mjs`) compares these with the server result for d4/d6/d8/d10/d12/d20/d100. Headless Chrome needs `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`.

## Known gaps

- Verified only in SwiftShader WebGL (headless). Real phone GPUs should be faster.
