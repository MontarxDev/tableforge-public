import type { CombatIntent } from "@tableforge/shared";

/** Glowing bezier / path intent lines + AoE previews on the battle map. */
type Tok = { id: string; name: string; x: number; y: number; size?: number; combatantId?: string | null; characterId?: string | null };
const tokFor = (tokens: Tok[] | undefined, id?: string | null, name?: string | null) =>
  !tokens ? null : (id ? tokens.find((t) => t.combatantId === id || t.characterId === id || t.id === id) : null) ?? (name ? tokens.find((t) => t.name === name) : null) ?? null;

export function IntentOverlay(props: {
  intents: CombatIntent[];
  cellSize: number;
  /** Grid → pixel origin offset. */
  originX?: number;
  originY?: number;
  /** Map tokens: a plan with no drawn path (picked on a phone) draws actor → target. */
  tokens?: Tok[];
}) {
  const ox = props.originX ?? 0;
  const oy = props.originY ?? 0;
  const s = props.cellSize;
  /** The intent's line: the drawn path, else from the actor's token to the target's. */
  const pathOf = (it: CombatIntent): { x: number; y: number }[] => {
    if (it.path?.length >= 2) return it.path;
    const a = tokFor(props.tokens, it.combatantId, it.name);
    const b = it.targetId || it.targetName ? tokFor(props.tokens, it.targetId, it.targetName) : null;
    if (a && b && a !== b) return [{ x: a.x + ((a.size ?? 1) - 1) / 2, y: a.y + ((a.size ?? 1) - 1) / 2 }, { x: b.x + ((b.size ?? 1) - 1) / 2, y: b.y + ((b.size ?? 1) - 1) / 2 }];
    if (a) return [{ x: a.x, y: a.y }];
    return it.path ?? [];
  };

  function px(p: { x: number; y: number }) {
    return { x: ox + (p.x + 0.5) * s, y: oy + (p.y + 0.5) * s };
  }

  function bezier(path: { x: number; y: number }[]) {
    if (path.length < 2) return "";
    const pts = path.map(px);
    if (pts.length === 2) {
      const [a, b] = pts;
      const mx = (a!.x + b!.x) / 2;
      const my = (a!.y + b!.y) / 2 - s * 0.4;
      return `M ${a!.x} ${a!.y} Q ${mx} ${my} ${b!.x} ${b!.y}`;
    }
    let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
    for (let i = 1; i < pts.length; i++) d += ` L ${pts[i]!.x} ${pts[i]!.y}`;
    return d;
  }

  return (
    <svg className="sim-intent-overlay" style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "visible" }}>
      <defs>
        <filter id="sim-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {props.intents.map((it) => {
        const path = pathOf(it);
        const d = bezier(path);
        const end = path.length ? px(path[path.length - 1]!) : null;
        return (
          <g key={it.id} opacity={it.locked ? 1 : 0.8} filter="url(#sim-glow)" data-intent-line={it.name} strokeDasharray={it.locked ? undefined : "7 5"}>
            {it.aoe && (
              <circle
                cx={px(it.aoe.origin).x}
                cy={px(it.aoe.origin).y}
                r={(it.aoe.sizeFt / 5) * s}
                fill={it.color}
                fillOpacity={0.15}
                stroke={it.color}
                strokeWidth={2}
                strokeDasharray="4 3"
              />
            )}
            {d && (
              <path d={d} fill="none" stroke={it.color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            )}
            {end && (
              <g>
                <circle cx={end.x} cy={end.y} r={6} fill={it.color} />
                <text x={end.x + 8} y={end.y - 8} fill={it.color} fontSize={12} fontWeight={600} style={{ paintOrder: "stroke", stroke: "#1a1020", strokeWidth: 3 }}>
                  {it.locked ? "✓ " : ""}
                  {it.label}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
