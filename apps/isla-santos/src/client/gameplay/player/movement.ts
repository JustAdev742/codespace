/**
 * On-foot movement model: what the player (and later NPCs) want to do with their body,
 * turned into a velocity and a facing each fixed step. No physics here: the capsule
 * controller resolves collisions afterwards and reports back what actually happened.
 *
 * Feel targets (third-person action game, not a sim):
 * - Moving is camera-relative; the body turns to face where it goes, quickly at low speed
 *   and in wider arcs at a sprint. A full reversal at speed skids to a stop first rather
 *   than moonwalking.
 * - Speed ramps up in about half a second and stops in about a third.
 * - Jumps forgive late presses (coyote time) and early presses (buffer).
 * - Deep water switches to swimming: the chest floats at the surface.
 *
 * Speeds stay below the server's on-foot limits (src/shared/services/catalogMovement.ts in the
 * online build) so the movement validator never corrects an honest player.
 */
import type { PlayerMode } from '../../core/contracts';

export const MOVE = {
  /** Top speeds, m/s. */
  walk: 1.6,
  run: 4.2,
  sprint: 7.0,
  crouch: 1.3,
  crouchSprint: 2.2,
  swim: 1.4,
  swimSprint: 2.4,
  /** Top speed while aiming a weapon (a steady jog; no sprinting with the gun up). */
  aim: 2.9,
  /** Horizontal acceleration and braking on the ground, m/s². */
  accel: 9,
  decel: 14,
  /** Skid when reversing at speed. */
  skidDecel: 24,
  airAccel: 2.5,
  swimAccel: 3,
  /** Heavier than real gravity: snappier jumps, as players expect. */
  gravity: 9.81 * 1.6,
  terminal: 55,
  /** Jump take-off speed (≈0.8 m apex). */
  jumpSpeed: 5.0,
  /** Seconds after leaving a ledge during which a jump still counts. */
  coyote: 0.12,
  /** Seconds a jump press waits for the ground. */
  jumpBuffer: 0.14,
  /** Water depth (surface minus feet) at which swimming starts, and where it ends. */
  swimEnter: 1.3,
  swimExit: 1.05,
  /** Feet depth below the surface while floating (chest at the surface). */
  floatDepth: 1.38,
  /** Seconds airborne before the snapshot reports 'falling'. */
  fallReport: 0.55,
} as const;

/** What the controls ask for this step, already in world space. */
export interface MoveIntent {
  /** Desired horizontal direction in world space; length 0..1 is the stick deflection. */
  x: number;
  z: number;
  sprint: boolean;
  walk: boolean;
  /** Edge-triggered: pressed this step. */
  jump: boolean;
  crouchToggle: boolean;
  /**
   * Aim heading (0 = north, clockwise) while aiming a weapon, else null or absent. The body
   * turns to face it and travel strafes: the velocity follows the stick directly, sideways and
   * backwards included, with no turning arcs and no skid.
   */
  face?: number | null;
}

export const NO_INTENT: Readonly<MoveIntent> = { x: 0, z: 0, sprint: false, walk: false, jump: false, crouchToggle: false, face: null };

/** What the physics and the world reported about the character's surroundings. */
export interface MoveEnv {
  grounded: boolean;
  /** Water surface minus feet height, when over water; null on land. */
  waterDepth: number | null;
}

export interface MoveState {
  /** World velocity, m/s. */
  vx: number;
  vy: number;
  vz: number;
  /** Horizontal speed and unit travel direction (kept separately so turns keep speed). */
  speed: number;
  dirX: number;
  dirZ: number;
  /** Body facing: radians, 0 = north (−z), clockwise. */
  heading: number;
  grounded: boolean;
  airTime: number;
  /** Seconds since last grounded (coyote window). */
  sinceGrounded: number;
  /** Seconds left on a buffered jump press. */
  jumpBuffer: number;
  /** Seconds since the last jump take-off (so snap-to-ground does not swallow the jump). */
  sinceJump: number;
  crouched: boolean;
  swimming: boolean;
  /** Top speed the controls currently ask for (for animation and the snapshot gait). */
  targetSpeed: number;
}

export function createMoveState(heading = 0): MoveState {
  return {
    vx: 0, vy: 0, vz: 0, speed: 0, dirX: Math.sin(heading), dirZ: -Math.cos(heading), heading,
    grounded: true, airTime: 0, sinceGrounded: 0, jumpBuffer: 0, sinceJump: 10, crouched: false, swimming: false, targetSpeed: 0,
  };
}

const TAU = Math.PI * 2;
function wrap(a: number): number {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
}
function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(target, v + step) : Math.max(target, v - step);
}
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Heading (0 = north, clockwise) of a horizontal direction. */
export function headingOf(x: number, z: number): number {
  return Math.atan2(x, -z);
}

