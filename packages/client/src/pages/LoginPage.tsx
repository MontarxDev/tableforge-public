import { useState } from "react";
import { api, setToken } from "../api";

/** Normalize a typed join code to the /j/CODE path (4–12 letters or digits). */
export function joinCodePath(raw: string): string | null {
  const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 4 || code.length > 12) return null;
  return `/j/${code}`;
}

export function LoginPage({ onAuthed, compact }: { onAuthed: () => void; compact?: boolean }) {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [joinErr, setJoinErr] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const path = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const body =
        mode === "register"
          ? { email, password, displayName }
          : { email, password };
      const res = await api<{ token: string }>(path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setToken(res.token);
      onAuthed();
    } catch (err: any) {
      setError(err.message);
    }
  }

  function goJoin(e: React.FormEvent) {
    e.preventDefault();
    const path = joinCodePath(joinCode);
    if (!path) {
      setJoinErr("Enter the 6-letter code from the host's table or QR link.");
      return;
    }
    setJoinErr("");
    window.location.assign(path);
  }

  return (
    <div className={compact ? "auth-shell compact" : "layout auth-shell"}>
      {!compact && (
        <section className="login-hero" aria-label="Tableforge">
          <div className="login-hero-art" aria-hidden="true" />
          <div className="login-hero-copy">
            <div className="login-kicker">Your table · your rules · your story</div>
            <h1 className="tf-wordmark">Tableforge</h1>
            <p className="lede">
              A local AI dungeon master that feels like a crafted table — official SRD rules, your canon honored.
            </p>
            <p className="muted login-guest-hint">Joining a friend's game? Enter the 6-letter code below, or scan their QR code — no account needed.</p>
          </div>
        </section>
      )}
      <div className="auth-stack">
      <form className="panel auth-card" onSubmit={goJoin} data-testid="join-code-card">
        <h2 className="login-join-title">Joining a game?</h2>
        <label>
          Enter the 6-letter code
          <input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            name="join-code"
            placeholder="e.g. AB3K7Q…"
            maxLength={12}
            aria-label="Enter the 6-letter code"
          />
        </label>
        {joinErr && <p className="error">{joinErr}</p>}
        <button type="submit">Join table</button>
      </form>
      <form className="panel auth-card" onSubmit={submit}>
        <p className="muted login-host-kicker">Hosting a game?</p>
        <div className="mode-tabs">
          <button
            type="button"
            className={mode === "register" ? "" : "secondary"}
            aria-pressed={mode === "register"}
            onClick={() => setMode("register")}
          >
            Register
          </button>
          <button
            type="button"
            className={mode === "login" ? "" : "secondary"}
            aria-pressed={mode === "login"}
            onClick={() => setMode("login")}
          >
            Sign in
          </button>
        </div>
        {mode === "register" && (
          <label>
            Display name
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </label>
        )}
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete={mode === "login" ? "username" : "email"} name="email" spellCheck={false} />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            name="password"
          />
        </label>
        <p className="muted" style={{ fontSize: "0.85rem" }}>
          {mode === "register"
            ? "Any email works; it never leaves this computer."
            : "Accounts stay on your host. No cloud account required for local play."}
        </p>
        {error && <p className="error">{error}</p>}
        <button type="submit">{mode === "register" ? "Create account" : "Sign in"}</button>
      </form>
      </div>
    </div>
  );
}
