import { useEffect, useState } from "react";
import { abilityMod } from "@tableforge/shared";
import { api } from "../api";
import "../srd.css";

/** SRD build details for a character: species, background, proficiencies, spells and class features. */
export function CharacterSrdPanel(props: { character: any | null }) {
  const sheet = props.character?.sheet;
  const [names, setNames] = useState<Record<string, string>>({});
  const [features, setFeatures] = useState<{ level: number; name: string }[]>([]);

  useEffect(() => {
    if (!sheet?.catalogId) return;
    let alive = true;
    (async () => {
      const get = async (type: string, slug?: string | null) => {
        if (!slug) return null;
        try {
          return await api<any>(`/api/catalogs/${sheet.catalogId}/entities/${type}/${slug}`);
        } catch {
          return null;
        }
      };
      const [sp, bg, cls, ...spells] = await Promise.all([
        get("species", sheet.speciesSlug),
        get("background", sheet.backgroundSlug),
        get("class", sheet.classSlug),
        ...(sheet.spells ?? []).map((s: string) => get("spell", s)),
      ]);
      if (!alive) return;
      const n: Record<string, string> = {};
      if (sp) n.species = sp.name;
      if (bg) n.background = bg.name;
      if (cls) n.class = cls.name;
      for (const s of spells) if (s) n[`spell:${s.slug}`] = s.name;
      setNames(n);
      setFeatures(
        (cls?.data?.features ?? [])
          .filter((f: any) => (f.level ?? 1) <= (sheet.level ?? 1))
          .map((f: any) => ({ level: f.level ?? 1, name: f.name })),
      );
    })();
    return () => {
      alive = false;
    };
  }, [sheet?.catalogId, sheet?.speciesSlug, sheet?.backgroundSlug, sheet?.classSlug, sheet?.level, JSON.stringify(sheet?.spells ?? [])]);

  if (!sheet || !sheet.speciesSlug) return null;
  const pb = sheet.proficiencyBonus ?? 2;
  return (
    <details className="panel srd-summary">
      <summary>
        SRD build — {names.species ?? sheet.speciesSlug} {names.class ?? sheet.classSlug} {sheet.level}
      </summary>
      <p>
        Background: {names.background ?? sheet.backgroundSlug} · Proficiency Bonus +{pb} · Speed {sheet.speed ?? 30} ft. · Hit Die d
        {sheet.hitDie ?? "?"}
      </p>
      {sheet.savingThrows?.length > 0 && (
        <p>
          Saving throws:{" "}
          {sheet.savingThrows
            .map((a: string) => `${a.toUpperCase()} +${abilityMod(sheet.abilities?.[a] ?? 10) + pb}`)
            .join(", ")}
        </p>
      )}
      {sheet.skills?.length > 0 && <p>Skills: {sheet.skills.join(", ")}</p>}
      {sheet.feats?.length > 0 && <p>Feats: {sheet.feats.join(", ")}</p>}
      {sheet.spells?.length > 0 && <p>Spells: {sheet.spells.map((s: string) => names[`spell:${s}`] ?? s).join(", ")}</p>}
      {features.length > 0 && <p>Class features: {features.map((f) => f.name).join(", ")}</p>}
    </details>
  );
}
