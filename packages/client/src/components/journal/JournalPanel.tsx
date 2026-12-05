import { CanonPanel } from "./CanonPanel";
import { useMemo, useRef, useState } from "react";
import { HandoutShelf } from "../handouts/HandoutShelf";
import {
  CODEX_KINDS,
  CODEX_LABELS,
  DISPOSITIONS,
  creatureKnowledgeLabel,
  dispositionLabel,
  npcIdFor,
  npcShortName,
  VOICE_PROFILES,
  type CodexEntry,
  type NpcVoice,
  type CodexKind,
  type JournalNote,
} from "@tableforge/shared";
import { ConsequencesSection } from "../table-rules/ConsequencesSection";
import { api } from "../../api";
import { FadeImg } from "./FadeImg";
import { useJournal } from "./useJournal";
import { RecapCard } from "./RecapOverlay";
import { RecapEditor } from "./RecapEditor";
import "./journal.css";

type Variant = "panel" | "phone";

const KIND_EMPTY: Record<CodexKind, string> = {
  quest: "No quests yet. When someone asks for the party's help, it lands here.",
  npc: "No one met yet. Named NPCs appear here with their portrait.",
  place: "No locations yet. Every scene the party visits is painted here.",
  creature: "No creatures yet. Foes you face are recorded, and you learn more by defeating them.",
  item: "No loot of note yet. Treasure and notable finds land here.",
  clue: "No clues yet. Secrets and lore the party uncovers collect here.",
};

function subtitle(e: CodexEntry): string {
  if (e.kind === "npc") return [e.npc?.species, e.npc?.role].filter(Boolean).join(" · ");
  if (e.kind === "quest") {
    const o = e.quest?.objectives ?? [];
    return o.length ? `${o.filter((x) => x.done).length}/${o.length} objectives` : e.quest?.giver ? `From ${e.quest.giver}` : "";
  }
  if (e.kind === "place") return e.place?.visits ? `Visited ${e.place.visits}×` : "";
  if (e.kind === "creature") {
    const c = e.creature;
    const bits = [c?.stats?.size, c?.stats?.type].filter(Boolean).join(" ");
    return [bits, c?.defeated ? `${c.defeated} defeated` : ""].filter(Boolean).join(" · ");
  }
  if (e.kind === "item") return [e.item?.rarity, e.item?.holder && `carried by ${e.item.holder}`].filter(Boolean).join(" · ");
  return "";
}

function Badge({ e }: { e: CodexEntry }) {
  if (e.kind === "npc") {
    const d = e.npc?.disposition ?? 0;
    return <span className={`jr-badge disp d${d < 0 ? "n" : ""}${Math.abs(d)}`}>{dispositionLabel(d)}</span>;
  }
  if (e.kind === "quest") return <span className={`jr-badge q-${e.quest?.status ?? "active"}`}>{e.quest?.status === "completed" ? "Completed" : e.quest?.status === "failed" ? "Failed" : "Active"}</span>;
  if (e.kind === "creature") return <span className={`jr-badge k${e.creature?.knowledge ?? 1}`}>{creatureKnowledgeLabel(e.creature?.knowledge ?? 1)}</span>;
  return null;
}

/** Illustrated, auto-maintained campaign journal (players: redacted view; DM: full + editing). */
/** DM: the voice system's per-NPC voice book (keyed by npcIdFor(name), same as codex NPC ids). */
export type NpcVoiceHooks = {
  book: Record<string, NpcVoice>;
  set: (npcId: string, voiceId: string | null, name?: string) => Promise<void> | void;
  preview: (voiceId: string, line?: string) => Promise<void> | void;
};

