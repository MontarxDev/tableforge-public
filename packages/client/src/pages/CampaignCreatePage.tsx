import { useEffect, useState } from "react";
import { editionForCatalog, type AdventureSummary, type DmMode } from "@tableforge/shared";
import { api } from "../api";
import { DmModeSelector } from "../components/DmModeSelector";
import { BibleOutlinePanel } from "../components/BibleOutlinePanel";
import { ThemePicker } from "../components/ThemePicker";
import { useTheme } from "../components/ThemeProvider";
import { importCampaignFile } from "../components/backups/campaignFiles";
import { AdventurePicker } from "../components/adventures/AdventurePicker";
import "../components/backups/backups.css";
import "../components/tutorial/tutorial.css";

export function CampaignCreatePage({
  onCreated,
  onRulebooks,
}: {
  onCreated: (campaign: any, joinCode?: string) => void;
  /** Host computer only: open the Rulebooks page (books you own add species, spells and rules). */
  onRulebooks?: () => void;
}) {
  const { themeId, setThemeId } = useTheme();
  const [name, setName] = useState("");
  const [dmMode, setDmMode] = useState<DmMode>("ai_outline");
  const [outline, setOutline] = useState("");
  const [bible, setBible] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [catalogId, setCatalogId] = useState("dnd.srd51.ccby.v1");
  const [joinPreview, setJoinPreview] = useState<string | null>(null);
  const [mine, setMine] = useState<any[]>([]);
  const [cards, setCards] = useState<any[]>([]);
  const [adventure, setAdventure] = useState<AdventureSummary | null>(null);
  const [tutBusy, setTutBusy] = useState(false);
  const [tutAi, setTutAi] = useState(false);
  const [llmOk, setLlmOk] = useState(false);
  // null = not checked yet; false = the host answered and the local model is down.
  const [llmDown, setLlmDown] = useState<boolean | null>(null);
  useEffect(() => {
    api<{ llm?: { ok?: boolean } }>("/api/health")
      .then((h) => {
        setLlmOk(Boolean(h.llm?.ok));
        setLlmDown(h.llm?.ok === false);
      })
      .catch(() => {});
  }, []);
  async function startTutorial() {
    setTutBusy(true);
    setError("");
    try {
      const out = await api<{ campaign: any }>("/api/tutorial/start", { method: "POST", body: JSON.stringify({ narrator: tutAi ? "ai" : "scripted" }) });
      onCreated(out.campaign);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setTutBusy(false);
    }
  }

  useEffect(() => {
    api<{ cards: any[] }>("/api/home")
      .then((r) => setCards(r.cards ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    api<{ campaigns: any[] }>("/api/campaigns")
      .then((r) => setMine((r.campaigns ?? []).slice(-6).reverse()))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!themeId) setThemeId("gilded-tome");
  }, [themeId, setThemeId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setJoinPreview(null);
    try {
      const campaign = await api("/api/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name,
          catalogId,
          dmMode,
          themeId: themeId || "gilded-tome",
          outlineMarkdown: adventure ? undefined : outline,
          bibleMarkdown: adventure ? undefined : bible,
          adventureId: adventure?.id,
        }),
      });
      const jc = await api<{ code: string }>(`/api/campaigns/${campaign.id}/join-code`, {
        method: "POST",
      });
      setJoinPreview(jc.code);
      // brief reveal beat before navigating
      await new Promise((r) => setTimeout(r, 650));
      onCreated(campaign, jc.code);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<{ text: string; err?: boolean } | null>(null);
  async function importFile(f: File) {
    setImporting(true);
    setImportMsg(null);
    try {
      let r;
      try {
        r = await importCampaignFile(f);
      } catch (e: any) {
        if (e.status !== 409) throw e;
        if (!window.confirm("This campaign is already on this table. Import it as a separate copy?\n\n(To roll the existing one back instead, use Backups in its DM panel.)")) {
          setImportMsg(null);
          return;
        }
        r = await importCampaignFile(f, "copy");
      }
      setImportMsg({ text: `Imported “${r.name}”. Opening…` });
      const camp = await api(`/api/campaigns/${r.campaignId}`);
      onCreated(camp?.campaign ?? camp);
    } catch (e: any) {
      setImportMsg({ text: e.message, err: true });
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="layout create-shell">
      <header className="create-title">
        <p className="login-kicker">Your table · your rules · your story</p>
        <h1 className="tf-wordmark">Tableforge</h1>
      </header>
      {cards.length > 0 && (
        <section aria-label="Continue a table" data-testid="continue-cards">
          <h2 style={{ margin: "0 0 .6rem" }}>Continue</h2>
          <div className="continue-grid">
            {cards.slice(0, 6).map((k) => (
              <button
                key={k.id}
                type="button"
                className="continue-card"
                style={{ backgroundImage: `url(${k.artUrl})` }}
                onClick={() => onCreated(mine.find((m) => m.id === k.id) ?? { id: k.id, name: k.name, catalogId: k.catalogId })}
              >
                <span className="continue-role">{k.isDm ? "DM" : "Player"}</span>
                <span className="continue-body">
                  <span className="continue-title">{k.name}</span>
                  <span className="continue-meta">
                    {[k.adventureTitle, k.sceneTitle, k.party?.length ? k.party.join(", ") : null, `last played ${timeAgo(k.lastPlayedAt)}`].filter(Boolean).join(" · ")}
                  </span>
                  {(k.recap?.text || k.summary) && <span className="continue-recap">{k.recap?.text || k.summary}</span>}
                  <span className="continue-cta">Continue ▸</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <h1>New campaign</h1>
      <p className="lede">
        Start a table in a few steps: who runs the game, a name, and a mood. You can change the rest later.
      </p>
      <section className="tut-start" aria-label="Tutorial">
        <span className="tut-lantern" aria-hidden>
          <svg viewBox="0 0 24 24" width="26" height="26">
            <path d="M9 3h6M12 3v2M7.5 8h9l-1 10h-7z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            <path d="M12 10.5c1.4 1.5 1.6 2.7.9 3.8-.5.8-1.6.8-2 0-.5-1 .1-2.4 1.1-3.8z" fill="currentColor" />
            <path d="M8 21h8" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </span>
        <div className="tut-start-main">
          <b>New to tabletop roleplaying?</b>
          <span>Try a 15-minute guided adventure, “The Lantern at Mossford”: pick a ready-made hero and learn checks, spells, a small fight, resting and loot as you play.</span>
          {llmOk && (
            <label className="tut-start-ai">
              <input type="checkbox" checked={tutAi} onChange={(e) => setTutAi(e.target.checked)} /> Let the AI DM voice the characters (the lessons stay scripted)
            </label>
          )}
        </div>
        <button type="button" className="btn-primary" onClick={startTutorial} disabled={tutBusy}>
          {tutBusy ? "Lighting the lantern…" : "Try a tutorial"}
        </button>
      </section>
      <div className="panel my-tables" aria-label="Your tables">
        {mine.length > 0 && <div className="muted">Your tables</div>}
        {mine.map((c) => (
          <button key={c.id} type="button" className="secondary" onClick={() => onCreated(c)}>
            <span>{c.name}</span>
            <small>{editionForCatalog(c.catalogId) === "2014" ? "2014 rules" : "2024 rules"} · open</small>
          </button>
        ))}
        <div className="bk-import">
          <label tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.currentTarget.querySelector("input") as HTMLInputElement)?.click()}>
            <input
              type="file"
              accept=".tfcampaign,application/gzip"
              hidden
              disabled={importing}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importFile(f);
              }}
            />
            <span aria-hidden="true">⤒</span> {importing ? "Importing…" : "Import a campaign file (.tfcampaign)"}
          </label>
          {importMsg && <small className={importMsg.err ? "error" : "muted"} role="status">{importMsg.text}</small>}
        </div>
      </div>
      <form className="panel" onSubmit={submit}>
        <DmModeSelector value={dmMode} onChange={setDmMode} />
        {llmDown && (
          <p className="create-llm-offline" role="status" data-testid="create-llm-offline">
            The AI DM isn&apos;t running on this PC right now. You can still create the table. Start Tableforge from its launcher (or run
            Ollama) before you play, and the AI will pick up from there. Dice, sheets and chat work without it.
          </p>
        )}
        <AdventurePicker
          value={adventure?.id ?? null}
          onChange={(a) => {
            // Name follows the adventure unless the DM typed their own.
            if (!name || name === adventure?.title) setName(a?.title ?? "");
            setAdventure(a);
          }}
        />
        <label>
          Campaign name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. The Lantern Road" maxLength={80} required />
        </label>
        <ThemePicker
          value={themeId}
          onChange={(id) => {
            setThemeId(id);
          }}
        />
        <details className="create-advanced">
          <summary>Advanced</summary>
          <label>
            Rules edition (locked for this campaign)
            <select className="tf-select" value={catalogId} onChange={(e) => setCatalogId(e.target.value)}>
              <option value="dnd.srd51.ccby.v1">D&amp;D 2014 rules — SRD 5.1 (CC-BY-4.0)</option>
              <option value="dnd.srd521.ccby.v1">D&amp;D 2024 rules — SRD 5.2.1 (CC-BY-4.0)</option>
            </select>
          </label>
          {onRulebooks && (
            <p className="muted" style={{ marginTop: 4 }}>
              Own more D&amp;D books? Add them in{" "}
              <button type="button" className="linkish" onClick={onRulebooks} data-testid="create-rulebooks-link">
                Rulebooks
              </button>{" "}
              and every campaign on that edition gets their species, spells and rules.
            </p>
          )}
        </details>
        {adventure && (
          <p className="adv-note">The adventure fills in the DM outline, canon and secrets for every DM mode. In the table, the DM taps <b>Begin adventure</b> — or just tell the AI DM you're ready.</p>
        )}
        {dmMode !== "ai_alone" && !adventure && (
        <div style={{ marginTop: 12 }}>
          <BibleOutlinePanel
            showBible={dmMode === "human_bible" || dmMode === "human_copilot"}
            outline={outline}
            bible={bible}
            onOutline={setOutline}
            onBible={setBible}
          />
        </div>
        )}
        {error && <p className="error">{error}</p>}
        {joinPreview && (
          <div className="join-reveal" role="status">
            <div className="muted">Your table join code</div>
            <div className="code">{joinPreview}</div>
            <div className="muted">Opening the table…</div>
          </div>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Forging table…" : "Create & get join code"}
        </button>
      </form>
    </div>
  );
}

function timeAgo(iso: string) {
  const t = new Date(iso).getTime();
  if (!t) return "recently";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
