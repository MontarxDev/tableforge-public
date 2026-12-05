import type { ReactNode } from "react";

export function DmStoryView(props: { narration?: ReactNode; journal?: ReactNode; canon?: ReactNode; compose?: ReactNode }) {
  return (
    <div className="dm-view-page" data-testid="dm-view-page-story">
      <div className="dm-story-grid">
        <section className="dm-story-col" data-testid="dm-story-narration">
          <h1>Story</h1>
          {props.narration}
        </section>
        <section className="dm-story-col" data-testid="dm-story-journal">
          {props.journal}
        </section>
        {props.canon ? (
          <section className="dm-story-col" data-testid="dm-story-canon">
            {props.canon}
          </section>
        ) : null}
        <div className="dm-story-compose panel-leather" data-testid="dm-story-compose">
          {props.compose}
        </div>
      </div>
    </div>
  );
}
