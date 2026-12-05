/** Piper TTS client — CPU only while LLM holds GPU. */
export type TtsClient = {
  speak: (text: string, voice?: string) => Promise<Buffer>;
  available: () => Promise<boolean>;
};

export function createHttpTtsClient(baseUrl = "http://127.0.0.1:8179"): TtsClient {
  return {
    async available() {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 500);
        const res = await fetch(`${baseUrl}/health`, { signal: ctrl.signal });
        clearTimeout(t);
        return res.ok;
      } catch {
        return false;
      }
    },
    async speak(text, voice = "en_US-lessac-medium") {
      const res = await fetch(`${baseUrl}/speak`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, voice }),
      });
      if (!res.ok) throw new Error(`TTS failed: ${res.status}`);
      const ab = await res.arrayBuffer();
      return Buffer.from(ab);
    },
  };
}

export function createStubTtsClient(): TtsClient {
  return {
    available: async () => true,
    speak: async (text) => Buffer.from(`WAV-STUB:${text.slice(0, 40)}`),
  };
}
