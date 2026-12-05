# r4c narration, judged blind (before opening blind-key.json)

Same rubric as `runs/final`. 8 samples per label (4 narration scenes plus the attack, tavern, quest and npc tool cases).

* **A: 4.0.** Vivid and sensory, stays in the world, follows the scene's continuity (Marta, Wendel, the mill),
  and closes on concrete choices. Two replies are long. The npc case invents a fresh name ("Elara Thorne"), so it
  didn't copy an example name. One beat (crit) ends without a question, but on a concrete hook.
* **B: 2.7.** Short and readable, but generic. "What do you do?" ends three replies. There are continuity slips:
  the barkeep is "a broad-shouldered man" who speaks as Marta, the npc case answers as Marta instead of the
  stranger, and Pell appears at the bar. In the social scene the dialogue sits outside the `<npc>` tags.

No meta or AI talk in either. Note: r4b's blind key was opened before judging, so r4b is not scored. Its samples
showed both models copying the few-shot example name "Sela Morn", which led to the r4c de-overfit change.
