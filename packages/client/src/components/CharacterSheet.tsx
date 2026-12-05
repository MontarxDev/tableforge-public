import { useRef, useState } from "react";
import { resolvePortraitUrl } from "@tableforge/shared";
import { PaperDoll } from "./hud/PaperDoll";
import { api } from "../api";

const ABIL_ORDER = ["str", "dex", "con", "int", "wis", "cha"] as const;

function mod(score: number): string {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : `${m}`;
}

export function CharacterSheet(props: {
  character: any | null;
  onDamage?: (delta: number) => void;
  onPortraitUploaded?: (sheet: any) => void;
  canUploadPortrait?: boolean;
}) {
  const ch = props.character;
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [err, setErr] = useState("");
  const [brokenStep, setBrokenStep] = useState(0); // 0 ok, 1 skip upload, 2 letter

  if (!ch) return <div className="panel muted">No character yet.</div>;
  const sheet = ch.sheet ?? ch;
  const abilities: Record<string, number> = sheet.abilities ?? {};
  const uploaded = (sheet.portraitUrl as string | null | undefined) || null;
  const displayUrl =
    brokenStep >= 2
      ? null
      : resolvePortraitUrl({
          portraitUrl: brokenStep >= 1 ? null : uploaded,
          speciesSlug: sheet.speciesSlug,
          raceSlug: sheet.raceSlug,
          classSlug: sheet.classSlug,
        });

  async function onFile(file: File | null) {
    if (!file || !ch?.id) return;
    setErr("");
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await api<{ sheet: any }>(`/api/characters/${ch.id}/portrait`, {
        method: "POST",
        body: fd,
      });
      setBrokenStep(0);
      props.onPortraitUploaded?.(res.sheet);
    } catch (e: any) {
      setErr(e.message ?? "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function generatePortrait() {
    if (!ch?.id) return;
    setErr("");
    setGenerating(true);
    try {
      const res = await api<{ sheet: any }>(`/api/characters/${ch.id}/portrait/generate`, { method: "POST", body: JSON.stringify({}) });
      setBrokenStep(0);
      props.onPortraitUploaded?.(res.sheet);
    } catch (e: any) {
      setErr(e.message ?? "Generation failed. You can upload a picture instead.");
    } finally {
      setGenerating(false);
    }
  }

  const initial = (ch.name || "?").trim().charAt(0).toUpperCase() || "?";

  return (
    <div className="panel cs-gilded cs-columns" data-testid="character-sheet">
      <div className="cs-col-left">
        <h3>{ch.name ?? "Character"}</h3>
        <p>
          {(sheet.speciesSlug || sheet.raceSlug) ? `${sheet.speciesSlug || sheet.raceSlug} · ` : ""}
          {sheet.classSlug} · L{sheet.level} · AC {sheet.ac}
        </p>
        <p>
          HP {sheet.currentHp}/{sheet.maxHp}
        </p>
        {Object.keys(abilities).length > 0 && (
          <div className="abil-grid" aria-label="Ability scores">
            {ABIL_ORDER.filter((k) => abilities[k] != null).map((k) => (
              <div key={k} className="abil-cell">
                <div className="key">{k}</div>
                <div className="val">{abilities[k]}</div>
                <div className="muted" style={{ fontSize: "0.75rem" }}>
                  {mod(Number(abilities[k]))}
                </div>
              </div>
            ))}
          </div>
        )}
        {props.onDamage && (
          <div className="row">
            <button type="button" className="secondary" onClick={() => props.onDamage?.(-1)}>
              -1 HP
            </button>
            <button type="button" className="secondary" onClick={() => props.onDamage?.(1)}>
              +1 HP
            </button>
          </div>
        )}
      </div>
      <div className="cs-col-center portrait-block">
        <PaperDoll
          portrait={(
            <div className="portrait-frame">
              {displayUrl ? (
                <img
                  key={displayUrl}
                  src={displayUrl}
                  alt={`${ch.name ?? "Character"} portrait`}
                  className="portrait-img"
                  onError={() => setBrokenStep((s) => Math.min(2, s + 1))}
                />
              ) : (
                <div className="portrait-placeholder" aria-hidden="true">
                  <span className="portrait-letter">{initial}</span>
                </div>
              )}
            </div>
          )}
          items={Array.isArray(sheet.inventory) ? sheet.inventory : []}
        />
        {props.canUploadPortrait !== false && ch.id && (
          <div className="portrait-actions">
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              hidden
              onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              className="secondary"
              disabled={uploading || generating}
              onClick={() => fileRef.current?.click()}
            >
              {uploading ? "Uploading…" : uploaded ? "Change portrait" : "Upload portrait"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={uploading || generating}
              data-testid="generate-portrait"
              onClick={() => void generatePortrait()}
            >
              {generating ? "Generating…" : "Generate portrait"}
            </button>
          </div>
        )}
        {err && (
          <p className="error" style={{ fontSize: "0.85rem" }}>
            {err}
          </p>
        )}
      </div>
    </div>
  );
}
