import { useEffect, useRef, useState, type ReactNode } from "react";
import { digitHotkeyIndex, isEditableHotkeyTarget } from "./ui/hotkeys";
import { RichText, RulesSources, type ReplySource } from "./rules/RuleHelp";
import { Narration } from "./journal/Narration";
import { FadeImg } from "./journal/FadeImg";
import { useJournal } from "./journal/useJournal";
import type { VoiceSegment } from "@tableforge/shared";

export type ChatItem =
  | { role: "player"; text: string; who?: string; mine?: boolean; id?: string; undelivered?: boolean }
  | {
      role: "assistant";
      text: string;
      id?: string;
      segments?: VoiceSegment[];
      /** SRD passages the reply was grounded on. */
      sources?: ReplySource[];
      /** Live narration still typing out (replaced by the final reply). */
      streaming?: boolean;
      /** While functions resolve and no narration shows yet: "The DM is rolling…". */
      status?: string;
    }
  /** Mechanical table log line (spell cast, rest, roll, HP) — visible to everyone and to the AI DM. */
  | { role: "table"; text: string; who?: string; id?: string; art?: string; moment?: string; entryId?: string };

const DEFAULT_CHIPS = [
  "Look around carefully",
  "Talk to someone nearby",
  "Check for danger",
  "Move deeper into the scene",
];

export function ChatPanel(props: {
  items: ChatItem[];
  onSend: (text: string) => Promise<void>;
  busy?: boolean;
  openingLine?: string;
  suggestionChips?: string[];
  /** Controlled draft (lets "I'm stuck" chips fill the input without sending). */
  draft?: string;
  onDraftChange?: (t: string) => void;
  /** Rendered between the log and the input (e.g. I'm stuck chips). */
  toolbar?: ReactNode;
  /** Live cards right above the input (the referee's ruling card with its Roll button). */
  dock?: ReactNode;
  compact?: boolean;
  title?: string;
  /** Rendered under an AI DM message (e.g. the DM's Undo / Overrule controls). */
  assistantExtra?: (item: Extract<ChatItem, { role: "assistant" }>) => ReactNode;
  /** When set, the composer and action chips are hidden and this message is shown instead. */
  composerLocked?: string;
  /** Re-send a player line that never reached the DM (network / AI offline). */
  onRetry?: (text: string) => void;
}) {
  const [localText, setLocalText] = useState("");
  const journal = useJournal();
  const text = props.draft ?? localText;
  const setText = props.onDraftChange ?? setLocalText;
  const chips = props.suggestionChips?.length ? props.suggestionChips : DEFAULT_CHIPS;
  const empty = props.items.length === 0;
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [props.items.length]);
  useEffect(() => {
    if (!empty || props.busy || props.composerLocked) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditableHotkeyTarget(e.target)) return;
      const idx = digitHotkeyIndex(e);
      if (idx == null || idx >= chips.length) return;
      e.preventDefault();
      void chip(chips[idx]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [empty, props.busy, props.composerLocked, chips]); // eslint-disable-line react-hooks/exhaustive-deps
  // Live narration grows in place: follow it while the reader is near the bottom.
  const live = props.items.find((i) => i.role === "assistant" && i.streaming)?.text;
  useEffect(() => {
    const el = logRef.current;
    if (el && live && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [live]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText("");
    await props.onSend(t);
  }

  async function chip(label: string) {
    if (props.busy) return;
    await props.onSend(label);
  }

  return (
    <div className={`panel chat-panel${props.compact ? " compact" : ""}`}>
      {!props.compact && <h3>{props.title ?? "Table"}</h3>}
      <div className="chat-log" ref={logRef} aria-live="polite">
        {empty && (
          <div className="empty-table">
            <p className="atmosphere">
              {props.openingLine ??
                "Candlelight pools on the table. The story has not begun — the first word is yours."}
            </p>
            {!props.composerLocked && (
              <div className="action-chips chat-choices" data-chat-choices data-testid="chat-choices">
                {chips.map((c, i) => (
                  <button key={c} type="button" className="chat-choice" disabled={props.busy} onClick={() => chip(c)}>
                    <span className="chat-choice-n">{i + 1}.</span> {c}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {props.items.map((item, i) => (
          <div key={item.id ?? i} className={`bubble ${item.role}${item.role === "table" && item.moment ? ` moment k-${item.moment}` : ""}`}>
            <strong>
              {item.role === "player" ? (item.mine === false ? item.who ?? "Player" : "You") : item.role === "table" ? "Table" : "The Dungeon Master"}
            </strong>
            <div>
              {item.role === "assistant" && item.streaming && !item.text && item.status ? (
                <p className="dm-status" role="status">
                  <span className="typing-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  {item.status}
                </p>
              ) : item.role === "assistant" && item.streaming ? (
                <p className="narration streaming narr-voice" aria-busy="true">
                  {item.text}
                  <span className="stream-caret" aria-hidden="true" />
                </p>
              ) : item.role === "assistant" ? (
                <>
                  <div className="narr-voice">
                    <Narration text={item.text} segments={item.segments} ownerId={`m${i}`} />
                  </div>
                  <RulesSources sources={item.sources} />
                  {props.assistantExtra?.(item)}
                </>
              ) : item.role === "table" && item.art ? (
                <span className="bubble-moment">
                  <span className="bubble-moment-art">
                    <FadeImg src={(item.entryId && journal.entries.find((e) => e.id === item.entryId)?.artUrl) || item.art} loading="lazy" />
                  </span>
                  <RichText text={item.text} />
                </span>
              ) : (
                <RichText text={item.text} />
              )}
              {item.role === "player" && item.undelivered && (
                <button
                  type="button"
                  className="chat-undelivered"
                  data-testid="chat-undelivered"
                  onClick={() => props.onRetry?.(item.text)}
                >
                  Not delivered · Retry
                </button>
              )}
            </div>
          </div>
        ))}
        {props.busy && !props.items.some((i) => i.role === "assistant" && i.streaming) && (
          <div className="bubble assistant typing" aria-label="The DM is thinking">
            <strong>The Dungeon Master</strong>
            <div className="typing-dots">
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
      </div>
      {props.dock}
      {!props.composerLocked && props.toolbar}
      {props.composerLocked ? (
        <p className="muted chat-composer-locked" role="status" data-testid="composer-locked">{props.composerLocked}</p>
      ) : (
      <form onSubmit={send} className="row chat-form" style={{ marginTop: 8 }} data-coach="chat-input">
        <input
          style={{ flex: 1 }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Speak your action…"
          disabled={props.busy}
          aria-label="Your action"
          enterKeyHint="send"
        />
        <button type="submit" disabled={props.busy || !text.trim()}>
          Send
        </button>
      </form>
      )}
    </div>
  );
}
