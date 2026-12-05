import { useCallback, useEffect, useRef, useState } from "react";
import type { TutorialState, TutorialStep } from "@tableforge/shared";
import { api } from "../../api";

export type TutorialPregenView = { id: string; name: string; role: string; blurb: string; caster: boolean; speciesSlug: string; classSlug: string; takenBy: string | null };
export type TutorialView = {
  state: TutorialState;
  steps: TutorialStep[];
  title: string;
  isDm: boolean;
  myCharacterId: string | null;
  pregens: TutorialPregenView[];
};

/**
 * Tutorial campaigns ("Try a tutorial"): the scripted state, refreshed whenever the table moves
 * (`poke` changes on every live event). Null for normal campaigns — fetched once; a non-tutorial campaign returns { active: false }
 * so the browser does not log a 404 on every table load.
 */
export function useTutorial(campaignId: string, poke: number) {
  const [view, setView] = useState<TutorialView | null>(null);
  const [isTutorial, setIsTutorial] = useState<boolean | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notTutorial = useRef(false);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (notTutorial.current || inFlight.current) return;
    inFlight.current = true;
    try {
      const v = await api<TutorialView & { active?: boolean }>(`/api/campaigns/${campaignId}/tutorial`);
      if (v && (v as any).active === false) {
        notTutorial.current = true;
        setIsTutorial(false);
        setView(null);
        return;
      }
      setView(v);
      setIsTutorial(true);
      notTutorial.current = false;
    } catch {
      notTutorial.current = true;
      setIsTutorial(false);
      setView(null);
    } finally {
      inFlight.current = false;
    }
  }, [campaignId]);

  useEffect(() => {
    notTutorial.current = false;
    setIsTutorial(null);
    setView(null);
    void refresh();
  }, [campaignId, refresh]);

  useEffect(() => {
    if (isTutorial !== true) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void refresh(), 250);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poke, isTutorial, refresh]);

  const signal = useCallback(
    async (what: string, extra: Record<string, unknown> = {}) => {
      try {
        const v = await api<TutorialView>(`/api/campaigns/${campaignId}/tutorial/signal`, { method: "POST", body: JSON.stringify({ what, ...extra }) });
        setView(v);
      } catch {
        /* best-effort */
      }
    },
    [campaignId],
  );
  const pick = useCallback(
    async (pregen: string) => {
      const out = await api<TutorialView & { character: any }>(`/api/campaigns/${campaignId}/tutorial/pick`, { method: "POST", body: JSON.stringify({ pregen }) });
      setView(out);
      return out.character;
    },
    [campaignId],
  );
  return { view, isTutorial: Boolean(isTutorial), refresh, signal, pick };
}

/** Coach-mark preferences per user: dismissed tips + "don't show tips again". */
export function coachPrefs(userId: string | null | undefined) {
  const key = `tf.coach.${userId ?? "anon"}`;
  const read = (): { off?: boolean; dismissed?: string[] } => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}");
    } catch {
      return {};
    }
  };
  return {
    key,
    read,
    dismiss(tip: string) {
      const p = read();
      localStorage.setItem(key, JSON.stringify({ ...p, dismissed: [...new Set([...(p.dismissed ?? []), tip])] }));
    },
    turnOff() {
      localStorage.setItem(key, JSON.stringify({ ...read(), off: true }));
    },
    reset() {
      localStorage.removeItem(key);
    },
  };
}
