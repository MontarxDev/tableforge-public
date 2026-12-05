# Tableforge MVP Roadmap: Summary (draft, 2026-10-05)

**What it is:** a local, offline AI game master for Linux. **The LLM narrates and the rules engine adjudicates**: HP, dice, initiative and inventory live in deterministic code, never in the model's head.

**MVP play mode:** **one player with an AI DM, running a pre-authored SRD 5.1 (CC-BY-4.0) one-shot with pregenerated characters**, fully offline on a 12 GB GPU.

**First-play promise (session 1):** a cold open with stakes in under 2 minutes · the DM honours off-script choices · visible, fair dice with stated stakes · one legible combat where the engine tracks HP and initiative · an NPC who remembers you · a secret that pays off · a live character sheet · a real ending, plus save and resume with a "Previously…" recap.

**Phases**
- **Phase 0 (spike):** Can an 8–14B local model DM through tool calls? Gate: ≥95% valid tool calls, zero state drift, ≤10 s per turn at p50, a 3-scene scenario completed in at least 4 of 5 runs. If it fails, pivot to human-DM co-pilot.
- **Phase 1 (MVP):** the solo one-shot app, with chat/table view, live sheet, dice, a text combat tracker, auto-save, one fantasy theme, and baseline accessibility. Gate: the §2 moments happen in ≥80% of playtest sessions and ≥70% of sessions are completed.
- **Phase 2 (v1):** multi-session campaigns and vector memory, character creation, human-DM co-pilot mode, LAN multi-device sheets and dice, more adventures, the space and horror *themes*, optional local voice.
- **Phase 3 (later):** a second rules system through the system interface, zones then maps, authoring tools, internet multiplayer, an opt-in BYO cloud endpoint, sharing.

**Multi-system without painting into a corner:** a `system_id` on every piece of content, a rules engine behind an interface, system-scoped tools and rules lookup (rules come from licensed text, never model memory), and an edition-leak eval. No plugin SDK yet: the second real system designs it.

**Hardware guarantees:** 100% offline after model download · ≤11 GB VRAM · TTFT ≤2 s at p50 · engine actions ≤100 ms · a model failure never corrupts state. **Can soft-fail on:** prose variety, occasional re-narration, cold start, non-target hardware.

**Top deferrals:** (1) multiplayer sync, (2) grid/VTT maps, (3) multi-session campaign memory and character creation. Also deferred: voice, extra editions, marketplace, cloud.

**Flagged assumption:** the desktop RTX 5070 Ti usually has 16 GB. 12 GB suggests the laptop part. Verify with `nvidia-smi`. Budgets assume 12 GB.
