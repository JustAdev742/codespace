/**
 * Procedural locomotion animator.
 *
 * No animation clips: the pose is synthesised every frame from the character's motion.
 * - A gait clock (cadence and duty factor from a speed table) decides when each foot lifts.
 * - Planted feet stay fixed in the world (no foot sliding); swinging feet travel to a
 *   predicted landing point that keeps the stance foot centred under the hip, re-aimed
 *   every frame so speed and direction changes are followed.
 * - Heel strike and toe-off roll the foot about the heel and the ball, which is what lets
 *   the leg reach a natural stride.
 * - The pelvis bobs, sways, twists and drops to keep the stance legs within reach; the
 *   spine counter-rotates, arms swing opposite the legs, the head stays level and looks
 *   where the player looks.
 * - Standing still, feet that drift out of place (turning on the spot, small shuffles)
 *   are corrected one at a time with small steps. Jumps, falls, landings, crouching and
 *   swimming have their own poses.
 *
 * World conventions: x east, y up, z south, heading 0 = north (-z), clockwise. Character
 * space faces -z with the right hand on +x; character→world is a rotation of -heading
 * about +y.
 */
import * as THREE from 'three';
import { applyDown, type DownInput } from './down';
import { HoldSolver, type HoldInput } from './hold';
import { damp, frameRotation, smoothstep01, solveTwoBone, wrapAngle } from './ik';
import { BindData, Pose } from './pose';
import { BONE_INDEX as BI, type Rig } from './rig';

export interface LocomotionInput {
  dt: number;
  /** World position of the feet (bottom of the character controller). */
  position: THREE.Vector3;
  /** Body facing, radians (0 = north, clockwise). */
  heading: number;
  /** World velocity (m/s). */
  velocity: THREE.Vector3;
  grounded: boolean;
  swimming: boolean;
  /** 0 standing .. 1 fully crouched. */
  crouch: number;
  /** Where the head looks relative to the body: yaw (clockwise) and pitch (up positive). */
  lookYaw: number;
  lookPitch: number;
  /** Walkable height under a world point, or null when unknown (flat ground at position.y is assumed). */
  ground?: (x: number, z: number, yHint: number) => number | null;
  /** Holding a weapon: the upper-body layer of hold.ts. */
  hold?: HoldInput | null;
  /** A punch in progress, 0..1 through it (hold.ts jab); ignored while a weapon is held. */
  punch?: number | null;
  /** Falling down or lying on the ground (down.ts); overrides the layers above. */
  down?: DownInput | null;
}

export interface FootstepEvent {
  side: 'L' | 'R';
  position: THREE.Vector3;
  /** Horizontal speed at the time of the step (m/s). */
  speed: number;
  kind: 'step' | 'scuff' | 'land';
  /** 0..1 loudness hint. */
  intensity: number;
}

// --- gait table ----------------------------------------------------------------------

/** One row per reference speed; values are interpolated linearly by speed. */
const GAIT_COLUMNS = ['speed', 'cadence', 'duty', 'lift', 'bob', 'bobSign', 'lean', 'arm', 'elbow', 'twist', 'roll', 'sway', 'spread', 'heel', 'toe', 'landBias', 'armOut'] as const;
type GaitKey = (typeof GAIT_COLUMNS)[number];
type Gait = Record<GaitKey, number>;
// prettier-ignore
const GAIT_TABLE: number[][] = [
  // speed cad   duty  lift  bob    sign  lean  arm   elbow twist roll  sway   spread heel  toe   land  armOut
  [0.0,  0.80, 0.66, 0.06, 0.000, 1.0,  0.00, 0.12, 0.18, 0.03, 0.02, 0.012, 1.00, 0.12, 0.40, 0.50, 0.00],
  [1.4,  0.93, 0.62, 0.08, 0.018, 1.0,  0.035,0.36, 0.26, 0.09, 0.055,0.026, 0.92, 0.30, 0.85, 0.50, 0.00],
  [2.2,  1.16, 0.52, 0.11, 0.020, 0.3,  0.06, 0.48, 0.55, 0.10, 0.05, 0.020, 0.80, 0.24, 0.95, 0.47, 0.03],
  [3.2,  1.30, 0.42, 0.15, 0.030, -1.0, 0.10, 0.58, 1.25, 0.10, 0.04, 0.012, 0.62, 0.10, 1.00, 0.40, 0.06],
  [4.4,  1.45, 0.33, 0.24, 0.040, -1.0, 0.14, 0.70, 1.40, 0.12, 0.04, 0.010, 0.52, 0.06, 1.05, 0.38, 0.08],
  [7.0,  1.75, 0.22, 0.38, 0.045, -1.0, 0.24, 0.95, 1.55, 0.14, 0.035,0.008, 0.42, 0.02, 1.10, 0.42, 0.10],
  [9.5,  1.90, 0.20, 0.42, 0.045, -1.0, 0.28, 1.05, 1.60, 0.14, 0.03, 0.006, 0.38, 0.00, 1.10, 0.42, 0.10],
];

/**
 * Hip-to-ankle length of the rig the gait table was tuned on (procedural body, 1.78 m).
 * Other legs move dynamically similarly (equal Froude number v²/gL): a shorter leg takes
 * quicker, shorter steps at the same speed, so its knees bend as much as the reference's
 * rather than sinking the pelvis to reach a stride sized for longer legs.
 */
const REF_LEG = 0.864;

function gaitAt(speed: number, out: Gait): Gait {
  const t = GAIT_TABLE;
  let i = 0;
  while (i < t.length - 2 && speed > t[i + 1]![0]!) i++;
  const a = t[i]!, b = t[i + 1]!;
  const f = THREE.MathUtils.clamp((speed - a[0]!) / (b[0]! - a[0]!), 0, 1);
  GAIT_COLUMNS.forEach((k, c) => {
    out[k] = a[c]! + (b[c]! - a[c]!) * f;
  });
  out.speed = speed;
  return out;
}

// --- feet ----------------------------------------------------------------------------

