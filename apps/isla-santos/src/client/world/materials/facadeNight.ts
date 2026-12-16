/**
 * When the city's windows and signs are lit. Pure arithmetic: the facade shader
 * (facadeMaterial.ts) and the system that feeds it (world/cityLights.ts) share these numbers.
 *
 * A style decides what share of its windows is lit on a given night; which windows those are is
 * a per-window hash. On top of that every lit window has its own switch-on time, spread through
 * dusk, and its own bedtime, spread from late evening to dawn. One number tells the shader where
 * the night stands, the "evening phase":
 *
 *   0                      day: nothing is on (shops and lobbies keep a little light)
 *   0 → 1                  dusk: windows switch on one after another, following the sun
 *   1                      the evening: every lit window is on
 *   1 → 1 + OFF_START + OFF_SPREAD
 *                          late evening to dawn: windows switch off; a fifth stay on all night
 *                          and go out as day breaks
 *
 * A window is on while  ON_START + ON_SPREAD·a  <  phase  <  1 + OFF_START + OFF_SPREAD·b,
 * a and b being two hashes of the window.
 */

/** Switch-on times in units of the evening phase: the first window at ON_START, the last at ON_START + ON_SPREAD. */
export const ON_START = 0.04;
export const ON_SPREAD = 0.9;
/** Bedtimes, counted from phase 1. */
export const OFF_START = 0.08;
export const OFF_SPREAD = 1.17;
/** Phase at which every window is off again. */
export const PHASE_END = 1 + OFF_START + OFF_SPREAD + 0.05;

/** The clock time (hours) at which windows start to go out, and how long the thinning takes. */
const BEDTIME_START = 23;
const BEDTIME_HOURS = 6;
/** Share of tonight's lit windows that have gone out by the end of the thinning (the rest stay on until dawn). */
const OFF_BY_DAWN = 0.8;

/**
 * Radiance of a lit room relative to the shader's own room model (whose surfaces are about 0.1
 * to 1): a lit window comes out near 0.04 to 0.2 in scene units, its light fittings near 0.6.
 * Under the night's exposure that is the brightest thing in the street, as lit windows are, and
 * still below the tone curve's shoulder, where the lamps' colour and the room behind the glass
 * would bleach to a white panel; next to a sunlit wall (about 1) by day a shop's lights are
 * merely visible.
 */
export const ROOM_LAMP = 0.42;
/** Radiance of a lit sign's brightest colour at night. */
export const SIGN_GLOW = 0.9;
/** Share of the daylight outside that reaches the rooms behind the glass. */
export const ROOM_DAYLIGHT = 0.22;

export interface FacadeNight {
  /** The evening phase (see the module comment). */
  phase: number;
  /** Light in unlit rooms: daylight through the glass, as a multiplier of the room's colours. */
  rooms: number;
  /** Radiance of lit signs. */
  signs: number;
  /** Share of tonight's lit windows that are on at this phase (distant walls show the average). */
  share: number;
}

/** Share of tonight's lit windows that have gone to bed at clock time `hours`. */
export function bedShare(hours: number): number {
  // Hours since the thinning began, on a clock that runs from noon to noon.
  const since = (hours < 12 ? hours + 24 : hours) - BEDTIME_START;
  const t = Math.min(1, Math.max(0, since / BEDTIME_HOURS));
  // Fast around midnight, slow in the small hours.
  return OFF_BY_DAWN * (1 - (1 - t) ** 2.2);
}

/** Share of tonight's lit windows that are on at evening phase `phase`. */
export function litShare(phase: number): number {
  const on = Math.min(1, Math.max(0, (phase - ON_START) / ON_SPREAD));
  const off = Math.min(1, Math.max(0, (phase - 1 - OFF_START) / OFF_SPREAD));
  return on * (1 - off);
}

/**
 * The city's lights for a clock time. `night` is the environment's night value (0 by day, 1 at
 * night, following the sun through dusk and dawn) and `daylight` the light on level ground
 * relative to a clear noon (about 1 at noon, near 0 at night).
 */
export function facadeNight(hours: number, night: number, daylight: number, out: FacadeNight): FacadeNight {
  const n = Math.min(1, Math.max(0, night));
  // Where the thinning stands: 1 + OFF_START (nobody in bed yet) until BEDTIME_START, then rising.
  const late = 1 + OFF_START + OFF_SPREAD * bedShare(hours);
  let phase: number;
  if (hours >= 12) {
    // Afternoon and evening: windows come on with the dusk; once it is night they start to go
    // out. (No window changes state between phase 1 and 1 + OFF_START, so the step is unseen.)
    phase = n < 1 ? n : late;
  } else {
    // After midnight: the thinning continues; as day breaks the last ones go out.
    phase = late + (PHASE_END - late) * (1 - n);
  }
  out.phase = phase;
  out.rooms = ROOM_DAYLIGHT * Math.min(1.3, Math.max(0, daylight));
  // Signs come on early in the dusk and stay on.
  const s = Math.min(1, Math.max(0, (n - 0.04) / 0.4));
  out.signs = SIGN_GLOW * s * s * (3 - 2 * s);
  out.share = litShare(phase);
  return out;
}
