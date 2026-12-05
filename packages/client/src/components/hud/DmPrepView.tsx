import type { ReactNode } from "react";

export function DmPrepView(props: { notes?: ReactNode; people?: ReactNode; loot?: ReactNode; extra?: ReactNode }) {
  return (
    <div className="dm-view-page" data-testid="dm-view-page-prep">
      <div className="dm-prep-grid">
        <section className="dm-prep-col" data-testid="dm-prep-notes">
          <h1>Prep</h1>
          <p className="dm-view-meta">Session notes, people, maps and loot — all from this campaign.</p>
          {props.notes}
        </section>
        <section className="dm-prep-col" data-testid="dm-prep-people">
          {props.people}
        </section>
        <section className="dm-prep-col dm-prep-side" data-testid="dm-prep-extra">
          {props.loot}
          {props.extra}
        </section>
      </div>
    </div>
  );
}
