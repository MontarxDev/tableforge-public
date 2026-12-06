# Tableforge Icon Set (permanent master)

This folder is the lasting copy of Tableforge's original hotbar icons. Do not delete it.
Approved style-lock icons that must never be remade unless the user asks:

- set/actions/attack.png
- set/actions/dash.png
- set/actions/shove.png
- set/actions/help.png

## Layout

- `STYLE.md` — locked style guide (color table, prompt template, inventory plan).
- `prompts.json` — exact GenerateImage prompt for every icon, plus ids and file paths.
- `set/manifest.json` — maps every action/feature/spell id or name to its icon file.
- `set/<category>/<slug>.png` — full-resolution 1024×1024 originals.
- `set/originals/` — extra copies of the 1024 masters (png and the source jpg).
- `set-small/64/` and `set-small/128/` — Lanczos downscales.
- `set/contact-stageN.png` — 48px review sheets (and `-zoom` nearest-neighbor enlargements).
- `tools/ingest.py` and `tools/prompts/` — ingest helper and per-icon prompt text files.

`study-refs/` is study-only third-party game art and must never ship in Tableforge or in the master zip.

The shareable archive is `/workspace/tf-icons/tableforge-icons-master.zip`.