export function JournalPanel(props: { campaignId: string; sessionId: string | null; variant?: Variant; recap?: any | null; onReplayRecap?: () => void; onRecapChange?: (r: any) => void; onNewSession?: () => void; voices?: NpcVoiceHooks; canonVersion?: number }) {
  const j = useJournal();
  const variant = props.variant ?? "panel";
  const counts = useMemo(() => Object.fromEntries(CODEX_KINDS.map((k) => [k, j.entries.filter((e) => e.kind === k).length])) as Record<CodexKind, number>, [j.entries]);
  const firstWith = CODEX_KINDS.find((k) => counts[k] > 0) ?? "quest";
  const [kindSel, setKindRaw] = useState<"session" | CodexKind | null>("session");
  const [shelf, setShelf] = useState<false | "handouts" | "reputation">(false);
  const setKind = (k: "session" | CodexKind) => (setKindRaw(k), setShelf(false));
  const kind: CodexKind = kindSel && kindSel !== "session" ? kindSel : firstWith;
  const sessionOpen = kindSel === "session" && !shelf;
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState("");
  const [editRecap, setEditRecap] = useState(false);
  const open = j.entries.find((e) => e.id === openId) ?? null;
  const list = j.entries
    .filter((e) => e.kind === kind)
    .sort((a, b) => (kind === "quest" ? Number(a.quest?.status !== "active") - Number(b.quest?.status !== "active") : 0) || b.updatedAt.localeCompare(a.updatedAt));
  const generalNotes = j.notes.filter((n) => !n.entryId);

  async function recapNow() {
    if (!props.sessionId) return;
    setMsg("Writing the recap…");
    try {
      const res = await api<{ recap: any }>(`/api/sessions/${props.sessionId}/recap`, { method: "POST", body: JSON.stringify({ force: true }) });
      props.onRecapChange?.(res.recap);
      setMsg("");
    } catch (e: any) {
      setMsg(e.message);
    }
  }

  return (
    <section className={`panel journal ${variant}`} aria-label="Journal">
      <header className="jr-head">
        <h3>Journal</h3>
        {j.isDm && variant === "panel" && (
          <div className="jr-head-actions">
            <button type="button" className="secondary small" onClick={recapNow} title="Write a 'Previously on…' recap now">
              Recap
            </button>
            {props.onNewSession && (
              <button type="button" className="secondary small" onClick={props.onNewSession} title="Close this session and start the next with a recap">
                New session
              </button>
            )}
            <button type="button" className="small" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              {adding ? "Cancel" : "+ Entry"}
            </button>
          </div>
        )}
      </header>
      {msg && <p className="muted jr-msg">{msg}</p>}
      {props.recap && !open && j.isDm && (props.recap.status === "draft" || editRecap) ? (
        <RecapEditor recap={props.recap} onChange={(r) => props.onRecapChange?.(r)} onClose={() => setEditRecap(false)} />
      ) : (
        props.recap && !open && <RecapCard recap={props.recap} compact={variant === "phone"} onReplay={props.onReplayRecap} onEdit={j.isDm ? () => setEditRecap(true) : undefined} />
      )}
      {j.isDm && <CanonPanel campaignId={props.campaignId} sessionId={props.sessionId} version={props.canonVersion} />}
      {adding && j.isDm && <AddEntry campaignId={props.campaignId} sessionId={props.sessionId} defaultKind={kind} onDone={(id) => (setAdding(false), id && setOpenId(id))} />}

      {open ? (
        <EntryDetail key={open.id} entry={open} campaignId={props.campaignId} sessionId={props.sessionId} notes={j.notes.filter((n) => n.entryId === open.id)} isDm={j.isDm} imageGen={j.imageGen} voices={props.voices} others={j.entries.filter((x) => x.kind === "npc" && x.id !== open.id)} onBack={() => setOpenId(null)} onOpen={(id) => (j.poke(), setOpenId(id))} />
      ) : (
        <>
          <nav className="jr-kinds" aria-label="Journal sections">
            <button type="button" className={`jr-kind${sessionOpen ? " on" : ""}`} data-testid="journal-session-tab" aria-pressed={sessionOpen} onClick={() => setKind("session")}>
              Session
            </button>
            {CODEX_KINDS.map((k) => (
              <button key={k} type="button" className={`jr-kind${k === kind && !shelf && !sessionOpen ? " on" : ""}`} aria-pressed={k === kind && !shelf && !sessionOpen} onClick={() => setKind(k)}>
                {CODEX_LABELS[k]}
                {counts[k] > 0 && <span className="jr-count">{counts[k]}</span>}
              </button>
            ))}
            <button type="button" className={`jr-kind ho-kind${shelf === "handouts" ? " on" : ""}`} aria-pressed={shelf === "handouts"} onClick={() => setShelf("handouts")}>
              Handouts
            </button>
            <button type="button" className={`jr-kind rep-kind${shelf === "reputation" ? " on" : ""}`} aria-pressed={shelf === "reputation"} onClick={() => setShelf("reputation")}>
              Reputation
            </button>
          </nav>
          {shelf === "reputation" ? (
            <ConsequencesSection campaignId={props.campaignId} isDm={j.isDm} variant={variant === "phone" ? "phone" : "panel"} />
          ) : shelf ? (
            <HandoutShelf campaignId={props.campaignId} sessionId={props.sessionId} />
          ) : sessionOpen ? (
            <SessionOverview entries={j.entries} onOpen={(id) => setOpenId(id)} loaded={j.loaded} />
          ) : list.length === 0 ? (
            <p className="jr-empty">{j.loaded ? KIND_EMPTY[kind] : "Opening the journal…"}</p>
          ) : (
            <ul className={`jr-grid k-${kind}`}>
              {list.map((e) => (
                <li key={e.id}>
                  <button type="button" className={`jr-card k-${e.kind}${e.hidden ? " is-hidden" : ""}${e.quest?.status && e.quest.status !== "active" ? " done" : ""}`} onClick={() => setOpenId(e.id)}>
                    <span className="jr-art">
                      {e.artUrl ? <FadeImg src={e.artUrl} loading="lazy" /> : <span className="jr-art-glyph" aria-hidden>{e.kind === "clue" ? "✦" : "❦"}</span>}
                      {e.npc?.portraitPending && <span className="jr-painting">Painting…</span>}
                    </span>
                    <span className="jr-card-body">
                      <span className="jr-card-title">
                        {e.title}
                        {e.hidden && <span className="jr-hidden-tag">Hidden</span>}
                      </span>
                      {subtitle(e) && <span className="jr-card-sub">{subtitle(e)}</span>}
                      <Badge e={e} />
                      {e.summary && <span className="jr-card-sum">{e.summary}</span>}
                      {e.kind === "quest" && (e.quest?.objectives ?? []).length > 0 && (
                        <span className="jr-obj-mini">
                          {(e.quest?.objectives ?? []).slice(0, 3).map((o) => (
                            <span key={o.id} className={o.done ? "done" : ""}>
                              {o.done ? "☑" : "☐"} {o.text}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <MyNotes campaignId={props.campaignId} notes={generalNotes} entryId={null} title="My notes" />
        </>
      )}
    </section>
  );
}

function SessionOverview(props: { entries: CodexEntry[]; onOpen: (id: string) => void; loaded: boolean }) {
  const sections: { kind: CodexKind; empty: string }[] = [
    { kind: "quest", empty: "No quests yet." },
    { kind: "npc", empty: "No NPCs met yet." },
    { kind: "place", empty: "No locations visited yet." },
    { kind: "item", empty: "No loot recorded yet." },
  ];
  const any = props.entries.some((e) => sections.some((s) => s.kind === e.kind));
  if (!props.loaded) return <p className="jr-empty">Opening the journal…</p>;
  if (!any) {
    return (
      <p className="jr-empty" data-testid="journal-session-overview">
        The session journal is empty. Quests, NPCs, locations, and loot the DM records will show up here. The recap lives at the top.
      </p>
    );
  }
  return (
    <div className="jr-session" data-testid="journal-session-overview">
      {sections.map((s) => {
        const rows = props.entries
          .filter((e) => e.kind === s.kind)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 5);
        return (
          <section key={s.kind} className={`jr-session-block k-${s.kind}`}>
            <h4>{CODEX_LABELS[s.kind]}</h4>
            {rows.length === 0 ? (
              <p className="muted">{s.empty}</p>
            ) : (
              <ul className="jr-session-list">
                {rows.map((e) => (
                  <li key={e.id}>
                    <button type="button" className="jr-session-row" onClick={() => props.onOpen(e.id)}>
                      <span className="jr-session-title">{e.title}</span>
                      {subtitle(e) && <span className="jr-session-sub">{subtitle(e)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function AddEntry(props: { campaignId: string; sessionId: string | null; defaultKind: CodexKind; onDone: (id?: string) => void }) {
  const [kind, setKind] = useState<CodexKind>(props.defaultKind);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [err, setErr] = useState("");
  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    try {
      const out = await api<any>(`/api/campaigns/${props.campaignId}/codex`, { method: "POST", body: JSON.stringify({ kind, title, summary, sessionId: props.sessionId }) });
      props.onDone(out.entry?.id);
    } catch (e: any) {
      setErr(e.message);
    }
  }
  return (
    <form className="jr-add" onSubmit={submit}>
      <div className="row">
        <select className="tf-select" value={kind} onChange={(e) => setKind(e.target.value as CodexKind)} aria-label="Entry type">
          {CODEX_KINDS.map((k) => (
            <option key={k} value={k}>
              {CODEX_LABELS[k]}
            </option>
          ))}
        </select>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "npc" ? "Name" : "Title"} aria-label="Title" style={{ flex: 1 }} required />
      </div>
      <textarea value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What the party knows (public)" rows={2} />
      {err && <p className="error">{err}</p>}
      <button type="submit" disabled={!title.trim()}>
        Add to journal
      </button>
    </form>
  );
}

function EntryDetail(props: { entry: CodexEntry; campaignId: string; sessionId: string | null; notes: JournalNote[]; isDm: boolean; imageGen: boolean; voices?: NpcVoiceHooks; others?: CodexEntry[]; onBack: () => void; onOpen?: (id: string) => void }) {
  const e = props.entry;
  const [edit, setEdit] = useState(false);
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const base = `/api/campaigns/${props.campaignId}/codex/${e.id}`;

  async function patch(body: any) {
    try {
      await api(base, { method: "PATCH", body: JSON.stringify(body) });
      setMsg("");
    } catch (err: any) {
      setMsg(err.message);
    }
  }
  async function upload(f: File) {
    const fd = new FormData();
    fd.append("file", f);
    try {
      await api(`${base}/art`, { method: "POST", body: fd });
      setMsg("Custom art saved.");
    } catch (err: any) {
      setMsg(err.message);
    }
  }
  async function regenerate() {
    try {
      await api(`${base}/art/regenerate`, { method: "POST", body: JSON.stringify({ sessionId: props.sessionId }) });
      setMsg("Painting a new portrait…");
    } catch (err: any) {
      setMsg(err.message);
    }
  }
  async function mergeInto(intoId: string) {
    const into = props.others?.find((x) => x.id === intoId);
    if (!into || !window.confirm(`Merge "${e.title}" into "${into.title}"? "${e.title}" becomes an alias; notes and secrets are combined.`)) return;
    try {
      await api(`${base}/merge`, { method: "POST", body: JSON.stringify({ intoId, sessionId: props.sessionId }) });
      props.onOpen?.(intoId);
    } catch (err: any) {
      setMsg(err.message);
    }
  }
  async function remove() {
    if (!window.confirm(`Remove "${e.title}" from the journal?`)) return;
    await api(base, { method: "DELETE" }).catch(() => {});
    props.onBack();
  }

  const st = e.creature?.stats;
  return (
    <article className={`jr-detail k-${e.kind}`}>
      <button type="button" className="jr-back secondary small" onClick={props.onBack}>
        ← Journal
      </button>
      <div className="jr-detail-hero">
        <div className="jr-detail-art">
          {e.artUrl ? <FadeImg src={e.artUrl} alt={e.title} /> : <span className="jr-art-glyph" aria-hidden>✦</span>}
          {e.npc?.portraitPending && <span className="jr-painting">Painting portrait…</span>}
        </div>
        <div className="jr-detail-head">
          <div className="jr-kicker">{CODEX_LABELS[e.kind]}</div>
          <h4>{e.title}</h4>
          {!!e.npc?.aliases?.length && <div className="jr-aka">Also known as {e.npc.aliases.join(", ")}</div>}
          {subtitle(e) && <div className="jr-card-sub">{subtitle(e)}</div>}
          {props.isDm && e.npc?.auto && (
            <div className="jr-auto-tag" title="Recorded automatically because they spoke in the story. Introduce them properly (or merge into an existing NPC) when you know more.">
              Overheard · auto-recorded
            </div>
          )}
          <Badge e={e} />
          {e.npc?.location && <div className="jr-meta">Met at {e.npc.location}</div>}
          {e.hidden && <div className="jr-hidden-tag">Hidden from players</div>}
        </div>
      </div>
      {e.summary && <p className="jr-summary">{e.summary}</p>}
      {e.kind === "npc" && (
        <div className="jr-disp" aria-label={`Attitude: ${dispositionLabel(e.npc?.disposition)}`}>
          {DISPOSITIONS.map((d) => (
            <button
              key={d.value}
              type="button"
              className={`jr-disp-step${d.value === (e.npc?.disposition ?? 0) ? " on" : ""} d${d.value < 0 ? "n" : ""}${Math.abs(d.value)}`}
              disabled={!props.isDm}
              onClick={() => patch({ npc: { disposition: d.value } })}
              title={d.label}
            >
              <span>{d.label}</span>
            </button>
          ))}
        </div>
      )}
      {e.kind === "quest" && (
        <ul className="jr-objectives">
          {(e.quest?.objectives ?? []).map((o) => (
            <li key={o.id} className={`${o.done ? "done" : ""}${o.hidden ? " is-hidden" : ""}`}>
              <label>
                <input
                  type="checkbox"
                  checked={o.done}
                  disabled={!props.isDm}
                  onChange={() => patch({ quest: { objectives: e.quest!.objectives.map((x) => (x.id === o.id ? { ...x, done: !x.done } : x)) } })}
                />
                <span>{o.text}</span>
                {o.hidden && <em className="jr-hidden-tag">DM only</em>}
              </label>
            </li>
          ))}
          {(e.quest?.objectives ?? []).length === 0 && <li className="muted">No objectives recorded yet.</li>}
        </ul>
      )}
      {e.kind === "creature" && (
        <div className="jr-stats">
          {st && (st.ac != null || st.size) ? (
            <dl>
              {st.size && (
                <>
                  <dt>Kind</dt>
                  <dd>{[st.size, st.type].filter(Boolean).join(" ")}</dd>
                </>
              )}
              {st.ac != null && (
                <>
                  <dt>AC</dt>
                  <dd>{String(st.ac)}</dd>
                </>
              )}
              {st.hp != null && (
                <>
                  <dt>HP</dt>
                  <dd>{String(st.hp)}</dd>
                </>
              )}
              {st.cr && (
                <>
                  <dt>CR</dt>
                  <dd>{st.cr}</dd>
                </>
              )}
              {st.speed && (
                <>
                  <dt>Speed</dt>
                  <dd>{st.speed}</dd>
                </>
              )}
              {!!st.actions?.length && (
                <>
                  <dt>Attacks</dt>
                  <dd>{st.actions.join(", ")}</dd>
                </>
              )}
              {!!st.traits?.length && (
                <>
                  <dt>Traits</dt>
                  <dd>{st.traits.join(", ")}</dd>
                </>
              )}
            </dl>
          ) : (
            <p className="muted">Little is known yet. Face it to learn more.</p>
          )}
          {(e.creature?.knowledge ?? 1) < 3 && !props.isDm && <p className="jr-locked">Defeat one to learn its defenses and attacks.</p>}
          {!!e.creature?.learned?.length && (
            <ul className="jr-learned">
              {e.creature.learned.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {e.notes && <p className="jr-notes">{e.notes}</p>}
      {props.isDm && e.kind === "npc" && props.voices && <NpcVoiceRow entry={e} voices={props.voices} />}
      {props.isDm && e.secret && (
        <div className="jr-secret">
          <div className="jr-kicker">DM secret</div>
          <p>{e.secret}</p>
        </div>
      )}

      {props.isDm && (
        <div className="jr-dm">
          <div className="row jr-dm-actions">
            <button type="button" className="secondary small" onClick={() => setEdit((v) => !v)}>
              {edit ? "Close editor" : "Edit"}
            </button>
            <button type="button" className="secondary small" onClick={() => patch({ hidden: !e.hidden })}>
              {e.hidden ? "Reveal to players" : "Hide from players"}
            </button>
            <button type="button" className="secondary small" onClick={() => fileRef.current?.click()}>
              Upload art
            </button>
            {e.kind === "npc" && props.imageGen && (
              <button type="button" className="secondary small" onClick={regenerate}>
                Repaint portrait
              </button>
            )}
            {e.kind === "npc" && !!props.others?.length && (
              <select className="jr-merge" value="" onChange={(ev) => ev.target.value && void mergeInto(ev.target.value)} aria-label={`Merge ${e.title} into another NPC`} title="Same person under another name? Merge this record into the right one.">
                <option value="">Merge into…</option>
                {props.others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="secondary small danger" onClick={remove}>
              Remove
            </button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(ev) => ev.target.files?.[0] && upload(ev.target.files[0])} />
          </div>
          {edit && <EntryEditor entry={e} onSave={(b) => patch(b).then(() => setEdit(false))} />}
        </div>
      )}
      {msg && <p className="muted jr-msg">{msg}</p>}
      <MyNotes campaignId={props.campaignId} notes={props.notes} entryId={e.id} title="My notes on this" />
    </article>
  );
}

function NpcVoiceRow(props: { entry: CodexEntry; voices: NpcVoiceHooks }) {
  const { entry: e, voices } = props;
  const id = e.npc?.npcId || npcIdFor(e.title);
  const cur = voices.book[id];
  return (
    <div className="jr-voice">
      <span className="jr-kicker">Voice</span>
      <select
        value={cur?.source === "dm" ? cur.voiceId : ""}
        onChange={(ev) => void voices.set(id, ev.target.value || null, e.title)}
        aria-label={`Voice for ${e.title}`}
      >
        <option value="">{cur ? `Auto (${VOICE_PROFILES.find((v) => v.id === cur.voiceId)?.label ?? cur.voiceId})` : "Auto (when they first speak)"}</option>
        {VOICE_PROFILES.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
      {cur && (
        <button type="button" className="secondary small" aria-label={`Preview ${e.title}'s voice`} onClick={() => void voices.preview(cur.voiceId)}>
          ▶
        </button>
      )}
    </div>
  );
}

function EntryEditor(props: { entry: CodexEntry; onSave: (b: any) => void }) {
  const e = props.entry;
  const [title, setTitle] = useState(e.title);
  const [summary, setSummary] = useState(e.summary ?? "");
  const [notes, setNotes] = useState(e.notes ?? "");
  const [secret, setSecret] = useState(e.secret ?? "");
  const [species, setSpecies] = useState(e.npc?.species ?? "");
  const [role, setRole] = useState(e.npc?.role ?? "");
  const [location, setLocation] = useState(e.npc?.location ?? "");
  const [important, setImportant] = useState(Boolean(e.npc?.important));
  const [aliases, setAliases] = useState((e.npc?.aliases ?? []).join(", "));
  const [status, setStatus] = useState(e.quest?.status ?? "active");
  const [objectives, setObjectives] = useState(e.quest?.objectives ?? []);
  const [newObj, setNewObj] = useState("");
  const [knowledge, setKnowledge] = useState(e.creature?.knowledge ?? 1);
  const [learned, setLearned] = useState((e.creature?.learned ?? []).join("\n"));
  function save(ev: React.FormEvent) {
    ev.preventDefault();
    const body: any = { title, summary, notes, secret };
    if (e.npc) body.npc = { species, role, location, important, aliases: aliases.split(",").map((x) => x.trim()).filter(Boolean) };
    if (e.quest) body.quest = { status, objectives: newObj.trim() ? [...objectives, { id: "", text: newObj.trim(), done: false }] : objectives };
    if (e.creature) body.creature = { knowledge, learned: learned.split("\n").map((x) => x.trim()).filter(Boolean) };
    props.onSave(body);
  }
  return (
    <form className="jr-editor" onSubmit={save}>
      <label>
        Title
        <input value={title} onChange={(x) => setTitle(x.target.value)} />
      </label>
      <label>
        Public description
        <textarea rows={2} value={summary} onChange={(x) => setSummary(x.target.value)} />
      </label>
      {e.npc && (
        <div className="jr-editor-grid">
          <label>
            Species
            <input value={species} onChange={(x) => setSpecies(x.target.value)} />
          </label>
          <label title="Other names the story has used for them (comma separated). Renaming keeps the old name here.">
            Also known as
            <input value={aliases} placeholder="Scarred Man, the hooded figure" onChange={(x) => setAliases(x.target.value)} />
          </label>
          <label>
            Role
            <input value={role} onChange={(x) => setRole(x.target.value)} />
          </label>
          <label>
            Location
            <input value={location} onChange={(x) => setLocation(x.target.value)} />
          </label>
          <label className="jr-check">
            <input type="checkbox" checked={important} onChange={(x) => setImportant(x.target.checked)} /> Important (name card)
          </label>
        </div>
      )}
      {e.quest && (
        <>
          <label>
            Status
            <select className="tf-select" value={status} onChange={(x) => setStatus(x.target.value as any)}>
              <option value="active">Active</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
            </select>
          </label>
          <div className="jr-editor-objs">
            {objectives.map((o, i) => (
              <div key={o.id || i} className="row">
                <input type="checkbox" checked={o.done} onChange={() => setObjectives(objectives.map((x, k) => (k === i ? { ...x, done: !x.done } : x)))} aria-label="Done" />
                <input value={o.text} onChange={(x) => setObjectives(objectives.map((y, k) => (k === i ? { ...y, text: x.target.value } : y)))} style={{ flex: 1 }} />
                <label className="jr-check" title="Only the DM sees this objective">
                  <input type="checkbox" checked={Boolean(o.hidden)} onChange={() => setObjectives(objectives.map((x, k) => (k === i ? { ...x, hidden: !x.hidden } : x)))} /> DM only
                </label>
              </div>
            ))}
            <input value={newObj} onChange={(x) => setNewObj(x.target.value)} placeholder="Add objective…" />
          </div>
        </>
      )}
      {e.creature && (
        <>
          <label>
            Party knowledge
            <select className="tf-select" value={knowledge} onChange={(x) => setKnowledge(Number(x.target.value) as any)}>
              <option value={1}>Sighted (name + art)</option>
              <option value={2}>Fought (size, type)</option>
              <option value={3}>Defeated (full details)</option>
            </select>
          </label>
          <label>
            Learned (one per line, public)
            <textarea rows={2} value={learned} onChange={(x) => setLearned(x.target.value)} />
          </label>
        </>
      )}
      <label>
        Party notes (public)
        <textarea rows={2} value={notes} onChange={(x) => setNotes(x.target.value)} />
      </label>
      <label className="jr-secret-label">
        DM secret (never shown to players)
        <textarea rows={2} value={secret} onChange={(x) => setSecret(x.target.value)} />
      </label>
      <button type="submit">Save</button>
    </form>
  );
}

function MyNotes(props: { campaignId: string; notes: JournalNote[]; entryId: string | null; title: string }) {
  const j = useJournal();
  const [text, setText] = useState("");
  async function add(ev: React.FormEvent) {
    ev.preventDefault();
    if (!text.trim()) return;
    await api(`/api/campaigns/${props.campaignId}/journal-notes`, { method: "POST", body: JSON.stringify({ entryId: props.entryId, text }) }).catch(() => {});
    setText("");
    void j.refresh();
  }
  async function del(id: string) {
    await api(`/api/journal-notes/${id}`, { method: "DELETE" }).catch(() => {});
    void j.refresh();
  }
  return (
    <div className="jr-mynotes">
      <div className="jr-kicker">{props.title} <span className="muted">(only you see these)</span></div>
      {props.notes.map((n) => (
        <div key={n.id} className="jr-note">
          <p>{n.text}</p>
          <button type="button" className="secondary small" onClick={() => del(n.id)} aria-label="Delete note">
            ✕
          </button>
        </div>
      ))}
      <form onSubmit={add} className="row">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Jot a note…" aria-label={props.title} style={{ flex: 1 }} />
        <button type="submit" className="secondary" disabled={!text.trim()}>
          Save
        </button>
      </form>
    </div>
  );
}

/** Table screen: a compact codex card (active quest + recently met faces). Public data only. */
export function TableJournalCard() {
  const j = useJournal();
  // The table screen is public even on the DM's login: never show hidden entries/objectives.
  const shown = j.entries.filter((e) => !e.hidden);
  const quest = shown.find((e) => e.kind === "quest" && e.quest?.status === "active");
  const npcs = shown.filter((e) => e.kind === "npc" && e.artUrl).slice(0, 4);
  if (!quest && !npcs.length) return null;
  return (
    <section className="tv-journal" aria-label="Journal">
      {quest && (
        <div className="tv-jr-quest">
          <div className="tv-jr-kicker">Quest</div>
          <div className="tv-jr-title">{quest.title}</div>
          <ul>
            {(quest.quest?.objectives ?? []).filter((o) => !o.hidden).slice(0, 3).map((o) => (
              <li key={o.id} className={o.done ? "done" : ""}>
                {o.done ? "☑" : "☐"} {o.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {npcs.length > 0 && (
        <div className="tv-jr-faces">
          <div className="tv-jr-kicker">Recently met</div>
          <div className={`tv-jr-row${npcs.length <= 2 ? " wide" : ""}`}>
            {npcs.map((n) => (
              <figure key={n.id} title={`${n.title}${n.npc?.role ? `, ${n.npc.role}` : ""}`}>
                <FadeImg src={n.artUrl} className="tv-jr-face" />
                <figcaption>
                  <b>{npcs.length <= 2 ? n.title : npcShortName(n.title)}</b>
                  {npcs.length <= 2 && n.npc?.role && <span>{n.npc.role}</span>}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
