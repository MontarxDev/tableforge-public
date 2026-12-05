export type FlashMode = "auto" | "on" | "off";
export type OllamaSettingsView = {
  flashAttention: FlashMode;
  managed: boolean;
  pid: number | null;
  running: string | null;
  note: string | null;
  applied?: boolean;
  restarted?: boolean;
  error?: string;
};

export const FLASH_TOOLTIP =
  "Flash attention makes the local AI DM faster and uses less graphics memory (VRAM) on GPUs that support it. " +
  "Changing it restarts Ollama and reloads the DM model, so the DM pauses for about half a minute. " +
  "Auto lets Ollama turn it on where your GPU supports it.";

export const FLASH_LABELS: Record<FlashMode, string> = { auto: "Auto (recommended)", on: "On", off: "Off" };

/** What the running Ollama is actually using, in plain words. */
export function runningLabel(running: string | null): string {
  if (running == null) return "unknown (Ollama wasn't started by Tableforge)";
  if (running === "unset") return "Auto (Ollama decides)";
  if (/^(1|true|on)$/i.test(running)) return "On";
  if (/^(0|false|off)$/i.test(running)) return "Off";
  return running;
}

/** The status line after loading or saving. */
export function statusLine(v: OllamaSettingsView): string {
  if (v.error) return v.error;
  if (!v.managed) return v.note ?? "Saved. Restart Ollama to apply it.";
  if (v.restarted && v.applied) return `Applied: Ollama restarted (PID ${v.pid}) and the DM model reloaded.`;
  if (v.applied) return "Already in effect — no restart needed.";
  return `Running now: ${runningLabel(v.running)}.`;
}
