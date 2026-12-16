import { PLAYER_MODES } from '../../shared/net/snapshot';
import {
  MOVEMENT_LIMITS, MOVEMENT_TOLERANCE, VEHICLE_MAX_FALL,
  type FootMode, type MovementLimits, type VehicleClassLimits,
} from '../../shared/services/catalog';
import { UNDERGROUND_M, type WorldCollisionProvider } from './collision';

/**
 * Server-side movement validation.
 *
 * Online movement is CLIENT-PREDICTED and SERVER-VALIDATED. The client simulates its own
 * character (and the vehicle it drives) with full local physics, so input feels immediate at
 * any latency, and reports the result about 20 times a second (Move). The server does not
 * re-simulate physics (it has no copy of the client's Rapier world, and running one per
 * player would cost far more CPU than this check); it checks every report against hard
 * physical limits and either accepts it as the authoritative state or rejects it, in which
 * case the session sends a Correction with the last accepted state.
 *
 * Checks, per report, against the CLIENT's elapsed time between reports (so network jitter
 * cannot cause false positives) while the client's clock is itself checked against the
 * server's (so a client cannot fake elapsed time):
 *
 *   clock      the client clock may run at most maxClockLeadMs ahead of the server's
 *              (time-dilation speed hacks)
 *   teleport   horizontal jump beyond max(teleportM, 3 x the allowed distance)
 *   speed      horizontal distance within a budget that earns max(mode/class max speed,
 *              decaying carried momentum) x dt x speedFactor per report; what a report
 *              leaves unspent carries over capped at slack + burstS of movement, so sampling
 *              jitter averages out and a long frame hitch (one report over a long interval)
 *              is honoured, but standing still banks nothing and sustained overspeed of any
 *              size runs the budget dry
 *   accel      speed gain beyond (maxAccel [+ g downhill]) x dt + accelSlack is a strike; a
 *              few outstanding strikes are a violation (one collision impulse is not)
 *   rise       the same budget scheme for climbing (maxRise)
 *   fall       vertical drop <= maxFall x dt x speedFactor + slack per report
 *   bounds     inside the world volume of the collision provider
 *   world      not deep below the ground, path not through static solids (provider)
 *
 * After a spawn, respawn, seat change or correction the next report is a resync: it is
 * checked against a distance budget from the reset position (a margin plus what the mode
 * allows for the server time elapsed since the reset) instead of the timing checks. The
 * margin is resyncM after a seat change (the client puts the body beside the door), only
 * 10 cm after a correction (Strict: being corrected over and over earns a speed hacker
 * nothing), and ground-snapping spawns allow resyncSnapY of vertical settling.
 *
 * The validator allocates nothing per call.
 */

export type MoveVerdict = 'ok' | 'stale' | 'clock' | 'teleport' | 'speed' | 'accel' | 'rise' | 'fall' | 'bounds' | 'under_world' | 'collision';

/** Mode indices (PLAYER_MODES order, as on the wire). */
export const Mode = {
  onfoot: PLAYER_MODES.indexOf('onfoot'),
  vehicle: PLAYER_MODES.indexOf('vehicle'),
  swimming: PLAYER_MODES.indexOf('swimming'),
  falling: PLAYER_MODES.indexOf('falling'),
  ragdoll: PLAYER_MODES.indexOf('ragdoll'),
  dead: PLAYER_MODES.indexOf('dead'),
} as const;

/** What the next report is checked against after a reset. */
export const Resync = { None: 0, Near: 1, Snap: 2, Strict: 3 } as const;
export type ResyncKind = (typeof Resync)[keyof typeof Resync];

const FOOT_LIMITS: readonly MovementLimits[] = PLAYER_MODES.map((m) => (m === 'vehicle' ? MOVEMENT_LIMITS.onfoot : MOVEMENT_LIMITS[m as FootMode]));

/** Limits of an on-foot mode by its wire index (vehicle maps to onfoot: use vehicleLimits). */
export function footLimits(mode: number): MovementLimits {
  return FOOT_LIMITS[mode] ?? MOVEMENT_LIMITS.onfoot;
}

const vehicleCache = new Map<VehicleClassLimits, MovementLimits>();