interface Foot {
  side: -1 | 1;
  name: 'L' | 'R';
  planted: boolean;
  /** Ground point under the ankle when the foot is flat (world). */
  origin: THREE.Vector3;
  /** World yaw of the foot (heading convention). */
  yaw: number;
  /** Foot pitch relative to the ground (toe up positive). */
  pitch: number;
  /** Ground slope along the foot (radians) where it is planted. */
  slope: number;
  /** Swing state: start point (world) and its offset from the body at lift-off. */
  from: THREE.Vector3;
  relFrom: THREE.Vector3;
  /** Current landing target (world ground point). */
  target: THREE.Vector3;
  fromYaw: number;
  fromPitch: number;
  t: number;
  dur: number;
  liftHeight: number;
  kind: FootstepEvent['kind'];
  /** Current height of the swing arc. */
  lift: number;
  /** Seconds since landing. */
  stanceTime: number;
  /** Index of the gait cycle whose swing this foot has taken (see #stepFeet). */
  turn: number;
  /** Its turn to swing has come and it waits for the other foot to land (walking). */
  due: boolean;
  /** Gait cycle this foot is in, counted from its lift time, and the share of it done. */
  cycle: number;
  u: number;
  /** Ankle (world) as last solved. */
  ankle: THREE.Vector3;
  /** Highest hips height (character space) at which this planted foot is still reachable. */
  room: number;
}

function makeFoot(side: -1 | 1): Foot {
  return {
    side, name: side < 0 ? 'L' : 'R', planted: true, origin: new THREE.Vector3(), yaw: 0, pitch: 0, slope: 0,
    from: new THREE.Vector3(), relFrom: new THREE.Vector3(), target: new THREE.Vector3(), fromYaw: 0, fromPitch: 0, t: 0, dur: 0.3, liftHeight: 0.05, kind: 'step', lift: 0,
    stanceTime: 0, turn: -Infinity, due: false, cycle: 0, u: 0, ankle: new THREE.Vector3(), room: Infinity,
  };
}

// --- scratch -------------------------------------------------------------------------

const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, -1);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _knee = new THREE.Vector3(), _ankleR = new THREE.Vector3(), _hipJ = new THREE.Vector3(), _pole = new THREE.Vector3();
const _e = new THREE.Euler();

function qEuler(x: number, y: number, z: number, order: THREE.EulerOrder, out: THREE.Quaternion): THREE.Quaternion {
  _e.set(x, y, z, order);
  return out.setFromEuler(_e);
}
const qAxis = (axis: THREE.Vector3, angle: number, out: THREE.Quaternion) => out.setFromAxisAngle(axis, angle);

/** Rotate a horizontal world vector into character space (heading h). */
function toCharDir(x: number, z: number, h: number, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(h), s = Math.sin(h);
  return out.set(x * c + z * s, 0, -x * s + z * c);
}

export class Animator {
  readonly pose = new Pose();
  readonly bind: BindData;
  onFootstep: ((e: FootstepEvent) => void) | null = null;

  readonly #feet: [Foot, Foot] = [makeFoot(-1), makeFoot(1)];
  readonly #g = {} as Gait;
  /** Per leg (L, R): generated assets are not perfectly symmetric, and IK must match each leg exactly. */
  readonly #thighLen: [number, number];
  readonly #shinLen: [number, number];
  readonly #legLen: number;
  readonly #ankleH: number;
  /** Foot-local reference points relative to the ankle's ground projection (z forward = -z). */
  readonly #heelZ: number;
  readonly #ballZ: number;
  readonly #ballY: number;
  readonly #bindThighDir: THREE.Vector3[];
  readonly #bindShinDir: THREE.Vector3[];
  readonly #bindArmDir: THREE.Vector3[];
  readonly #bindForeDir: THREE.Vector3[];
  readonly #wristHinge: THREE.Vector3[];
  readonly #restX: number[];
  /** Resting arm abduction per side (rad): hands just clear the hips. */
  readonly #armRest: [number, number];
  /** sqrt(REF_LEG / leg): time scale between this leg and the gait table's. */
  readonly #froude: number;

  #initialized = false;
  #phase = 0;
  /** Whole gait cycles completed since the character set off. */
  #turns = 0;
  #moving = false;
  #time = 0;
  #speed = 0;
  #heading = 0;
  #yawRate = 0;
  #rootY = 0;
  #pelvisY = 0;
  #lean = 0;
  #bank = 0;
  #airTime = 0;
  #airVy = 0;
  #landDip = 0;
  #swim = 0;
  #wasSwimming = false;
  #swimPhase = 0;
  #crouch = 0;
  readonly #lastPos = new THREE.Vector3();
  readonly #vel = new THREE.Vector3();
  readonly #accel = new THREE.Vector3();

