import { useEffect, useState } from "react";
import {
  TRIGGER_ACTION_TYPES,
  SFX_LABELS,
  SFX_PALETTE,
  MAP_WEATHER,
  WEATHER_LABEL,
  TRIGGER_WHEN_TYPES,
  type BattleMap,
  type MapTrigger,
  type TriggerAction,
  type TriggerEvent,
  type TriggerWhen,
  type TriggerWhenType,
  type TriggerActionType,
  type RuleCheck,
  type UndoPlan,
  describeUndo,
} from "@tableforge/shared";
import { summarizeChecks, undoNote } from "./ruleText";
import { api } from "../../api";
import type { HandoutView } from "../handouts/types";

const WHEN_LABEL: Record<TriggerWhenType, string> = {
  trap: "A trap is triggered",
  "enter-zone": "Someone enters a zone",
  "door-opened": "A door opens",
  "creature-dies": "A creature dies",
  "hp-below": "HP drops below",
  round: "Combat reaches round",
  "dm-button": "I press a button",
  "skill-check-fails": "A check fails",
  "timer-zero": "A timer runs out",
};

const ACTION_LABEL: Record<TriggerActionType, string> = {
  spawn: "Spawn tokens",
  move: "Move a token",
  reveal: "Reveal a token",
  hide: "Hide a token",
  "go-to-stage": "Go to a stage",
  "play-sound": "Play a sound",
  "change-music": "Change the music",
  "reveal-fog": "Reveal fog",
  "show-narration": "Show narration",
  "show-handout": "Show a handout",
  "start-combat": "Start combat",
  "set-weather": "Set the weather",
  "start-timer": "Start a timer",
};

/** Likely traps first: hidden objects, then anything named like a trap. */
function trapCandidates(tokens: BattleMap["tokens"]) {
  const score = (t: BattleMap["tokens"][number]) => (/trap|pit|snare|rune|glyph/i.test(t.name) ? 2 : 0) + (t.kind === "object" && t.hidden ? 1 : 0);
  return tokens.slice().sort((a, b) => score(b) - score(a));
}

function defaultWhen(type: TriggerWhenType, tokens: BattleMap["tokens"] = []): TriggerWhen {
  switch (type) {
    case "trap":
      return { type, tokenId: trapCandidates(tokens).find((t) => t.kind === "object")?.id ?? "" };
    case "enter-zone":
      return { type, zone: { x: 0, y: 0, w: 3, h: 3 } };
    case "door-opened":
      return { type, x: 0, y: 0 };
    case "creature-dies":
      return { type };
    case "hp-below":
      return { type, tokenId: "", hp: 10 };
    case "round":
      return { type, n: 1 };
    case "dm-button":
      return { type, label: "Run rule" };
    case "skill-check-fails":
      return { type };
    case "timer-zero":
      return { type, timerId: "" };
  }
}

function defaultAction(type: TriggerActionType): TriggerAction {
  switch (type) {
    case "spawn":
      return { type, tokens: [{ name: "Goblin", x: 1, y: 1 }] };
    case "move":
      return { type, tokenId: "", x: 0, y: 0 };
    case "reveal":
    case "hide":
      return { type, tokenId: "" };
    case "go-to-stage":
      return { type, stageId: "" };
    case "play-sound":
      return { type, soundId: "hit" };
    case "change-music":
      return { type, trackId: "combat" };
    case "reveal-fog":
      return { type, rect: { x: 0, y: 0, w: 3, h: 3 } };
    case "show-narration":
      return { type, text: "Something happens." };
    case "show-handout":
      return { type, handoutId: "" };
    case "start-combat":
      return { type };
    case "set-weather":
      return { type, weather: "rain" };
    case "start-timer":
      return { type, timerId: "" };
  }
}

function eventFor(when: TriggerWhen, happened = true): TriggerEvent {
  const ev: TriggerEvent = { type: when.type, happened };
  if (when.type === "trap") ev.tokenId = when.tokenId;
  if (when.type === "enter-zone") {
    ev.x = when.zone.x;
    ev.y = when.zone.y;
    ev.tokenId = when.tokenId;
  }
  if (when.type === "door-opened") {
    ev.x = when.x;
    ev.y = when.y;
  }
  if (when.type === "creature-dies") ev.tokenId = when.tokenId;
  if (when.type === "hp-below") {
    ev.tokenId = when.tokenId;
    ev.hp = when.hp - 1;
  }
  if (when.type === "round") ev.round = when.n;
  if (when.type === "dm-button") ev.buttonLabel = when.label;
  if (when.type === "skill-check-fails") ev.skill = when.skill;
  if (when.type === "timer-zero") ev.timerId = when.timerId;
  return ev;
}

