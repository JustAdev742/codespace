import { useEffect, useRef, useState } from "react";
import type { MatchResult } from "../../sim/scoring";
import { UNLOCKS, ROLE_INFO } from "../../sim/missions";
import type { UnlockId } from "../../sim/types";
import { audio } from "../lib/audio";
import { commendationById } from "../lib/commendations";
import { awardFor, levelOf, load, recordCrewResult, type Award } from "../lib/store";
import { Key, Led, Meter, fmtSecs, fmtTime } from "../ui/common";
import { ReplayPanel } from "./ReplayPanel";
import { NightOnCamera } from "./Evidence";
import { reelFor } from "../lib/evidence";
import { liveStreak, readDaily } from "../lib/daily";
import { share, shareText, type ShareOutcome } from "../lib/share";
import { Ribbon } from "./Record";

const REASON: Record<string, string> = {
  intercepted: "Crew intercepted",
  abandoned: "Heist abandoned",
  held: "Held until dawn",
  contained: "Crew contained",
  extracted: "Crew escaped with the target",
};

export interface ResultsProps {
  result: MatchResult;
  granted: UnlockId[];
  onNext?: () => void;
  nextLabel?: string;
  onRetry?: () => void;
  onMenu: () => void;
  menuLabel?: string;
  levelUp?: string | null;
  /** whose side the debrief is written for (multiplayer crew players see the job from the other side) */
  perspective?: "operator" | "crew";
  /** shown under the buttons, e.g. "Waiting for the host" */
  note?: string;
  /** the night was today's Daily Shift */
  daily?: { number: number; date: string };
}

