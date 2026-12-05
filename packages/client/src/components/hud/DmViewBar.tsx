import type { ReactNode } from "react";
import { DM_VIEWS, DM_VIEW_SHORTCUT, type DmView } from "./dmViews";
import "./dm-views.css";

export function DmViewBar(props: {
  campaignName: string;
  subtitle?: string;
  view: DmView;
  onView: (v: DmView) => void;
  extra?: ReactNode;
  joinCode?: string | null;
}) {
  return (
    <div className="dm-viewbar" data-testid="dm-view-bar" role="navigation" aria-label="Dungeon Master views">
      <div className="dm-viewbar-brand">
        <div className="dm-viewbar-title">{props.campaignName}</div>
        {props.subtitle ? <div className="dm-viewbar-sub">{props.subtitle}</div> : null}
      </div>
      <div className="dm-viewtabs" role="tablist" aria-label={`DM views, ${DM_VIEW_SHORTCUT}`}>
        {DM_VIEWS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            className={`dm-vtab${props.view === t.id ? " on" : ""}`}
            aria-selected={props.view === t.id}
            data-testid={`dm-view-${t.id}`}
            title={`${t.label} (${DM_VIEW_SHORTCUT.replace("1–5", t.key)})`}
            onClick={() => props.onView(t.id)}
          >
            {t.label}
            <kbd>Alt+{t.key}</kbd>
          </button>
        ))}
      </div>
      <div className="dm-viewbar-right">
        {props.joinCode ? <span className="dm-join-code" data-testid="dm-join-code">Join {props.joinCode}</span> : null}
        <span className="dm-viewbar-seal">Dungeon Master</span>
        {props.extra}
      </div>
    </div>
  );
}
