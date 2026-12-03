import type { MatchResult } from "../../sim/scoring";
import { UNLOCKS, ROLE_INFO } from "../../sim/missions";
import type { UnlockId } from "../../sim/types";
import { Key, Led, fmtSecs, fmtTime } from "../ui/common";
import { ReplayPanel } from "./ReplayPanel";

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
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`v ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

export function Results({ result: r, granted, onNext, nextLabel, onRetry, onMenu, menuLabel, levelUp, perspective = "operator", note }: ResultsProps) {
  const d = r.detection;
  const crewSide = perspective === "crew";
  const good = crewSide ? !r.won : r.won;
  const headline = crewSide ? (r.won ? "JOB BLOWN" : "CLEAN GETAWAY") : r.won ? "BUILDING SECURE" : "BREACH";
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
              {crewSide ? "Operator rating" : <>{r.score} pts · <span className="t-amber">+{r.xp} XP</span></>}
            </div>
          </div>
        </div>

        {levelUp && (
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

        <div className="stat-grid">
          <Stat label="Spotted after entry" value={d.unseenSeconds === null ? "Never" : fmtSecs(d.unseenSeconds)} tone={d.unseenSeconds !== null && d.unseenSeconds < 45 ? "t-green" : ""} />
          <Stat label="Avg response" value={fmtSecs(d.avgResponse)} />
          <Stat label="Intruders tagged" value={`${d.detections}`} />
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
          <Key size="lg" variant="ghost" onClick={onMenu}>
            {menuLabel ?? "Main menu"}
          </Key>
        </div>
        {note && <p className="dim">{note}</p>}
      </div>
    </main>
  );
}
