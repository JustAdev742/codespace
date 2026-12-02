// First Night's on-the-job coaching. Each step completes from what actually
// happens in the simulation, never from a timer alone.

import { getMap } from "../../sim/map/build";
import type { OpView } from "../../sim/views";
import { Key } from "../ui/common";

interface Step {
  title: string;
  text: string;
  done: (v: OpView, slotsChanged: boolean) => boolean;
}

const STEPS: Step[] = [
  {
    title: "Your wall",
    text: "Each tile is a live camera. The big monitor is the one you are studying: pick a tile, or press 1 to 6, to put it there. Feeds on the big monitor identify people faster.",
    done: (v, changed) => changed || v.t > 40,
  },
  {
    title: "Spot them",
    text: "A crew is coming. Intruders wear dark clothes and keep to the shadows; staff do not. When one is on the main monitor, click them to tag. Switch to IR (N) in dark rooms.",
    done: (v) => v.tracks.length + v.detainedCount > 0,
  },
  {
    title: "Call it in",
    text: "You have a tag, so the call counts as verified and units come faster. Press P, or open Police & Comms in the control deck.",
    done: (v) => v.police.called,
  },
  {
    title: "Slow them down",
    text: "Select a door on the schematic and set it to Lockdown (L). Red doors refuse every badge. Stairwells and the vault entrance are the choke points.",
    done: (v) => {
      const map = getMap();
      return v.doors.some((d, i) => d.mode === "lockdown" && !map.doors[i].id.startsWith("d_sec") && map.doors[i].def.kind !== "vault");
    },
  },
  {
    title: "Hold the line",
    text: "Keep the tagged intruder on camera so dispatch knows where to send units. The police banner in the top bar counts down to their arrival.",
    done: (v) => v.police.arrived,
  },
];

export function Guide({ view, slotsChanged, onHide, floating }: { view: OpView; slotsChanged: boolean; onHide: () => void; floating?: boolean }) {
  const i = STEPS.findIndex((s) => !s.done(view, slotsChanged));
  if (i < 0) return null;
  const s = STEPS[i];
  return (
    <aside className={`guide ${floating ? "float" : "inline"}`} aria-live={floating ? undefined : "polite"} aria-label="Training">
      <div className="label" style={{ color: "#c9a66a" }}>
        Training · step {i + 1} of {STEPS.length}
      </div>
      <strong>{s.title}</strong>
      <p>{s.text}</p>
      <Key size="sm" variant="ghost" onClick={onHide} sfx="click">
        Hide training
      </Key>
    </aside>
  );
}
