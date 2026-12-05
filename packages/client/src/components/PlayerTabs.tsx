import { useState } from "react";
import { CharacterSheet } from "./CharacterSheet";
import { InventoryPanel, type CoinDelta } from "./InventoryPanel";
import { HistoryPanel } from "./HistoryPanel";
import { SpellbookPanel } from "./spellbook/SpellbookPanel";
import { SpellbookFab, SpellbookSheet } from "./spellbook/SpellbookSheet";

type Tab = "character" | "spellbook" | "inventory" | "history";

const CASTERS = new Set(["bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock", "wizard"]);
const SPELL_SPECIES = new Set(["elf", "gnome", "tiefling"]);
/** Show the Spellbook for casters and for characters with species/feat spells. */
export function hasSpellbook(sheet: any) {
  if (!sheet) return false;
  return (
    CASTERS.has(sheet.classSlug) ||
    (sheet.spells ?? []).length > 0 ||
    SPELL_SPECIES.has(sheet.speciesSlug) ||
    (sheet.feats ?? []).includes("magic-initiate")
  );
}

export function PlayerTabs(props: {
  character: any | null;
  events: any[];
  catalogItems?: any[];
  onDamage?: (delta: number) => void;
  onGive?: (slug: string, qty: number) => void;
  onTake?: (slug: string, qty: number) => void;
  onGold?: (delta: CoinDelta) => void;
  campaignId?: string;
  isDm?: boolean;
  onPortraitUploaded?: (sheet: any) => void;
  sessionId?: string | null;
  /** A spell cast / rest happened (log line for the table chat). */
  onTableEvent?: (text: string) => void;
  onSheetChanged?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("character");
  const [bookOpen, setBookOpen] = useState(false);
  const sheet = props.character?.sheet ?? props.character;
  const showBook = Boolean(props.character?.id) && hasSpellbook(sheet);
  const tabs: Tab[] = showBook ? ["character", "spellbook", "inventory", "history"] : ["character", "inventory", "history"];
  const conditions: string[] = sheet?.conditions ?? [];

  return (
    <div className="stack-gap">
      <div className="mode-tabs player-tabs" role="tablist" aria-label="Player sheet tabs">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? "" : "secondary"}
            onClick={() => setTab(t)}
          >
            {t === "character" ? "Character" : t === "spellbook" ? "Spellbook" : t === "inventory" ? "Inventory" : "History"}
          </button>
        ))}
      </div>
      {conditions.length > 0 && (
        <div className="panel" style={{ padding: "0.55rem 0.85rem" }}>
          <span className="muted" style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.08em" }}>
            Conditions
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
            {conditions.map((c) => (
              <span
                key={c}
                style={{
                  padding: "0.15rem 0.55rem",
                  borderRadius: 999,
                  border: "1px solid var(--tf-panel-border)",
                  background: "color-mix(in srgb, var(--tf-accent) 22%, transparent)",
                  fontSize: "0.85rem",
                }}
              >
                {c}
              </span>
            ))}
          </div>
        </div>
      )}
      {tab === "character" && (
        <CharacterSheet
          character={props.character}
          onDamage={props.onDamage}
          onPortraitUploaded={props.onPortraitUploaded}
          canUploadPortrait
        />
      )}
      {tab === "inventory" && (
        <InventoryPanel
          character={props.character}
          catalogItems={props.catalogItems}
          canEdit
          onGive={props.onGive}
          onTake={props.onTake}
          onGold={props.onGold}
          campaignId={props.campaignId}
          sessionId={props.sessionId}
          isDm={props.isDm}
        />
      )}
      {tab === "history" && <HistoryPanel events={props.events} />}
      {tab === "spellbook" && showBook && (
        <div className="panel">
          <SpellbookPanel
            key={props.character.id}
            characterId={props.character.id}
            catalogId={sheet.catalogId ?? props.character.catalogId}
            sessionId={props.sessionId}
            onTableEvent={props.onTableEvent}
            onSheetChanged={props.onSheetChanged}
          />
        </div>
      )}
      {showBook && (
        <>
          <SpellbookFab onClick={() => setBookOpen(true)} concentrating={Boolean(sheet?.spellbook?.concentration)} />
          <SpellbookSheet
            open={bookOpen}
            onClose={() => setBookOpen(false)}
            characterId={props.character.id}
            catalogId={sheet.catalogId ?? props.character.catalogId}
            sessionId={props.sessionId}
            onTableEvent={props.onTableEvent}
            onSheetChanged={props.onSheetChanged}
          />
        </>
      )}
    </div>
  );
}
