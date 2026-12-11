// Account screen: sign up, sign in, and the signed-in view (sync state, sync
// now, sign out, delete account). When this device and the account hold
// different progress it asks which to keep.

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Dialog, Key, Led, Seg } from "../ui/common";
import { ApiError } from "./api";
import { syncLabel } from "./AccountChip";
import { clearNotice, deleteAccount, resolveConflict, signIn, signOut, signUp, startAccountSync, syncNow, type AccountState, type ConflictChoice } from "./sync";
import type { SaveSummary } from "./merge";
import { useAccount } from "./useAccount";
import "./account.css";

const NAME_RE = /^[A-Za-z0-9_-]{3,20}$/;

/** "just now", "5 min ago", "3 h ago", or the date. */
function ago(at: number | null, now = Date.now()): string {
  if (!at) return "Not yet";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

export function AccountScreen({ onBack }: { onBack: () => void }) {
  const a = useAccount();
  useEffect(() => startAccountSync(), []);
  return (
    <main className="screen">
      <div className="screen-inner acct">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Back
        </Key>
        <h1 className="title">Account</h1>
        <p className="lede">Keep your progress in the cloud to carry on from another device, and put your scores on the leaderboards. The game plays the same without one.</p>
        {a.username ? <SignedIn a={a} /> : <SignInOrUp notice={a.notice} />}
      </div>
    </main>
  );
}

// ------------------------------------------------------------------ signed out
function SignInOrUp({ notice }: { notice: string | null }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const up = mode === "up";

  useEffect(() => {
    if (!busy) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, [busy]);

  const switchTo = (m: "in" | "up") => {
    setMode(m);
    setError(null);
    setPw2("");
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const username = name.trim();
    if (up && !NAME_RE.test(username)) {
      setError("Pick a username of 3 to 20 letters, digits, underscores or hyphens.");
      return nameRef.current?.focus();
    }
    if (!username || !pw) {
      setError(`Enter your username and password.`);
      return (username ? pwRef.current : nameRef.current)?.focus();
    }
    if (up && pw.length < 8) {
      setError("Use a password of at least 8 characters.");
      return pwRef.current?.focus();
    }
    if (up && pw !== pw2) {
      setError("The two passwords do not match.");
      return pwRef.current?.focus();
    }
    setBusy(true);
    setError(null);
    try {
      await (up ? signUp : signIn)(username, pw);
      setPw("");
      setPw2("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      if (err instanceof ApiError && err.status === 401) pwRef.current?.select();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="acct-layout">
      <section className="panel acct-card" aria-labelledby="acct-form-title">
        <h2 id="acct-form-title">{up ? "Create an account" : "Sign in"}</h2>
        <Seg
          label="Sign in or create an account"
          value={mode}
          onChange={switchTo}
          options={[
            { value: "in", label: "Sign in" },
            { value: "up", label: "Create account" },
          ]}
        />
        {notice && (
          <p className="acct-notice" role="status">
            <span>{notice}</span>
            <button type="button" className="key sm ghost" onClick={clearNotice}>
              Dismiss
            </button>
          </p>
        )}
        <form className="acct-form" onSubmit={submit} noValidate>
          <div className="acct-field">
            <label htmlFor="acct-name">Username</label>
            <input
              id="acct-name"
              ref={nameRef}
              className="text-input"
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={20}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-describedby={up ? "acct-name-hint" : undefined}
              aria-invalid={error && !name.trim() ? true : undefined}
            />
            {up && (
              <p className="acct-hint" id="acct-name-hint">
                3 to 20 letters, digits, underscores or hyphens. It shows on the leaderboards.
              </p>
            )}
          </div>
          <div className="acct-field">
            <label htmlFor="acct-pw">Password</label>
            <div className="acct-pw">
              <input
                id="acct-pw"
                ref={pwRef}
                className="text-input"
                type={show ? "text" : "password"}
                name={up ? "new-password" : "current-password"}
                autoComplete={up ? "new-password" : "current-password"}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={200}
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                aria-describedby={up ? "acct-pw-hint" : undefined}
              />
              <button type="button" className="key sm" aria-pressed={show} onClick={() => setShow(!show)}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
            {up && (
              <p className="acct-hint" id="acct-pw-hint">
                At least 8 characters. There is no email, so a lost password cannot be reset.
              </p>
            )}
          </div>
          {up && (
            <div className="acct-field">
              <label htmlFor="acct-pw2">Confirm password</label>
              <input
                id="acct-pw2"
                className="text-input"
                type={show ? "text" : "password"}
                name="confirm-password"
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={200}
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
              />
            </div>
          )}
          {error && (
            <p className="acct-error" role="alert" id={errId}>
              {error}
            </p>
          )}
          <div className="acct-actions">
            <Key variant="primary" size="lg" type="submit" disabled={busy} sfx={null}>
              {busy ? "Working…" : up ? "Create account" : "Sign in"}
            </Key>
          </div>
          {busy && slow && (
            <p className="acct-wake" role="status">
              The server may be waking up. This can take up to a minute.
            </p>
          )}
        </form>
      </section>
      <aside className="acct-aside" aria-labelledby="acct-aside-title">
        <h2 id="acct-aside-title">What an account does</h2>
        <ul>
          <li>Saves your level, campaign, Endless record, commendations and settings to the cloud after every night, and loads them on any device you sign in on.</li>
          <li>Puts your best score for each campaign night, your deepest Endless night and your career XP on the leaderboards.</li>
          <li>Works offline: the game always plays from this device, and syncs when it can.</li>
        </ul>
        <h2>What is stored</h2>
        <ul>
          <li>Your username, a salted hash of your password (never the password), and your save file.</li>
          <li>No email address and nothing else about you. Deleting the account removes all of it.</li>
        </ul>
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ signed in
function SignedIn({ a }: { a: AccountState }) {
  const s = syncLabel(a);
  const now = useNow();
  const [syncing, setSyncing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const detail =
    a.phase === "offline" || a.phase === "error" ? (a.error ?? "") : a.phase === "conflict" ? "This device and your account have different progress." : null;

  return (
    <div className="acct" style={{ maxWidth: 760 }}>
      {a.conflict && <Conflict local={a.conflict.local} cloud={a.conflict.cloud} cloudUpdatedAt={a.conflict.cloudUpdatedAt} />}
      <section className="panel acct-card" aria-labelledby="acct-who">
        <div className="acct-who">
          <div>
            <div className="label">Signed in as</div>
            <h2 id="acct-who" className="acct-name">
              {a.username}
            </h2>
          </div>
          <span className="acct-status" role="status">
            <Led color={s.led} blink={s.blink} />
            {s.text}
          </span>
        </div>
        {a.notice && (
          <p className="acct-notice" role="status">
            <span>{a.notice}</span>
            <button type="button" className="key sm ghost" onClick={clearNotice}>
              Dismiss
            </button>
          </p>
        )}
        {detail && a.phase !== "conflict" && <p className="acct-error">{detail}</p>}
        <dl className="acct-facts">
          <dt>Last synced</dt>
          <dd>
            <time dateTime={a.lastSyncedAt ? new Date(a.lastSyncedAt).toISOString() : undefined}>{ago(a.lastSyncedAt, now)}</time>
          </dd>
          <dt>Leaderboards</dt>
          <dd>Scores are sent after each night</dd>
        </dl>
        <div className="acct-actions">
          <Key
            variant="primary"
            disabled={syncing || a.phase === "syncing" || a.phase === "conflict"}
            onClick={async () => {
              setSyncing(true);
              try {
                await syncNow();
              } finally {
                setSyncing(false);
              }
            }}
          >
            {syncing || a.phase === "syncing" ? "Syncing…" : "Sync now"}
          </Key>
          <Key
            disabled={signingOut}
            onClick={async () => {
              setSigningOut(true);
              try {
                await signOut();
              } finally {
                setSigningOut(false);
              }
            }}
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </Key>
          <Key variant="danger" onClick={() => setConfirm(true)}>
            Delete account
          </Key>
        </div>
        <p className="acct-hint">Signing out keeps your progress on this device.</p>
      </section>
      {confirm && <DeleteDialog name={a.username!} onClose={() => setConfirm(false)} />}
    </div>
  );
}

function Conflict({ local, cloud, cloudUpdatedAt }: { local: SaveSummary; cloud: SaveSummary; cloudUpdatedAt: number }) {
  const [busy, setBusy] = useState<ConflictChoice | null>(null);
  const pick = async (c: ConflictChoice) => {
    setBusy(c);
    try {
      await resolveConflict(c);
    } finally {
      setBusy(null);
    }
  };
  const row = (label: string, l: number, c: number, text: (n: number) => string = String) => (
    <tr>
      <th scope="row">{label}</th>
      <td className={l > c ? "better" : undefined}>{text(l)}</td>
      <td className={c > l ? "better" : undefined}>{text(c)}</td>
    </tr>
  );
  const when = (t: number) => (t ? new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
  return (
    <section className="acct-conflict" aria-labelledby="acct-conflict-title">
      <h2 id="acct-conflict-title">Two different saves</h2>
      <p className="acct-hint" style={{ color: "var(--text)" }}>
        This device and your account both have progress that the other does not. Choose what to keep. Nothing changes until you do.
      </p>
      <table className="acct-compare">
        <caption className="sr-only">This device compared with your account</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Progress</span>
            </th>
            <th scope="col">This device</th>
            <th scope="col">Account</th>
          </tr>
        </thead>
        <tbody>
          {row("Career XP", local.xp, cloud.xp, (n) => n.toLocaleString())}
          {row(`Nights cleared (of ${local.nightsTotal})`, local.nightsCleared, cloud.nightsCleared)}
          {row("Endless best", local.endlessBest, cloud.endlessBest)}
          {row("Commendations", local.commendations, cloud.commendations)}
          {row("Nights played", local.matches, cloud.matches)}
          <tr>
            <th scope="row">Last night played</th>
            <td>{when(local.lastPlayed)}</td>
            <td>{when(cloud.lastPlayed || cloudUpdatedAt)}</td>
          </tr>
        </tbody>
      </table>
      <div className="acct-choices">
        <div className="acct-choice">
          <Key variant="primary" disabled={!!busy} onClick={() => pick("merge")}>
            {busy === "merge" ? "Merging…" : "Merge both"}
          </Key>
          <p>Recommended. Keeps the best of each: the best score on every night, the highest totals, and every commendation and unlock from either side.</p>
        </div>
        <div className="acct-choice">
          <Key disabled={!!busy} onClick={() => pick("cloud")}>
            Use account save
          </Key>
          <p>Replaces the progress on this device with the account's.</p>
        </div>
        <div className="acct-choice">
          <Key disabled={!!busy} onClick={() => pick("local")}>
            Keep this device
          </Key>
          <p>Replaces the account's save with this device's.</p>
        </div>
      </div>
    </section>
  );
}

function DeleteDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go(e: FormEvent) {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(pw);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }
  return (
    <Dialog title="Delete this account?" onClose={onClose}>
      <form onSubmit={go} className="acct-form">
        <div className="acct-field acct-delete-input">
          <label htmlFor="acct-del-pw">Password for {name}</label>
          <input
            id="acct-del-pw"
            className="text-input"
            type="password"
            autoComplete="current-password"
            maxLength={200}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            aria-describedby="acct-del-hint"
          />
        </div>
        <p className="acct-hint" id="acct-del-hint">
          This deletes the account, its cloud save and its leaderboard entries for good. The progress on this device stays, and you can make a new account later.
        </p>
        {error && (
          <p className="acct-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions" style={{ marginTop: 4 }}>
          <Key variant="danger" type="submit" disabled={!pw || busy} sfx={null}>
            {busy ? "Deleting…" : "Delete account"}
          </Key>
          <Key variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Key>
        </div>
      </form>
    </Dialog>
  );
}
