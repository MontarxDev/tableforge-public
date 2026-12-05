/** Whisper.cpp / HTTP STT client. Phase 2 wires CPU STT; CLI may be absent. */
export type SttClient = {
  transcribe: (audio: Buffer, mimeType?: string) => Promise<{ text: string }>;
  available: () => Promise<boolean>;
};

export function createHttpSttClient(baseUrl = "http://127.0.0.1:8178"): SttClient {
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
    async transcribe(audio, mimeType = "audio/wav") {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audio)], { type: mimeType }), "utterance.wav");
      const res = await fetch(`${baseUrl}/transcribe`, { method: "POST", body: form });
      if (!res.ok) throw new Error(`STT failed: ${res.status}`);
      return (await res.json()) as { text: string };
    },
  };
}

export function createStubSttClient(fixedText = "I look around"): SttClient {
  return {
    available: async () => true,
    transcribe: async () => ({ text: fixedText }),
  };
}
