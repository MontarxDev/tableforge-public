import { useEffect, useRef, useState } from "react";
import { apiUrl, getToken } from "../../api";

function pickMime(): string {
  const MR: any = typeof window !== "undefined" ? (window as any).MediaRecorder : null;
  if (!MR?.isTypeSupported) return "";
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) if (MR.isTypeSupported(m)) return m;
  return "";
}

/**
 * Tap to talk, tap to send. Records with MediaRecorder and posts to /api/stt (local Whisper or
 * xAI). Disabled — with the reason — when the host has no STT or the page can't use the mic.
 */
export function PushToTalk(props: { sttActive: "whisper" | "xai" | "off" | null; onText: (t: string) => void; compact?: boolean }) {
  const [state, setState] = useState<"idle" | "rec" | "sending">("idle");
  const [err, setErr] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stream = useRef<MediaStream | null>(null);

  useEffect(() => () => stream.current?.getTracks().forEach((t) => t.stop()), []);

  const micOk = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof (window as any).MediaRecorder !== "undefined";
  const secure = typeof window === "undefined" || window.isSecureContext;
  const reason =
    props.sttActive === "off" || props.sttActive === null
      ? "Speech-to-text isn't set up on this host — type instead"
      : !secure
        ? "The microphone needs HTTPS (or localhost) on this device"
        : !micOk
          ? "This browser can't record audio"
          : null;

  async function start() {
    setErr(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickMime();
      const r = new MediaRecorder(stream.current, mime ? { mimeType: mime } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => void send(r.mimeType || mime || "audio/webm");
      r.start();
      rec.current = r;
      setState("rec");
    } catch (e: any) {
      setErr(e?.name === "NotAllowedError" ? "Microphone permission denied" : e?.message ?? "Microphone unavailable");
      setState("idle");
    }
  }

  async function send(mime: string) {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setState("sending");
    try {
      const blob = new Blob(chunks.current, { type: mime });
      const res = await fetch(apiUrl("/api/stt"), { method: "POST", headers: { "content-type": mime.split(";")[0], authorization: `Bearer ${getToken() ?? ""}` }, body: blob });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      if (j.text) props.onText(j.text);
      else setErr("Didn't catch that — try again");
    } catch (e: any) {
      setErr(e?.message ?? "Transcription failed");
    } finally {
      setState("idle");
    }
  }

  const label = state === "rec" ? "■ Send" : state === "sending" ? "…" : props.compact ? "🎙" : "🎙 Talk";
  return (
    <span className={`ptt${props.compact ? " compact" : ""}`}>
      <button
        type="button"
        className={`ptt-btn${state === "rec" ? " rec" : ""}`}
        disabled={state === "sending"}
        data-unavailable={reason ? "true" : undefined}
        title={reason ?? (state === "rec" ? "Tap to stop and transcribe" : "Tap to talk")}
        aria-label={reason ? `Push to talk unavailable: ${reason}` : state === "rec" ? "Stop recording and transcribe" : "Push to talk"}
        aria-pressed={state === "rec"}
        onClick={() => (reason ? setErr(reason) : state === "rec" ? rec.current?.stop() : start())}
      >
        {label}
      </button>
      {(err || (reason && !props.compact)) && <span className="ptt-note">{err ?? reason}</span>}
    </span>
  );
}
