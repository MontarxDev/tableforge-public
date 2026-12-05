import { useTheme, type ThemeInfo } from "./ThemeProvider";

const BLURBS: Record<string, string> = {
  "parchment-candles": "Warm tavern light, ink on vellum.",
  "futuristic-space": "Cool shipboard glow, crisp chrome.",
  "cosmic-horror": "Uneasy violet hush, distant stars.",
};

export function ThemePicker(props: {
  value: string;
  onChange: (id: string) => void;
}) {
  const { themes } = useTheme();
  const list: ThemeInfo[] =
    themes.length > 0
      ? themes
      : Object.keys(BLURBS).map((id) => ({ theme_id: id, display_name: id }));

  return (
    <div>
      <p className="muted" style={{ marginBottom: 4 }}>
        Table theme
      </p>
      <div className="theme-grid" role="listbox" aria-label="Campaign theme">
        {list.map((t) => {
          const tokens = t.css_tokens ?? {};
          const selected = props.value === t.theme_id;
          return (
            <button
              key={t.theme_id}
              type="button"
              role="option"
              aria-selected={selected}
              className={`theme-card${selected ? " selected" : ""}`}
              onClick={() => props.onChange(t.theme_id)}
            >
              <div className="swatch" aria-hidden>
                <span style={{ background: tokens["--tf-bg"] ?? "#222" }} />
                <span style={{ background: tokens["--tf-accent"] ?? "#888" }} />
                <span style={{ background: tokens["--tf-ink"] ?? "#eee" }} />
              </div>
              <div className="theme-name">{t.display_name}</div>
              <div className="theme-desc">{BLURBS[t.theme_id] ?? t.prompt_skin ?? ""}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