/** The debrief's numbers run up to their values, unless motion is turned down. */
function calm(): boolean {
  return load().settings.reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** `to`, reached from `from` over `ms` after `delay`, easing out. */
function useRun(from: number, to: number, ms: number, delay = 0): number {
  const [v, setV] = useState(() => (calm() ? to : from));
  useEffect(() => {
    if (calm() || from === to) {
      setV(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now() + delay;
    const frame = (now: number) => {
      const u = Math.max(0, Math.min(1, (now - t0) / ms));
      setV(from + (to - from) * (1 - (1 - u) ** 3));
      if (u < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [from, to, ms, delay]);
  return v;
}

function Count({ to, ms = 700 }: { to: number; ms?: number }) {
  const v = useRun(0, to, ms, 150);
  // the real value is what a screen reader gets; the running digits are for the eye
  return (
    <>
      <span aria-hidden="true">{Math.round(v)}</span>
      <span className="sr-only">{to}</span>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`v ${tone ?? ""}`}>{typeof value === "number" ? <Count to={value} /> : value}</div>
    </div>
  );
}

/** The operator's XP filling from where it stood to where the night left it, through any promotion. */
function XpStrip({ award, gained }: { award: Award; gained: number }) {
  const xp = useRun(award.xpBefore, award.xpAfter, Math.min(2200, 900 + gained * 2), 500);
  const lv = levelOf(Math.round(xp));
  const before = levelOf(award.xpBefore);
  const after = levelOf(award.xpAfter);
  const promoted = after.level > before.level && lv.level === after.level;
  const told = useRef(false);
  useEffect(() => {
    if (promoted && !told.current) {
      told.current = true;
      if (!calm()) audio.play("notice");
    }
  }, [promoted]);
  return (
    <div className={`xp-strip${promoted ? " promoted" : ""}`}>
      <div className="who">
        <span className="label">Level {lv.level}</span>
        <strong>{lv.rank}</strong>
      </div>
      <div className="bar">
        <Meter value={lv.next ? lv.into / lv.next : 1} label="Experience to next rank" color="var(--amber)" />
        <small className="readout">{lv.next === null ? `${Math.round(xp)} XP · top rank` : `${lv.into} / ${lv.next} XP to the next rank`}</small>
      </div>
      <span className="gain readout">+{gained} XP</span>
      {after.level > before.level && (
        // in the layout from the start, so nothing below jumps when the bar gets there
        <p className="promo" role="status" style={promoted ? undefined : { visibility: "hidden" }}>
          Promoted: Level {after.level}, {after.rank}
        </p>
      )}
    </div>
  );
}

/** Commendations the night earned, pinned on one after another. */
function Earned({ ids }: { ids: string[] }) {
  const list = ids.map((id) => commendationById(id)).filter((c) => !!c);
  useEffect(() => {
    if (!list.length || calm()) return;
    const timers = list.map((_, i) => window.setTimeout(() => audio.play("relay"), 500 + i * 380));
    return () => timers.forEach((t) => window.clearTimeout(t));
    // once, for the night this debrief is about
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!list.length) return null;
  return (
    <section className="earned-panel" aria-labelledby="earned-h">
      <h2 id="earned-h">{list.length === 1 ? "Commendation awarded" : `${list.length} commendations awarded`}</h2>
      <ul className="earned-list">
        {list.map((c, i) => (
          <li key={c.id} style={{ ["--i" as string]: i }}>
            <Ribbon c={c} size="lg" />
            <span>
              <strong>{c.name}</strong>
              <span className="req">{c.text}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Results({ result: r, granted, onNext, nextLabel, onRetry, onMenu, menuLabel, levelUp, perspective = "operator", note, daily }: ResultsProps) {
  const d = r.detection;
  const crewSide = perspective === "crew";
  const good = crewSide ? !r.won : r.won;
  const headline = crewSide ? (r.won ? "JOB BLOWN" : "CLEAN GETAWAY") : r.won ? "BUILDING SECURE" : "BREACH";
  // what recording this night earned. A night at the desk is recorded before the debrief opens;
  // a job as the crew is recorded here, once, since nothing else keeps the crew's record.
  const [award, setAward] = useState<Award | undefined>(() => awardFor(r));
  useEffect(() => {
    if (crewSide) setAward(recordCrewResult(r));
  }, [r, crewSide]);
  // the Daily Shift's record as it stands now that this night is in it
  const [dailyRec] = useState(() => (daily ? readDaily() : null));
  const streak = dailyRec && daily ? liveStreak(dailyRec, daily.date) : 0;
  const best = dailyRec && daily ? dailyRec.results[daily.date] : undefined;
  const [shared, setShared] = useState<ShareOutcome | null>(null);
  const onShare = async () => {
    const reel = reelFor(r);
    const text = shareText(r, { building: reel?.building, place: reel?.place, target: reel?.target, daily: daily ? { number: daily.number, streak } : undefined, url: window.location.origin + window.location.pathname });
    setShared(await share(text));
  };
  return (
    <main className="screen">
      <div className="screen-inner results">
        <div className={`verdict ${good ? "win" : "loss"}`}>
          <span className="icon">
            <Led color={good ? "green" : "red"} />
          </span>
          <div>
            <p className="label">
              {r.title} · {r.difficulty} · {fmtTime(r.duration)}
            </p>
            <h1 className="big">{headline}</h1>
            <p style={{ margin: "4px 0 0" }}>
              <strong>{REASON[r.outcome.reason] ?? r.outcome.reason}.</strong> {r.outcome.summary}
            </p>
          </div>
          <div style={{ textAlign: "center" }}>
            <div className={`grade rating-badge ${r.rating}`} style={{ width: 84, height: 84, fontSize: 56 }} aria-label={`Rating ${r.rating}`}>
              {r.rating}
            </div>
            <div className="readout" style={{ marginTop: 6 }}>
              {crewSide ? (
                "Operator rating"
              ) : (
                <>
                  <Count to={r.score} ms={900} /> pts · <span className="t-amber">+{r.xp} XP</span>
                </>
              )}
            </div>
          </div>
        </div>

        {!crewSide && award?.side === "operator" && <XpStrip award={award} gained={r.xp} />}
        {award && <Earned ids={award.commendations} />}
        {levelUp && !(award?.side === "operator") && (
          <div className="unlock-card">
            <Led color="amber" />
            <div>
              <strong>Promoted: {levelUp}</strong>
            </div>
          </div>
        )}
        {granted.map((u) => (
          <div key={u} className="unlock-card">
            <Led color="green" />
            <div>
              <strong style={{ fontFamily: "var(--font-label)", fontSize: 18 }}>New equipment: {UNLOCKS[u].name}</strong>
              <div className="dim">{UNLOCKS[u].text}</div>
            </div>
          </div>
        ))}

        {daily && (
          <div className="daily-strip">
            <div>
              <div className="label">Daily Shift #{daily.number}</div>
              <strong>{streak > 1 ? `${streak}-day streak` : "Day one of a streak"}</strong>
            </div>
            <p className="dim">
              {best && best.score > r.score ? `Your best today is still ${best.score} points. ` : ""}
              Everyone plays this same night today. A new one opens at midnight UTC.
            </p>
          </div>
        )}

        {!crewSide && <NightOnCamera result={r} />}

        <div className="stat-grid">
          <Stat label="Spotted after entry" value={d.unseenSeconds === null ? "Never" : fmtSecs(d.unseenSeconds)} tone={d.unseenSeconds !== null && d.unseenSeconds < 45 ? "t-green" : ""} />
          <Stat label="Avg response" value={fmtSecs(d.avgResponse)} />
          <Stat label="Intruders tagged" value={d.detections} />
          <Stat label="Detained" value={`${r.apprehended}/${r.crew.length}`} tone={r.apprehended ? "t-green" : ""} />
          <Stat label="Escaped" value={r.escaped} tone={r.escaped ? "t-red" : ""} />
          <Stat label="Loot extracted" value={r.crewOps.lootExtracted} tone={r.crewOps.lootExtracted ? "t-red" : "t-green"} />
          <Stat
            label={r.security.policeCalledAt !== null && r.security.policeVerified ? "Police called (verified)" : "Police called"}
            value={r.security.policeCalledAt === null ? "No" : fmtTime(r.security.policeCalledAt)}
          />
          <Stat label="False IDs" value={d.falseIds} tone={d.falseIds ? "t-amber" : ""} />
          <Stat label="Doors locked" value={r.security.doorsLocked} />
          <Stat label="Overrides used" value={r.security.overridesUsed} />
          <Stat label="Recorder down" value={`${Math.round(r.security.recorderDownSeconds)} s`} />
          <Stat label="Loops found" value={`${r.security.loopsFound}/${r.crewOps.camerasLooped}`} />
        </div>

        {r.replay && r.replay.frames.length > 1 && <ReplayPanel replay={r.replay} perspective={perspective} />}

        {(r.moments?.length || r.bonuses?.length || r.lessons?.length || r.crewStyle) && (
          <div className="cols-2">
            {r.moments && r.moments.length > 0 && (
              <section className="panel" aria-labelledby="moments-h">
                <h2 id="moments-h">How the night went</h2>
                <ul className="timeline">
                  {r.moments.map((m, i) => (
                    <li key={i}>
                      <span className="readout dim">{fmtTime(m.t)}</span>
                      <span>
                        {/* good and bad turn around when you played the crew */}
                        <Led color={m.tone === "note" ? "amber" : (m.tone === "good") !== crewSide ? "green" : "red"} /> {m.text}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="panel" aria-labelledby="notes-h">
              <h2 id="notes-h">Debrief notes</h2>
              {r.crewStyle && (
                <p style={{ fontSize: 13, margin: "0 0 10px" }}>
                  <span className="label">The crew's style</span>
                  <br />
                  <b>{r.crewStyle.label}.</b> {r.crewStyle.blurb.charAt(0).toUpperCase() + r.crewStyle.blurb.slice(1)}
                </p>
              )}
              {r.bonuses && r.bonuses.length > 0 && (
                <>
                  <span className="label">Bonuses</span>
                  <ul className="obj-list">
                    {r.bonuses.map((b) => (
                      <li key={b.id}>
                        <Led color="green" />
                        <span>{b.text}</span>
                        <span className="readout dim">+{b.points}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {!crewSide && r.lessons && r.lessons.length > 0 && (
                <>
                  <span className="label">For next time</span>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13 }}>
                    {r.lessons.map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>
        )}

        <div className="cols-2">
          <section className="panel">
            <h2>Objectives</h2>
            <ul className="obj-list">
              {r.objectives.map((o) => (
                <li key={o.id}>
                  <Led color={o.state === "done" ? "green" : "red"} />
                  <span>
                    {o.text}
                    {o.detail && <small className="dim" style={{ display: "block" }}>{o.detail}</small>}
                  </span>
                  <span className="readout dim">{o.state === "done" ? `+${o.xp}` : "0"}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel">
            <h2>The crew</h2>
            <ul className="obj-list">
              {r.crew.map((c) => (
                <li key={c.name}>
                  <Led color={c.status === "apprehended" ? (crewSide ? "red" : "green") : c.status === "escaped" ? (crewSide ? "green" : "red") : "amber"} />
                  <span>
                    {c.name}, {ROLE_INFO[c.role].title}
                    {c.controller === "human" ? " (player)" : ""}
                    <small className="dim" style={{ display: "block" }}>
                      {c.status}
                      {c.tagged ? " · tagged" : " · never identified"}
                      {c.loot ? ` · carrying ${c.loot}` : ""}
                    </small>
                  </span>
                  <span />
                </li>
              ))}
            </ul>
            <p style={{ fontSize: 13, margin: "10px 0 0" }}>
              <span className="label">Their plan</span>
              <br />
              In through <b>{r.plan.entry}</b>, out through <b>{r.plan.exit}</b>.{r.plan.reasons.length ? ` ${r.plan.reasons.join(" ")}` : ""}
            </p>
          </section>
          <section className="panel">
            <h2>What they did</h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
              <li>
                Cameras exploited: {r.crewOps.camerasExploited.length ? r.crewOps.camerasExploited.join(", ") : "none"} ({r.crewOps.camerasLooped} looped,{" "}
                {r.crewOps.camerasObscured} covered)
              </li>
              <li>Systems disabled: {r.crewOps.systemsDisabled.length ? r.crewOps.systemsDisabled.join(", ") : "none"}</li>
              <li>
                Doors breached {r.crewOps.doorsBreached}, hacked {r.crewOps.doorsHacked} · robots disabled {r.crewOps.robotsDisabled}
              </li>
              <li>
                Loot taken {r.crewOps.lootTaken}, extracted {r.crewOps.lootExtracted}
              </li>
            </ul>
            {r.learned.length > 0 && (
              <>
                <h2 style={{ marginTop: 12 }}>{crewSide ? "What the crew learned about the operator" : "What they learned about you"}</h2>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }} className="t-amber">
                  {r.learned.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <section className="panel">
            <h2>Timeline</h2>
            <ul className="timeline">
              {r.timeline.slice(0, 14).map((e, i) => (
                <li key={i}>
                  <span className="readout dim">{fmtTime(e.t)}</span>
                  <span className={e.sev === "critical" ? "t-red" : ""}>{e.text}</span>
                </li>
              ))}
              {r.timeline.length === 0 && <li className="dim">A quiet night.</li>}
            </ul>
            {r.topFeeds.length > 0 && (
              <p style={{ fontSize: 13, margin: "10px 0 0" }}>
                <span className="label">Most watched</span>
                <br />
                {r.topFeeds.map((f) => `${f.id} ${fmtTime(f.seconds)}`).join(" · ")}
              </p>
            )}
          </section>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {onNext && (
            <Key variant="primary" size="lg" onClick={onNext}>
              {nextLabel ?? "Continue"}
            </Key>
          )}
          {onRetry && (
            <Key size="lg" onClick={onRetry}>
              Retry
            </Key>
          )}
          {!crewSide && (
            <Key size="lg" onClick={onShare}>
              Share result
            </Key>
          )}
          <Key size="lg" variant="ghost" onClick={onMenu}>
            {menuLabel ?? "Main menu"}
          </Key>
        </div>
        <p className="dim share-note" role="status">
          {shared === "copied" ? "Copied. Paste it anywhere." : shared === "shared" ? "Shared." : shared === "failed" ? "This browser would not share or copy it." : ""}
        </p>
        {note && <p className="dim">{note}</p>}
      </div>
    </main>
  );
}
