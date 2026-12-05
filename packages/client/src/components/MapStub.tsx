export function MapStub(props: {
  mapMode: string;
  summary?: { wallCount?: number; portalCount?: number } | null;
}) {
  if (props.mapMode === "uvtt_stub" && props.summary) {
    return (
      <div className="panel">
        <h3>Map (UVTT stub)</h3>
        <p>
          Imported: {props.summary.wallCount ?? 0} walls, {props.summary.portalCount ?? 0} portals
        </p>
        <p className="muted">Full fog/renderer arrives in Phase 4.</p>
      </div>
    );
  }
  return (
    <div className="panel">
      <h3>Theater of the Mind</h3>
      <p className="muted">No battle map — describe the space and act.</p>
    </div>
  );
}
