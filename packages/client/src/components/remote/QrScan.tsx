import { useEffect, useRef, useState } from "react";

/**
 * Scan the DM's join QR with the phone camera. Uses the browser's built-in BarcodeDetector
 * (Android Chrome / WebView), fully offline. Where it's missing we say so and the player pastes instead.
 */
export function QrScan(props: { onCode: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const BD: any = (window as any).BarcodeDetector;
    if (!BD || !navigator.mediaDevices?.getUserMedia) {
      setErr("This phone can't scan inside the app. Copy the invite link from the DM instead and paste it above.");
      return;
    }
    const detector = new BD({ formats: ["qr_code"] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then(async (s) => {
        stream = s;
        if (!video.current) return;
        video.current.srcObject = s;
        await video.current.play().catch(() => {});
        const tick = async () => {
          if (stopped || !video.current) return;
          try {
            const codes = await detector.detect(video.current);
            const text = codes?.[0]?.rawValue;
            if (text) {
              navigator.vibrate?.(40);
              props.onCode(String(text));
              return;
            }
          } catch {
            /* frame not ready */
          }
          raf = requestAnimationFrame(() => void tick());
        };
        void tick();
      })
      .catch(() => setErr("Camera permission was denied. Allow the camera for Tableforge in Android Settings, or paste the invite."));
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="qr-scan" role="dialog" aria-label="Scan join QR code" data-testid="qr-scan">
      {err ? <p className="error">{err}</p> : <video ref={video} playsInline muted className="qr-video" />}
      {!err && <p className="muted">Point the camera at the QR code on the DM's screen.</p>}
      <button type="button" className="secondary" onClick={props.onClose}>Close</button>
    </div>
  );
}
