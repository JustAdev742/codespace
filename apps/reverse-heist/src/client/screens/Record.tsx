// The service record: rank, career totals, commendations and the campaign
// record. Also exports the pieces the debrief reuses (ribbons, the list of
// commendations a night earned).

import type { CSSProperties } from "react";
import { MISSIONS } from "../../sim/missions";
import { COMMENDATIONS, GROUP_TITLE, type Commendation, type CommendationGroup } from "../lib/commendations";
import { LEVELS, RANKS, levelOf, type SaveData } from "../lib/store";
import { useSave } from "../lib/useSave";
import { Key, Meter, fmtSecs } from "../ui/common";
import "./record.css";

// Ribbon cloth. Muted on purpose: the bright status colours mean state everywhere else in the game.
const CLOTH = {
  brass: "#cfa84e",
  cream: "#e3dcc8",
  navy: "#263f5e",
  steel: "#44607c",
  maroon: "#7a2c33",
  plum: "#4d3158",
  forest: "#2c5a40",
  slate: "#56626b",
  coal: "#191d20",
  rust: "#a8592f",
  teal: "#27686c",
};
/** each group has its own cloths, so a rack reads as families */
const BASE: Record<CommendationGroup, string[]> = {
  desk: [CLOTH.navy, CLOTH.forest, CLOTH.steel],
  career: [CLOTH.maroon, CLOTH.plum, CLOTH.rust],
  crew: [CLOTH.coal, CLOTH.slate],
  online: [CLOTH.teal],
};
const BRIGHT = [CLOTH.brass, CLOTH.cream];
const ACCENT = [CLOTH.rust, CLOTH.cream, CLOTH.brass, CLOTH.maroon, CLOTH.teal, CLOTH.coal];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Each commendation's own stripes, the same every time, on one of its group's cloths. */
function cloth(c: Commendation): string {
  const h = hash(c.id);
  const bases = BASE[c.group];
  const base = bases[(h >>> 5) % bases.length];
  const a = BRIGHT[(h >>> 11) % BRIGHT.length];
  let b = ACCENT[(h >>> 15) % ACCENT.length];
  if (b === a || b === base) b = a === CLOTH.brass ? CLOTH.cream : CLOTH.brass;
  const bands = (...stops: [string, number][]) => {
    let at = 0;
    const out: string[] = [];
    for (const [col, to] of stops) {
      out.push(`${col} ${at}% ${to}%`);
      at = to;
    }
    return `linear-gradient(90deg, ${out.join(", ")})`;
  };
  switch (h % 5) {
    case 0: // one broad stripe
      return bands([base, 36], [a, 64], [base, 100]);
    case 1: // edged, with a pinstripe
      return bands([a, 13], [base, 44], [b, 56], [base, 87], [a, 100]);
    case 2: // halves framed by the accent
      return bands([b, 24], [a, 30], [base, 70], [a, 76], [b, 100]);
    case 3: // two stripes
      return bands([base, 20], [a, 32], [base, 68], [a, 80], [base, 100]);
    default: // three pinstripes
      return bands([base, 26], [a, 33], [base, 46], [b, 54], [base, 67], [a, 74], [base, 100]);
  }
}

export function Ribbon({ c, state = "earned", size }: { c: Commendation; state?: "earned" | "locked" | "classified"; size?: "lg" }) {
  const style: CSSProperties | undefined = state === "earned" ? { background: cloth(c) } : undefined;
  return <span className={`ribbon ${state}${size ? " " + size : ""}`} style={style} aria-hidden="true" />;
}