function whenProblem(when: TriggerWhen): string | null {
  if ((when.type === "trap" || when.type === "hp-below") && !when.tokenId) return "Pick which token this rule watches.";
  if (when.type === "timer-zero" && !when.timerId) return "Pick which timer this rule watches.";
  if (when.type === "dm-button" && !when.label.trim()) return "Give the button a label.";
  return null;
}

export function DmTriggerEditor(props: {
  map: BattleMap;
  busy?: boolean;
  campaignId?: string;
  apply: (m: BattleMap) => void;
  run: <T>(fn: () => Promise<T>) => Promise<T | null | void>;
}) {
  const { map, busy, apply, run } = props;
  const [handouts, setHandouts] = useState<HandoutView[]>([]);
  useEffect(() => {
    if (!props.campaignId) return;
    void api<{ handouts: HandoutView[] }>(`/api/campaigns/${props.campaignId}/handouts`)
      .then((r) => setHandouts(r.handouts ?? []))
      .catch(() => undefined);
  }, [props.campaignId]);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<MapTrigger | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [checks, setChecks] = useState<RuleCheck[] | null>(null);

  const startNew = () => {
    setDraft({
      id: "new",
      name: "New rule",
      when: defaultWhen("dm-button"),
      then: [defaultAction("show-narration")],
      once: false,
    });
    setOpen("new");
    setPreview(null);
  };

  const startEdit = (t: MapTrigger) => {
    setDraft({ ...t, then: t.then.map((a) => ({ ...a })), else: t.else?.map((a) => ({ ...a })) });
    setOpen(t.id);
    setPreview(null);
  };

  const save = () => {
    if (!draft) return;
    const missing = whenProblem(draft.when);
    if (missing) {
      setPreview(missing);
      return;
    }
    const body = { name: draft.name, when: draft.when, then: draft.then, else: draft.else ?? null, elseRound: draft.else?.length && draft.when.type !== "round" ? draft.elseRound ?? null : null, enabled: draft.enabled !== false, once: Boolean(draft.once) };
    void run(async () => {
      const path = draft.id === "new" ? `/api/battlemaps/${map.id}/triggers` : `/api/battlemaps/${map.id}/triggers/${draft.id}`;
      const r = await api<{ map: BattleMap }>(path, { method: draft.id === "new" ? "POST" : "PATCH", body: JSON.stringify(body) });
      apply(r.map);
      setOpen(null);
      setDraft(null);
      return r.map;
    });
  };

  /** Strip "Test run": dry-run every rule on the map. Nothing is saved. */
  const testAll = () => {
    void run(async () => {
      const r = await api<{ rules: RuleCheck[] }>(`/api/battlemaps/${map.id}/triggers/test`, { method: "POST", body: JSON.stringify({ all: true }) });
      setChecks(r.rules);
      setPreview(summarizeChecks(r.rules));
      return r;
    });
  };

  const test = (happened: boolean) => {
    if (!draft) return testAll();
    const ev = eventFor(draft.when, happened);
    void run(async () => {
      const r = await api<{ map: BattleMap; fired?: { name: string; usedElse: boolean }[]; test?: boolean }>(`/api/battlemaps/${map.id}/triggers/test`, { method: "POST", body: JSON.stringify(ev) });
      const n = r.fired?.length ?? 0;
      setPreview(n ? `Test run: ${n} rule${n === 1 ? "" : "s"} would fire${r.fired?.some((f) => f.usedElse) ? " (else)" : ""}. The table was not changed.` : "Test run: nothing would fire.");
      return r;
    });
  };

  return (
    <div className="dm-build-strip dm-build-triggers" data-testid="dm-build-triggers">
      <span className="dm-build-lbl">Rules</span>
      {(map.triggers ?? []).map((t) => (
        <button key={t.id} type="button" className={`dm-build-theme${open === t.id ? " on" : ""}`} disabled={busy} onClick={() => startEdit(t)}>
          {t.name}
        </button>
      ))}
      <button type="button" disabled={busy} onClick={startNew}>
        Add rule
      </button>
      <button type="button" disabled={busy || !(map.triggers ?? []).length} onClick={testAll} title="Dry-run every rule on this map. The table is not changed.">
        Test run
      </button>
      {preview && <span className="dm-build-trigger-preview" role="status">{preview}</span>}
      {checks && checks.length > 0 && (
        <ul className="dm-build-checks" data-testid="dm-build-rule-checks">
          {checks.map((c) => (
            <li key={c.id} className={c.problems.length ? "warn" : "ok"}>
              <b>{c.name}</b>: {c.thenFires ? "then fires" : "then would not fire"}
              {c.elseFires ? " · else fires" : ""}
              {c.problems.length ? ` · ${c.problems.join("; ")}` : ""}
            </li>
          ))}
        </ul>
      )}
      {(map.triggerLog ?? []).slice(-3).reverse().map((l) => {
        const what = describeUndo(map, l.id);
        return (
          <button
            key={l.id}
            type="button"
            disabled={busy}
            title={`Undo just this firing: ${what}`}
            aria-label={`Undo ${l.name}: ${what}`}
            onClick={() =>
              void run(async () => {
                const r = await api<{ map: BattleMap; undone?: UndoPlan }>(`/api/battlemaps/${map.id}/triggers/log/${l.id}/undo`, { method: "POST" });
                apply(r.map);
                setPreview(undoNote(l.name, r.undone));
                return r.map;
              })
            }
          >
            Undo {l.name}
          </button>
        );
      })}
      {draft && (
        <div className="dm-build-trigger-editor" data-testid="dm-build-trigger-editor">
          <label className="dm-build-lbl">
            Name
            <input className="dm-build-stage-name" value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="dm-build-lbl">
            When
            <select
              className="dm-build-stage-name"
              value={draft.when.type}
              onChange={(e) => setDraft({ ...draft, when: defaultWhen(e.target.value as TriggerWhenType, map.tokens) })}
            >
              {TRIGGER_WHEN_TYPES.map((k) => (
                <option key={k} value={k}>
                  {WHEN_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <WhenFields when={draft.when} tokens={map.tokens} stages={map} onChange={(when) => setDraft({ ...draft, when })} />
          <label className="dm-chk">
            <input type="checkbox" checked={Boolean(draft.once)} onChange={(e) => setDraft({ ...draft, once: e.target.checked })} /> Once
          </label>
          <ActionList label="Then" actions={draft.then} map={map} handouts={handouts} onChange={(then) => setDraft({ ...draft, then })} />
          <ActionList label="Else" actions={draft.else ?? []} map={map} handouts={handouts} onChange={(els) => setDraft({ ...draft, else: els.length ? els : undefined })} />
          {draft.when.type !== "round" && (draft.else?.length ?? 0) > 0 && (
            <label className="dm-build-lbl" title="If the WHEN hasn't happened by this combat round, run Else then. Leave blank to only run Else from Test else.">
              Else by round
              <input
                className="dm-build-num"
                type="number"
                min={1}
                max={99}
                aria-label="Else by round"
                value={draft.elseRound ?? ""}
                onChange={(e) => setDraft({ ...draft, elseRound: e.target.value ? Math.max(1, Math.min(99, Number(e.target.value))) : undefined })}
              />
            </label>
          )}
          <button type="button" disabled={busy || !draft.then.length} onClick={save}>
            Save rule
          </button>
          <button type="button" disabled={busy} onClick={() => test(true)}>
            Test this
          </button>
          <button type="button" disabled={busy} onClick={() => test(false)}>
            Test else
          </button>
          {draft.id !== "new" && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const r = await api<{ map: BattleMap }>(`/api/battlemaps/${map.id}/triggers/${draft.id}`, { method: "DELETE" });
                  apply(r.map);
                  setOpen(null);
                  setDraft(null);
                  return r.map;
                })
              }
            >
              Remove
            </button>
          )}
          <button type="button" onClick={() => { setOpen(null); setDraft(null); }}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}

function WhenFields(props: { when: TriggerWhen; tokens: BattleMap["tokens"]; stages: BattleMap; onChange: (w: TriggerWhen) => void }) {
  const { when, tokens, onChange } = props;
  const tokenSelect = (value: string, set: (id: string) => void, allowAny = false, list = tokens) => (
    <select className="dm-build-stage-name" value={value} aria-label="Token" onChange={(e) => set(e.target.value)}>
      {allowAny ? <option value="">Any</option> : <option value="">Pick a token</option>}
      {list.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );
  const num = (value: number, set: (n: number) => void, label: string) => (
    <label className="dm-build-lbl">
      {label}
      <input className="dm-build-num" type="number" value={value} onChange={(e) => set(Number(e.target.value))} />
    </label>
  );
  if (when.type === "trap") return tokenSelect(when.tokenId, (tokenId) => onChange({ ...when, tokenId }), false, trapCandidates(tokens));
  if (when.type === "enter-zone") {
    return (
      <>
        {num(when.zone.x, (x) => onChange({ ...when, zone: { ...when.zone, x } }), "X")}
        {num(when.zone.y, (y) => onChange({ ...when, zone: { ...when.zone, y } }), "Y")}
        {num(when.zone.w, (w) => onChange({ ...when, zone: { ...when.zone, w } }), "W")}
        {num(when.zone.h, (h) => onChange({ ...when, zone: { ...when.zone, h } }), "H")}
        {tokenSelect(when.tokenId ?? "", (tokenId) => onChange({ ...when, tokenId: tokenId || undefined }), true)}
      </>
    );
  }
  if (when.type === "door-opened") {
    return (
      <>
        {num(when.x, (x) => onChange({ ...when, x }), "X")}
        {num(when.y, (y) => onChange({ ...when, y }), "Y")}
      </>
    );
  }
  if (when.type === "creature-dies") return tokenSelect(when.tokenId ?? "", (tokenId) => onChange({ ...when, tokenId: tokenId || undefined }), true);
  if (when.type === "hp-below") {
    return (
      <>
        {tokenSelect(when.tokenId, (tokenId) => onChange({ ...when, tokenId }))}
        {num(when.hp, (hp) => onChange({ ...when, hp }), "HP")}
      </>
    );
  }
  if (when.type === "round") return num(when.n, (n) => onChange({ ...when, n }), "Round");
  if (when.type === "dm-button") return <input className="dm-build-stage-name" value={when.label} placeholder="Button label" onChange={(e) => onChange({ ...when, label: e.target.value })} />;
  if (when.type === "skill-check-fails") return <input className="dm-build-stage-name" value={when.skill ?? ""} placeholder="Skill (optional)" onChange={(e) => onChange({ ...when, skill: e.target.value || undefined })} />;
  if (when.type === "timer-zero") {
    const timers = props.stages.timers ?? [];
    if (timers.length) {
      return (
        <select className="dm-build-stage-name" value={when.timerId} onChange={(e) => onChange({ ...when, timerId: e.target.value })}>
          <option value="">Pick a timer</option>
          {timers.map((tm) => (
            <option key={tm.id} value={tm.id}>{tm.name}</option>
          ))}
        </select>
      );
    }
    return <input className="dm-build-stage-name" value={when.timerId} placeholder="Timer id" onChange={(e) => onChange({ ...when, timerId: e.target.value })} />;
  }
  return null;
}

function ActionList(props: { label: string; actions: TriggerAction[]; map: BattleMap; handouts?: HandoutView[]; onChange: (a: TriggerAction[]) => void }) {
  const { label, actions, map, handouts, onChange } = props;
  const set = (i: number, a: TriggerAction) => onChange(actions.map((x, j) => (j === i ? a : x)));
  return (
    <div className="dm-build-actions">
      <span className="dm-build-lbl">{label}</span>
      {actions.map((a, i) => (
        <div key={i} className="dm-build-action">
          <select className="dm-build-stage-name" value={a.type} onChange={(e) => set(i, defaultAction(e.target.value as TriggerActionType))}>
            {TRIGGER_ACTION_TYPES.map((k) => (
              <option key={k} value={k}>
                {ACTION_LABEL[k]}
              </option>
            ))}
          </select>
          <ActionFields action={a} map={map} handouts={handouts} onChange={(next) => set(i, next)} />
          <button type="button" onClick={() => onChange(actions.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...actions, defaultAction("show-narration")])}>
        Add {label.toLowerCase()}
      </button>
    </div>
  );
}

function ActionFields(props: { action: TriggerAction; map: BattleMap; handouts?: HandoutView[]; onChange: (a: TriggerAction) => void }) {
  const { action, map, handouts, onChange } = props;
  const tokens = map.tokens;
  const num = (value: number, set: (n: number) => void) => <input className="dm-build-num" type="number" value={value} onChange={(e) => set(Number(e.target.value))} />;
  const tok = (value: string, set: (id: string) => void) => (
    <select className="dm-build-stage-name" value={value} onChange={(e) => set(e.target.value)}>
      <option value="">Token</option>
      {tokens.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );
  if (action.type === "spawn") {
    const s = action.tokens[0] ?? { name: "Goblin", x: 1, y: 1 };
    const count = Math.max(1, action.tokens.length);
    // N copies in a row starting at X,Y (the first keeps any extra fields).
    const row = (base: typeof s, n: number) => Array.from({ length: n }, (_, i) => ({ ...base, x: base.x + i }));
    return (
      <>
        <input className="dm-build-num" type="number" min={1} max={8} aria-label="How many" title="How many" value={count} onChange={(e) => onChange({ ...action, tokens: row(s, Math.max(1, Math.min(8, Number(e.target.value) || 1))) })} />
        <span className="dm-build-lbl">×</span>
        <input className="dm-build-stage-name" value={s.name} aria-label="Spawn name" onChange={(e) => onChange({ ...action, tokens: row({ ...s, name: e.target.value }, count) })} placeholder="Name" />
        <span className="dm-build-lbl">at X</span>
        {num(s.x, (x) => onChange({ ...action, tokens: row({ ...s, x }, count) }))}
        <span className="dm-build-lbl">Y</span>
        {num(s.y, (y) => onChange({ ...action, tokens: row({ ...s, y }, count) }))}
      </>
    );
  }
  if (action.type === "move") {
    return (
      <>
        {tok(action.tokenId, (tokenId) => onChange({ ...action, tokenId }))}
        {num(action.x, (x) => onChange({ ...action, x }))}
        {num(action.y, (y) => onChange({ ...action, y }))}
      </>
    );
  }
  if (action.type === "reveal" || action.type === "hide") return tok(action.tokenId, (tokenId) => onChange({ ...action, tokenId }));
  if (action.type === "go-to-stage") {
    return (
      <select className="dm-build-stage-name" value={action.stageId} onChange={(e) => onChange({ ...action, stageId: e.target.value })}>
        <option value="">Stage</option>
        {(map.stages ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    );
  }
  if (action.type === "play-sound") return (
    <select className="dm-build-stage-name" value={action.soundId} onChange={(e) => onChange({ ...action, soundId: e.target.value })}>
      {SFX_PALETTE.map((id) => (
        <option key={id} value={id}>
          {SFX_LABELS[id]}
        </option>
      ))}
    </select>
  );
  if (action.type === "change-music") return <input className="dm-build-stage-name" value={action.trackId ?? ""} onChange={(e) => onChange({ ...action, trackId: e.target.value || null })} placeholder="Mood" />;
  if (action.type === "reveal-fog" && action.rect) {
    const r = action.rect;
    return (
      <>
        {num(r.x, (x) => onChange({ ...action, rect: { ...r, x } }))}
        {num(r.y, (y) => onChange({ ...action, rect: { ...r, y } }))}
        {num(r.w, (w) => onChange({ ...action, rect: { ...r, w } }))}
        {num(r.h, (h) => onChange({ ...action, rect: { ...r, h } }))}
      </>
    );
  }
  if (action.type === "show-narration") return <input className="dm-build-stage-name" value={action.text} onChange={(e) => onChange({ ...action, text: e.target.value })} placeholder="Text" />;
  if (action.type === "show-handout") return (
    <select className="dm-build-stage-name" value={action.handoutId} onChange={(e) => onChange({ ...action, handoutId: e.target.value })}>
      <option value="">Handout</option>
      {(handouts ?? []).map((h) => (
        <option key={h.id} value={h.id}>
          {h.title}
        </option>
      ))}
    </select>
  );
  if (action.type === "set-weather") return (
    <select className="dm-build-stage-name" value={action.weather} onChange={(e) => onChange({ ...action, weather: e.target.value })}>
      {MAP_WEATHER.map((w) => (
        <option key={w} value={w}>
          {WEATHER_LABEL[w]}
        </option>
      ))}
    </select>
  );
  if (action.type === "start-timer") {
    const timers = props.map.timers ?? [];
    if (timers.length) {
      return (
        <select className="dm-build-stage-name" value={action.timerId} onChange={(e) => onChange({ ...action, timerId: e.target.value })}>
          <option value="">Pick a timer</option>
          {timers.map((tm) => (
            <option key={tm.id} value={tm.id}>{tm.name}</option>
          ))}
        </select>
      );
    }
    return <input className="dm-build-stage-name" value={action.timerId} onChange={(e) => onChange({ ...action, timerId: e.target.value })} placeholder="Timer id" />;
  }
  return null;
}
