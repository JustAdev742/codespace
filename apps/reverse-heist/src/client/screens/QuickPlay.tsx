// Quick Play: one night in any building with the rules the player picks, then
// the planner (or straight in), then the night.

import { useEffect, useState } from "react";
import { getMap, hasMap } from "../../sim/map/build";
import { DEFAULT_SKIRMISH, MAP_LIST, type MapInfo, type SkirmishSettings } from "../../sim/maps";
import { CREW_NAMES, ROLE_INFO, crewRolesFor } from "../../sim/missions";
import { useSave } from "../lib/useSave";
import { Key, Seg, fmtTime } from "../ui/common";
import { DifficultyPicker } from "./Campaign";
import { PlanThumb, Pips } from "./PlanThumb";
import { skirmishReady } from "./skirmish";
import "./front.css";

const KEY = "reverse-heist/quickplay/v1";
const DURATIONS = [300, 480, 600, 900];

function load(): SkirmishSettings {
  const base = { ...DEFAULT_SKIRMISH };
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Partial<SkirmishSettings> | null;
    if (v && typeof v === "object") {
      if (typeof v.mapId === "string" && MAP_LIST.some((m) => m.id === v.mapId)) base.mapId = v.mapId;
      if (typeof v.crewSize === "number") base.crewSize = Math.max(2, Math.min(5, Math.round(v.crewSize)));
      if (v.objective === "vault" || v.objective === "datacore") base.objective = v.objective;
      if (DURATIONS.includes(v.duration as number)) base.duration = v.duration as number;
      if (typeof v.events === "boolean") base.events = v.events;
    }
  } catch {
    /* an unreadable memory is the same as none */
  }
  return base;
}

/** What each objective means in this building, named after the room the crew goes for. */
function targets(mapId: string): { vault: string; datacore: string } {
  const map = getMap(mapId);
  const room = (kind: "loot" | "datacore") => {
    const it = map.interacts.find((x) => x.kind === kind);
    return it ? map.rooms[it.room]?.name : undefined;
  };
  return { vault: room("loot") ?? "The vault", datacore: room("datacore") ?? "The data core" };
}

export function QuickPlay({ onBack, onStart, onPlan }: { onBack: () => void; onStart: (s: SkirmishSettings) => void; onPlan: (s: SkirmishSettings) => void }) {
  const save = useSave();
  const [s, setS] = useState<SkirmishSettings>(load);
  useEffect(() => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* not remembered */
    }
  }, [s]);
  const buildings = MAP_LIST.filter((m) => hasMap(m.id));
  const info: MapInfo = buildings.find((m) => m.id === s.mapId) ?? buildings[0] ?? MAP_LIST[0];
  const rules: SkirmishSettings = { ...s, mapId: info.id, difficulty: save.settings.difficulty };
  const ready = skirmishReady();
  const crew = crewRolesFor(s.crewSize);
  const aims = targets(info.id);

  return (
    <main className="screen">
      <div className="screen-inner">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Menu
        </Key>
        <h1 className="title">Quick Play</h1>
        <p className="lede">One night, any building, your rules. Pick where, how hard and how big a crew, then plan the shift or go straight in.</p>
        {!ready && (
          <p className="warn" role="note">
            Quick Play is not ready in this build: the simulation has no skirmish builder yet.
          </p>
        )}
        <div className="qp">
          <section aria-labelledby="qp-b">
            <h2 id="qp-b" className="group">
              Building
            </h2>
            <div className="qp-buildings" role="group" aria-label="Building">
              {buildings.map((m) => (
                <button key={m.id} type="button" className="qp-card" aria-pressed={m.id === info.id} onClick={() => setS((x) => ({ ...x, mapId: m.id }))}>
                  <PlanThumb mapId={m.id} />
                  <span className="tick">Selected</span>
                  <span>
                    <span className="t">{m.name}</span>
                    <span className="place">{m.place}</span>
                  </span>
                  <p className="blurb" title={m.blurb}>
                    {m.blurb}
                  </p>
                  <span className="qp-meta">
                    <span>Target: {m.target}</span>
                    <Pips n={m.complexity} label="Complexity" />
                  </span>
                </button>
              ))}
            </div>
          </section>

          <aside className="panel qp-rules" aria-labelledby="qp-r">
            <div className="rule tonight">
              <h2 id="qp-r" className="group">
                Tonight
              </h2>
              <p className="t-name">{info.name}</p>
              <p>{info.blurb}</p>
            </div>
            <div className="rule">
              <span className="label">Difficulty</span>
              <DifficultyPicker />
            </div>
            <div className="rule">
              <span className="label">Crew size</span>
              <Seg<"2" | "3" | "4" | "5">
                label="Crew size"
                value={String(s.crewSize) as "2" | "3" | "4" | "5"}
                onChange={(v) => setS((x) => ({ ...x, crewSize: Number(v) }))}
                options={(["2", "3", "4", "5"] as const).map((n) => ({ value: n, label: `${n} people` }))}
              />
              <p>{crew.map((r) => `${ROLE_INFO[r].title} (${CREW_NAMES[r]})`).join(", ")}.</p>
            </div>
            <div className="rule">
              <span className="label">What the crew is after</span>
              <Seg<"vault" | "datacore">
                label="What the crew is after"
                value={s.objective}
                onChange={(v) => setS((x) => ({ ...x, objective: v }))}
                options={[
                  { value: "vault", label: aims.vault },
                  { value: "datacore", label: aims.datacore },
                ]}
              />
            </div>
            <div className="rule">
              <span className="label">Shift length</span>
              <Seg<"300" | "480" | "600" | "900">
                label="Shift length"
                value={String(s.duration) as "300" | "480" | "600" | "900"}
                onChange={(v) => setS((x) => ({ ...x, duration: Number(v) }))}
                options={DURATIONS.map((d) => ({ value: String(d) as "300" | "480" | "600" | "900", label: fmtTime(d) }))}
              />
              <p>The crew must be out, or caught, before the morning staff arrive.</p>
            </div>
            <div className="rule">
              <label className="switch">
                <input type="checkbox" checked={s.events} onChange={(e) => setS((x) => ({ ...x, events: e.target.checked }))} /> Random night events
              </label>
              <p>Storms, equipment faults and visitors that change how a night goes.</p>
            </div>
            <div className="qp-go">
              <Key variant="primary" size="lg" block onClick={() => onPlan(rules)} disabled={!ready}>
                Plan the shift
              </Key>
              <Key block onClick={() => onStart(rules)} disabled={!ready}>
                Start shift
              </Key>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