  constructor(readonly rig: Rig) {
    this.bind = new BindData(rig);
    const j = (b: keyof typeof BI) => this.bind.joint[BI[b]]!;
    this.#thighLen = [j('thighL').distanceTo(j('shinL')), j('thighR').distanceTo(j('shinR'))];
    this.#shinLen = [j('shinL').distanceTo(j('footL')), j('shinR').distanceTo(j('footR'))];
    this.#legLen = Math.min(this.#thighLen[0] + this.#shinLen[0], this.#thighLen[1] + this.#shinLen[1]);
    this.#ankleH = (j('footL').y + j('footR').y) / 2;
    const H = rig.dims.height;
    this.#heelZ = 0.034 * H;
    this.#ballZ = (j('toeL').z - j('footL').z + j('toeR').z - j('footR').z) / 2;
    this.#ballY = (j('toeL').y + j('toeR').y) / 2;
    this.#bindThighDir = [j('shinL').clone().sub(j('thighL')).normalize(), j('shinR').clone().sub(j('thighR')).normalize()];
    this.#bindShinDir = [j('footL').clone().sub(j('shinL')).normalize(), j('footR').clone().sub(j('shinR')).normalize()];
    this.#bindArmDir = [j('forearmL').clone().sub(j('upperArmL')).normalize(), j('forearmR').clone().sub(j('upperArmR')).normalize()];
    this.#bindForeDir = [j('handL').clone().sub(j('forearmL')).normalize(), j('handR').clone().sub(j('forearmR')).normalize()];
    this.#wristHinge = this.#bindForeDir.map((d) => new THREE.Vector3().crossVectors(d, FWD).normalize());
    this.#restX = [j('footL').x, j('footR').x];
    const d = rig.dims;
    const estimate = 0.09 + (d.girth - 0.86) * 0.22 + d.belly * 0.06;
    this.#armRest = [0, 1].map((s) => {
      if (!d.handClear) return estimate;
      // Wrist (forearm end) must pass 3.5 cm outside the measured hip/thigh surface.
      const shoulder = s === 0 ? j('upperArmL') : j('upperArmR');
      const wrist = s === 0 ? j('handL') : j('handR');
      const elbow = s === 0 ? j('forearmL') : j('forearmR');
      const reach = shoulder.distanceTo(elbow) + elbow.distanceTo(wrist);
      const need = d.handClear[s]! + 0.035 - Math.abs(shoulder.x);
      return THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(need / reach, -1, 1)), 0.02, 0.4) + 0.015;
    }) as [number, number];
    this.#pelvisY = j('hips').y;
    this.#froude = THREE.MathUtils.clamp(Math.sqrt(REF_LEG / this.#legLen), 0.8, 1.25);
  }

  /** Hip-to-ankle length of the shorter leg. */
  get legLength(): number {
    return this.#legLen;
  }

  /** Snap the feet under the body (spawns, teleports, leaving vehicles). */
  reset(position: THREE.Vector3, heading: number, ground?: LocomotionInput['ground']): void {
    for (const f of this.#feet) {
      this.#restPoint(f, position, heading, f.origin);
      f.origin.y = ground?.(f.origin.x, f.origin.z, position.y + 0.5) ?? position.y;
      f.planted = true;
      f.yaw = heading;
      f.pitch = 0;
      f.slope = 0;
      f.stanceTime = 1;
      f.turn = -Infinity;
    }
    this.#heading = heading;
    this.#rootY = position.y;
    this.#lastPos.copy(position);
    this.#pelvisY = this.bind.j('hips').y;
    this.#speed = 0;
    this.#moving = false;
    this.#airTime = 0;
    this.#landDip = 0;
    this.#initialized = true;
  }

  /** Visual root height (smoothed controller height); place the model root here. */
  get rootY(): number {
    return this.#rootY;
  }

  update(inp: LocomotionInput): Pose {
    const dt = THREE.MathUtils.clamp(inp.dt, 0, 0.1);
    if (!this.#initialized || inp.position.distanceToSquared(this.#lastPos) > 9) this.reset(inp.position, inp.heading, inp.ground);
    this.#time += dt;
    const h = inp.heading;
    const H = this.rig.dims.height;

    // Smoothed motion state.
    const vx = inp.velocity.x, vz = inp.velocity.z;
    const speed = Math.hypot(vx, vz);
    if (dt > 0) {
      this.#accel.set((vx - this.#vel.x) / dt, 0, (vz - this.#vel.z) / dt);
      this.#yawRate = damp(this.#yawRate, wrapAngle(h - this.#heading) / dt, 8, dt);
    }
    this.#vel.set(vx, inp.velocity.y, vz);
    this.#heading = h;
    this.#speed = damp(this.#speed, speed, 20, dt);
    this.#crouch = damp(this.#crouch, inp.crouch, 10, dt);
    // Stairs and step-ups move the controller in jumps; the visual root follows smoothly.
    const dy = inp.position.y - this.#rootY;
    this.#rootY = Math.abs(dy) > 0.6 ? inp.position.y : inp.position.y - dy * Math.exp(-18 * dt);
    this.#lastPos.copy(inp.position);

    // Look the gait up at the speed that is dynamically similar for the reference leg, then
    // scale its times and lengths back to this leg.
    const fr = this.#froude;
    const g = gaitAt((this.#speed * fr) / (1 + this.#crouch * 0.35), this.#g);
    g.cadence *= fr;
    const lengthScale = 1 / (fr * fr);
    g.lift *= lengthScale;
    g.bob *= lengthScale;
    g.sway *= lengthScale;
    if (this.#crouch > 0.01) {
      g.cadence *= 1 - 0.12 * this.#crouch;
      g.lift *= 1 - 0.3 * this.#crouch;
      g.arm *= 1 - 0.5 * this.#crouch;
      g.duty = Math.max(g.duty, 0.5 + 0.12 * this.#crouch);
    }

    // Mode weights.
    if (this.#wasSwimming && !inp.swimming) this.#plantAtRest(inp);
    this.#wasSwimming = inp.swimming;
    this.#swim = damp(this.#swim, inp.swimming ? 1 : 0, 5, dt);
    if (!inp.grounded && !inp.swimming) {
      this.#airTime += dt;
      this.#airVy = inp.velocity.y;
    } else {
      if (this.#airTime > 0.25 && !inp.swimming) this.#land(inp, speed);
      this.#airTime = 0;
    }
    const air = smoothstep01((this.#airTime - 0.08) / 0.15);
    this.#landDip *= Math.exp(-5.5 * dt);

    if (air < 1 && this.#swim < 0.999) this.#stepFeet(inp, g, dt, speed);

    this.#solve(inp, g, dt, air, H);
    const hold = inp.hold;
    this.#holding = !!hold && hold.weight > 0.001 && this.#swim < 0.5;
    if (this.#holding) {
      this.#holdSolver ??= new HoldSolver(this.rig, this.bind);
      this.#holdSolver.solve(this.pose, hold!, this.#lean);
    }
    if (!this.#holding && inp.punch != null && inp.punch > 0 && inp.punch < 1 && this.#swim < 0.5) {
      this.#holdSolver ??= new HoldSolver(this.rig, this.bind);
      this.#holdSolver.jab(this.pose, inp.punch);
    }
    this.down = inp.down ? applyDown(this.pose, this.bind, inp.down) : 0;
    return this.pose;
  }

  /** How far down the body is after the last update: 0 standing .. 1 lying at rest. */
  down = 0;

  #holdSolver: HoldSolver | null = null;
  #holding = false;

  /** Weapon frame → character space while a weapon is held (see hold.ts), else null. */
  get weapon(): THREE.Matrix4 | null {
    return this.#holding ? this.#holdSolver!.weapon : null;
  }

  /**
   * The held weapon's transform in the final pose (weapon frame → character space), following
   * the right hand while the hold layer blends in or out. False when nothing is held.
   */
  weaponInHand(out: THREE.Matrix4): boolean {
    if (!this.#holding) return false;
    this.#holdSolver!.attach(this.pose, out);
    return true;
  }

  /** The hold layer, for tests and debugging (null until a weapon is first held). */
  get holdSolver(): HoldSolver | null {
    return this.#holdSolver;
  }

  // --- feet ----------------------------------------------------------------------------

  #restPoint(f: Foot, pos: THREE.Vector3, h: number, out: THREE.Vector3): THREE.Vector3 {
    const x = this.#restX[f.side < 0 ? 0 : 1]! * (1 + 0.25 * this.#crouch);
    return out.set(pos.x + Math.cos(h) * x, pos.y, pos.z + Math.sin(h) * x);
  }

  #groundAt(inp: LocomotionInput, x: number, z: number): number {
    return inp.ground?.(x, z, inp.position.y + 0.6) ?? inp.position.y;
  }

  /** Forward ground travel of the ankle over the foot for a given pitch (rolling over heel/ball). */
  #ankleLocal(pitch: number, out: THREE.Vector3): THREE.Vector3 {
    // Foot-local: x right, y up, z backward (character convention), origin = ankle ground projection.
    const a = this.#ankleH;
    if (pitch >= 0) {
      // Rotate about the heel (behind the ankle at +heelZ).
      const rz = -this.#heelZ, ry = a; // ankle - heel
      const c = Math.cos(pitch), s = Math.sin(pitch);
      return out.set(0, ry * c - rz * s, this.#heelZ + ry * s + rz * c);
    }
    // Rotate about the ball (ahead of the ankle at ballZ < 0).
    const rz = -this.#ballZ, ry = a - this.#ballY;
    const c = Math.cos(pitch), s = Math.sin(pitch);
    return out.set(0, this.#ballY + ry * c - rz * s, this.#ballZ + ry * s + rz * c);
  }

  #stepFeet(inp: LocomotionInput, g: Gait, dt: number, speed: number): void {
    const [L, R] = this.#feet;
    const h = inp.heading;
    const moving = this.#speed > 0.22 && speed > 0.12;
    const beta = g.duty;

    if (moving) {
      if (!this.#moving) {
        // Start with the foot that is further behind along the direction of travel. The
        // other foot is under the body, i.e. at mid-stance, so the first swing is a short
        // half step (as people do when they set off).
        const dirx = inp.velocity.x / Math.max(speed, 1e-6), dirz = inp.velocity.z / Math.max(speed, 1e-6);
        const behindL = (L.origin.x - inp.position.x) * dirx + (L.origin.z - inp.position.z) * dirz;
        const behindR = (R.origin.x - inp.position.x) * dirx + (R.origin.z - inp.position.z) * dirz;
        const first = behindL <= behindR ? L : R;
        this.#phase = first === L ? (beta / 2 + 0.5) % 1 : beta / 2;
        this.#turns = 0;
        L.turn = R.turn = -Infinity;
        if (first.planted && (first === L ? R : L).planted) {
          first.turn = Math.floor(this.#phase - beta - (first.side < 0 ? 0 : 0.5));
          this.#beginSwing(first, inp.position, Math.max(0.2, (0.5 - beta / 2) / g.cadence), g.lift, 'step');
        }
      }
      const next = this.#phase + g.cadence * dt;
      this.#turns += Math.floor(next);
      this.#phase = next % 1;
    }
    this.#moving = moving;

    // Each foot swings for the first `window` of the cycle that starts at its lift time, and
    // takes one swing a cycle. The rule is a state, not an event: a planted foot that is
    // inside its window and has not taken that cycle's swing lifts, with the time the window
    // has left. An event (the phase passing the lift time) is lost whenever the foot is in
    // the air at that instant or the lift time moves with the speed, and a foot that misses
    // its turn is dragged until it is left behind, steps late and misses the next turn as
    // well: a limp that never ends.
    //
    // A frame is a coarse clock for this: at a run one frame moves the body 7 cm, and a foot
    // kept on the ground for that long past its time pulls the hips down by as much. So the
    // foot leaves on the last frame before its time, never on the first one after.
    const window = 1 - beta;
    const lead = moving ? g.cadence * dt : 0;
    for (const f of this.#feet) {
      const cycle = this.#turns + this.#phase - beta - (f.side < 0 ? 0 : 0.5);
      f.cycle = Math.floor(cycle);
      f.u = cycle - f.cycle;
      // The window that opens before the next frame counts as open.
      if (f.u >= 1 - lead) {
        f.cycle++;
        f.u -= 1;
      }
      f.due = false;
    }
    // Both feet down and both due (a landing from a jump during the run's flight phase): the
    // one further into its window stays as the stance foot.
    if (moving && L.planted && R.planted && L.u < window && R.u < window && L.turn < L.cycle && R.turn < R.cycle) {
      const stays = L.u > R.u ? L : R;
      stays.turn = stays.cycle;
    }
    for (const f of this.#feet) {
      const other = f === L ? R : L;
      if (!f.planted) continue;
      f.stanceTime += dt;
      const open = moving && f.u < window;
      if (open && f.turn < f.cycle) {
        if (beta < 0.5 || other.planted) {
          f.turn = f.cycle;
          // A late start lands late rather than rushing: never under 60 % of a full swing.
          this.#beginSwing(f, inp.position, Math.max(window - f.u, 0.6 * window) / g.cadence, g.lift, 'step');
          continue;
        }
        f.due = true;
      }
      // Left behind (sudden starts, shoves, sharp turns at speed): the hips would have to
      // sink too far to keep this foot, so it steps now. Inside its window that is its
      // swing; before it, the foot lands and takes its turn straight after, back in step.
      if (f.room < this.bind.j('hips').y - 0.2 * this.legLength) {
        if (open) f.turn = f.cycle;
        f.due = false;
        this.#beginSwing(f, inp.position, 0.2, Math.max(0.06, g.lift * 0.7), moving ? 'step' : 'scuff');
      }
    }

    // Standing still: corrective steps, one foot at a time.
    if (!moving && L.planted && R.planted) {
      let worst: Foot | null = null;
      let worstErr = 0;
      for (const f of this.#feet) {
        this.#restPoint(f, inp.position, h, _v);
        const posErr = Math.hypot(f.origin.x - _v.x, f.origin.z - _v.z);
        const yawErr = Math.abs(wrapAngle(f.yaw - h));
        const err = Math.max(posErr / 0.11, yawErr / 0.55);
        if (err > 1 && err > worstErr && f.stanceTime > 0.12) {
          worst = f;
          worstErr = err;
        }
      }
      if (worst) this.#beginSwing(worst, inp.position, 0.3, 0.045, 'scuff');
    }

    for (const f of this.#feet) if (!f.planted) this.#advanceSwing(f, inp, g, dt);
  }

  #beginSwing(f: Foot, body: THREE.Vector3, dur: number, lift: number, kind: FootstepEvent['kind']): void {
    f.planted = false;
    f.from.copy(f.origin);
    f.relFrom.set(f.origin.x - body.x, 0, f.origin.z - body.z);
    f.fromYaw = f.yaw;
    f.fromPitch = f.pitch;
    f.t = 0;
    f.dur = THREE.MathUtils.clamp(dur, 0.12, 0.6);
    f.liftHeight = lift;
    f.kind = kind;
    f.lift = 0;
  }

  /** Where a swinging foot should land, given the time left in its swing. */
  #landingTarget(f: Foot, inp: LocomotionInput, g: Gait, remaining: number, out: THREE.Vector3): THREE.Vector3 {
    const vx = inp.velocity.x, vz = inp.velocity.z;
    const speed = Math.hypot(vx, vz);
    const hh = inp.heading + THREE.MathUtils.clamp(this.#yawRate * remaining, -0.6, 0.6);
    let ahead = 0;
    if (this.#moving && speed > 0.05) {
      // Body travel during the coming stance minus the ankle's own roll over the foot,
      // split so the stance is centred (walking) or biased behind (running push-off).
      const stance = g.duty / g.cadence;
      const roll = this.#ankleLocal(-g.toe, _v4).z * -1 - this.#ankleLocal(g.heel, _v3).z * -1;
      const excursion = Math.max(0, speed * stance - roll);
      // Running: split the ankle's travel past the hip so touchdown and toe-off need the
      // same pelvis height. Feet whose ankle sits high or whose ball is close to the ankle
      // gain little height rolling onto the toes, so they land further ahead instead of
      // trailing far behind at toe-off.
      const run = smoothstep01((g.speed - 2.4) / 1.4);
      const bias = run > 0 ? THREE.MathUtils.lerp(g.landBias, this.#balancedLanding(excursion, g), run) : g.landBias;
      // Distance from the landing point to the hip, along the travel direction.
      ahead = excursion * bias + this.#ankleLocal(g.heel, _v3).z;
      ahead = Math.min(ahead, this.legLength * 0.62);
    }
    const lateral = this.#restX[f.side < 0 ? 0 : 1]! * g.spread * (1 + 0.25 * this.#crouch);
    const dirx = speed > 0.05 ? vx / speed : 0, dirz = speed > 0.05 ? vz / speed : 0;
    out.set(
      inp.position.x + vx * remaining + dirx * ahead + Math.cos(hh) * lateral,
      0,
      inp.position.z + vz * remaining + dirz * ahead + Math.sin(hh) * lateral,
    );
    out.y = this.#groundAt(inp, out.x, out.z);
    return out;
  }

  /**
   * Share of a stance's ankle travel (past the hip) that lies ahead of the hip at touchdown,
   * chosen so the leg reaches the heel strike and the toe-off with the hips at one height.
   */
  #balancedLanding(excursion: number, g: Gait): number {
    if (excursion < 1e-3) return g.landBias;
    const L = this.legLength;
    const aStrike = this.#ankleLocal(g.heel, _v3).y;
    const aToeOff = this.#ankleLocal(-g.toe, _v3).y;
    const reach = (d: number) => Math.sqrt(Math.max(0, L * L - d * d));
    let lo = 0, hi = excursion;
    for (let i = 0; i < 14; i++) {
      const m = (lo + hi) / 2;
      if (aStrike + reach(m) > aToeOff + reach(excursion - m)) lo = m;
      else hi = m;
    }
    return THREE.MathUtils.clamp((lo + hi) / 2 / excursion, 0.3, 0.6);
  }

  #advanceSwing(f: Foot, inp: LocomotionInput, g: Gait, dt: number): void {
    f.t = Math.min(1, f.t + dt / f.dur);
    const t = f.t;
    const remaining = (1 - t) * f.dur;
    const target = this.#landingTarget(f, inp, g, remaining, f.target);
    const e = t * t * t * (t * (t * 6 - 15) + 10);
    // Horizontal path: cubic Hermite in body-relative space from the lift-off offset to the
    // landing offset. Both end tangents equal the ground's motion relative to the body, so
    // the foot leaves and meets the ground with zero world velocity, and running feet show
    // the natural loop (heel kick behind, reach forward, claw back before contact).
    const vx = inp.velocity.x, vz = inp.velocity.z;
    const bodyLandX = inp.position.x + vx * remaining, bodyLandZ = inp.position.z + vz * remaining;
    const p1x = target.x - bodyLandX, p1z = target.z - bodyLandZ;
    // Running feet leave the ground already swinging forward (the push-off hides the jump),
    // which keeps the heel-kick loop compact at sprint speeds.
    const k = -f.dur * (0.85 - 0.4 * smoothstep01((g.speed - 2.4) / 1.4));
    const t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    f.origin.x = inp.position.x + h00 * f.relFrom.x + h10 * k * vx + h01 * p1x + h11 * k * vx;
    f.origin.z = inp.position.z + h00 * f.relFrom.z + h10 * k * vz + h01 * p1z + h11 * k * vz;
    const baseY = f.from.y + (target.y - f.from.y) * smoothstep01(t * 1.25);
    // Clear whatever is under the foot right now (kerbs, stairs).
    const under = this.#groundAt(inp, f.origin.x, f.origin.z);
    f.origin.y = Math.max(baseY, under * (1 - t) + baseY * t);
    // Running lifts the heel early (heel kick); walking peaks mid-swing.
    const run = smoothstep01((g.speed - 2.4) / 1.4);
    f.lift = f.liftHeight * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8 - 0.25 * run)), 0.9);
    const toeOut = f.side * 0.1;
    const targetYaw = inp.heading + toeOut * (1 - 0.6 * smoothstep01(this.#speed / 3));
    f.yaw = f.fromYaw + wrapAngle(targetYaw - f.fromYaw) * e;
    // Toe-off pitch → toes down mid-swing → toes up for heel strike.
    const strike = this.#moving ? g.heel : 0;
    f.pitch = t < 0.5 ? f.fromPitch + (-0.2 - f.fromPitch) * smoothstep01(t / 0.5) * 0.6 : (-0.12 + (strike + 0.12) * smoothstep01((t - 0.5) / 0.4));
    if (t >= 1) {
      f.planted = true;
      f.stanceTime = 0;
      f.lift = 0;
      f.pitch = strike;
      f.origin.y = target.y;
      // Ground slope along the foot.
      const fx = Math.sin(f.yaw), fz = -Math.cos(f.yaw);
      const span = 0.12;
      const yb = this.#groundAt(inp, f.origin.x + fx * span, f.origin.z + fz * span);
      const yh = this.#groundAt(inp, f.origin.x - fx * span * 0.5, f.origin.z - fz * span * 0.5);
      f.slope = THREE.MathUtils.clamp(Math.atan2(yb - yh, span * 1.5), -0.45, 0.45);
      const speed = Math.hypot(inp.velocity.x, inp.velocity.z);
      this.onFootstep?.({
        side: f.name,
        position: new THREE.Vector3(f.origin.x, f.origin.y, f.origin.z),
        speed,
        kind: f.kind,
        intensity: f.kind === 'scuff' ? 0.25 : THREE.MathUtils.clamp(0.35 + speed / 7, 0.35, 1),
      });
    }
  }

  #plantAtRest(inp: LocomotionInput): void {
    for (const f of this.#feet) {
      this.#restPoint(f, inp.position, inp.heading, f.origin);
      f.origin.y = this.#groundAt(inp, f.origin.x, f.origin.z);
      f.planted = true;
      f.stanceTime = 0;
      f.pitch = 0;
      f.yaw = inp.heading;
      f.turn = -Infinity;
    }
  }

  #land(inp: LocomotionInput, speed: number): void {
    const impact = Math.max(0, -this.#airVy);
    this.#landDip = Math.max(this.#landDip, THREE.MathUtils.clamp(impact * 0.028, 0.02, 0.32));
    for (const f of this.#feet) {
      this.#restPoint(f, inp.position, inp.heading, f.origin);
      // Moving landings put one foot ahead.
      if (speed > 1) {
        const k = (f.side < 0 ? 0.18 : -0.08) * Math.min(1, speed / 4);
        f.origin.x += (inp.velocity.x / speed) * k;
        f.origin.z += (inp.velocity.z / speed) * k;
      }
      f.origin.y = this.#groundAt(inp, f.origin.x, f.origin.z);
      f.planted = true;
      f.stanceTime = 0;
      f.pitch = 0;
      f.yaw = inp.heading;
      f.turn = -Infinity;
    }
    this.onFootstep?.({
      side: 'L',
      position: inp.position.clone(),
      speed,
      kind: 'land',
      intensity: THREE.MathUtils.clamp(impact / 9, 0.2, 1),
    });
  }

  // --- pose ------------------------------------------------------------------------------

  #solve(inp: LocomotionInput, g: Gait, dt: number, air: number, H: number): void {
    const pose = this.pose;
    const bind = this.bind;
    const h = inp.heading;
    const phase = this.#phase;
    const beta = g.duty;
    const move = smoothstep01((this.#speed - 0.1) / 0.6) * (this.#moving ? 1 : 0.6);
    const crouch = this.#crouch;
    const swim = this.#swim;
    const TAU = Math.PI * 2;

    // Velocity in character space (for lean direction and strafing).
    toCharDir(inp.velocity.x, inp.velocity.z, h, _v);
    const fwdSpeed = -_v.z;
    const fwdShare = this.#speed > 0.2 ? THREE.MathUtils.clamp(fwdSpeed / Math.max(this.#speed, 0.2), -1, 1) : 1;
    toCharDir(this.#accel.x, this.#accel.z, h, _v2);

    // --- pelvis ---------------------------------------------------------------------------
    const hipsBind = bind.j('hips');
    const breathe = Math.sin(this.#time * TAU * 0.24);
    const idleShift = Math.sin(this.#time * TAU * 0.07) * (1 - move);
    const bob = g.bob * g.bobSign * Math.cos(2 * TAU * (phase - beta / 2)) * move;
    const sway = -g.sway * Math.cos(TAU * (phase - beta / 2)) * move + idleShift * 0.012;
    const twist = -g.twist * Math.cos(TAU * phase) * move * Math.max(0.3, Math.abs(fwdShare));
    const roll = g.roll * Math.cos(TAU * (phase - (1 + beta) / 2)) * move + idleShift * 0.02;
    const leanTarget = (g.lean * Math.sign(fwdSpeed || 1) * Math.abs(fwdShare) + THREE.MathUtils.clamp(-_v2.z * 0.012, -0.12, 0.12)) * (1 - air) + crouch * 0.28;
    this.#lean = damp(this.#lean, leanTarget, 6, dt);
    const bankTarget = THREE.MathUtils.clamp(-this.#yawRate * this.#speed * 0.035, -0.28, 0.28) * (1 - air);
    this.#bank = damp(this.#bank, bankTarget, 6, dt);

    // Swim: pitch the body toward horizontal when moving.
    const swimPitch = swim * smoothstep01(this.#speed / 1.2) * 1.25;
    if (swim > 0.001) this.#swimPhase = (this.#swimPhase + dt * (0.45 + this.#speed * 0.35)) % 1;
    const lean = this.#lean * (1 - swim) + swimPitch;
    const rHips = pose.rot[BI.hips]!;
    qEuler(-lean * 0.45, twist, roll + this.#bank, 'YZX', rHips);
    const hipsZ = hipsBind.z + this.#lean * 0.05;

    let targetY = hipsBind.y - crouch * 0.3 * this.legLength + bob - this.#landDip - (1 - move) * 0.004 * (1 + breathe);
    let hardMax = Infinity;
    // Keep the legs within reach: planted feet fully, swinging feet as they leave and
    // approach the ground (the pelvis descends ahead of heel strike, as in real gait).
    for (const f of this.#feet) f.room = Infinity;
    if ((inp.grounded || this.#airTime < 0.05) && swim < 0.5) {
      const walk = smoothstep01((g.duty - 0.45) / 0.1);
      const soft = this.legLength * 0.995 + 0.01;
      for (const f of this.#feet) {
        // Hip joint offset from the hips joint, with the pelvis rotation.
        const hipOff = _v.copy(bind.offset[f.side < 0 ? BI.thighL : BI.thighR]!).applyQuaternion(rHips);
        // How high the hips may be for this leg to reach an ankle position; `lead` seconds
        // ahead the body will have moved on, which matters for the landing target.
        const room = (ankle: THREE.Vector3, r: number, lead = 0) => {
          toCharDir(ankle.x - inp.position.x - inp.velocity.x * lead, ankle.z - inp.position.z - inp.velocity.z * lead, h, _v4);
          const dx = _v4.x - (sway + hipOff.x), dz = _v4.z - (hipsZ + hipOff.z);
          return ankle.y - this.#rootY - hipOff.y + Math.sqrt(Math.max(0, r * r - dx * dx - dz * dz));
        };
        if (f.planted) {
          // Soft target allows a slightly straight knee; planted feet must be reached exactly.
          const ankle = this.#ankleWorld(f, _v3);
          targetY -= Math.max(0, targetY - room(ankle, soft));
          f.room = room(ankle, this.legLength * 0.9985);
          hardMax = Math.min(hardMax, f.room);
          continue;
        }
        // Walking: the trailing leg stays in reach as it leaves the ground.
        const early = (1 - smoothstep01(f.t / 0.35)) * walk;
        if (early > 0) targetY -= early * Math.max(0, targetY - room(this.#ankleWorld(f, _v3), soft));
        // Before contact the pelvis descends to where the landing leg will need it.
        const late = smoothstep01((f.t - 0.45) / 0.45);
        if (late > 0) {
          this.#ankleLocal(this.#moving ? g.heel : 0, _v2);
          _v3.set(f.target.x - Math.sin(h) * _v2.z, f.target.y + _v2.y, f.target.z + Math.cos(h) * _v2.z);
          targetY -= late * Math.max(0, targetY - room(_v3, soft, (1 - f.t) * f.dur));
        }
      }
    }
    // Airborne: tuck slightly; swimming: float level.
    targetY = THREE.MathUtils.lerp(targetY, hipsBind.y - 0.06 + THREE.MathUtils.clamp(this.#airVy * 0.01, -0.04, 0.04), air);
    const rate = targetY < this.#pelvisY ? 30 : 14;
    this.#pelvisY = damp(this.#pelvisY, targetY, rate, dt);
    // A planted foot is never pulled off its spot by a lagging pelvis.
    if (this.#pelvisY > hardMax) this.#pelvisY = hardMax;
    pose.hips.set(sway, this.#pelvisY, hipsZ);
    if (swim > 0.001) pose.hips.y = THREE.MathUtils.lerp(pose.hips.y, hipsBind.y, swim);

    // --- spine ---------------------------------------------------------------------------
    const rSpine = pose.rot[BI.spine]!;
    rSpine.copy(rHips).multiply(qEuler(-lean * 0.3 + breathe * 0.004, -twist * 0.55, -roll * 0.6, 'YZX', _q));
    const rChest = pose.rot[BI.chest]!;
    rChest.copy(rSpine).multiply(qEuler(-lean * 0.25 + breathe * 0.012 * (1 - move), -twist * 0.65, -roll * 0.45 - this.#bank * 0.3, 'YZX', _q));

    // Head: level and looking where the player looks, regardless of the torso's sway.
    const lookYaw = THREE.MathUtils.clamp(inp.lookYaw, -1.25, 1.25);
    const lookPitch = THREE.MathUtils.clamp(inp.lookPitch, -0.9, 0.7) + swimPitch * 0.85;
    const rHead = pose.rot[BI.head]!;
    qEuler(lookPitch - lean * 0.15, -lookYaw, this.#bank * 0.4, 'YXZ', rHead);
    pose.rot[BI.neck]!.copy(rChest).slerp(rHead, 0.5);

    // --- arms ----------------------------------------------------------------------------
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      const armFwd = (side < 0 ? -1 : 1) * Math.cos(TAU * phase);
      const swing = g.arm * move * Math.max(0.25, Math.abs(fwdShare));
      let theta = 0.05 + swing * (armFwd > 0 ? armFwd : 0.7 * armFwd) + crouch * 0.25;
      let abd = this.#armRest[s]! + g.armOut + air * (0.35 + 0.25 * Math.sin(this.#airTime * 7 + side));
      let elbow = g.elbow + 0.15 * armFwd * move + crouch * 0.3 + air * 0.4;
      if (swim > 0.001) {
        // Breaststroke-like sweep when slow, alternating crawl when moving.
        const p = this.#swimPhase + (side < 0 ? 0 : 0.5);
        const crawl = smoothstep01(this.#speed / 1.2);
        theta = THREE.MathUtils.lerp(theta, THREE.MathUtils.lerp(0.9 + 0.35 * Math.sin(TAU * this.#swimPhase), 1.4 + 1.5 * Math.sin(TAU * p), crawl), swim);
        abd = THREE.MathUtils.lerp(abd, THREE.MathUtils.lerp(0.9 + 0.45 * Math.cos(TAU * this.#swimPhase), 0.3, crawl), swim);
        elbow = THREE.MathUtils.lerp(elbow, THREE.MathUtils.lerp(0.9, 0.5 + 0.4 * Math.cos(TAU * p), crawl), swim);
      }
      const clav = pose.rot[side < 0 ? BI.clavicleL : BI.clavicleR]!;
      clav.copy(rChest).multiply(qEuler(0, side * armFwd * 0.04 * move, side * -0.02 * breathe * (1 - move), 'YXZ', _q));
      // Upper arm direction in chest space.
      _v.set(side * Math.sin(abd), -Math.cos(abd), 0).applyAxisAngle(X_AXIS, theta);
      const upper = pose.rot[side < 0 ? BI.upperArmL : BI.upperArmR]!;
      // The twist reference swings with the arm, so even a fully raised arm has a stable frame.
      _v4.copy(FWD).applyAxisAngle(X_AXIS, theta);
      frameRotation(this.#bindArmDir[s]!, FWD, _v, _v4, _q);
      upper.copy(rChest).multiply(_q);
      // Elbow: bend the arm direction about the hinge (chest space) and pose the forearm from
      // its own bind direction, so a bind pose with bent elbows (generated assets) still
      // hangs straight.
      _v2.crossVectors(_v, _v4).normalize();
      _v.applyAxisAngle(_v2, elbow);
      _v4.applyAxisAngle(_v2, elbow);
      const fore = pose.rot[side < 0 ? BI.forearmL : BI.forearmR]!;
      frameRotation(this.#bindForeDir[s]!, FWD, _v, _v4, _q2);
      fore.copy(rChest).multiply(_q2);
      // Forearms cross slightly toward the midline when running.
      if (g.armOut > 0.03) fore.premultiply(qAxis(UP, side * 0.35 * smoothstep01((this.#speed - 2.5) / 2) * move, _q3));
      const hand = pose.rot[side < 0 ? BI.handL : BI.handR]!;
      _v3.copy(this.#wristHinge[s]!).applyQuaternion(fore);
      hand.copy(qAxis(_v3, 0.12 + 0.1 * move, _q2)).multiply(fore);
      // Hands hang loosely curled, close up when running and open flat to swim.
      pose.curl[s] = (0.24 + 0.26 * smoothstep01((this.#speed - 2.5) / 2) * move + 0.12 * air) * (1 - 0.85 * swim);
    }

    // --- legs ----------------------------------------------------------------------------
    // Hip joints from the posed pelvis.
    for (let s = 0; s < 2; s++) {
      const f = this.#feet[s]!;
      const side = f.side;
      const thighB = side < 0 ? BI.thighL : BI.thighR;
      _hipJ.copy(bind.offset[thighB]!).applyQuaternion(rHips).add(pose.hips);
      let ankle: THREE.Vector3;
      let footPitch: number;
      let footYawRel: number;
      if (air > 0.001 || swim > 0.001) {
        // Free legs: tucked in the air, flutter kick in water.
        const legL = this.legLength;
        const tuck = THREE.MathUtils.clamp(0.25 + this.#airVy * 0.03, 0.1, 0.45);
        const stride = side < 0 ? 0.12 : -0.08;
        _v.set(_hipJ.x * 0.95, _hipJ.y - legL * (1 - tuck * 0.6), _hipJ.z - stride * Math.min(1, this.#speed / 3) - tuck * 0.2);
        if (swim > 0.001) {
          const kick = Math.sin(TAU * (this.#swimPhase * 2 + (side < 0 ? 0 : 0.5))) * 0.18;
          _v2.set(_hipJ.x, _hipJ.y - legL * 0.95, _hipJ.z + kick * 0.3);
          // Rotate the leg with the body when swimming horizontally.
          _v2.sub(_hipJ).applyAxisAngle(X_AXIS, -swimPitch * 0.9).add(_hipJ);
          _v2.y += kick * Math.sin(swimPitch);
          _v.lerp(_v2, swim);
        }
        // Blend from the planted solution so take-off and landing are continuous.
        const planted = this.#ankleChar(f, inp, _v3);
        ankle = planted.lerp(_v, Math.max(air, swim));
        footPitch = THREE.MathUtils.lerp(f.pitch, -0.35 - swim * 0.5, Math.max(air, swim));
        footYawRel = wrapAngle(f.yaw - h) * (1 - Math.max(air, swim));
      } else {
        ankle = this.#ankleChar(f, inp, _v3);
        footPitch = f.pitch + (f.planted ? f.slope : 0);
        footYawRel = wrapAngle(f.yaw - h);
      }
      // Knee points along the foot, a little outward.
      _pole.set(side * 0.12 + Math.sin(footYawRel), 0, -Math.cos(footYawRel)).normalize();
      if (crouch > 0) _pole.x += side * 0.2 * crouch;
      if (swimPitch > 0) _pole.applyAxisAngle(X_AXIS, -swimPitch);
      solveTwoBone(_hipJ, ankle, this.#thighLen[s]!, this.#shinLen[s]!, _pole, _knee, _ankleR);
      // Knee direction within the leg plane: a stable twist reference even for raised thighs.
      _v4.subVectors(_ankleR, _hipJ).normalize();
      _pole.addScaledVector(_v4, -_pole.dot(_v4)).normalize();
      const thigh = pose.rot[thighB]!;
      frameRotation(this.#bindThighDir[s]!, FWD, _v.subVectors(_knee, _hipJ), _pole, thigh);
      const shin = pose.rot[side < 0 ? BI.shinL : BI.shinR]!;
      frameRotation(this.#bindShinDir[s]!, FWD, _v.subVectors(_ankleR, _knee), _pole, shin);
      const foot = pose.rot[side < 0 ? BI.footL : BI.footR]!;
      qEuler(footPitch, -footYawRel, 0, 'YXZ', foot);
      const toe = pose.rot[side < 0 ? BI.toeL : BI.toeR]!;
      // Toes stay flat on the ground while the heel is up.
      const toeBend = f.planted && air < 0.5 ? Math.max(0, -f.pitch) : footPitch < 0 ? -footPitch * 0.3 : 0;
      toe.copy(foot).multiply(qAxis(X_AXIS, toeBend, _q));
    }

    // --- stance foot pitch (heel strike → flat → toe-off) -----------------------------------
    for (const f of this.#feet) {
      if (!f.planted) continue;
      let target = 0;
      // Runners come up onto the ball of the foot much earlier in the stance than walkers.
      const run = smoothstep01((g.speed - 2.4) / 1.4);
      if (this.#moving) {
        const s = f.due ? 1 : Math.min(1, (f.stanceTime * g.cadence) / beta);
        const rise = 0.55 - 0.25 * run;
        target = g.heel * (1 - smoothstep01(s / 0.2)) - g.toe * smoothstep01((s - rise) / (1 - rise));
      }
      f.pitch = damp(f.pitch, target, 22 + 20 * run, dt);
    }
  }

  /** Ankle position (world) of a foot, including heel/ball roll and swing lift. */
  #ankleWorld(f: Foot, out: THREE.Vector3): THREE.Vector3 {
    let lx: number, ly: number, lz: number;
    if (f.planted) {
      this.#ankleLocal(f.pitch, out);
      lx = out.x; ly = out.y; lz = out.z;
    } else {
      // Blend pivoted (start/end of swing) and free ankle (mid swing).
      const free = smoothstep01(f.t / 0.3) * (1 - smoothstep01((f.t - 0.7) / 0.3));
      this.#ankleLocal(f.pitch, out);
      lx = 0;
      ly = out.y * (1 - free) + this.#ankleH * free + f.lift;
      lz = out.z * (1 - free);
    }
    // Foot-local z is backward; rotate by foot yaw into world.
    const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    // Local (x right, z back) → world: right = (cos, sin), back = (-sin, cos).
    out.set(f.origin.x + lx * c - lz * s, f.origin.y + ly, f.origin.z + lx * s + lz * c);
    f.ankle.copy(out);
    return out;
  }

  /** Ankle in character space (relative to the visual root). */
  #ankleChar(f: Foot, inp: LocomotionInput, out: THREE.Vector3): THREE.Vector3 {
    const w = this.#ankleWorld(f, out);
    const y = w.y - this.#rootY;
    toCharDir(w.x - inp.position.x, w.z - inp.position.z, inp.heading, out);
    out.y = y;
    return out;
  }

  /** Debug: feet state for tests and the lab page. */
  feet(): ReadonlyArray<{ side: 'L' | 'R'; planted: boolean; origin: THREE.Vector3; ankle: THREE.Vector3; pitch: number }> {
    return this.#feet.map((f) => ({ side: f.name, planted: f.planted, origin: f.origin, ankle: f.ankle, pitch: f.pitch }));
  }

  get phase(): number {
    return this.#phase;
  }
}

/** True if a cyclic value moving from a to b (forward, wrapping at 1) passed c. */
