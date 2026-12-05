import { loadCharacters } from "./components/offline/store";

export const HERO_FLAG = "tf.has-hero";

export function markHeroMade() {
  try {
    localStorage.setItem(HERO_FLAG, "1");
  } catch { /* ignore */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("tf-hero-made"));
}

export function hasMadeAHero(): boolean {
  try {
    if (localStorage.getItem(HERO_FLAG) === "1") return true;
  } catch { /* ignore */ }
  try {
    return loadCharacters().length > 0;
  } catch {
    return false;
  }
}
