import { npcShortName, speakersFromSegments, type VoiceSegment } from "@tableforge/shared";
import { RichText } from "../rules/RuleHelp";
import { useJournal } from "./useJournal";
import { FadeImg } from "./FadeImg";
import "./journal.css";

/** Voice markup (<npc name="…">…</npc>) is for the narrator voice system; never show it as text. */
export function stripVoiceTags(text: string): string {
  return String(text ?? "").replace(/<\/?_?npc\b[^>]*>/gi, "");
}

/**
 * DM narration with the speaking NPC's face beside their quoted lines (per paragraph), when the
 * NPC is in the journal. Falls back to plain rich text. Renders spans so it can live inside <p>.
 */
export function Narration(props: { text: string; segments?: VoiceSegment[] | null; ownerId?: string; maxPerKey?: number; size?: "chat" | "tv" }) {
  const { faces } = useJournal();
  const raw = String(props.text ?? "");
  const paras = raw.split(/\n+/).filter((p) => p.trim());
  const speakers = faces.length ? speakersFromSegments(paras, faces, props.segments) : [];
  const parts = faces.length ? paras.map((p, i) => ({ text: stripVoiceTags(p), who: speakers[i] })) : [];
  if (!parts.some((x) => x.who)) return <RichText text={stripVoiceTags(raw)} ownerId={props.ownerId} maxPerKey={props.maxPerKey} />;
  return (
    <>
      {parts.map((x, i) =>
        x.who ? (
          <span key={i} className={`npc-line ${props.size ?? "chat"}`}>
            <span className="npc-face" title={x.who.title}>
              {x.who.artUrl && <FadeImg src={x.who.artUrl} className="npc-face-img" loading="lazy" />}
              <span className="npc-face-name">{npcShortName(x.who.title)}</span>
            </span>
            <span className="npc-line-text">
              <RichText text={x.text} ownerId={props.ownerId ? `${props.ownerId}-${i}` : undefined} maxPerKey={props.maxPerKey} />
            </span>
          </span>
        ) : (
          <span key={i} className="narr-para">
            <RichText text={x.text} ownerId={props.ownerId ? `${props.ownerId}-${i}` : undefined} maxPerKey={props.maxPerKey} />
          </span>
        ),
      )}
    </>
  );
}
