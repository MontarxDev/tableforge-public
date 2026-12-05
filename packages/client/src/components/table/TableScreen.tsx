import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../api";
import type { ChatItem } from "../ChatPanel";
import { RichText, RuleTerm } from "../rules/RuleHelp";
import { JoinCard } from "./JoinCard";
import { SceneBackdrop, type SceneView } from "../cinematic/SceneBackdrop";
import { Narration } from "../journal/Narration";
import { TableJournalCard } from "../journal/JournalPanel";
import { useJournal } from "../journal/useJournal";
import "./table.css";

type PublicPc = { id: string; name: string; classSlug: string; level: number; portraitUrl: string | null; conditions: string[]; status: "healthy" | "bloodied" | "down"; concentration: string | null };

/**
 * Nobody scrolls a TV. When a reply is taller than the narration card, glide it upward at about
 * reading pace (the narrator voice speaks ~160 wpm) after a short pause, so the whole reply is seen.
 * A manual wheel/touch scroll hands control back to whoever is at the screen.
 */
function useTeleprompter(ref: React.RefObject<HTMLElement | null>, key: string | number, text: string | null) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !text) return;
    el.scrollTop = 0;
    let raf = 0;
    let stopped = false;
    const stop = () => (stopped = true);
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("touchstart", stop, { passive: true });
    const words = text.split(/\s+/).length;
    const readMs = Math.max(8000, (words / 2.6) * 1000);
    const startDelay = 3500;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t0 = performance.now() + startDelay;
    let lastStep = 0;
    const tick = (now: number) => {
      if (stopped) return;
      const overflow = el.scrollHeight - el.clientHeight;
      if (overflow > 4 && now > t0) {
        const f = Math.min(1, (now - t0) / (readMs - startDelay));
        if (reduce) {
          // Page-wise jumps instead of a glide.
          const page = Math.max(1, Math.ceil(overflow / (el.clientHeight * 0.8)));
          const step = Math.min(page, Math.floor(f * (page + 1)));
          if (step !== lastStep) {
            lastStep = step;
            el.scrollTop = (overflow * step) / page;
          }
        } else el.scrollTop = overflow * f;
        if (f >= 1) return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("wheel", stop);
      el.removeEventListener("touchstart", stop);
    };
  }, [ref, key, text]);
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * Shared "Table screen" for a TV or laptop: narration, scene, initiative and the party.
 * Uses /table-state (public fields only) so no inventories, spellbooks, whispers or DM notes appear.
 */
