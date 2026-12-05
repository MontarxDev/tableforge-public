# Rulebooks (your own D&D books)

Tableforge ships only the free SRD (2014 = SRD 5.1, 2024 = SRD 5.2.1). The Rulebooks page lets the
host add books they own so campaigns see **SRD + your books**: more species, subclasses, feats,
backgrounds, spells, magic items, creatures, and rules text for the DM to cite.

Everything runs offline on the host computer. Nothing is uploaded, and the imported data never goes
into the repo, a campaign export, or remote play.

## Where to put books

- Default folder: `~/Tableforge/Books` (change it on the Rulebooks page, or set `TF_BOOKS_DIR`).
- New and changed files are picked up automatically while Tableforge runs (`TF_BOOKS_WATCH=0` turns
  watching off; the **Check folder now** button still works). You can also pick files on the page.
- One file per book, or one folder per book when a book is split into many files (e.g. one Markdown
  file per chapter).
- Rules edition: put books under `2014/` or `2024/`, or put 2014/2024 in the file name; otherwise
  Tableforge works it out from the text. You can change it per book on the page.

## Formats

| Format | How it's read |
| --- | --- |
| PDF (e.g. saved with a print-to-PDF extension) | poppler: `pdftohtml -xml` reads headings from font sizes and bold; `pdftotext` is the fallback for PDFs with one font size. Scanned PDFs without a text layer fall back to OCR (`pdftoppm` + `tesseract`). |
| Markdown (`.md`, `.markdown`) | built in |
| HTML (`.html`, `.htm`, saved web pages) | built in (menus, scripts and footers are dropped) |
| Plain text (`.txt`) | built in |
| Photos / scans (`.png`, `.jpg`, `.jpeg`, `.webp`, `.tif`, `.tiff`) | `tesseract` OCR |

## What gets extracted

Read from the stat lines every D&D book prints the same way:

- **Spells**: level, school, classes (2024 subtitle, or a 2014 "Wizard Spells" list), casting time,
  range, components and material, duration, concentration, ritual, damage, saving throw, higher levels.
- **Magic items**: type, rarity, attunement (and by whom).
- **Creatures**: size, type, alignment, AC, HP and hit dice, speed, ability scores, senses, CR, XP,
  traits and actions (attack bonus and damage dice).
- **Species / races**: size, speed, creature type (2024), ability increases and subraces (2014), traits.
- **Backgrounds**: skills, tools, equipment; 2024 ability scores and origin feat; 2014 feature and gold.
- **Feats**: category (origin/general/fighting style/epic boon) and prerequisite.
- **Subclasses**: parent class and features by level.
- **Classes**: hit die, saves, skills, features by level. A book's version of a core class keeps the
  SRD level table and adds the book's features; a brand-new class without a level table can be looked
  up but isn't offered in the builder.
- **Rules text**: every section, searchable by the DM (BM25, plus embeddings when `TF_EMBED` is on),
  cited as “Book (edition), “Section””.

## How it's stored

`<user data>/rulebooks/` (default `~/.local/share/tableforge/rulebooks`, or `TF_RULEBOOKS_DIR`):

- `books/<id>/book.json`: what was read from each book.
- `catalogs/user.books.2014/` and `catalogs/user.books.2024/`: the private catalogs in the normal
  catalog layout (`manifest.json`, `entities/*.json`, `rules.json`).
- `state.json`: the book list, statuses, and edition choices.

At start-up these are layered over the matching SRD catalog. When a book and the SRD disagree, the
book wins, but SRD fields the book didn't provide are kept.

## Anti-cheat

The sheet and scene gate uses the merged catalog:

- It refuses any spell the character doesn't have, and any magic item that isn't on the sheet. For
  items it adds the rarity and a level guideline (rare from level 5, very rare from 11, legendary from 17).
- It refuses species, subclasses, feats and spells from the other edition ("Thornkin is a species
  from the 2024 rules; this campaign uses the 2014 rules"). Character creation gives the same message.