/** Top speed for a stick deflection and the modifiers held. */
export function targetSpeedFor(s: MoveState, intent: MoveIntent): number {
  const m = clamp01(Math.hypot(intent.x, intent.z));
  if (m < 0.08) return 0;
  if (s.swimming) return intent.sprint ? MOVE.swimSprint : MOVE.swim * Math.max(0.5, m);
  if (intent.face != null) return (s.crouched ? MOVE.crouch : intent.walk ? MOVE.walk : MOVE.aim) * Math.max(0.4, m);
  if (s.crouched) return (intent.sprint ? MOVE.crouchSprint : MOVE.crouch) * Math.max(0.4, m);
  if (intent.sprint) return MOVE.sprint;
  if (intent.walk) return MOVE.walk * Math.max(0.5, m);
  // A light stick push walks, a full push runs.
  return m < 0.55 ? MOVE.walk * Math.max(0.35, m / 0.55) : MOVE.walk + (MOVE.run - MOVE.walk) * clamp01((m - 0.55) / 0.35);
}

/** Locomotion for the snapshot and remote animation: 0 idle .. 1 walk .. 2 run .. 3 sprint. */
export function gaitOf(speed: number): number {
  if (speed <= MOVE.walk) return speed / MOVE.walk;
  if (speed <= MOVE.run) return 1 + (speed - MOVE.walk) / (MOVE.run - MOVE.walk);
  return Math.min(3, 2 + (speed - MOVE.run) / (MOVE.sprint - MOVE.run));
}

/**
 * Advance the movement state by dt: velocity (horizontal and vertical), facing, crouch,
 * jumping and swimming. `env` is what physics reported after the previous step.
 */
