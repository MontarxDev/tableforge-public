# Official D&D rules (SRD) in Tableforge

Each campaign is locked to one ruleset when it is created:

| Edition pick | Catalog id | Source |
|---|---|---|
| D&D 2024 rules (default) | `dnd.srd521.ccby.v1` | System Reference Document 5.2.1 |
| D&D 2014 rules | `dnd.srd51.ccby.v1` | System Reference Document 5.1 |

`POST /api/campaigns` takes the catalog id or an edition alias (`2024`, `5.2.1`, `5e-2024`, `2014`, `5.1`, `5e-2014`).
Licenses and attribution are covered in [LICENSES.md](LICENSES.md).

## Data

Data lives in `data/catalogs/<id>/entities/<type>.json` (built by `scripts/srd/build-catalogs.mjs`):

| Type | 5.2.1 | 5.1 |
|---|---|---|
| class (features by level, level tables, starting equipment) | 12 | 12 |
| subclass (the SRD's one per class) | 12 | 12 |
| species / race (with lineages / subraces) | 9 | 9 |
| background | 4 | 1 |
| feat | 17 | 1 |
| spell (level, school, classes, casting time, range, components, duration, concentration, ritual, damage/heal tables, full text) | 339 | 319 |
| monster (full stat blocks; slug = monster-art key, e.g. `adult-red-dragon`) | 348 (330 stat blocks + 18 shapechanger form entries) | 340 |
| item (weapons, armor, gear, tools, packs, magic items) | 440 | 599 |
| condition | 15 | 15 |
| rules text chunks (`rules.json`) | 1059 (with PDF page numbers) | 258 |

Legacy slugs from the old ~70-item catalog still resolve through `aliases` (for example `padded` → `padded-armor`).
Each catalog's `VERIFY.md` lists every entity that was filled in from the PDF or corrected against it.

## How the AI DM uses the rules

1. **System prompt** (`packages/host/src/ai/prompts.ts`): the DM must run the game strictly by the
   locked SRD and never mix editions or invent rules, spells, monsters or items. It must call a lookup
   tool before ruling on any mechanic it isn't sure of, take AC, HP, attacks and DCs from stat blocks,
   and cite the section (e.g. `[SRD 5.2.1 p.15 — Melee Attacks › Opportunity Attacks]`) when a player
   asks how a rule works. The active PC's sheet summary (class, level, AC, HP, skills, spells) is
   included in the prompt.
2. **Tools** (`packages/host/src/ai/tools.ts`, `lookup.ts`), offered in every DM mode and scoped to the
   campaign's catalog:
   - `lookup_rule(query)`: top rule chunks with citations
   - `lookup_spell(name)`, `lookup_monster(name)` (full stat block + `artSlug`), `lookup_item(name)`
   - `lookup_character_option(kind, name, level?)`: class features up to a level, subclasses,
     species, backgrounds, feats, conditions
3. **Server-enforced grounding** (`packages/host/src/rules/grounding.ts`, wired in `ai/loop.ts`). This works the same for every model (Grok in the cloud, qwen3:8b on Ollama), because it doesn't rely on the model choosing to look anything up.
   - **Classify every turn.** A heuristic plus SRD term matcher (`classifyRulesIntent`) finds explicit rules questions ("how does grapple work?", "ooc: …", "can I…?") and the mechanics, conditions, spells, items and monsters in play. It covers about 45 core mechanics (grapple, opportunity attack, concentration, cover, advantage, death saves, hiding, readying…), plus every condition/spell/item/monster name in the locked catalog. Unknown rules words (e.g. "flanking") are flagged.
   - **Look up server-side.** `groundRules` pulls the exact SRD entries: the glossary/core section first, then BM25/hybrid search, at most 6 sources and 7k characters. It injects them into the system prompt as a numbered **RULES REFERENCE** block with citations. Deictic follow-ups ("does that still hold if…") reuse the last scene. Mechanics used by tools (`cast_spell`, `apply_condition`, roll reasons) attach their SRD text to the tool result.
   - **Validate after generation.** Rules claims in the draft are extracted: DCs, dice, distances, durations, bonuses, action types like "bonus action" / "free action". Each is checked against the retrieved text, the character sheet and the table log. If any is unsupported, the model is re-prompted **once** ("answer only from these rules"). Whatever is still unsupported gets the official text appended (`Official SRD text [cite]: "…"`).
   - **Always cite rules questions.** An explicit rules question always ends with a citation; one is added if the model left it out. If nothing in the SRD matches, the DM says so plainly and labels its answer a ruling ("I couldn't find that in the SRD 5.2.1, so this is a DM ruling…").
   - **Shown to players and logged.** Sources appear as tappable chips under the DM's reply (`RulesSources`). Each turn logs `rules_grounding` and `rules_check` events.
   - Ollama needs `OLLAMA_CONTEXT_LENGTH=16384` (set by `scripts/omarchy-start.sh`). The 4k default silently truncates the grounded prompt.
   - Live checks: `node scripts/rules-check.mjs [baseUrl]` asks 7 questions per edition (grapple, opportunity attack, concentration, cover, Bless, Frightened, flanking → not found). Results: 14/14 on box Grok and 14/14 on Omarchy qwen3:8b. Unit tests: `packages/host/tests/rules-grounding.test.ts`.
4. **Retrieval** (`packages/host/src/rules/`):
   - BM25 over title, section path and text, with small priors for core rules chapters. This always
     works, including box cloud mode.
   - When an Ollama embedding endpoint is reachable, chunks are embedded with `nomic-embed-text`
     (`search_document:` / `search_query:` prefixes) and cached under `data/cache/rules-embeddings`.
     Search then becomes hybrid (BM25 + cosine). If embedding fails, the index silently falls back to BM25.

| Env | Default | Meaning |
|---|---|---|
| `TF_EMBED` | `auto` | `off` disables embeddings |
| `TF_EMBED_BASE_URL` | LLM base URL when provider is Ollama, else unset | Ollama URL used for `/api/embed` |
| `TF_EMBED_MODEL` | `nomic-embed-text` | Embedding model (`ollama pull nomic-embed-text`) |
| `TF_EMBED_CACHE` | `data/cache/rules-embeddings` | Vector cache dir |

`GET /api/catalogs` reports `rulesRetrieval` (`bm25` / `embedding` / `hybrid`) for each catalog.

## HTTP API

- `GET /api/catalogs/attribution`: CC-BY notices (shown under About & credits)
- `GET /api/catalogs/:id/entities?entityType=spell&q=fire&limit=10&summary=1`
- `GET /api/catalogs/:id/entities/:type/:slug`
- `GET /api/catalogs/:id/rules/search?q=grapple`

## Client

- **Character builder** (shown when you have no PC yet): pick class, species/lineage and background;
  assign the standard array; apply the background +2/+1 (2024) or race/subrace bonuses (2014); choose
  class skills and level 1 cantrips/spells from the class list; pick a class equipment option. HP, AC,
  proficiencies, kit and gold are computed by `buildSrdSheet` (`packages/shared/src/srd-chargen.ts`),
  and the host re-validates every slug against the locked catalog. A quick-start Fighter is still available.
- **SRD build** panel: species, background, saving throws, skills, spells, class features.
- **Rules lookup** panel: the same rules index the DM uses, plus monster, spell and item search.

## Known gaps

- The claim validator checks numbers and action types, not prose: a wrong non-numeric statement (e.g. "attackers have advantage against a grappled creature") can slip through, though the cited official text sits next to it.

- SRD 5.2.1 mounts and vehicles are in the rules text but not yet structured items.
- 5.1 rule chunks have no page numbers (they come from 5e-database rule sections, cross-checked against the PDF).
- The builder handles level 1 only. Leveling up, multiclassing, the 2024 origin-feat sub-choices (e.g.
  Magic Initiate's spell list) and point-buy aren't in the UI yet.
- Combat still uses the existing combat service. Monster stat blocks reach the DM through the lookup
  tool, but the encounter tracker doesn't pull them in automatically yet.

## The rules path makes no internet calls

Answering a rules question never needs the internet. On Omarchy every step runs on the machine itself:

| Step | Where it runs | Network |
|---|---|---|
| SRD data (spells, monsters, items, rules text) | JSON in `data/catalogs/<id>/`, loaded into memory at boot | none |
| Keyword search (BM25, `rules/bm25.ts`) | in-process | none |
| Semantic search (`nomic-embed-text`, `rules/embedder.ts`) | local Ollama at `TF_LLM_BASE_URL` (`http://127.0.0.1:11434`). Document vectors are cached on disk in `data/cache/rules-embeddings/` | loopback only |
| Grounding block + claim check (`rules/grounding.ts`) | in-process | none |
| The DM model (`qwen3:8b`) | local Ollama | loopback only |

- **Embeddings are on only when the LLM is a local Ollama.** If `TF_EMBED_BASE_URL` is unset, `embedderFromEnv` enables them only for `TF_LLM_PROVIDER=ollama`. `TF_EMBED=off` turns them off.
- **If Ollama is down, lookups still work.** They fall back to BM25 alone.
- **Nothing in this path calls a cloud service.** No cloud LLM, no image generation, no TTS/STT.
- **How this was checked on Omarchy:** with the rules question running, we listed the host process's TCP connections (`ss -tnp`). The only ones were to `127.0.0.1:11434` (Ollama) and the LAN browser clients. See [omarchy-runbook.md](omarchy-runbook.md#no-internet-dependency).
