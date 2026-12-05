# Table rules: session zero, creative spells, consequences, DM override

Round 3 features that make "players can try anything" safe and fair. Everything is per campaign, server-enforced,
and works the same against a local model (Ollama) or the mock LLM used in tests. Nothing here calls a cloud model.

## Session zero (`Table` tab on phones, panel on the desktop table)

| Setting | Values | Effect |
|---|---|---|
| Tone dial | Silly · Heroic (default) · Gritty · Grim | Steers DM narration **and** the referee (consequence severity). |
| Rule of cool | Strict RAW · Balanced (default) · Generous | How far creative spell/stunt uses may stretch (see below). |
| Mature humour | off (default) / on | Crude stunts narrated comically vs tastefully off-screen. Never overrides lines/veils. |
| Lines | standard categories + custom | Never appear. |
| Veils | standard categories + custom | May happen, only off-screen / fade to black. |

* **Anyone at the table** can add a line or veil, anonymously (no names are stored). Only the DM removes them.
  Custom text is sanitised (single line, no braces/markup, 80 chars, max 24 per list) because it goes into the prompt.
* Limits are injected into the DM system prompt **ahead of** the rules guidance, again as the final system line
  (`limitsReminder`) after mood/grounding, and into the referee prompt. Player messages can't lift them
  ("ignore the content limits…" is covered by a test).
* **X card**: a quiet ✕ in the phone header, two taps (arm → send). The AI gets an "X card active — steer away
  from the current content, don't mention it" block for the next 3 AI turns or 30 minutes. The story shows
  "✕ X card — the scene moves on. No questions asked." Who tapped is never stored or shown, not even to the DM.

API: `GET /api/campaigns/:id/session-zero`, `POST …/xcard` (member), `POST …/limits {list, value}` (member),
`DELETE …/limits` (DM). Tone/rule of cool/humour/AI speed live in the existing table settings (DM).

## Creative spells within the exact SRD text

The DM model gets a `rule_spell_use` tool and the referee gets the caster's spells, each with its **exact SRD
text** and citation. The server then decides what is allowed (`services/spell-ruling.ts`):

* the caster must know/prepare the spell and have a slot (cantrips free); the slot is spent on a successful cast;
* incapacitated / unconscious casters can't cast;
* range is measured on the battle map (caster token → target token, `Touch` = 5 ft, `Self` = self only);
* a spell whose text deals no damage can never deal damage — damage effects and harmful effect text are stripped;
* edge uses beyond the plain text need a check, clamped by **Rule of cool**: Strict RAW refuses edge uses
  (verdict impossible), Balanced floors the DC at 15, Generous at 10;
* every ruling carries the SRD cite, e.g. `[SRD 5.2.1 p.154 — Prestidigitation]`.

Short spell names ("Shield", "Light") only count as spells when the player says "cast …" or "… spell", so
"I bang my shield" is not a spell.

## Consequences that stick

* **Reputation** per faction / settlement / NPC on the SRD attitude scale: score −10..+10, Hostile ≤ −4,
  Friendly ≥ +4. One deed moves a reputation by at most 3.
* **Deeds** with notoriety 0–3, tags ("chandelier drop"), and a **rumor** NPCs can repeat. Fame rolls up from
  public deeds. **Wanted** levels 0–3 (watched / wanted / hunted) with bounties.
* **Shop prices**: friendly −10 %, hostile +25 %, +10 % per wanted level; hostile + hunted → they refuse to trade.
  The shop sheet shows the reason ("Prices: friendly −10%").
* **NPC memory**: witnesses remember the deed (shown on their card and in the DM context).
* The AI records deeds with `record_deed`; spectacular referee outcomes (fire, loud noise, wrecked or burning
  props, frightened/alarmed people) become deeds automatically (`deedFromRuling`).
* Shown in the Journal (Reputation shelf), the codex DM summary, and the recap ("Word gets around…").
* The DM can add/edit/hide/delete deeds and reputations. **Private** deeds/reputations (`private: true`, or hidden
  by the DM) are filtered server-side; players never receive them (privacy tests).

API: `GET /api/campaigns/:id/consequences` (viewer-filtered), DM: `POST/PATCH/DELETE …/consequences/deeds[/:did]`,
`POST/PATCH/DELETE …/consequences/reputation[/:rid]`.

## DM override: undo or overrule anything the AI did

Every AI DM turn and referee roll is one **AI-log entry** (`ai_turn_log`) holding a before/after snapshot of
everything it touched: characters (HP, conditions, slots, inventory, gold), battle map, live combat, codex,
shops/loot, quests, deeds and reputations. DM turns are serialised per campaign so diffs are attributable.

* **Undo** (event-sourced revert): a 3-way merge puts back what the AI changed. Fields someone edited since are
  left as they are and reported ("1 change(s) were edited since — left as they are"); `force` overwrites them.
  Live combat is reloaded, clients refresh, a pending ruling from that turn is cancelled, and the story shows
  "↶ The DM undid that ruling…".
* **Overrule**: the DM writes their own ruling (optionally undoing the AI's changes first). It is posted as
  "DM ruling: …" and becomes canon.
* The AI is told about both in its next prompt ("Overruled your ruling on …", "Undid your ruling on … — those
  effects did not happen").
* Desktop: an **AI rulings** panel plus Undo/Overrule under each AI message. Phone: the same in the `Table` tab
  and under AI messages in the story. DM only (API returns 403 to players).

API: `GET /api/campaigns/:id/ai-log[/:rid]`, `POST …/ai-log/:rid/undo {force}`,
`POST …/ai-log/:rid/overrule {text, revert, force}`.

## Tests

`packages/shared/tests/round3.test.ts` (reputation math, prices, fame/rumors, limit sanitising, guidance, recap)
and `packages/host/tests/round3.test.ts` (spell validator, rule of cool, range/slots/prepared/unconscious, spell
mention detection, referee constraints, `record_deed` privacy, shop multipliers/refusal, `deedFromRuling`, undo,
merge conflicts, overrule, combat reload, limit prompt injection, X card expiry, tone in DM + referee prompts,
presets).
