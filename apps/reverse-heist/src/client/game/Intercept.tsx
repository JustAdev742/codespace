// The desk's radio scanner, over the main monitor. The crew talks to itself
// all night; what a tagged intruder says comes through in clear, and anyone
// else's is noise. It is how the desk hears a plan change, a door that held,
// a feint being called, and how much the crew has worked out.

import type { OpView, RadioLine } from "../../sim/views";

/** how the crew stands towards the desk, as the top bar says it */
export interface CrewRead {
  label: string;
  level: 1 | 2 | 3;
  tone: "calm" | "wary" | "hot";
}

export function crewRead(crew: NonNullable<OpView["crew"]>): CrewRead {
  if (crew.stance === "burn") return { label: "Going loud", level: 3, tone: "hot" };
  if (crew.stance === "ground") return { label: "Lying low", level: 3, tone: "wary" };
  if (crew.alert >= 0.6) return { label: "Onto you", level: 3, tone: "hot" };
  if (crew.alert >= 0.3) return { label: "Wary", level: 2, tone: "wary" };
  return { label: "Unaware", level: 1, tone: "calm" };
}

/** seconds of the night a reading holds before it is allowed to fall */
const HOLD_S = 8;

/**
 * The reading as the top bar shows it. The crew's suspicion fades within seconds of each thing
 * that raised it, which would have the word flickering; a rise shows at once, a fall only after
 * the higher reading has stood for a while.
 */
export function heldRead(prev: { read: CrewRead; until: number; t: number } | null, now: CrewRead, t: number): { read: CrewRead; until: number; t: number } {
  // a new night, or the clock put back: start afresh
  if (!prev || t < prev.t || now.level >= prev.read.level) return { read: now, until: t + HOLD_S, t };
  return t < prev.until ? { ...prev, t } : { read: now, until: t + HOLD_S, t };
}

export function Intercept({ lines }: { lines: RadioLine[] }) {
  if (!lines.length) return null;
  return (
    <div className="intercept" role="log" aria-label="Radio scanner">
      {lines.slice(-3).map((m) => (
        // noise says nothing a screen reader should read out
        <p key={m.id} className={m.clear ? "clear" : "noise"} aria-hidden={m.clear ? undefined : true}>
          <span className="who">{m.from}</span>
          <span className="said">{m.clear ? `“${m.text}”` : m.text}</span>
        </p>
      ))}
    </div>
  );
}