export function stepMovement(s: MoveState, intent: MoveIntent, env: MoveEnv, dt: number): void {
  // --- surroundings ------------------------------------------------------------------
  s.grounded = env.grounded && !(s.sinceJump < 0.1 && s.vy > 0);
  if (s.grounded) {
    s.sinceGrounded = 0;
    s.airTime = 0;
  } else {
    s.sinceGrounded += dt;
    s.airTime += dt;
  }
  s.sinceJump += dt;
  const depth = env.waterDepth;
  if (!s.swimming && depth !== null && depth > MOVE.swimEnter) {
    s.swimming = true;
    s.crouched = false;
  } else if (s.swimming && (depth === null || (depth < MOVE.swimExit && s.grounded))) {
    s.swimming = false;
  }

  // --- crouch and jump requests -------------------------------------------------------
  if (intent.crouchToggle && !s.swimming) s.crouched = !s.crouched;
  if (intent.jump) s.jumpBuffer = MOVE.jumpBuffer;
  else s.jumpBuffer = Math.max(0, s.jumpBuffer - dt);
  if (s.jumpBuffer > 0 && s.crouched) {
    // Jump while crouched stands up instead.
    s.crouched = false;
    s.jumpBuffer = 0;
  }
  if (s.jumpBuffer > 0 && !s.swimming && (s.grounded || s.sinceGrounded < MOVE.coyote) && s.sinceJump > 0.25) {
    s.vy = MOVE.jumpSpeed + Math.min(0.6, s.speed * 0.06);
    s.grounded = false;
    s.sinceGrounded = MOVE.coyote;
    s.jumpBuffer = 0;
    s.sinceJump = 0;
  }

  // --- horizontal ------------------------------------------------------------------------
  const target = targetSpeedFor(s, intent);
  s.targetSpeed = target;
  const m = Math.hypot(intent.x, intent.z);
  const control = s.grounded ? 1 : s.swimming ? 1 : 0;
  const strafe = intent.face != null && !s.swimming;
  if (strafe && control > 0) {
    // Aiming: steer the velocity vector straight at the stick, sideways and backwards alike.
    const k = m > 0.08 ? target / m : 0;
    const tx = intent.x * k, tz = intent.z * k;
    let vx = s.dirX * s.speed, vz = s.dirZ * s.speed;
    const ex = tx - vx, ez = tz - vz;
    const err = Math.hypot(ex, ez);
    const a = (Math.hypot(tx, tz) > s.speed ? MOVE.accel : MOVE.decel) * 1.25 * dt;
    if (err <= a) {
      vx = tx;
      vz = tz;
    } else {
      vx += (ex / err) * a;
      vz += (ez / err) * a;
    }
    const sp = Math.hypot(vx, vz);
    if (sp > 1e-4) {
      s.dirX = vx / sp;
      s.dirZ = vz / sp;
    }
    s.speed = sp;
  } else if (m > 0.08) {
    const ix = intent.x / m, iz = intent.z / m;
    const want = headingOf(ix, iz);
    const cur = headingOf(s.dirX, s.dirZ);
    const diff = wrap(want - cur);
    if (control === 0) {
      // Airborne: a little steering, no new speed.
      const vx = s.dirX * s.speed + ix * MOVE.airAccel * dt * Math.min(1, m);
      const vz = s.dirZ * s.speed + iz * MOVE.airAccel * dt * Math.min(1, m);
      const sp = Math.hypot(vx, vz);
      if (sp > 1e-4) {
        s.speed = Math.min(sp, Math.max(s.speed, MOVE.walk));
        s.dirX = vx / sp;
        s.dirZ = vz / sp;
      }
    } else if (Math.abs(diff) > 2.4 && s.speed > 2.5 && !s.swimming) {
      // Reversal at speed: brake hard along the old direction, then turn.
      s.speed = Math.max(0, s.speed - MOVE.skidDecel * dt);
    } else {
      // Turn the travel direction toward the input: fast when slow, wide arcs when fast.
      const rate = s.speed < 0.4 ? Infinity : s.swimming ? 3 : 15 - 9.5 * clamp01((s.speed - 1.5) / 5.5);
      const turn = Math.abs(diff) <= rate * dt ? diff : Math.sign(diff) * rate * dt;
      const h = cur + turn;
      s.dirX = Math.sin(h);
      s.dirZ = -Math.cos(h);
      // Hard turns cost a little speed.
      const a = s.swimming ? MOVE.swimAccel : s.speed < target ? MOVE.accel : MOVE.decel;
      s.speed = approach(s.speed, target * (1 - 0.25 * clamp01(Math.abs(diff) / 2.4) * clamp01(s.speed / 5)), a * dt);
    }
  } else if (control > 0) {
    s.speed = approach(s.speed, 0, (s.swimming ? MOVE.swimAccel : MOVE.decel) * dt);
  }
  s.vx = s.dirX * s.speed;
  s.vz = s.dirZ * s.speed;

  // --- facing ----------------------------------------------------------------------------
  if (strafe) {
    // Square up to the aim quickly; the spine and arms cover what is left (see hold.ts).
    const diff = wrap(intent.face! - s.heading);
    const rate = (s.grounded ? 16 : 8) * dt;
    s.heading = wrap(s.heading + (Math.abs(diff) <= rate ? diff : Math.sign(diff) * rate));
  } else if (s.speed > 0.15 || m > 0.08) {
    const want = m > 0.08 && s.speed < 0.4 ? headingOf(intent.x, intent.z) : headingOf(s.dirX, s.dirZ);
    const diff = wrap(want - s.heading);
    const rate = (s.swimming ? 4 : 13 - 5 * clamp01((s.speed - 2) / 5)) * dt;
    s.heading = wrap(s.heading + (Math.abs(diff) <= rate ? diff : Math.sign(diff) * rate));
  }

  // --- vertical --------------------------------------------------------------------------
  if (s.swimming && depth !== null) {
    // Buoyancy: ease the feet to floating depth.
    const err = depth - MOVE.floatDepth;
    s.vy = approach(s.vy, Math.max(-2, Math.min(2, err * 3)), 8 * dt);
  } else if (s.grounded) {
    // A small downward bias keeps the capsule in contact on slopes and steps.
    s.vy = -1;
  } else {
    s.vy = Math.max(-MOVE.terminal, s.vy - MOVE.gravity * dt);
  }
}

/** The player mode a snapshot reports for this movement state. */
export function modeOf(s: MoveState): PlayerMode {
  if (s.swimming) return 'swimming';
  if (!s.grounded && (s.airTime > MOVE.fallReport || s.vy < -10)) return 'falling';
  return 'onfoot';
}

/**
 * After physics: what the capsule actually did. Walls and ceilings stop the velocity they
 * blocked, so the body does not keep running in place against a wall at full speed.
 */
export function afterPhysics(s: MoveState, moved: { x: number; y: number; z: number }, dt: number, grounded: boolean): void {
  if (dt <= 0) return;
  // A wall met head-on takes the speed away, so the body does not keep running in place
  // against it. Glancing walls and slopes do not: the body slides along the wall or up the
  // slope at what the geometry allows, and is back to full speed when it clears.
  const actual = Math.hypot(moved.x, moved.z) / dt;
  const climbing = moved.y / dt > 0.3;
  if (s.speed > 0.2 && actual < s.speed * 0.3 && !climbing) {
    s.speed = Math.max(actual, s.speed - MOVE.decel * 2 * dt);
    s.vx = s.dirX * s.speed;
    s.vz = s.dirZ * s.speed;
  }
  const vy = moved.y / dt;
  if (s.vy > 0 && vy < s.vy * 0.5) s.vy = Math.min(s.vy, Math.max(0, vy)); // ceiling
  if (grounded && !s.swimming && s.vy < 0) s.vy = -1;
  s.grounded = grounded && !(s.sinceJump < 0.1 && s.vy > 0);
}
