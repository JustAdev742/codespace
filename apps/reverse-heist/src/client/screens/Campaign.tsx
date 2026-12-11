import { MISSIONS, UNLOCKS, ROLE_INFO, CREW_NAMES, CHAPTERS, missionById } from "../../sim/missions";
import { getMapInfo } from "../../sim/maps";
import { SYSTEM_LABEL } from "../../sim/operator";
import { DIFFICULTIES, type Difficulty, type UnlockId } from "../../sim/types";
import { levelOf, missionUnlocked, update } from "../lib/store";
import { useSave } from "../lib/useSave";
import { Key, Led, Meter, Seg, fmtTime } from "../ui/common";
import { chaptersOf } from "./chapters";
import { PlanThumb, Pips } from "./PlanThumb";
import "./front.css";

export const DIFF_TEXT: Record<Difficulty, string> = {
  recruit: "Slower, clumsier crews. Police arrive sooner.",
  operator: "The intended experience.",
  veteran: "Sharper crews with better intel. Police take longer.",
  elite: "Professionals. They plan around you.",
};

export function DifficultyPicker() {
  const save = useSave();
  return (
    <div className="diff-pick">
      <Seg<Difficulty>
        label="Difficulty"
        value={save.settings.difficulty}
        onChange={(d) => update((s) => void (s.settings.difficulty = d))}
        options={DIFFICULTIES.map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1) }))}
      />
      <span className="dim" style={{ fontSize: 13, alignSelf: "center" }}>
        {DIFF_TEXT[save.settings.difficulty]}
      </span>
    </div>
  );
}

