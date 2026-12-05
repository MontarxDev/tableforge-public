import { useEffect, useState, createContext, useContext, useCallback } from "react";
import { applyTheme } from "../theme/applyTheme";
import { api } from "../api";

type TokenMap = Record<string, string>;

const FALLBACK: Record<string, TokenMap> = {
  "gilded-tome": {
    "--tf-bg": "#0B0907",
    "--tf-ink": "#ECE0C4",
    "--tf-accent": "#C9A25A",
    "--tf-on-accent": "#2A1E12",
    "--tf-accent-text": "#E8CB86",
    "--tf-panel": "#15110D",
    "--tf-muted": "#B9A886",
    "--tf-bg-image": "none",
    "--tf-bg-overlay": "linear-gradient(180deg, rgba(11,9,7,0.55), rgba(11,9,7,0.88))",
    "--tf-panel-texture": "url(/api/art/textures/leather-panel.webp)",
    "--tf-panel-border": "#4A3A22",
    "--tf-panel-elevated": "#221A13",
    "--tf-glow": "rgba(232,203,134,.30)",
    "--tf-danger": "#F08A74",
    "--tf-success": "#7CCB8A",
    "--tf-dm-bubble": "#15110D",
    "--tf-player-bubble": "#2A2416",
    "--tf-radius": "4px",
    "--tf-radius-sm": "2px",
    "--tf-shadow": "0 1px 0 rgba(255,236,190,.07) inset, 0 6px 16px rgba(0,0,0,.6)",
    "--tf-font-literary": '"Alegreya", "Iowan Old Style", Georgia, serif',
  },
  "parchment-candles": {
    "--tf-bg": "#1a1410",
    "--tf-ink": "#f4e4c1",
    "--tf-accent": "#b8541f",
    "--tf-on-accent": "#fff8f0",
    "--tf-accent-text": "#e07a45",
    "--tf-panel": "#2a2118",
    "--tf-muted": "#bfa37e",
    "--tf-bg-image": "url(/api/art/textures/parchment.webp)",
    "--tf-bg-overlay": "linear-gradient(180deg, rgba(26,20,16,0.72), rgba(26,20,16,0.88))",
    "--tf-panel-texture": "url(/api/art/textures/leather-panel.webp)",
  },
  "futuristic-space": {
    "--tf-bg": "#0b1220",
    "--tf-ink": "#d7e7ff",
    "--tf-accent": "#3dd6ff",
    "--tf-on-accent": "#0b1220",
    "--tf-accent-text": "#3dd6ff",
    "--tf-panel": "#121a2b",
    "--tf-muted": "#7f93b3",
    "--tf-bg-image": "url(/api/art/themes/futuristic-space-bg.webp)",
    "--tf-bg-overlay": "linear-gradient(180deg, rgba(11,18,32,0.75), rgba(11,18,32,0.92))",
    "--tf-panel-texture": "none",
  },
  "cosmic-horror": {
    "--tf-bg": "#120c14",
    "--tf-ink": "#e8dce8",
    "--tf-accent": "#8a3ffc",
    "--tf-on-accent": "#ffffff",
    "--tf-accent-text": "#b48cff",
    "--tf-panel": "#1c1420",
    "--tf-muted": "#9a84a8",
    "--tf-bg-image": "url(/api/art/themes/cosmic-horror-bg.webp)",
    "--tf-bg-overlay": "linear-gradient(180deg, rgba(18,12,20,0.75), rgba(18,12,20,0.92))",
    "--tf-panel-texture": "none",
  },
};

export type ThemeInfo = {
  theme_id: string;
  display_name: string;
  prompt_skin?: string;
  css_tokens?: TokenMap;
};

type ThemeCtx = {
  themeId: string;
  themes: ThemeInfo[];
  setThemeId: (id: string) => void;
};

const Ctx = createContext<ThemeCtx>({
  themeId: "gilded-tome",
  themes: [],
  setThemeId: () => {},
});

export function useTheme() {
  return useContext(Ctx);
}

function tokensFor(theme: ThemeInfo | undefined, id: string): TokenMap {
  if (theme?.css_tokens) return theme.css_tokens;
  return FALLBACK[id] ?? FALLBACK["gilded-tome"];
}

export function ThemeProvider({
  children,
  initialThemeId = "gilded-tome",
}: {
  children: React.ReactNode;
  initialThemeId?: string;
}) {
  const [themeId, setThemeIdState] = useState(initialThemeId);
  const [themes, setThemes] = useState<ThemeInfo[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api<{ themes: ThemeInfo[] }>("/api/themes");
        if (!cancelled) setThemes(res.themes ?? []);
      } catch {
        if (!cancelled) {
          setThemes(
            Object.entries(FALLBACK).map(([id, tokens]) => ({
              theme_id: id,
              display_name: id,
              css_tokens: tokens,
            })),
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const theme = themes.find((t) => t.theme_id === themeId);
    applyTheme(document.documentElement, tokensFor(theme, themeId));
    document.documentElement.dataset.theme = themeId;
  }, [themeId, themes]);

  useEffect(() => {
    setThemeIdState(initialThemeId);
  }, [initialThemeId]);

  const setThemeId = useCallback((id: string) => {
    setThemeIdState(id);
  }, []);

  return <Ctx.Provider value={{ themeId, themes, setThemeId }}>{children}</Ctx.Provider>;
}
