# AGENTS.md

When a correction can be a type, test, or guard, do that instead of adding a line here.

## How to work
- Think first.
- Minimum code.
- Surgical changes.
- Define done, and stop when that is true.

## Hard rules
- 5e 2014 RAW is the default. tactical-RPG-style house rules stay off unless that campaign turned them on. The engine owns HP, dice, initiative, and inventory; the model only narrates.
- Original icons only. Never ship, embed, or trace third-party game art (`study-refs/` and copies). Do not replace the Attack, Dash, Shove, or Help icons unless the owner asks.
- High contrast and large type, readable for older eyes.
- Never read the user's xAI/Grok keys (`TF_LLM_API_KEY`, `DREAMCATCHER_GROK_API_KEY`, `XAI_API_KEY`, `TF_XAI_API_KEY`). Local and offline only.
- Omarchy: ports 8787 and 5173 belong to the long-running instance. Start and stop test instances by exact PID. Do not `pkill` / `killall`, and do not stop `tf-train*` units.
- Never delete user data (campaigns, characters, chat, uploads). Prefer soft delete or undo.

## Judgment
- Every bug fix ships with a regression test.
- Linux only (Omarchy/Arch and other Linux machines). No macOS or Windows packaging.
- Free tools only. No freemium or trial services.
- Tableforge and DreamCatcher stay separate: no shared code, context, keys, or notes.
- The GPU DM gate (`scripts/dm-gate.sh`) is manual. Run it on Omarchy when DM behaviour changes.
