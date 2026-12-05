import { useCallback, useEffect, useState } from "react";
import { hasMadeAHero } from "../../hasHero";
import "./install-prompt.css";

const DISMISS_KEY = "tf.pwa.installDismissed";
const IOS_TIP_KEY = "tf.pwa.iosTipDismissed";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function isStandalone(): boolean {
  if (typeof window === "undefined") return true;
  const mq = window.matchMedia?.("(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)");
  if (mq?.matches) return true;
  // iOS Safari
  return Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
}

function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const webkit = /WebKit/.test(ua);
  const chromeLike = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return iOS && webkit && !chromeLike;
}

/**
 * Subtle parchment chip: Android/Chrome beforeinstallprompt, or a one-time iOS
 * "Share → Add to Home Screen" tip. Hidden when already installed (standalone).
 */
export function InstallPrompt(props: { hidden?: boolean } = {}) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [showAndroid, setShowAndroid] = useState(false);
  const [showIos, setShowIos] = useState(false);
  const [heroReady, setHeroReady] = useState(() => hasMadeAHero());

  useEffect(() => {
    const sync = () => setHeroReady(hasMadeAHero());
    window.addEventListener("tf-hero-made", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("tf-hero-made", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    if (isStandalone()) return;
    try {
      if (localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      /* private mode */
    }

    const onBip = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setShowAndroid(true);
      setShowIos(false);
    };
    window.addEventListener("beforeinstallprompt", onBip);

    // iOS has no beforeinstallprompt — show Share tip once if not dismissed.
    let iosTimer: number | undefined;
    if (isIosSafari()) {
      try {
        if (localStorage.getItem(IOS_TIP_KEY) !== "1") {
          iosTimer = window.setTimeout(() => setShowIos(true), 1200);
        }
      } catch {
        iosTimer = window.setTimeout(() => setShowIos(true), 1200);
      }
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBip);
      if (iosTimer) window.clearTimeout(iosTimer);
    };
  }, []);

  const dismissAndroid = useCallback(() => {
    setShowAndroid(false);
    setDeferred(null);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);

  const dismissIos = useCallback(() => {
    setShowIos(false);
    try {
      localStorage.setItem(IOS_TIP_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);

  const install = useCallback(async () => {
    if (!deferred) return;
    try {
      await deferred.prompt();
      await deferred.userChoice;
    } catch {
      /* user dismissed system sheet */
    }
    setShowAndroid(false);
    setDeferred(null);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  }, [deferred]);

  if (props.hidden || isStandalone() || !heroReady || (!showAndroid && !showIos)) return null;

  if (showAndroid) {
    return (
      <aside className="pwa-install" role="status" aria-live="polite">
        <div className="pwa-install-copy">
          <strong>Install Tableforge</strong>
          <span>Add to your home screen for a full-screen app — join and play without the browser chrome.</span>
        </div>
        <div className="pwa-install-actions">
          <button type="button" onClick={() => void install()}>
            Install
          </button>
          <button type="button" className="secondary" onClick={dismissAndroid}>
            Not now
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="pwa-install pwa-install-ios" role="status" aria-live="polite">
      <div className="pwa-install-copy">
        <strong>Add to Home Screen</strong>
        <span>
          Tap <b>Share</b> <span aria-hidden="true">⌃</span> then <b>Add to Home Screen</b> for an app-like Tableforge.
        </span>
      </div>
      <div className="pwa-install-actions">
        <button type="button" className="secondary" onClick={dismissIos}>
          Got it
        </button>
      </div>
    </aside>
  );
}
