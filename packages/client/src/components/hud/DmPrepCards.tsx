import { useMemo } from "react";
import { formatCp } from "@tableforge/shared";
import { useJournalLoader } from "../journal/useJournal";
import { useEconomy } from "../economy/useEconomy";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
}

export function DmPrepPeople(props: { campaignId: string }) {
  const j = useJournalLoader(props.campaignId);
  const npcs = useMemo(() => j.entries.filter((e) => e.kind === "npc" && !e.hidden), [j.entries]);
  return (
    <div data-testid="dm-prep-people-cards">
      <h2>People</h2>
      <p className="dm-view-meta">NPCs from this campaign’s journal.</p>
      {j.loaded && npcs.length === 0 && (
        <p className="dm-empty" data-testid="dm-prep-people-empty">
          No people in the journal yet. When you record an NPC, they appear here as a card.
        </p>
      )}
      <div className="dm-card-grid">
        {npcs.map((n) => {
          const sub = [n.npc?.role, n.npc?.species, n.npc?.location].filter(Boolean).join(" · ");
          return (
            <article key={n.id} className="dm-person-card" data-testid="dm-prep-npc-card">
              <div className="dm-person-art" aria-hidden>
                {n.artUrl ? <img src={n.artUrl} alt="" /> : <span>{initials(n.title)}</span>}
              </div>
              <div>
                <div className="dm-enc-name">{n.title}</div>
                {sub ? <div className="dm-enc-sub">{sub}</div> : null}
                {n.summary ? <p className="dm-card-blurb">{n.summary}</p> : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function DmPrepLoot(props: { campaignId: string }) {
  const j = useJournalLoader(props.campaignId);
  const { loot } = useEconomy(props.campaignId, null, { all: true });
  const items = useMemo(() => j.entries.filter((e) => e.kind === "item" && !e.hidden), [j.entries]);
  const piles = loot ?? [];
  const empty = j.loaded && items.length === 0 && piles.length === 0;
  return (
    <div data-testid="dm-prep-loot-cards">
      <h2>Loot</h2>
      <p className="dm-view-meta">Treasure from the journal and open piles.</p>
      {empty && (
        <p className="dm-empty" data-testid="dm-prep-loot-empty">
          No loot recorded yet. Treasure the party finds will appear here.
        </p>
      )}
      <div className="dm-loot-list">
        {items.map((it) => (
          <article key={it.id} className="dm-loot-card" data-testid="dm-prep-loot-card">
            <div className="dm-loot-name">{it.title}</div>
            <div className="dm-enc-sub">
              {[it.item?.rarity, it.item?.holder && `held by ${it.item.holder}`].filter(Boolean).join(" · ") || "Journal"}
            </div>
            {it.summary ? <p className="dm-card-blurb">{it.summary}</p> : null}
          </article>
        ))}
        {piles.map((p) => (
          <article key={p.id} className="dm-loot-card" data-testid="dm-prep-loot-pile">
            <div className="dm-loot-name">{p.source || "Cache"}</div>
            <div className="dm-enc-sub">{p.status === "open" ? "Open pile" : "Divided"}{p.valueCp ? ` · ${formatCp(p.valueCp)}` : ""}</div>
            <ul>
              {p.items.map((item) => (
                <li key={item.id}>
                  {item.qty > 1 ? `${item.qty}× ` : ""}
                  {item.name}
                  {item.awardedName ? ` — ${item.awardedName}` : ""}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </div>
  );
}