export function Campaign({ onBack, onPick }: { onBack: () => void; onPick: (id: string) => void }) {
  const save = useSave();
  const lv = levelOf(save.profile.xp);
  const chapters = chaptersOf(MISSIONS);
  const buildings = new Set(chapters.map((c) => c.mapId)).size;
  const next = MISSIONS.find((m) => missionUnlocked(save, m.index) && !save.campaign[m.id]?.completed);
  return (
    <main className="screen">
      <div className="screen-inner">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Menu
        </Key>
        <h1 className="title">Campaign</h1>
        <p className="lede">
          {MISSIONS.length} nights, {MISSIONS.length} crews{buildings > 1 ? `, in ${buildings} buildings` : ""}. Each shift brings something new online and a crew that has done its homework. Clear a shift to unlock the next and earn equipment for the console.
        </p>
        <div className="profile-strip">
          <span className="label">
            Level {lv.level} · {lv.rank}
          </span>
          <Meter value={lv.next ? lv.into / lv.next : 1} label="Experience" color="var(--amber)" />
          <DifficultyPicker />
        </div>
        <div className="chapters">
          {chapters.map((ch, ci) => {
            const info = getMapInfo(ch.mapId);
            const open = ch.missions.some((m) => missionUnlocked(save, m.index));
            const won = ch.missions.filter((m) => save.campaign[m.id]?.completed).length;
            // a chapter that spans buildings gets its own title above the first of them
            const meta = CHAPTERS.find((c) => c.id === ch.chapter);
            const intro = meta && meta.title !== info.name && chapters[ci - 1]?.chapter !== ch.chapter;
            return (
              <section key={`${ch.mapId}-${ci}`} className={`chapter ${open ? "" : "locked"}`} aria-labelledby={`ch-${ch.mapId}-${ci}`}>
                {intro && meta && (
                  <div className="chapter-intro">
                    <p className="chapter-kicker">Chapter {meta.id}</p>
                    <h2>{meta.title}</h2>
                    <p>{meta.blurb}</p>
                  </div>
                )}
                <div className="chapter-head">
                  <div>
                    <div className="chapter-kicker">
                      <span>
                        Chapter {ch.chapter} · night{ch.missions.length > 1 ? "s" : ""} {ch.missions[0].index + 1}
                        {ch.missions.length > 1 ? ` to ${ch.missions[ch.missions.length - 1].index + 1}` : ""}
                      </span>
                      {!open && <span className="chip">Locked</span>}
                    </div>
                    <h2 id={`ch-${ch.mapId}-${ci}`}>{info.name}</h2>
                    <p className="chapter-place">{info.place}</p>
                    <p className="chapter-blurb">{info.blurb}</p>
                    <div className="chapter-meta">
                      <span>Target: {info.target}</span>
                      <span>
                        {won} of {ch.missions.length} cleared
                      </span>
                      <Meter value={won / ch.missions.length} label={`${info.name} nights cleared`} color="var(--green)" />
                    </div>
                  </div>
                  <figure className="plan-wrap">
                    <PlanThumb mapId={ch.mapId} />
                    <figcaption>Plan of the building, target ringed</figcaption>
                  </figure>
                </div>
                <div className="missions">
                  {ch.missions.map((m) => {
                    const rec = save.campaign[m.id];
                    const unlocked = missionUnlocked(save, m.index);
                    const isNext = unlocked && !rec?.completed && next?.id === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`mission${isNext ? " next" : ""}`}
                        disabled={!unlocked}
                        onClick={() => onPick(m.id)}
                        aria-label={`Night ${m.index + 1}: ${m.title}${unlocked ? "" : " (locked)"}`}
                      >
                        {isNext && <span className="badge-next">Next</span>}
                        <span className="idx">
                          NIGHT {String(m.index + 1).padStart(2, "0")} · {fmtTime(m.duration)} shift
                        </span>
                        <span className="t">{m.title}</span>
                        <p>{unlocked ? m.tagline : "Clear the previous night to unlock."}</p>
                        <span className="foot">
                          <Pips n={m.rating} label="Threat" />
                          {rec?.completed ? (
                            <span className={`rating-badge ${rec.bestRating ?? ""}`} title="Best rating">
                              {rec.bestRating ?? "✓"}
                            </span>
                          ) : rec?.attempts ? (
                            <span className="chip">{rec.attempts} tries</span>
                          ) : (
                            <span />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        <h2 className="label" style={{ marginTop: 28, fontSize: 14 }}>
          Console equipment
        </h2>
        <div className="stat-grid">
          {(Object.keys(UNLOCKS) as UnlockId[]).map((u) => {
            const has = save.unlocks.includes(u);
            const from = MISSIONS.find((m) => m.unlock === u);
            return (
              <div key={u} className="stat" style={{ opacity: has ? 1 : 0.6 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <Led color={has ? "green" : "off"} />
                  <strong style={{ fontFamily: "var(--font-label)", fontSize: 16 }}>{UNLOCKS[u].name}</strong>
                </div>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-2)" }}>{UNLOCKS[u].text}</p>
                {!has && from && <p className="dim" style={{ margin: "4px 0 0", fontSize: 12 }}>Clear {from.title}</p>}
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}

export function Briefing({ id, onBack, onStart, onPlan }: { id: string; onBack: () => void; onStart: () => void; onPlan?: () => void }) {
  const m = missionById(id)!;
  const save = useSave();
  const rec = save.campaign[m.id];
  return (
    <main className="screen">
      <div className="screen-inner">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Campaign
        </Key>
        <div className="briefing">
          <article className="dossier">
            <div className="meta">
              NIGHT {String(m.index + 1).padStart(2, "0")} · SHIFT {fmtTime(m.duration)} · THREAT <Pips n={m.rating} label="Threat" />
            </div>
            <h1>{m.title}</h1>
            {m.briefing.map((para, i) => (
              <p key={i}>{para}</p>
            ))}
            {m.intel.length > 0 && (
              <>
                <strong>Intelligence</strong>
                <ul>
                  {m.intel.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </>
            )}
            <strong>Expected crew</strong>
            <ul>
              {m.crew.map((r) => (
                <li key={r}>
                  <b>{ROLE_INFO[r].title}</b> ({CREW_NAMES[r]}): {ROLE_INFO[r].blurb}
                </li>
              ))}
            </ul>
          </article>
          <div className="brief-side">
            {m.newSystems.length > 0 && (
              <section className="panel">
                <h2>New tonight</h2>
                <ul className="sys-list">
                  {m.newSystems.map((s) => (
                    <li key={s.system}>
                      <strong>{s.label}</strong>
                      <p>{s.how}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="panel">
              <h2>Objectives</h2>
              <ul className="obj-list">
                {m.objectives.map((o) => (
                  <li key={o.id}>
                    <Led color={o.optional ? "amber" : "red"} />
                    <span>
                      {o.text}
                      {o.optional && <span className="dim"> (optional)</span>}
                    </span>
                    <span className="readout dim">{o.xp} XP</span>
                  </li>
                ))}
              </ul>
              {m.unlock && (
                <p style={{ margin: "10px 0 0", fontSize: 13 }}>
                  <span className="t-amber">Reward:</span> {UNLOCKS[m.unlock].name}. {UNLOCKS[m.unlock].text}
                </p>
              )}
            </section>
            <section className="panel">
              <h2>Systems online</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-2)" }}>{m.systems.map((s) => SYSTEM_LABEL[s]).join(" · ")}</p>
            </section>
            {m.tips.length > 0 && (
              <section className="panel">
                <h2>Shift notes</h2>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--text-2)" }}>
                  {m.tips.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </section>
            )}
            <section className="panel">
              <h2>Difficulty</h2>
              <DifficultyPicker />
              {m.useMemory && (
                <p style={{ margin: "10px 0 0", fontSize: 13 }} className="t-amber">
                  This crew studies you: it plans around the habits your past shifts revealed.
                </p>
              )}
            </section>
          </div>
          <div className="brief-actions">
            {onPlan && (
              <Key variant="primary" size="lg" onClick={onPlan} block>
                Plan the shift
              </Key>
            )}
            <Key size={onPlan ? undefined : "lg"} variant={onPlan ? undefined : "primary"} onClick={onStart} block>
              Start shift{rec?.attempts ? ` (attempt ${rec.attempts + 1})` : ""}
            </Key>
            {onPlan && <p className="hint">Planning is optional: choose your cameras, door settings and equipment, or go straight in.</p>}
          </div>
        </div>
      </div>
    </main>
  );
}
