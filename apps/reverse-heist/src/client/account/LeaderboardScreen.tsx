// Leaderboards: one board per campaign night, Endless Night and career XP.
// The top twenty, with the signed-in player's own row highlighted (and their
// rank shown below the list when they are outside it).

import { Fragment, useEffect, useState } from "react";
import { MISSIONS } from "../../sim/missions";
import { Key, Seg } from "../ui/common";
import { api, ApiError, type BoardReply } from "./api";
import { currentToken, startAccountSync, syncSoon } from "./sync";
import { useAccount } from "./useAccount";
import "./account.css";

type Tab = "campaign" | "endless" | "xp";

const TABS: { value: Tab; label: string }[] = [
  { value: "campaign", label: "Campaign nights" },
  { value: "endless", label: "Endless Night" },
  { value: "xp", label: "Career XP" },
];

type View = { kind: "loading" } | { kind: "ready"; reply: BoardReply } | { kind: "error"; message: string; missing: boolean };

export function LeaderboardScreen({ onBack }: { onBack: () => void }) {
  const account = useAccount();
  const [tab, setTab] = useState<Tab>("campaign");
  const [mission, setMission] = useState(MISSIONS[0].id);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const boardId = tab === "campaign" ? `mission.${mission}` : tab;
  const who = account.username;

  useEffect(() => startAccountSync(), []);
  // a night just played should be on the board when it is opened
  useEffect(() => {
    if (who) void syncSoon();
  }, [who]);

  useEffect(() => {
    const ctl = new AbortController();
    setView({ kind: "loading" });
    api
      .board(boardId, currentToken(), ctl.signal)
      .then((reply) => !ctl.signal.aborted && setView({ kind: "ready", reply }))
      .catch((e) => {
        if (ctl.signal.aborted) return;
        const missing = e instanceof ApiError && e.status === 404;
        setView({
          kind: "error",
          missing,
          message: missing ? "The server does not have this board yet." : e instanceof ApiError ? e.message : "Could not load the board.",
        });
      });
    return () => ctl.abort();
  }, [boardId, reload, who]);

  const title = tab === "campaign" ? `Night ${MISSIONS.findIndex((m) => m.id === mission) + 1}: ${MISSIONS.find((m) => m.id === mission)?.title}` : tab === "endless" ? "Endless Night" : "Career XP";
  const unit = tab === "campaign" ? "Score" : tab === "endless" ? "Nights" : "XP";

  return (
    <main className="screen">
      <div className="screen-inner lb">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Back
        </Key>
        <h1 className="title">Leaderboards</h1>
        <p className="lede">The best of every signed-in operator. Scores are reported by each player's own game, so treat them as friendly competition.</p>
        <div className="lb-controls">
          <Seg label="Leaderboard" value={tab} options={TABS} onChange={setTab} />
          {tab === "campaign" && (
            <div className="lb-pick">
              <label htmlFor="lb-night">Night</label>
              <select id="lb-night" value={mission} onChange={(e) => setMission(e.target.value)}>
                {MISSIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.index + 1}. {m.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <section className="panel lb-card" aria-labelledby="lb-title" aria-busy={view.kind === "loading"}>
          <div className="lb-head">
            <h2 id="lb-title">{title}</h2>
            <button type="button" className="key sm ghost" onClick={() => setReload((n) => n + 1)} disabled={view.kind === "loading"}>
              Refresh
            </button>
          </div>
          <Body view={view} unit={unit} title={title} signedIn={!!who} onRetry={() => setReload((n) => n + 1)} />
        </section>
      </div>
    </main>
  );
}

function Body({ view, unit, title, signedIn, onRetry }: { view: View; unit: string; title: string; signedIn: boolean; onRetry: () => void }) {
  if (view.kind === "loading")
    return (
      <p className="lb-state" role="status">
        Loading the board…
      </p>
    );
  if (view.kind === "error")
    return (
      <div className="lb-state" role="alert">
        <p style={{ margin: 0 }}>{view.message}</p>
        {!view.missing && (
          <div className="acct-actions">
            <Key onClick={onRetry}>Try again</Key>
          </div>
        )}
      </div>
    );
  const { top, me } = view.reply;
  const meInTop = !!me && top.some((r) => r.rank === me.rank && r.name === me.name);
  if (!top.length)
    return (
      <p className="lb-state">
        No scores here yet. {signedIn ? "Play this one while signed in to be the first." : "Sign in from the main menu and play it to be the first."}
      </p>
    );
  return (
    <>
      <table className="lb-table">
        <caption className="sr-only">Top {top.length} for {title}</caption>
        <thead>
          <tr>
            <th scope="col" className="rank">
              Rank
            </th>
            <th scope="col">Operator</th>
            <th scope="col" className="num">
              {unit}
            </th>
          </tr>
        </thead>
        <tbody>
          {top.map((r) => {
            const mine = !!me && r.rank === me.rank && r.name === me.name;
            return (
              <tr key={`${r.rank}-${r.name}`} className={`${r.rank <= 3 ? "top-3" : ""}${mine ? " me" : ""}`} aria-current={mine ? "true" : undefined}>
                <td className="rank">{r.rank}</td>
                <td className="name">
                  {r.name}
                  {mine && <span className="lb-you">You</span>}
                </td>
                <td className="num">{r.value.toLocaleString()}</td>
              </tr>
            );
          })}
          {me && !meInTop && (
            <Fragment>
              <tr className="gap" aria-hidden="true">
                <td colSpan={3}>…</td>
              </tr>
              <tr className="me" aria-current="true">
                <td className="rank">{me.rank}</td>
                <td className="name">
                  {me.name}
                  <span className="lb-you">You</span>
                </td>
                <td className="num">{me.value.toLocaleString()}</td>
              </tr>
            </Fragment>
          )}
        </tbody>
      </table>
      <p className="lb-foot">
        {me ? `You are ${ordinal(me.rank)} of ${me.total.toLocaleString()}. ` : signedIn ? "You are not on this board yet. " : "Sign in to see where you rank. "}
        {top.length >= 20 ? "Showing the top 20." : null}
      </p>
    </>
  );
}

function ordinal(n: number): string {
  const v = n % 100;
  const s = ["th", "st", "nd", "rd"];
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}
