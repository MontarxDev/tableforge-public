import { useJournal } from "./journal/useJournal";
import { FadeImg } from "./journal/FadeImg";
type Ev = { seq: number; kind: string; payload: any; createdAt: string };

function summarize(ev: Ev): string {
  const p = ev.payload ?? {};
  switch (ev.kind) {
    case "player_message":
      return `You: ${p.text ?? ""}`;
    case "assistant_message":
      return `DM: ${(p.text ?? "").slice(0, 160)}${(p.text ?? "").length > 160 ? "…" : ""}`;
    case "tool_result":
      return `Roll/tool: ${p.name}${p.result?.ok ? "" : " (failed)"}`;
    case "dm_whisper":
      return `Private note: ${p.text ?? ""}`;
    case "condition_change": {
      const roll = p.roll;
      const rollNote =
        roll && typeof roll.total === "number"
          ? ` · ${roll.expr ?? "1d20"} → ${roll.total}`
          : "";
      return `Condition ${p.action}: ${p.slug}${rollNote}`;
    }
    case "inventory_change":
      return `Inventory ${p.action}: ${p.slug} ×${p.qty ?? 1}`;
    case "spell_cast":
    case "rest":
    case "concentration_end":
    case "roll":
    case "hp_change":
    case "level_up":
    case "level_ready":
    case "xp_award":
    case "shop_open":
    case "shop_close":
    case "shop_buy":
    case "shop_sell":
    case "loot_found":
    case "loot_split":
    case "handout":
    case "dm_handout":
      return p.text ?? (p.title ? `Shown on the table: "${p.title}"` : ev.kind);
    case "moment":
      return `${p.kind === "npc-intro" ? "New face" : "Moment"} · ${p.title ?? ""}${p.line ? ` — ${p.line}` : ""}`;
    case "combat_outcome":
      return `Battle · ${p.text ?? ""}`;
    case "codex_event":
      return `Journal · ${p.text ?? p.title ?? ""}`;
    case "gold_change":
      return p.text ? p.text : `Gold ${p.delta >= 0 ? "+" : ""}${p.delta} gp`;
    case "dm_secret_inventory":
      return `DM adjusted inventory (secret)`;
    case "dm_secret_gold":
      return `DM adjusted gold (secret)`;
    default:
      return ev.kind;
  }
}

export function HistoryPanel({ events }: { events: Ev[] }) {
  const { entries } = useJournal();
  // Name cards show the NPC's current face (the painting, once it has landed).
  const faceFor = (p: any) => (p?.entryId && entries.find((e) => e.id === p.entryId)?.artUrl) || p?.artUrl;
  const visible = events.filter((e) => e.kind !== "tool_result" || e.payload?.name === "roll_dice");
  return (
    <div className="panel">
      <h3>History</h3>
      {visible.length === 0 ? (
        <p className="muted">Nothing recorded yet this session.</p>
      ) : (
        <ol className="history-list" style={{ margin: 0, paddingLeft: "1.1rem", maxHeight: 360, overflow: "auto" }}>
          {visible.map((ev) => (
            <li key={`${ev.seq}-${ev.kind}`} style={{ marginBottom: 6 }}>
              <span className="muted" style={{ fontSize: "0.75rem" }}>
                #{ev.seq}
              </span>{" "}
              {ev.kind === "moment" && ev.payload?.artUrl ? (
                <span className={`history-moment k-${ev.payload.kind ?? "moment"}`}>
                  <span className="history-moment-art"><FadeImg src={faceFor(ev.payload)} loading="lazy" /></span>
                  <span>
                    <b>{ev.payload.title}</b>
                    {ev.payload.line && <span className="muted"> {ev.payload.line}</span>}
                  </span>
                </span>
              ) : (
                summarize(ev)
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
