import type { PlayerMode } from '../../client/core/contracts';

/**
 * Movement envelope used by server-side movement validation (src/server/game/movement.ts).
 * Online, movement is client-predicted: the client simulates its character and vehicle with
 * full local physics and reports the result 20 times a second; the server accepts a report
 * only if it fits inside these limits and answers anything else with an authoritative
 * correction. Vehicles use VEHICLE_CLASSES (catalogVehicles.ts).
 *
 * The numbers are upper bounds of what the character controller can legitimately do, with
 * headroom; the gameplay team owns the controller and should keep its top speeds below these
 * (the server validator then never corrects an honest player). Speeds in m/s, accelerations
 * in m/s^2, horizontal unless stated.
 */

export interface MovementLimits {
  /** Highest horizontal speed the mode can reach on its own. */
  maxSpeed: number;
  /** Highest horizontal speed gain per second. */
  maxAccel: number;
  /** Fastest rise (jump, climb, launch). */
  maxRise: number;
  /** Fastest descent (terminal velocity in free fall). */
  maxFall: number;
  /**
   * Speed carried in from a faster state (bailing out of a moving car, being launched)
   * may exceed maxSpeed; the allowance decays at this rate.
   */
  momentumDecay: number;
}

export type FootMode = Exclude<PlayerMode, 'vehicle'>;

export const MOVEMENT_LIMITS: Record<FootMode, MovementLimits> = {
  onfoot: { maxSpeed: 9, maxAccel: 60, maxRise: 7, maxFall: 60, momentumDecay: 14 },
  swimming: { maxSpeed: 4, maxAccel: 20, maxRise: 4, maxFall: 6, momentumDecay: 8 },
  falling: { maxSpeed: 9, maxAccel: 8, maxRise: 8, maxFall: 60, momentumDecay: 1.5 },
  ragdoll: { maxSpeed: 9, maxAccel: 40, maxRise: 16, maxFall: 60, momentumDecay: 2.5 },
  // the server holds a dead player still; any movement report is ignored until respawn
  dead: { maxSpeed: 0, maxAccel: 0, maxRise: 0, maxFall: 60, momentumDecay: 100 },
};

/** Ground vehicles may fall like anything else (off a ramp, a cliff, a bridge). */
export const VEHICLE_MAX_FALL = 60;

/**
 * Tolerances on top of the limits. They absorb physics overshoot and quantisation, not
 * network timing: displacement is checked against the CLIENT's elapsed time, and the
 * client clock itself is checked against the server clock (maxClockLeadMs).
 */
export const MOVEMENT_TOLERANCE = {
  /** Multiplier on every speed limit. */
  speedFactor: 1.12,
  /**
   * Distance budget (m): every report earns what the allowed speed covers in its interval
   * and spends what it actually moved. The unspent budget carried to the next report is
   * capped at slackM plus burstS seconds of allowed movement, which absorbs sampling jitter
   * (a position taken a physics step before or after its timestamp) without letting
   * overspeed accumulate or idle time be banked. A report's own interval is always honoured
   * in full, so a client that hitched for half a second is not corrected.
   */
  slackM: 0.6,
  burstS: 0.15,
  /** Extra speed gain allowed per report (m/s): physics solver impulses. */
  accelSlack: 2.5,
  /**
   * Speed gains beyond the acceleration envelope are strikes (a collision impulse can do it
   * once); this many outstanding strikes is a violation. One strike is forgiven every
   * 1 / strikeDecayPerS seconds of accepted movement.
   */
  accelStrikes: 3,
  strikeDecayPerS: 2,
  /** Ground vehicles and anything falling may also gain this much speed per second downhill. */
  gravity: 9.81,
  /** A single report jumping further than max(teleportM, 3 x allowed) is a teleport. */
  teleportM: 40,
  /** Longest client interval honoured for one report (ms); longer gaps count as this. */
  maxReportGapMs: 2000,
  /**
   * How far the client's clock may run ahead of the server's over a session (ms). Honest
   * clients drift by network jitter only; a clock running fast (speed hack) is corrected.
   */
  maxClockLeadMs: 350,
  /** Clock lead never drops below this (a long stall cannot bank unlimited time). */
  minClockLeadMs: -1000,
  /** The player must sit within this distance of the vehicle they drive or ride (m). */
  seatDistanceM: 4,
  /** Horizontal tolerance of the first report after a spawn, respawn or correction (m). */
  resyncM: 3,
  /** Vertical tolerance of the first report after a ground-snapping spawn (m). */
  resyncSnapY: 150,
} as const;

/** Lowest and highest altitude anything may be at (m): seabed dives to above Mt. Corona. */
export const WORLD_ALTITUDE = { minY: -80, maxY: 2600 } as const;
