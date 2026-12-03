// The debrief's night replay: the whole shift on the floor plan, played back
// fast or scrubbed by hand, with every alert and operator action marked on the
// timeline. It shows the truth for both sides, which is why it only exists
// once the match is over.

import { useEffect, useMemo, useRef, useState } from "react";
import { replayPos, RF, type Replay, type ReplayMark } from "../../sim/replay";
import type { FloorId } from "../../sim/types";
import { REPLAY_COLORS, ReplayView } from "../render/replay";
import { Key, Seg, fmtTime } from "../ui/common";

type FloorChoice = "auto" | "0" | "1";
const SPEEDS = ["4", "8", "16"] as const;

export function ReplayPanel({ replay: r, perspective = "operator" }: { replay: Replay; perspective?: "operator" | "crew" }) {
  const opWho = perspective === "operator" ? "You" : "Operator";
  const end = r.frames.length ? r.frames[r.frames.length - 1].t : 0;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>("8");
  const [floorChoice, setFloorChoice] = useState<FloorChoice>("auto");
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useMemo(() => new ReplayView(), []);
  const tRef = useRef(t);
  tRef.current = t;
  const autoFloor = useRef<FloorId>(0);

  // follow the crew between floors, without flicking back and forth on the stairs
  if (floorChoice === "auto") {
    const busiest = view.busiestFloor(r, t);
    if (busiest !== autoFloor.current && view.busiestFloor(r, t + 2) === busiest) autoFloor.current = busiest;
  }
  const floor: FloorId = floorChoice === "auto" ? autoFloor.current : (Number(floorChoice) as FloorId);

  // playback
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const next = tRef.current + dt * Number(speed);
      if (next >= end) {
        setT(end);
        setPlaying(false);
        return;
      }
      setT(next);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, end]);

  // draw
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const draw = () => {
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (w < 4 || h < 4) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      view.render(ctx, w, h, dpr, r, t, floor);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [r, t, floor, view]);

  const now = latestMark(r.marks, t);
  const crewHere = r.actors.reduce(
    (acc, a, i) => {
      if (a.kind !== "crew") return acc;
      const p = replayPos(r, i, t);
      if (!p || p.flags & RF.gone) return acc;
      if (p.flags & RF.caught) acc.caught++;
      else acc.active++;
      if (p.flags & RF.loot) acc.loot++;
      return acc;
    },
    { active: 0, caught: 0, loot: 0 },
  );
  const floorName = floor === 0 ? "ground floor" : "basement";
  const desc = `Replay at ${fmtTime(t)} of ${fmtTime(end)}, ${floorName}. ${crewHere.active} of the crew at large, ${crewHere.caught} detained, ${crewHere.loot} carrying loot.${now ? ` Last: ${now.text}.` : ""}`;

  const togglePlay = () => {
    if (!playing && t >= end - 0.05) setT(0);
    setPlaying((p) => !p);
  };

  return (
    <section className="panel replay" aria-labelledby="replay-h">
      <div className="replay-head">
        <h2 id="replay-h">Night replay</h2>
        <div className="replay-controls">
          <Key size="sm" variant={playing ? undefined : "primary"} onClick={togglePlay} aria-label={playing ? "Pause replay" : "Play replay"}>
            {playing ? "❚❚ Pause" : "▶ Play"}
          </Key>
          <Seg label="Replay speed" value={speed} onChange={setSpeed} options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))} />
          <Seg
            label="Floor"
            value={floorChoice}
            onChange={setFloorChoice}
            options={[
              { value: "auto", label: "Follow", title: "Show the floor the crew is on" },
              { value: "0", label: "L0" },
              { value: "1", label: "B1" },
            ]}
          />
        </div>
      </div>
      <canvas ref={canvas} className="replay-canvas" role="img" aria-label={desc} />
      <div className="replay-scrub">
        <span className="readout">{fmtTime(t)}</span>
        <div className="replay-track">
          <div className="replay-marks" aria-hidden="true">
            {r.marks.map((m, i) => (
              <span
                key={i}
                className={`replay-mark ${m.kind}`}
                style={{ left: `${end ? (m.t / end) * 100 : 0}%` }}
                title={`${fmtTime(m.t)} ${m.text}`}
              />
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.ceil(end))}
            step={1}
            value={Math.round(t)}
            aria-label="Replay time"
            aria-valuetext={fmtTime(t)}
            onChange={(e) => {
              setPlaying(false);
              setT(Math.min(end, Number(e.target.value)));
            }}
          />
        </div>
        <span className="readout dim">{fmtTime(end)}</span>
      </div>
      <div className="replay-foot">
        <p className={`replay-now ${now ? now.kind : ""}`}>
          {now ? (
            <>
              <span className="readout dim">{fmtTime(now.t)}</span> {now.kind === "op" ? `${opWho}: ` : ""}
              {now.text}
            </>
          ) : (
            <span className="dim">{t < 1 ? "Press play to watch the night again." : "Quiet for the moment."}</span>
          )}
        </p>
        <ul className="replay-legend" aria-label="Legend">
          <li>
            <i style={{ background: REPLAY_COLORS.crew }} /> Crew
          </li>
          <li>
            <i className="ring" style={{ borderColor: REPLAY_COLORS.loot }} /> Carrying loot
          </li>
          <li>
            <i style={{ background: REPLAY_COLORS.staff }} /> Staff
          </li>
          <li>
            <i style={{ background: REPLAY_COLORS.police }} /> Police
          </li>
          <li>
            <i className="sq" style={{ background: REPLAY_COLORS.robot }} /> Robot
          </li>
          <li>
            <i className="ring" style={{ borderColor: REPLAY_COLORS.op }} /> {perspective === "operator" ? "Your action" : "Operator action"}
          </li>
        </ul>
      </div>
      <div className="replay-jumps" role="group" aria-label="Jump to a moment">
        {keyMoments(r).map((m) => (
          <button
            key={`${m.t}-${m.text}`}
            type="button"
            className={`replay-jump ${m.kind}`}
            onClick={() => {
              setPlaying(false);
              setT(Math.max(0, m.t - 2));
            }}
          >
            <span className="readout">{fmtTime(m.t)}</span> {m.text}
          </button>
        ))}
      </div>
    </section>
  );
}

function latestMark(marks: ReplayMark[], t: number): ReplayMark | null {
  let best: ReplayMark | null = null;
  for (const m of marks) {
    if (m.t > t) break;
    if (t - m.t <= 12) best = m;
  }
  return best;
}

/** A handful of moments worth jumping to: the first of each critical event, plus first alert and first action. */
function keyMoments(r: Replay): ReplayMark[] {
  const out: ReplayMark[] = [];
  const seen = new Set<string>();
  const firstAlert = r.marks.find((m) => m.kind === "alert");
  if (firstAlert) out.push(firstAlert);
  const firstOp = r.marks.find((m) => m.kind === "op");
  if (firstOp) out.push(firstOp);
  for (const m of r.marks) {
    if (m.kind !== "critical" || seen.has(m.text)) continue;
    seen.add(m.text);
    out.push(m);
  }
  out.sort((a, b) => a.t - b.t);
  return out.filter((m, i) => out.indexOf(m) === i).slice(0, 8);
}
