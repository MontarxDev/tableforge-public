# Tableforge

**A local, offline-first AI Dungeon Master and tabletop app for D&D 5e, built for Linux.**

For a solo player or a group around one table. One person hosts on their own computer. A local language model plays the Dungeon Master and narrates, while a rules engine owns the numbers: dice, hit points, initiative and inventory. Everyone else joins from a phone or a browser. Nothing has to leave your machine.

![The DM view: battle map, combat tracker, dice and the table log](docs/img/dm-table-screen.png)

*Built with Grok: the portraits, monster art and scene backdrops are generated with Grok Imagine, and the project is developed with help from Grok-powered coding agents.*

## What it does

**The AI Dungeon Master**
- A local LLM (through [Ollama](https://ollama.com)) narrates scenes and plays NPCs. It calls tools for rules, spells and monsters instead of guessing, and cites the SRD sections it used ([docs/rules-srd.md](docs/rules-srd.md)).
- The engine, not the model, decides every number the rules define: attack rolls, saves, damage, conditions, rests, XP and inventory.
- Long-session memory with a canon ledger, so NPCs, rewards and secrets stay consistent across sessions ([docs/long-session-memory.md](docs/long-session-memory.md)).
- Players can try any action. A "referee" turns it into a ruling card that the server enforces ([docs/freeform-actions.md](docs/freeform-actions.md)).
- A DM Companion mode lets a human DM run the game while Tableforge listens locally and whispers rules reminders ([docs/dm-companion.md](docs/dm-companion.md)).

**At the table**
- Battle maps on a 5-ft grid with portrait tokens and HP rings, fog of war and line of sight, SRD area templates, a ruler, AI-generated encounter maps and a DM map editor ([docs/battle-maps.md](docs/battle-maps.md)).
- Server-authoritative 3D dice that show on the table screen and the roller's phone ([docs/dice-3d.md](docs/dice-3d.md)).
- Classic initiative turns, or simultaneous planning combat ([docs/simultaneous-combat.md](docs/simultaneous-combat.md)).
- Phone character sheets, spellbook, inventory, coin purse, shops and loot, level-up and milestone or XP advancement, with character import and export and printable sheet and recap PDFs.
- Handouts, a journal and an illustrated "Previously on..." recap for every session.
- A local media library for pictures, music, and other files. Drop them on the table or pick a folder; they stay on the host machine. The DM can set portraits, scene art, handouts, and mood music; a player can upload a portrait for their own character.
- Voices and sound: a different voice per NPC, scene ambience and music, and push-to-talk speech-to-text ([docs/voice-and-audio.md](docs/voice-and-audio.md)).
- What players must not see (DM secrets, hidden foes) is filtered on the host, not just hidden in the UI ([docs/privacy.md](docs/privacy.md)).

**Getting people to the table**
- Join over your LAN with a QR code or an invite link, or turn on "Play from anywhere" for a Cloudflare tunnel with HTTPS ([docs/remote-play.md](docs/remote-play.md)).
- Phones can install Tableforge as a web app ([docs/mobile-app.md](docs/mobile-app.md)) or as an Android APK ([docs/android-install.md](docs/android-install.md)).
- A guided first session, "The Lantern at Mossford", runs without an LLM ([docs/tutorial.md](docs/tutorial.md)), and three original starter adventures are included ([docs/adventures.md](docs/adventures.md)).

**Rules and house rules.** Each campaign is locked to one ruleset when you create it: the 2014 rules (SRD 5.1) or the 2024 rules (SRD 5.2.1). Optional tactical-style house rules (shared turns, height bonuses, surfaces and more) are off unless the DM turns them on; with them off the engine follows the rules as written.

<p align="center"><img src="docs/img/phone-player.png" alt="A player's phone at the table" width="280"></p>

## Tech stack

- **Language:** TypeScript in a pnpm monorepo.
- **`packages/shared`:** the rules engine and shared types.
- **`packages/host`:** the server (Hono, SQLite via better-sqlite3 and Drizzle, LanceDB for rules and memory search, Zod).
- **`packages/client`:** the web UI (React, Vite, three.js and cannon-es for the dice).
- **`packages/mobile`:** the Android wrapper (Capacitor).
- **Local AI:** Ollama for the DM and embeddings, Piper for voices, Whisper for speech-to-text.
- **Optional cloud:** Grok Imagine for art generation and xAI voices, only if you paste in your own key.
- **Packaging:** an AppImage and Linux launcher scripts under `packaging/` ([docs/appimage.md](docs/appimage.md)).

## Try it

On Linux, build the AppImage with `pnpm appimage` (see below), or run from source with Node 22, pnpm 9, and [Ollama](https://ollama.com).

## Build and run

You need Linux, Node 22 (Node 24 and newer break `better-sqlite3@11`), pnpm 9 and [Ollama](https://ollama.com) running at `http://127.0.0.1:11434` with the DM model (`gemma4:12b`, or the fine-tuned `tableforge-dm` if you have it).

```bash
pnpm install
./scripts/dev.sh        # or: pnpm dev
```

- Host API: `http://127.0.0.1:8787`
- Web client (Vite, proxies `/api`): `http://127.0.0.1:5173`

```bash
pnpm test               # shared, client and host test suites
pnpm build              # type-check and build every package
pnpm appimage           # build the Linux AppImage
```

Text play is stubbed in the tests, so they don't need Ollama. For a long-running install see [docs/omarchy-runbook.md](docs/omarchy-runbook.md) and [docs/appimage.md](docs/appimage.md).

## Licenses and credits

- **Rules content:** this product includes material from the System Reference Document 5.1 and the System Reference Document 5.2.1 by Wizards of the Coast LLC, licensed under [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode). No Player's Handbook, Dungeon Master's Guide or Monster Manual text beyond the SRDs is included. Exact attribution statements are in [docs/LICENSES.md](docs/LICENSES.md) and in each catalog's `ATTRIBUTION.md`.
- **Other game systems:** early catalog stubs for Cairn, Cepheus, Fate Core and Forged in the Dark live under `data/catalogs/`. Each one carries its own `ATTRIBUTION.md` and license.
- **Art:** generated with Grok Imagine, plus game-icons.net icons (CC BY 3.0). See [docs/ART_CREDITS.md](docs/ART_CREDITS.md).
- **Audio:** CC0 and project-original only. See [docs/AUDIO_CREDITS.md](docs/AUDIO_CREDITS.md) and [ASSETS-LICENSES.md](ASSETS-LICENSES.md).
- **Project code:** no open-source license has been chosen yet, so all rights are reserved for now.
- Tableforge is not affiliated with or endorsed by Wizards of the Coast.

## Status

Tableforge is under active development by one developer and runs day to day on Linux. Most of the features above work today.