export function TableScreen(props: {
  campaign: any;
  items: ChatItem[];
  combat: any | null;
  isDm: boolean;
  joinCode?: string | null;
  partyVersion: number;
  streamStatus: string;
  sceneSummary?: string;
  scene?: SceneView;
  scenePending?: boolean;
  /** Active battle map (rendered large, with the narration as a caption). */
  map?: ReactNode;
  /** Tutorial banner (guided first session). */
  tutorial?: ReactNode;
}) {
  const [party, setParty] = useState<PublicPc[]>([]);
  const [combat, setCombat] = useState<any | null>(null);
  useEffect(() => {
    api<{ party: PublicPc[]; combat: any }>(`/api/campaigns/${props.campaign.id}/table-state?public=1`)
      .then((r) => {
        setParty(r.party);
        setCombat(r.combat);
      })
      .catch(() => {});
  }, [props.campaign.id, props.partyVersion]);
  const liveCombat = props.combat !== undefined && props.combat !== null ? (props.combat.status === "ended" ? null : props.combat) : combat;

  // A status-only live item ("The DM is rolling…") floats over the last narration instead of replacing it.
  const lastDm = useMemo(() => [...props.items].reverse().find((i) => i.role === "assistant" && (i.text || !i.streaming)) as Extract<ChatItem, { role: "assistant" }> | undefined, [props.items]);
  const dmStatus = useMemo(() => {
    const live = props.items.find((i) => i.role === "assistant" && i.streaming) as Extract<ChatItem, { role: "assistant" }> | undefined;
    return live && !live.text ? live.status ?? null : null;
  }, [props.items]);
  const narration = lastDm?.text ?? null;
  // Public log: exact HP stays on the player's phone; the TV shows the event, not the numbers.
  const log = useMemo(
    () =>
      props.items
        .filter((i) => i.role === "table" || i.role === "player")
        .slice(-3)
        .map((i) => ({ ...i, text: i.text.replace(/\s*\(HP \d+\/\d+\)/g, "") })),
    [props.items],
  );
  const nIdx = props.items.length;
  const narrRef = useRef<HTMLDivElement>(null);
  const dmIdx = lastDm ? props.items.lastIndexOf(lastDm) : -1;
  // Live narration types out at the bottom of the card; the audience already followed it, so the finished
  // reply that replaces it doesn't restart the glide from the top.
  const streamedAt = useRef(-1);
  if (lastDm?.streaming) streamedAt.current = dmIdx;
  const followed = !lastDm?.streaming && streamedAt.current === dmIdx && dmIdx >= 0;
  useTeleprompter(narrRef, dmIdx, lastDm?.streaming || followed ? null : narration);
  useEffect(() => {
    const el = narrRef.current;
    if (el && lastDm?.streaming) el.scrollTop = el.scrollHeight;
  }, [lastDm?.streaming, narration]);
  const journal = useJournal();
  const journalShown = !liveCombat && journal.entries.some((e) => (e.kind === "quest" && e.quest?.status === "active") || (e.kind === "npc" && e.artUrl));

  return (
    <div className={`tv-root${props.scene ? " has-scene" : ""}${props.map ? " has-map" : ""}`}>
      {props.scene && <SceneBackdrop scene={props.scene} pending={props.scenePending} variant="tv" caption />}
      {props.tutorial}
      <header className="tv-head">
        <div>
          <div className="tv-kicker">Now playing</div>
          <h1 className="tv-title">{props.campaign.name}</h1>
        </div>
        <span className={`live-dot ${props.streamStatus}`} title={props.streamStatus === "live" ? "Live" : "Reconnecting"}>
          {props.streamStatus === "live" ? "Live" : "Reconnecting…"}
        </span>
      </header>

      <div className="tv-grid">
        <section className={`tv-stage${props.map ? " has-map" : ""}`} aria-label={props.map ? "Battle map and narration" : "Narration"}>
          {props.map && <div className="tv-map" data-coach="tv-map">{props.map}</div>}
          {dmStatus && (
            <div className="tv-dm-status" role="status">
              <span className="typing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              {dmStatus}
            </div>
          )}
          <div className="tv-narr-wrap" ref={narrRef}>
          {narration ? (
            <p className={`tv-narration${narration.length > 520 ? " long" : ""}${lastDm?.streaming ? " streaming" : ""}`} key={nIdx} aria-busy={lastDm?.streaming || undefined}>
              <Narration text={narration} segments={lastDm?.segments} maxPerKey={1} size="tv" />
            </p>
          ) : (
            <p className="tv-narration idle">The table is set. The story begins with the first word.</p>
          )}
          {props.sceneSummary && !narration && <p className="tv-scene">{props.sceneSummary}</p>}
          </div>
          {log.length > 0 && (
            <ol className="tv-log" aria-label="Table log">
              {log.map((l, i) => (
                <li key={`${nIdx}-${i}`} className={l.role}>
                  {l.role === "player" && <b>{l.who ?? "Player"}: </b>}
                  <RichText text={l.text} />
                </li>
              ))}
            </ol>
          )}
        </section>

        {liveCombat && (
          <section className="tv-init" aria-label="Initiative">
            <h2>
              Initiative <span>Round {liveCombat.round}</span>
            </h2>
            <ol>
              {liveCombat.combatants.map((c: any, i: number) => (
                <li key={c.id} className={i === liveCombat.turnIndex ? "active" : ""} aria-current={i === liveCombat.turnIndex ? "true" : undefined}>
                  <span className="tv-init-n">{c.initiative}</span>
                  <span className="tv-init-name">
                    {(() => {
                      const art = c.displayArtUrl ?? (c.isPc ? party.find((p) => p.id === c.id || p.name === c.name)?.portraitUrl : null);
                      return art ? <img className="tv-init-art" src={art} alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} /> : null;
                    })()}
                    {c.name}
                  </span>
                  {(c.conditions ?? []).length > 0 && <span className="tv-init-cond">{c.conditions.join(", ")}</span>}
                </li>
              ))}
            </ol>
          </section>
        )}
        <aside className="tv-side">
          {!liveCombat && <TableJournalCard />}
          <JoinCard campaignId={props.campaign.id} isDm={props.isDm} joinCode={props.joinCode} variant="tv" tight={Boolean(liveCombat) || journalShown} />
        </aside>
      </div>

      <section className="tv-party" aria-label="Party">
        {party.length === 0 && <p className="muted">No adventurers yet — scan the code to join.</p>}
        {party.map((p) => (
          <article key={p.id} className={`tv-pc ${p.status}`}>
            <div className="tv-pc-art">{p.portraitUrl ? <img src={p.portraitUrl} alt="" /> : <span>{p.name.charAt(0)}</span>}</div>
            <div className="tv-pc-body">
              <div className="tv-pc-name">{p.name}</div>
              <div className="tv-pc-sub">
                {cap(p.classSlug)} {p.level}
                <span className={`tv-status ${p.status}`}>{p.status === "down" ? "Down" : p.status === "bloodied" ? <RuleTerm kind="rule" termKey="Bloodied">Bloodied</RuleTerm> : "Healthy"}</span>
              </div>
              {(p.conditions.length > 0 || p.concentration) && (
                <div className="tv-pc-tags">
                  {p.concentration && <span className="tv-tag conc">◆ {p.concentration}</span>}
                  {p.conditions.map((c) => (
                    <span key={c} className="tv-tag">
                      <RuleTerm kind="condition" termKey={c}>
                        {cap(c)}
                      </RuleTerm>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