/** Movement limits of a vehicle class (cached; the catalogue objects are immutable). */
export function vehicleLimits(c: VehicleClassLimits): MovementLimits {
  let l = vehicleCache.get(c);
  if (!l) {
    l = {
      maxSpeed: c.maxSpeed,
      maxAccel: c.maxAccel,
      maxRise: c.maxClimb,
      maxFall: c.air ? Math.max(c.maxClimb, 25) : VEHICLE_MAX_FALL,
      // braking and collisions shed speed fast; momentum beyond the class top speed (a
      // launch off a ramp, a shove) decays at least this fast
      momentumDecay: Math.max(10, c.maxAccel * 1.5),
    };
    vehicleCache.set(c, l);
  }
  return l;
}

/** Kinematic state the validator tracks for one moving body (a player, or a driven vehicle). */
export class Motion {
  x = 0;
  y = 0;
  z = 0;
  /** Server estimate of the horizontal speed (m/s): acceleration envelope and carried momentum. */
  speed = 0;
  /** Outstanding acceleration strikes (fractional while decaying). */
  strikes = 0;
  /** Client clock (ms, u32) and server receive time (ms) of the last accepted report. */
  clientTime = 0;
  recvAt = 0;
  /** Accumulated client-minus-server elapsed time (ms). */
  clockLead = 0;
  /** Unspent horizontal and climbing distance budgets (m). */
  budget = 0;
  riseBudget = 0;
  resync: ResyncKind = Resync.Snap;
  /** Server time of the last reset (ms). */
  resyncAt = 0;
  /** Limits in force when the last report was accepted (mode changes use the wider of two). */
  limits: MovementLimits = MOVEMENT_LIMITS.onfoot;

  /** Server-initiated state (spawn, respawn, correction, seat change). */
  reset(x: number, y: number, z: number, now: number, resync: ResyncKind, carriedSpeed = 0): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.speed = carriedSpeed;
    this.strikes = 0;
    this.clockLead = 0;
    this.budget = MOVEMENT_TOLERANCE.slackM;
    this.riseBudget = MOVEMENT_TOLERANCE.slackM;
    this.resync = resync;
    this.resyncAt = now;
  }
}

const MIN_SPEED_DT = 0.02;
/**
 * Margin of the first report after a correction (Strict). The client restarts from the exact
 * corrected position, so only quantisation (1 cm) needs room; the elapsed-time allowance
 * covers the movement since.
 */
const STRICT_MARGIN_M = 0.1;

export class MovementValidator {
  /** Scratch for the union of two modes' limits across a mode change. */
  readonly #mixed: MovementLimits = { maxSpeed: 0, maxAccel: 0, maxRise: 0, maxFall: 0, momentumDecay: 0 };

  constructor(
    readonly world: WorldCollisionProvider,
    readonly tol: typeof MOVEMENT_TOLERANCE = MOVEMENT_TOLERANCE,
  ) {}

  /**
   * Validate a report that moves `m` to (x, y, z), stamped `clientTime` (client ms, u32) and
   * received at `recvAt` (server ms), under limits `lim`. On 'ok' the motion state advances;
   * on anything else it is unchanged (the caller corrects and resets it).
   */
  check(m: Motion, x: number, y: number, z: number, clientTime: number, recvAt: number, lim: MovementLimits): MoveVerdict {
    const t = this.tol;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return 'bounds';
    const b = this.world.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ || y < b.minY || y > b.maxY) return 'bounds';
    const L = lim === m.limits ? lim : this.#mix(lim, m.limits);
    const dx = x - m.x;
    const dz = z - m.z;
    const dy = y - m.y;
    const d = Math.sqrt(dx * dx + dz * dz);

