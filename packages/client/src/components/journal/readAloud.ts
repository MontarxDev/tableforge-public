/**
 * Voice hook for recap text. The table's voice system listens for "tf:narrate" and calls
 * preventDefault() when it takes the text; otherwise the browser's own speech synthesis reads it.
 * Returns false when nothing can speak.
 */
export function readAloud(text: string, source = "recap"): boolean {
  if (typeof window === "undefined" || !text) return false;
  const ev = new CustomEvent("tf:narrate", { detail: { text, source }, cancelable: true });
  window.dispatchEvent(ev);
  if (ev.defaultPrevented) return true;
  const synth = (window as any).speechSynthesis as SpeechSynthesis | undefined;
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.95;
  u.pitch = 0.9;
  synth.speak(u);
  return true;
}

export function canReadAloud(): boolean {
  return typeof window !== "undefined" && ("speechSynthesis" in window || Boolean((window as any).__tfNarrator));
}
