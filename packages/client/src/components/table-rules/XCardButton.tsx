import { useEffect, useState } from "react";
import { api } from "../../api";

/**
 * The quiet X card on phones: one tap arms it, a second tap sends it. The AI steers away from the recent content
 * for the next few turns without asking why; the table only sees "the scene moves on" (never who tapped).
 */
export function XCardButton(props: { campaignId: string }) {
  const [armed, setArmed] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(false), 3500);
    return () => clearTimeout(t);
  }, [sent]);
  async function tap() {
    if (!armed) return setArmed(true);
    setArmed(false);
    try {
      await api(`/api/campaigns/${props.campaignId}/xcard`, { method: "POST" });
      setSent(true);
    } catch {
      /* offline: nothing to do */
    }
  }
  return (
    <button
      type="button"
      className={`tr-xcard${armed ? " armed" : ""}${sent ? " sent" : ""}`}
      onClick={tap}
      aria-label={armed ? "Tap again to skip this content" : sent ? "X card sent" : "X card: skip this content"}
      title="X card — skip this content, no questions asked"
    >
      <span aria-hidden>✕</span>
      <span className="tr-xcard-label">{armed ? "Skip this?" : sent ? "Moving on" : "X card"}</span>
    </button>
  );
}
