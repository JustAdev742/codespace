// First Night's on-the-job coaching: one thing to do at a time, said in a
// strip across the top of the desk, with the control it is done with lit up.
// Each step completes from what actually happens in the simulation, never
// from a timer alone.

import { getMap } from "../../sim/map/build";
import type { OpView } from "../../sim/views";
import { Key } from "../ui/common";

/** the part of the desk a step is done with: the workstation lights it (see styles.css, data-coach) */
export type CoachTarget = "wall" | "monitor" | "police" | "map" | "clock";

interface Step {
  title: string;
  text: string;
  target: CoachTarget;
  done: (v: OpView, slotsChanged: boolean) => boolean;
}

const STEPS: Step[] = [
  {
    title: "Put a camera on the big monitor",
    text: "Click any tile on the wall, or press 1 to 6. People are identified faster on the big monitor.",
    target: "wall",
    done: (v, changed) => changed || v.t > 40,
  },
  {
    title: "Find the intruders and click them",
    text: "A crew is coming. Staff wear uniforms; intruders wear dark kit and keep to the shadows. Click a figure on the big monitor to tag them. In a dark room, switch to IR (N).",
    target: "monitor",
    done: (v) => v.tracks.length + v.detainedCount > 0,
  },
  {
    title: "Call the police",
    text: "Press P, or open Police & Comms. You have a tag, so the call counts as verified and units come faster.",
    target: "police",
    done: (v) => v.police.called,
  },
  {
    title: "Lock a door in their way",
    text: "Click a door on the schematic and set it to Lockdown (L). The stairwells and the vault entrance are the choke points.",
    target: "map",
    done: (v) => {
      const map = getMap();
      return v.doors.some((d, i) => d.mode === "lockdown" && !map.doors[i].desk && map.doors[i].def.kind !== "vault");
    },
  },
  {
    title: "Hold them until the police arrive",
    text: "Keep a tagged intruder on camera so dispatch knows where to send units. The countdown is in the top bar.",
    target: "clock",
    done: (v) => v.police.arrived,
  },
];

export const COACH_STEPS = STEPS.length;

/** The step the player is on, or null when the coaching is finished. */
export function coachStep(view: OpView, slotsChanged: boolean): { index: number; title: string; text: string; target: CoachTarget } | null {
  const i = STEPS.findIndex((s) => !s.done(view, slotsChanged));
  if (i < 0) return null;
  const s = STEPS[i];
  return { index: i, title: s.title, text: s.text, target: s.target };
}

export function Guide({ view, slotsChanged, onHide }: { view: OpView; slotsChanged: boolean; onHide: () => void }) {
  const s = coachStep(view, slotsChanged);
  if (!s) return null;
  return (
    <aside className="guide" aria-live="polite" aria-label="Training">
      <ol className="guide-dots" aria-label={`Step ${s.index + 1} of ${STEPS.length}`}>
        {STEPS.map((x, i) => (
          <li key={x.title} className={i < s.index ? "done" : i === s.index ? "now" : undefined} aria-hidden="true" />
        ))}
      </ol>
      <div className="guide-text">
        <strong>{s.title}</strong>
        <p>{s.text}</p>
      </div>
      <Key size="sm" variant="ghost" onClick={onHide} sfx="click">
        Hide training
      </Key>
    </aside>
  );
}