function when(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function hours(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

function CommendationCard({ c, save }: { c: Commendation; save: SaveData }) {
  const at = save.commendations[c.id];
  const earned = at !== undefined;
  const classified = !earned && !!c.hidden;
  const p = !earned && !classified && c.progress ? c.progress(save) : null;
  return (
    <li className={`comm ${earned ? "earned" : classified ? "classified" : "locked"}`}>
      <Ribbon c={c} state={earned ? "earned" : classified ? "classified" : "locked"} />
      <div className="comm-body">
        <strong>{classified ? "Classified" : c.name}</strong>
        <span className="req">{classified ? "Not everything is in the manual." : c.text}</span>
        {earned ? (
          <span className="got readout">Awarded {when(at)}</span>
        ) : p ? (
          <span className="prog">
            <Meter value={p.have / p.need} label={`${c.name} progress`} color="var(--text-3)" />
            <span className="readout">
              {p.have}/{p.need}
            </span>
          </span>
        ) : (
          <span className="got readout pending">{classified ? "Sealed" : "Not yet awarded"}</span>
        )}
      </div>
    </li>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="v">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

const GROUPS: CommendationGroup[] = ["desk", "career", "crew", "online"];
const MODE_NAME = { campaign: "Campaign", endless: "Endless Night", multiplayer: "Multiplayer" } as const;

export function ServiceRecord({ onBack }: { onBack: () => void }) {
  const save = useSave();
  const { profile: p, career: c } = save;
  const lv = levelOf(p.xp);
  const held = COMMENDATIONS.filter((k) => k.id in save.commendations);
  const rate = p.matches ? `${Math.round((p.wins / p.matches) * 100)}% of nights held` : "No nights yet";
  const nextRank = RANKS[lv.level] as string | undefined;
  const toNext = lv.next === null ? null : LEVELS[lv.level] - p.xp;
  const recent = save.history.slice(-8).reverse();
  return (
    <main className="screen">
      <div className="screen-inner record">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Menu
        </Key>
        <header className="record-file">
          <div className="record-id">
            <p className="label">Hartwell &amp; Cole Bank · Exchange St. · Security Control</p>
            <h1 className="title">Service record</h1>
            <p className="record-name">
              {p.name}
              <span className="dim"> · on the desk since {when(p.created)}</span>
            </p>
          </div>
          <div className="record-rank">
            <div className="rank-line">
              <span className="rank-level readout">{String(lv.level).padStart(2, "0")}</span>
              <span>
                <span className="label">Rank</span>
                <strong>{lv.rank}</strong>
              </span>
              <span className="readout xp">{p.xp} XP</span>
            </div>
            <Meter value={lv.next ? lv.into / lv.next : 1} label="Experience to next rank" color="var(--amber)" />
            <p className="rank-next">{toNext === null || !nextRank ? "Top rank reached." : `${toNext} XP to ${nextRank}`}</p>
          </div>
          <div className="rack" role="img" aria-label={`${held.length} of ${COMMENDATIONS.length} commendations awarded`}>
            {held.length ? held.map((k) => <Ribbon key={k.id} c={k} />) : <span className="rack-empty">No ribbons yet. The first comes with your first night.</span>}
          </div>
        </header>

        <section aria-labelledby="rec-career">
          <h2 id="rec-career">Career</h2>
          <div className="stat-grid">
            <Stat label="Nights worked" value={p.matches} sub={rate} />
            <Stat label="Nights held" value={p.wins} sub={`Best run ${c.bestStreak} in a row`} />
            <Stat label="Time at the desk" value={hours(c.seconds)} />
            <Stat label="Intruders tagged" value={c.tagged} sub={c.falseIds ? `${c.falseIds} false tag${c.falseIds === 1 ? "" : "s"}` : "No false tags"} />
            <Stat label="Detained" value={p.detained} sub={`${c.escaped} got away`} />
            <Stat label="Bags lost" value={p.lootLost} sub={`${c.bagsRecovered} recovered inside`} />
            <Stat label="Police calls" value={c.policeCalls} sub={`${c.verifiedCalls} verified`} />
            <Stat label="Fastest spot" value={p.fastestDetection === null ? "—" : fmtSecs(p.fastestDetection)} sub="after an intruder got in" />
            <Stat label="Endless best" value={save.endless.best ? `Night ${save.endless.best}` : "—"} />
            <Stat label="Jobs as the crew" value={c.crew.jobs} sub={`${c.crew.wins} getaway${c.crew.wins === 1 ? "" : "s"} · ${c.crew.bagsOut} bags out`} />
          </div>
          <div className="record-split">
            <div className="panel record-panel">
              <h3>By mode</h3>
              <table className="record-table">
                <thead>
                  <tr>
                    <th scope="col">Mode</th>
                    <th scope="col">Nights</th>
                    <th scope="col">Held</th>
                  </tr>
                </thead>
                <tbody>
                  {(Object.keys(MODE_NAME) as (keyof typeof MODE_NAME)[]).map((m) => (
                    <tr key={m}>
                      <th scope="row">{MODE_NAME[m]}</th>
                      <td className="readout">{c.byMode[m].played}</td>
                      <td className="readout">{c.byMode[m].won}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="panel record-panel">
              <h3>Ratings earned</h3>
              <ul className="rating-row">
                {(["S", "A", "B", "C", "D"] as const).map((g) => (
                  <li key={g}>
                    <span className={`rating-badge ${g}`} aria-hidden="true">
                      {g}
                    </span>
                    <span className="readout">
                      <span className="sr-only">{g} rating: </span>
                      {c.ratings[g]}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section aria-labelledby="rec-comm">
          <h2 id="rec-comm">
            Commendations
            <span className="count readout">
              {held.length}/{COMMENDATIONS.length}
            </span>
          </h2>
          {GROUPS.map((g) => (
            <div key={g} className="comm-group">
              <h3>{GROUP_TITLE[g]}</h3>
              <ul className="comm-grid">
                {COMMENDATIONS.filter((k) => k.group === g).map((k) => (
                  <CommendationCard key={k.id} c={k} save={save} />
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section aria-labelledby="rec-nights">
          <h2 id="rec-nights">Campaign record</h2>
          <ol className="night-list">
            {MISSIONS.map((m) => {
              const rec = save.campaign[m.id];
              return (
                <li key={m.id} className={rec?.completed ? "done" : ""}>
                  <span className="readout idx">{String(m.index + 1).padStart(2, "0")}</span>
                  <span className="name">{m.title}</span>
                  <span className="tries">{rec?.attempts ? `${rec.wins}/${rec.attempts} held · best ${rec.bestScore} pts` : "Not worked yet"}</span>
                  {rec?.completed ? (
                    <span className={`rating-badge ${rec.bestRating ?? ""}`} aria-label={`Best rating ${rec.bestRating ?? "none"}`}>
                      {rec.bestRating ?? "✓"}
                    </span>
                  ) : (
                    <span className="rating-badge none" aria-label="No rating yet">
                      –
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>

        {recent.length > 0 && (
          <section aria-labelledby="rec-recent">
            <h2 id="rec-recent">Recent nights</h2>
            <ul className="recent-list">
              {recent.map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <span className={`rating-badge ${h.rating}`} aria-label={`Rating ${h.rating}`}>
                    {h.rating}
                  </span>
                  <span className="name">{h.title}</span>
                  <span className={h.won ? "t-green" : "t-red"}>{h.won ? "Held" : "Breach"}</span>
                  <span className="readout dim">+{h.xp} XP</span>
                  <span className="readout dim date">{when(h.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
