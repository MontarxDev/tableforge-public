import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveLlmProvider, type LlmProviderId } from "../ai/ollama.js";

const execFileAsync = promisify(execFile);

async function which(bin: string): Promise<boolean> {
  try {
    await execFileAsync("which", [bin]);
    return true;
  } catch {
    return false;
  }
}

export async function checkVoiceBinaries(): Promise<{ piper: boolean; whisper: boolean }> {
  const piper = (await which("piper")) || (await which("piper-tts"));
  // Only treat whisper as true if whisper-cli or whisper.cpp named bins exist
  const whisperNamed =
    (await which("whisper-cli")) || (await which("whisper.cpp")) || (await which("whisper-cpp"));
  return { piper, whisper: whisperNamed };
}

/** Local Ollama tags probe — false when using cloud-only or Ollama is down. */
export async function checkOllama(baseUrl: string): Promise<boolean> {
  try {
    const root = baseUrl.replace(/\/v1\/?$/, "");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 800);
    const res = await fetch(`${root}/api/tags`, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

export type LlmHealth = {
  provider: LlmProviderId;
  model: string;
  /** Hostname only — never includes credentials or full URL with secrets. */
  host: string;
  ok: boolean;
};

export async function checkLlmHealth(opts: {
  baseUrl: string;
  model: string;
}): Promise<LlmHealth> {
  const provider = resolveLlmProvider(opts.baseUrl);
  let host = "unknown";
  try {
    host = new URL(opts.baseUrl).host;
  } catch {
    /* keep unknown */
  }

  const base = opts.baseUrl.replace(/\/$/, "");
  const headers: Record<string, string> = {};

  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    let ok = false;
    if (provider === "ollama") {
      ok = await checkOllama(opts.baseUrl);
    } else {
      const res = await fetch(`${base}/models`, { headers, signal: ctrl.signal });
      ok = res.ok;
    }
    clearTimeout(t);
    return { provider, model: opts.model, host, ok };
  } catch {
    return { provider, model: opts.model, host, ok: false };
  }
}
