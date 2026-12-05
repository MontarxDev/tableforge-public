# Tableforge — MVP Roadmap (Draft)

**Date:** 2026-10-05 · **Status:** Draft v0. Written before the sibling notes (UX, Local AI, DM Craft, Rules) came in. Anything marked **[A#]** is an assumption listed in §9. Revise once those notes land.
**Target hardware:** Omarchy Linux (Arch-based, Hyprland), RTX 5070 Ti with 12 GB VRAM **[A1]**, about 30 GB system RAM.

---

## 1. One-liner + north star

**One-liner:** Tableforge is a tabletop RPG game master that runs entirely on your own Linux machine. It tells the story, the rules engine keeps the game honest, and nothing leaves your computer.

**North star:** A player sits down alone, with no prep, and within 10 minutes is in a session they would *choose to continue*. The fiction responds to their choices, and the numbers (HP, dice, spell slots) are never wrong.

> Design principle that drives every scope cut below: **the LLM narrates, the engine adjudicates.** The model never owns game state. HP, initiative, inventory, conditions, and dice live in deterministic code. The model reads that state and proposes actions through tool calls. This one decision is our answer to the classic failure modes: forgetting HP, fudging rolls, ignoring the player's choices.

---

## 2. First-play promise (Session 1)

"Feels like a real game" means these moments all happen in a first ~60–90 minute session, with no setup beyond picking a pregenerated character:

1. **Cold open with stakes in under 2 minutes.** The AI DM frames a concrete scene (where you are, what's wrong, what you can see) and ends with "What do you do?" There is no lore dump.
2. **The world says "yes, and…" or "no, but…" to something unexpected.** The player tries an off-script action (bribes the guard, climbs the chandelier). The DM gives it a real consequence and does not railroad back.
3. **A visible, fair dice moment.** The DM calls for a check and states the DC or stakes before the roll. The player sees the d20 and modifiers on screen, and the result lands in the fiction. Success and failure both move the story.
4. **One real combat that is tactically legible.** Initiative order is shown. HP for the PC and enemies is tracked by the engine. Attacks, damage, and one condition (e.g., prone or poisoned) all resolve correctly by the rules. There are no grid maps, and positioning is narrated ("theater of the mind").
5. **An NPC who remembers you.** An NPC from the first scene reacts later to what the player said or did to them, with the right name, attitude, and details.
6. **A secret that pays off.** The adventure has at least one hidden fact (a traitor, a trap, a hidden door). It gets revealed because of player action, and the DM doesn't leak it early.
7. **The character sheet is alive.** HP drops, a spell slot gets spent, loot goes into the inventory, and the sheet updates live without the player doing bookkeeping.
8. **A real ending, plus save and resume.** The one-shot reaches a climax and a resolution (win, lose, or a costly win). Mid-session, the player can quit, relaunch, and pick up exactly where they left off, with a "Previously…" recap.

If any of 3, 4, 7 or 8 is broken, the MVP isn't shippable, however good the prose is. Players forgive weak prose sooner than wrong numbers.

---

## 3. Recommended phasing

### Phase 0: Spike / "Can the model DM?" (about 2–3 weeks) **[A2]**

**Goal:** Kill or confirm the riskiest assumption: a local model that fits in 12 GB VRAM can run a coherent, tool-calling, multi-turn session at playable speed when an authored adventure and a rules engine back it.

**In scope**
- A CLI or bare TUI harness. There is no real UI yet.
- Local inference behind a thin adapter (Ollama first for speed of iteration, with llama.cpp server as the fallback/target) **[A3]**.
- Shortlist and benchmark 3–4 instruct models in the roughly 8–14B range at Q4–Q5 quantization (candidates for Local AI to confirm: Qwen3 8B/14B, Gemma 3 12B, Mistral Nemo 12B or a successor) **[A4]**.
- A minimal rules engine: d20 checks, attack roll and damage, HP, initiative, 2–3 conditions. Use SRD 5.1 content only (see §5).
- A tool-call schema v0: `roll_check`, `attack`, `apply_damage`, `start_combat`, `next_turn`, `end_combat`, `reveal_secret`, `update_npc_memory`, `add_item`.
- One tiny authored scenario (3 scenes, 1 combat, 1 secret, 2 NPCs).
- A scripted eval set: about 20 canned player-turn transcripts that test agency, rules-call correctness, secret-keeping, and state consistency.

**Out of scope:** GUI, theming, persistence beyond a JSON dump, embeddings/RAG, STT/TTS, multiplayer, character creation.

**Exit criteria (all must pass)**
- At least one model runs the scenario end to end in at least 4 of 5 runs without a human correcting the game state.
- Tool-call validity is at least 95% across the eval set: parseable JSON, a valid tool, valid args. Invalid calls get retried or repaired automatically.
- **Zero** state drift. HP, inventory, and initiative in narration always match the engine. This is enforced by construction: narration reads from engine state that is injected every turn.
- Latency on the target box: time-to-first-token ≤ 2 s and a full ~150-word narration turn in ≤ 10 s (p50) **[A5]**.
- A written go/no-go decision, including which model is the default and which is the fallback.

**If Phase 0 fails:** pivot the MVP to human-DM co-pilot mode (§4, Alt A). That mode is far less sensitive to model quality.

---

### Phase 1: MVP, "The Solo One-Shot" (about 6–10 weeks after Phase 0) **[A2]**

**Goal:** Deliver the first-play promise (§2) to a single player on a single machine, fully offline.

**In scope**
- **Play mode:** solo player with an AI DM, running a **pre-authored one-shot** (see §4).
- **Content:** 1 polished one-shot adventure (aiming for about 60–90 min) built only from SRD 5.1 CC-BY-4.0 content plus our own original writing. Include 3–4 pregenerated characters (e.g., fighter, rogue, cleric, wizard) at level 2–3.
- **Desktop app** (single window, local web UI or native shell, to be decided by UX) **[A6]** with:
  - Chat/table view: the narration stream, player input, and inline dice results.
  - A live character sheet panel driven by the engine (HP, AC, abilities, skills, slots, inventory, conditions).
  - A dice roller. Engine rolls are shown with their modifiers. The player can choose to roll manually for their own checks.
  - A combat tracker: initiative order, current turn, HP bars, conditions. Text only, no map.
  - Save/load with auto-save every turn, plus a "Previously…" recap on resume.
  - **One** theme: fantasy. The theme system is built as tokens/CSS variables so more packs are cheap later, but only one ships.
  - Baseline accessibility: full keyboard play, scalable text, screen-reader-labelled controls, honoring reduced motion, colour-independent status indicators **[A7]**.
- **Rules engine v1 (SRD 5.1 subset):** ability checks, saves, advantage/disadvantage, attacks, damage types, resistances, the conditions used in the adventure, short rest, spell slots and the specific spells the pregens have, death saves.
- **DM orchestration:**
  - A scene graph from the authored adventure: scenes, exits, NPCs, secrets, clocks. The model improvises *within* scenes, and the engine tracks which scene is active.
  - A per-turn context assembler: system prompt, current scene card, engine state snapshot, NPC cards for present NPCs, the last N turns, and a rolling summary.
  - Structured NPC memory, stored as plain records (name, attitude, known facts, last interaction). Embeddings are *optional* in MVP. Start with deterministic retrieval by NPC/scene ID and add vector search only if evals show it's needed **[A8]**.
  - Secrets are stored engine-side and shown to the model only when the reveal conditions are met, or as "DM-only, do not reveal" with a leak check.
  - Guardrails against rambling (max narration length, must end on a prompt to the player) and against stealing agency (the model may not declare PC actions, thoughts, or dialogue). A lightweight post-check enforces both.
- **Offline-first:** no network calls at runtime. Models are downloaded once in an explicit first-run step.
- **Packaging for Omarchy/Arch:** an AUR package or AppImage, plus a documented manual install. NVIDIA/CUDA detection, with a clear error if the GPU is unavailable.

**Out of scope:** multiplayer, human-DM mode, character creation (pregens only), a campaign/multi-session arc, adventure authoring tools, maps/grids, voice, multiple themes, any non-5e system, cloud models, mobile.

**Exit / success criteria**
- **First-play promise:** in internal playtests (at least 5 people, at least 10 sessions), every §2 moment happens in at least 80% of sessions, scored with a checklist **[A9]**.
- **Correctness:** 0 known state-drift bugs at release. Engine rules unit tests pass on 100% of the mechanics the adventure uses.
- **Agency:** fewer than 1 "the DM acted for my character" incident per session on average, from the playtest log review.
- **Completion:** at least 70% of playtest sessions reach the ending without the player abandoning because of an app or model failure.
- **Continue intent:** most playtesters say yes to "Would you play another adventure?" This is a qualitative bar, not a target metric yet.
- **Performance:** meets the §6 guarantees on the target hardware.
- **Install:** a fresh Omarchy install goes from zero to playing in ≤ 20 minutes, excluding model download time.

---

### Phase 2: v1, "Campaign & Co-pilot" (rough sizing after MVP learnings)

**Goal:** Turn a one-shot toy into something you return to weekly, and open the second play mode.

**In scope (candidates, to be ranked after MVP playtests)**
- **Multi-session campaigns:** a session journal, embedding-based campaign memory (vector store of events, NPCs, locations), long-term summaries, and a "Previously…" recap per session.
- **Character creation** from SRD 5.1 (or 5.2) options, plus levelling up within the SRD's bounds.
- **Human-DM co-pilot mode:** a DM-facing panel with an NPC voice generator, scene framing suggestions, rules lookup (from SRD text we're licensed to ship), encounter balancing, and secret/clue tracking. The human stays in charge.
- **Light local multiplayer at the table:** one host machine and players joining from phones or laptops over the LAN in a browser to see their own sheet and roll their own dice. Includes simple player login per sheet. No internet sync.
- **Adventure format v1:** a documented, human-editable scene-graph format (YAML/Markdown) so users and we can write more one-shots, plus 2–3 additional shipped adventures.
- **Second and third theme packs** (space, cosmic horror). These are cosmetic only and run on the same 5e engine.
- **Optional voice:** local STT (e.g., whisper.cpp) for player input and local TTS (e.g., Piper) for narration, both off by default and VRAM/CPU-budgeted **[A10]**.

**Out of scope:** a second rules system (only behind the plugin interface spike, see §5), maps/grids, internet multiplayer, a marketplace, cloud.

**Exit criteria (draft)**
- A 3-session campaign with the same character is playable, and the DM correctly recalls at least 90% of the facts in a scripted recall eval drawn from earlier sessions.
- A human DM runs a real table session with co-pilot mode and reports it saved prep time or effort (qualitative).
- 4 devices at one table stay in sync on sheets and dice with no manual refresh.
- Voice, if shipped, doesn't push narration latency past the §6 guarantees with voice off.

---

### Phase 3: Later (ordered by expected value, not committed)

1. **Second rules system** via a system plugin. Leading candidates are an ORC- or CC-licensed system that is fundamentally different from 5e (to prove the abstraction), not 3.5e first. See §5.
2. **Theater-of-the-mind zones**, i.e. simple abstract range bands or zones, before any grid map.
3. **Grid/VTT maps**, only if users ask for them repeatedly.
4. **Adventure authoring tools** and community content import.
5. **Internet multiplayer**, peer-to-peer or self-hosted relay. Still no SaaS dependency.
6. **Optional bring-your-own cloud/API endpoint** for users with weak hardware. This stays strictly opt-in and is never the primary path.
7. **Content sharing or a marketplace.** This last item depends on the licensing model settling down.

---

## 4. MVP slice recommendation

**Pick: solo player with an AI DM, running a pre-authored SRD-5e one-shot with pregenerated characters.**

Why:
- **It's the only mode where "local AI DM" is the product.** Co-pilot mode is useful, but it's a tool. Solo AI DM is the magic moment the name promises, and it's demoable in minutes.
- **One user, one machine, one GPU.** No networking, no auth, no sync, no contention between the narration model and three players. Each of those is a product-sized problem on its own.
- **An authored adventure tames a small local model.** A scene graph with defined NPCs, secrets, and an ending makes up for what 8–14B models do poorly (long-range plotting, pacing, keeping secrets). The model improvises inside scenes instead of inventing a world from nothing.
- **Pregens remove the slowest part of session 1.** Character creation is 20–40 minutes of menus before any fun happens.
- **It's easy to measure.** Every §2 moment can be checked from a single session log.

**Alternatives considered**
- **Alt A: Human-DM co-pilot.** This is the lowest-risk option, because a human catches model errors and the model's output is suggestions rather than authority. It's not first because it needs a full table to test, it doesn't deliver the "AI DM" promise, and its value depends on deep rules/lookup content and DM-side UX. It's the **fallback MVP if Phase 0 fails**, and a v1 feature regardless.
- **Alt B: Multiplayer AI-DM at a shared table.** This is the long-term dream. It's not first because it multiplies everything: turn arbitration across players, spotlight balance, multi-device sync, login, and a longer context with more speakers on the same 12 GB budget. We'd ship a bad version of three hard problems instead of a good version of one.

---

## 5. System strategy

**MVP system: D&D 5e via the System Reference Document 5.1, used under CC-BY-4.0.**
- SRD 5.1 has been available under CC-BY-4.0 since January 2023, and SRD 5.2 (aligned with the 2024 core rules) has also been released under CC-BY-4.0 **[A11: Rules to confirm exact versions and attribution text]**.
- **The default is SRD 5.1** because it matches the most widely played rules baseline and the most community knowledge. The model's training data also likely skews toward it **[A12]**. SRD 5.2 is a candidate for v1. The two are **separate systems in the data model, never mixed**.
- Ship the required CC-BY attribution in-app and in the docs. Don't use non-SRD product identity, trademarks in the product name or marketing beyond what the licence and nominative use allow, or any verbatim non-SRD rulebook text.

**Edition isolation, built in from day one (cheap now, expensive later):**
- **`system_id` on everything.** Every rule, spell, monster, item, condition, character, and adventure carries a `system_id` (e.g., `srd-5.1`). The engine refuses to load content whose `system_id` doesn't match.
- **The rules engine sits behind an interface** (`resolve_check`, `resolve_attack`, `apply_condition`, `rest`, `character_schema`…). The 5e implementation is one module. Only one module exists in MVP, but the boundary is real.
- **The tool-call schema is system-scoped.** The model sees only the tools and the rules glossary for the active system. That is the main defence against the model's training data leaking in other editions ("3e leaks into 5e"). We back it with an eval that probes for off-edition rules (e.g., 3.5e attacks of opportunity or 5-foot steps, THAC0, non-SRD spells), which should be rejected or reframed.
- **Rules text is always quoted or paraphrased from our licensed content store**, never from model memory. When the model needs a rule, it calls `lookup_rule`, which returns SRD text.
- **No plugin SDK, marketplace, or generalised "universal RPG schema" in MVP (YAGNI).** We only commit to the boundary and the IDs. The second system, in Phase 3, is what designs the real abstraction. Pick that system to stress the interface (e.g., a non-d20 or narrative-first system under ORC or CC), not a near-clone of 5e.

**Theme packs are not systems.** "Space" and "cosmic horror" in v1 are cosmetic reskins of the 5e engine (UI, tone prompts, reflavoured names). Real sci-fi or horror *systems* are Phase 3 and go through the system interface.

---

## 6. Local AI constraints for MVP

**The product MUST guarantee (on the target box, default model, MVP adventure):**

| Area | Guarantee |
|---|---|
| Offline | 100% playable with networking disabled after first-run model download. No telemetry by default. |
| Primary path | Local inference only. No paid cloud API is required for any MVP feature. |
| VRAM | Default model + KV cache for the target context fits in ≤ 11 GB VRAM, leaving headroom for the compositor/desktop **[A1, A13]**. |
| RAM | Whole app (UI + engine + inference server, excluding GPU-offloaded weights) ≤ 8 GB system RAM. |
| Latency | Time-to-first-token ≤ 2 s p50 / ≤ 4 s p95. Narration is streamed. Full turn ≤ 10 s p50 / ≤ 20 s p95. Engine-only actions (dice, sheet updates) ≤ 100 ms **[A5]**. |
| Context | Works with an effective context of 8–16K tokens. The context assembler must never depend on longer context **[A14]**. |
| State integrity | Game state is owned by the engine and persisted after every turn. A model crash, OOM, or bad output **never** corrupts state. Worst case is a retried or regenerated narration. |
| Tool use | Invalid or malformed tool calls are caught, repaired, or retried (max 2) automatically. After that the turn falls back to a safe "the DM pauses…" with a manual retry. |
| Startup | Warm start (model cached) to playable ≤ 30 s. |

**The product MAY soft-fail on (acceptable in MVP, with honest UX):**
- **Prose quality and variety.** Narration may be repetitive or generic sometimes. That's acceptable if mechanics and agency hold.
- **Occasional regenerations.** The player can hit "re-narrate" when a turn misses. Rolls and state don't change on regenerate.
- **Long-range recall beyond the one-shot.** MVP doesn't promise memory across adventures.
- **Cold start.** First load or model swap can take 1–2 minutes, with a progress indicator.
- **Non-target hardware.** Smaller GPUs, AMD/Intel GPUs, and CPU-only machines may work with a smaller model and reduced quality. They aren't release-blocking. Show a clear capability check on first run.
- **Rare off-edition rules phrasing in narration.** Acceptable if the engine still resolves the mechanics correctly, and the leak gets logged for evals.

**Explicitly not running in MVP:** concurrent STT/TTS, a separate embeddings model resident in VRAM (if embeddings are used, run a small one on the CPU) **[A8]**, image generation.

---

## 7. Explicit defer list

| Deferred | Why not now |
|---|---|
| Grid / VTT battle maps | Huge UX and rules surface, and theater-of-the-mind is enough for the first-play promise. |
| Full multiplayer sync (LAN or internet) | Turn arbitration and sync are a separate product. Solo comes first. LAN-lite is in v1. |
| Human-DM co-pilot mode | Different user and different UX. It's the v1 second mode, or the fallback if Phase 0 fails. |
| Character creation and levelling | Pregens get players into fiction in minutes. It's a big rules surface. |
| Multi-session campaigns + vector memory | A one-shot proves the loop first. Embeddings add complexity before we know retrieval is the bottleneck. |
| Voice (STT/TTS) | Competes for VRAM and latency, and it's not needed for the core loop. Optional in v1. |
| Multiple theme packs | One polished theme beats three thin ones. The token system keeps later packs cheap. |
| Every other edition and system (3.5e, PF, SRD 5.2, sci-fi systems) | Edition isolation is designed in, but each system is a full engine and content project. |
| Adventure authoring tools / editor | We hand-author MVP content. A documented format comes in v1, an editor later. |
| Marketplace / content sharing | Licensing, moderation, and payments work with no MVP value. |
| Cloud models / accounts / sync | Contradicts offline-first. Bring-your-own endpoint might come much later, opt-in only. |
| Mobile / tablet native apps | Browser-on-LAN in v1 covers multi-device at the table. |
| AI image generation (portraits, scenes) | Expensive in VRAM, a legal and taste minefield, and not needed for play. |
| Plugin SDK / generalised RPG schema | YAGNI. The second real system will design it. MVP only commits to `system_id` and the engine interface. |
| Windows / macOS packaging | The target user is on Omarchy. Linux and NVIDIA first. |

---

## 8. Open questions for sibling research

**Rules**
- [Rules] Confirm SRD 5.1 vs 5.2 for MVP. What exact CC-BY-4.0 attribution text and placement are required? What are the trademark limits on describing compatibility (e.g., "compatible with fifth edition")?
- [Rules] Which SRD monsters, spells, and conditions does a 60–90 min one-shot at level 2–3 actually need? This is the minimum engine surface.
- [Rules] Shortlist ORC- or CC-licensed systems for the Phase 3 second system that best stress the engine interface.
- [Rules] How do we test for edition leakage? Propose a probe set of common off-edition rules.

**DM Craft**
- [DM Craft] What scene-card format (goal, obstacles, NPCs, secrets, exits, clock) best keeps a small model on pacing without railroading?
- [DM Craft] What rules should govern when the AI calls for a roll vs simply says yes? We need a concrete adjudication policy we can encode.
- [DM Craft] Spotlight and pacing heuristics for a solo player: how long per scene, and when to cut to the next scene?
- [DM Craft] Taxonomy of failure modes (rambling, stealing agency, secret leaks, forgetting state, tone drift), with detection heuristics for each.
- [DM Craft] Is the "Previously…" recap, plus ending on "What do you do?", enough structure, or do we need explicit session beats?

**Local AI**
- [Local AI] Which 8–14B models, at which quantizations, give the best tool-call reliability and narration on a 12 GB card in Oct 2026? Report measured tokens/s and VRAM at 8K and 16K context.
- [Local AI] Ollama vs llama.cpp server vs another runtime: structured output / grammar-constrained JSON support, KV-cache reuse, and startup time on Arch with NVIDIA drivers.
- [Local AI] Single-model (narration and tools in one) vs a two-pass setup (a small planner/tool model plus a narration model). Does two-pass fit in VRAM and the latency budget?
- [Local AI] Is a CPU-resident small embedding model good enough for v1 campaign memory? Which one?
- [Local AI] Confirm the GPU's actual VRAM (see A1) and what Hyprland/desktop usage costs in VRAM.

**UX**
- [UX] Desktop shell choice (Tauri / Electron / local web server and browser) given the v1 LAN multi-device goal.
- [UX] Chat-first layout vs sheet-first layout for solo play. How to show dice and engine rulings inline without clutter?
- [UX] Minimum accessibility bar for MVP, and how to test it.
- [UX] Visual treatment of "DM is thinking" and streaming, and of regenerate and undo.
- [UX] Theme token architecture that makes the space and cosmic-horror packs pure data.

---

## 9. Assumptions

- **A1:** The GPU has **12 GB VRAM** as stated by the user. Note that the desktop RTX 5070 Ti is commonly listed with 16 GB, while the *laptop* 5070 Ti has 12 GB. **To verify** with `nvidia-smi`. All VRAM budgets here assume 12 GB. If it's actually 16 GB, the budgets loosen, but the MVP scope shouldn't grow.
- **A2:** Timeline estimates assume roughly 1–2 builders. They're placeholders, not commitments.
- **A3:** Ollama and llama.cpp both run well on Omarchy/Arch with current NVIDIA drivers for Blackwell (RTX 50-series) GPUs. Not yet verified.
- **A4:** A model in the 8–14B range at Q4–Q5 can do reliable JSON tool calling plus acceptable RPG narration at this size. **This is the core product risk Phase 0 exists to test.** The model names are candidates, not choices.
- **A5:** The latency targets are product judgments about what feels playable for turn-based text play. They aren't derived from user research.
- **A6:** The UI is a single desktop window in MVP. The shell technology is for UX to decide.
- **A7:** The accessibility list is a baseline guess pending UX research.
- **A8:** Structured, ID-keyed NPC and scene memory is enough for a single one-shot, and vector embeddings aren't needed until multi-session campaigns.
- **A9:** Playtest numbers (≥5 people, ≥10 sessions, 80%/70% thresholds) are internal bars we chose. They aren't benchmarks from research.
- **A10:** whisper.cpp and Piper (or successors) remain the leading local STT/TTS options. To be confirmed by Local AI.
- **A11:** SRD 5.1 and SRD 5.2 are both available under CC-BY-4.0. Exact attribution requirements are to be confirmed by Rules.
- **A12:** Local models have more 5e (2014) knowledge than 2024-rules knowledge. This is unverified and only affects the default SRD choice.
- **A13:** The desktop and compositor use about 0.5–1 GB VRAM on Omarchy/Hyprland. Unmeasured.
- **A14:** An 8–16K context with a good context assembler is enough for a 60–90 min one-shot.
- **A15:** The primary MVP user is a single, tech-comfortable Linux user who already knows basic TTRPG concepts. A tutorial for TTRPG newcomers is not in the MVP.
- **A16:** No user research exists yet. Every claim about what players value here is product judgment, to be validated in Phase 1 playtests.
