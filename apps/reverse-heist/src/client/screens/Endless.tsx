import { endlessNight, ROLE_INFO } from "../../sim/missions";
import { describeProfile } from "../../sim/crew/memory";
import { getMap } from "../../sim/map/build";
import { update } from "../lib/store";
import { useSave } from "../lib/useSave";
import { Key, Led, fmtTime } from "../ui/common";
import { DifficultyPicker } from "./Campaign";

const ENTRY_NAMES: Record<string, string> = {
  main: "main entrance",
  east: "east emergency exit",
  service: "service door",
  garage: "garage ramp",
  b1exit: "basement exit",
};

export function Endless({ onBack, onStart }: { onBack: () => void; onStart: (night: number, runSeed: number) => void }) {
  const save = useSave();
  const e = save.endless;
  const night = e.active ? Math.max(1, e.night) : 1;
  const seed = e.active && e.runSeed ? e.runSeed : 0;
  const preview = seed ? endlessNight(night, seed) : null;
  const habits = describeProfile(save.memory, (id) => getMap().cameraById.get(id)?.def.name ?? id);

  const begin = (fresh: boolean) => {
    if (fresh || !e.active || !e.runSeed) {
      const runSeed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0 || 1;
      update((d) => {
        d.endless.active = true;
        d.endless.runSeed = runSeed;
        d.endless.night = 1;
      });
      onStart(1, runSeed);
    } else onStart(night, e.runSeed);
  };

  return (
    <main className="screen">
      <div className="screen-inner">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Menu
        </Key>
        <h1 className="title">Endless Night</h1>
        <p className="lede">
          One shift after another until a crew gets out with the money. Every night the crew is bigger, better informed and faster to react, and they keep
          notes: whatever you rely on, they learn to work around.
        </p>
        <div className="cols-2">
          <section className="panel">
            <h3>{e.active ? `Run in progress: night ${night}` : "New run"}</h3>
            {preview ? (
              <ul className="obj-list">
                <li>
                  <Led color="red" />
                  <span>
                    {preview.crew.length}-person crew: {preview.crew.map((r) => ROLE_INFO[r].title).join(", ")}
                  </span>
                  <span />
                </li>
                <li>
                  <Led color="amber" />
                  <span>Target: {preview.objective.kind === "datacore" ? "the server room data core" : `${preview.objective.lootTarget} bags from the vault`}</span>
                  <span />
                </li>
                <li>
                  <Led color="amber" />
                  <span>Possible ways in: {preview.entries.map((x) => ENTRY_NAMES[x] ?? x).join(", ")}</span>
                  <span />
                </li>
                <li>
                  <Led color="green" />
                  <span>Shift length {fmtTime(preview.duration)}</span>
                  <span />
                </li>
              </ul>
            ) : (
              <p className="dim" style={{ margin: 0 }}>
                Night 1 starts with a two-person crew. Survive and the next night brings more of them.
              </p>
            )}
            <p className="dim" style={{ fontSize: 13 }}>Best run: {e.best ? `${e.best} night${e.best > 1 ? "s" : ""} held` : "none yet"}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
              <Key variant="primary" size="lg" onClick={() => begin(false)}>
                {e.active ? `Start night ${night}` : "Start night 1"}
              </Key>
              {e.active && (
                <Key size="lg" onClick={() => begin(true)}>
                  Start over
                </Key>
              )}
            </div>
          </section>
          <section className="panel">
            <h3>What the crews know about you</h3>
            {habits.length ? (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }} className="t-amber">
                {habits.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            ) : (
              <p className="dim" style={{ margin: 0, fontSize: 13 }}>
                Nothing yet. Every shift you play teaches them something: which cameras you watch, how fast you react, whether your alarms mean anything.
              </p>
            )}
            <h3 style={{ marginTop: 14 }}>Difficulty</h3>
            <DifficultyPicker />
          </section>
        </div>
      </div>
    </main>
  );
}