    if (m.resync !== Resync.None) {
      const sinceS = Math.min(Math.max(0, recvAt - m.resyncAt), t.maxReportGapMs) / 1000;
      const margin = m.resync === Resync.Strict ? STRICT_MARGIN_M : t.resyncM;
      const allowH = margin + Math.max(L.maxSpeed, m.speed) * t.speedFactor * sinceS;
      if (d > allowH) return d > t.teleportM ? 'teleport' : 'speed';
      if (m.resync === Resync.Snap) {
        if (Math.abs(dy) > t.resyncSnapY) return dy > 0 ? 'rise' : 'fall';
      } else {
        if (dy > margin + L.maxRise * t.speedFactor * sinceS) return 'rise';
        if (-dy > margin + L.maxFall * t.speedFactor * sinceS) return 'fall';
      }
      const w = this.#world(m, x, y, z, m.resync !== Resync.Snap);
      if (w !== 'ok') return w;
      m.x = x;
      m.y = y;
      m.z = z;
      m.clientTime = clientTime >>> 0;
      m.recvAt = recvAt;
      m.clockLead = 0;
      m.budget = t.slackM;
      m.riseBudget = t.slackM;
      m.resync = Resync.None;
      m.limits = lim;
      return 'ok';
    }

    const cdt = (clientTime - m.clientTime) >>> 0;
    if (cdt > 0x7fffffff) return 'stale';
    let lead = m.clockLead + cdt - (recvAt - m.recvAt);
    if (lead < t.minClockLeadMs) lead = t.minClockLeadMs;
    if (lead > t.maxClockLeadMs) return 'clock';
    const dt = Math.min(cdt, t.maxReportGapMs) / 1000;

    const carry = Math.max(0, m.speed - L.momentumDecay * dt);
    const allowedSpeed = Math.max(L.maxSpeed, carry);
    const earned = allowedSpeed * dt * t.speedFactor;
    if (d > Math.max(t.teleportM, 3 * (earned + t.slackM))) return 'teleport';
    // carried-over budget is capped (no banking while idle); this report's own allowance is
    // not, so an honest client that hitched reports one long move over a long interval
    const budget = Math.min(m.budget, t.slackM + allowedSpeed * t.speedFactor * t.burstS) + earned;
    if (d > budget) return 'speed';
    const riseBudget = Math.min(m.riseBudget, t.slackM + L.maxRise * t.speedFactor * t.burstS) + L.maxRise * dt * t.speedFactor;
    if (dy > riseBudget) return 'rise';
    if (-dy > L.maxFall * dt * t.speedFactor + t.slackM) return 'fall';

    const measured = dt > 0 ? d / Math.max(dt, MIN_SPEED_DT) : m.speed;
    const envelope = m.speed + (L.maxAccel + (dy < 0 ? t.gravity : 0)) * dt;
    let strikes = Math.max(0, m.strikes - t.strikeDecayPerS * dt);
    if (measured > envelope + t.accelSlack) {
      strikes += 1;
      if (strikes >= t.accelStrikes) return 'accel';
    }

    const w = this.#world(m, x, y, z, true);
    if (w !== 'ok') return w;

    m.x = x;
    m.y = y;
    m.z = z;
    // speed above the mode's own top speed is momentum: it only ever decays
    m.speed = Math.max(0, Math.min(measured, envelope, allowedSpeed));
    m.strikes = strikes;
    m.budget = budget - d;
    m.riseBudget = dy > 0 ? riseBudget - dy : riseBudget;
    m.clientTime = clientTime >>> 0;
    m.recvAt = recvAt;
    m.clockLead = lead;
    m.limits = lim;
    return 'ok';
  }

  #world(m: Motion, x: number, y: number, z: number, checkPath: boolean): MoveVerdict {
    const g = this.world.groundHeight(x, z);
    if (g !== null && y < g - UNDERGROUND_M) return 'under_world';
    if (checkPath && this.world.segmentBlocked(m.x, m.y, m.z, x, y, z)) return 'collision';
    return 'ok';
  }

  #mix(a: MovementLimits, b: MovementLimits): MovementLimits {
    const o = this.#mixed;
    o.maxSpeed = Math.max(a.maxSpeed, b.maxSpeed);
    o.maxAccel = Math.max(a.maxAccel, b.maxAccel);
    o.maxRise = Math.max(a.maxRise, b.maxRise);
    o.maxFall = Math.max(a.maxFall, b.maxFall);
    o.momentumDecay = Math.min(a.momentumDecay, b.momentumDecay);
    return o;
  }
}
