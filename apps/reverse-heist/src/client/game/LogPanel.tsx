// Event log and live objectives.

import { useState } from "react";
import type { SimEvent } from "../../sim/state";
import type { OpView } from "../../sim/views";
import { Led, Seg } from "../ui/common";

type Filter = "all" | "alerts" | "access" | "systems";

const ACCESS = new Set(["access", "door", "motion", "intel", "staff"]);
const SYSTEMS = new Set(["system", "camera", "power", "robot", "comms", "fire", "network", "alarm", "police", "operator"]);

function stamp(t: number) {
  // 02:17:00 is t=0
  const total = 2 * 3600 + 17 * 60 + Math.floor(t);
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function LogPanel({ events, onFocus }: { events: SimEvent[]; onFocus: (e: SimEvent) => void }) {
  const [filter, setFilter] = useState<Filter>("all");
  // the log array grows in place, so filter on every render (it is short)
  const list = (() => {
    const out: SimEvent[] = [];
    for (let i = events.length - 1; i >= 0 && out.length < 120; i--) {
      const e = events[i];
      if (e.sev === "info" && filter !== "all" && filter !== "systems") continue;
      if (filter === "alerts" && e.sev !== "alert" && e.sev !== "critical" && e.sev !== "warn") continue;
      if (filter === "access" && !ACCESS.has(e.cat)) continue;
      if (filter === "systems" && !SYSTEMS.has(e.cat)) continue;
      out.push(e);
    }
    return out;
  })();
  return (
    <section className="panel log-col" aria-label="Event log">
      <div className="panel-head">
        <h2>Event log</h2>
        <Seg<Filter>
          label="Log filter"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "alerts", label: "Alerts" },
            { value: "access", label: "Access" },
            { value: "systems", label: "Systems" },
          ]}
        />
      </div>
      <div className="scroll">
        <ul className="log" aria-live="off">
          {list.length === 0 && <li className="dim">Quiet. Nothing logged yet.</li>}
          {list.map((e) => (
            <li key={e.id} className={e.sev}>
              <span className="ts">{stamp(e.t)}</span>
              <span className="sev" aria-hidden="true" />
              {e.at || e.cam || e.door ? (
                <button type="button" onClick={() => onFocus(e)} title="Show on the map or monitor">
                  {e.text}
                </button>
              ) : (
                <span>{e.text}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function ObjectivesPanel({ view }: { view: OpView }) {
  return (
    <section className="panel obj-col" aria-label="Objectives">
      <div className="panel-head">
        <h2>Objectives</h2>
        <span className="label">
          Tagged <span className="readout t-amber">{view.tracks.length + view.detainedCount}</span> · Detained{" "}
          <span className="readout t-green">{view.detainedCount}</span>
        </span>
      </div>
      <div className="scroll">
        <ul className="obj-list obj-panel">
          {view.objectives.map((o) => (
            <li key={o.id}>
              <Led color={o.state === "done" ? "green" : o.state === "failed" ? "red" : "amber"} />
              <span>
                {o.text}
                {o.optional && <span className="dim"> (optional)</span>}
                {o.detail && <small className="dim" style={{ display: "block" }}>{o.detail}</small>}
              </span>
              <span className="readout dim">{o.xp}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
