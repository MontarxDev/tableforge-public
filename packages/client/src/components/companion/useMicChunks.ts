import { useEffect, useRef, useState } from "react";
import { apiUrl, getToken } from "../../api";

/**
 * Records the mic in ~12 s chunks and posts each to the companion (local Whisper on the host).
 * Audio is never stored on the phone and never leaves the table's own host.
 */
export function useMicChunks(sessionId: string | null, opts: { source: "room" | "phone"; on: boolean; chunkMs?: number }) {
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const rec = useRef<MediaRecorder | null>(null);
  const t0 = useRef(0);
  useEffect(() => {
    if (!opts.on || !sessionId) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: any = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (stopped) return;
        t0.current = t0.current || Date.now();
        const cycle = () => {
          if (stopped || !stream) return;
          const r = new MediaRecorder(stream);
          const parts: Blob[] = [];
          const startedAt = (Date.now() - t0.current) / 1000;
          r.ondataavailable = (e) => e.data.size && parts.push(e.data);
          r.onstop = async () => {
            const blob = new Blob(parts, { type: r.mimeType || "audio/webm" });
            if (blob.size > 2000) {
              const token = getToken();
              await fetch(apiUrl(`/api/sessions/${sessionId}/companion/audio?source=${opts.source}&start=${startedAt.toFixed(1)}`), {
                method: "POST",
                headers: { "content-type": blob.type, ...(token ? { authorization: `Bearer ${token}` } : {}) },
                body: blob,
              })
                .then(async (res) => (res.ok ? setError("") : setError((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`)))
                .catch((e) => setError(String(e?.message ?? e)));
            }
            if (!stopped) cycle();
          };
          rec.current = r;
          r.start();
          timer = setTimeout(() => r.state === "recording" && r.stop(), opts.chunkMs ?? 12_000);
        };
        setLive(true);
        cycle();
      } catch (e: any) {
        setError(e?.message ?? "Microphone unavailable");
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (rec.current?.state === "recording") rec.current.stop();
      stream?.getTracks().forEach((t) => t.stop());
      setLive(false);
    };
  }, [opts.on, opts.source, sessionId, opts.chunkMs]);
  return { error, live };
}
