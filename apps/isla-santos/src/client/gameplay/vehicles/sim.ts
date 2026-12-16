/**
 * Vehicle physics: a dynamic Rapier rigid body carried by four ray-cast suspension struts,
 * with a tyre model, drivetrain and aerodynamics applied as impulses before every physics step.
 *
 * Per wheel and step:
 * - a ray from the strut's top mount along the body's down axis finds the ground; spring
 *   (from the axle's natural frequency and corner mass), bump/rebound damping on the strut's
 *   velocity, a bump stop, and an anti-roll bar sharing load across the axle give the load N;
 * - the contact velocity splits into rolling (along the wheel) and sliding (across it);
 * - lateral force follows the slip angle on a curve that peaks at tyres.peakSlip and falls to
 *   tyres.slide of the peak beyond it; longitudinal force is the drive or brake request;
 * - both share a friction circle of radius grip x N: a drive request past it spins the wheel
 *   (power oversteer on a rear-driven car), brakes stop just short of it (ABS), and the
 *   handbrake locks the rear wheels so they slide in the direction the car is going.
 * Near a standstill the forces become exact velocity-cancelling impulses, so a car parked or
 * braked on a slope holds still instead of creeping.
 *
 * Tyre forces act a little above the road (ROLL_CENTRE x the centre of mass height): that is
 * where a real suspension's roll centre puts them, and it keeps tall cars from tipping over in
 * ordinary cornering. Air drag is derived from the car's top speed (dragCoefficient).
 *
 * Works in the body frame of src/shared/content/vehicles.ts: x right, y up, -z forward.
 */
import { RAPIER, interactionGroups, Layer } from '../../physics/physics';
import type { VehicleDef } from '../../../shared/content/vehicles';
import { Powertrain, dragCoefficient } from './powertrain';

export interface DriveInput {
  /** 0..1 */
  throttle: number;
  /** 0..1 (drives backwards once stopped: the auto box selects reverse) */
  brake: number;
  /** -1 left .. 1 right */
  steer: number;
  handbrake: boolean;
}

export const NO_DRIVE: Readonly<DriveInput> = { throttle: 0, brake: 0, steer: 0, handbrake: false };

export interface WheelState {
  readonly front: boolean;
  readonly left: boolean;
  /** Strut top in the body frame. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Full-droop distance from the strut top to the wheel centre. */
  readonly length: number;
  readonly radius: number;
  readonly width: number;
  /** Spring rate N/m, damping N·s/m. */
  readonly spring: number;
  readonly bump: number;
  readonly rebound: number;
  readonly antiRoll: number;
  readonly grip: number;
  compression: number;
  grounded: boolean;
  /** Normal load (N). */
  load: number;
  /** Steering angle (rad, + right). */
  steer: number;
  /** Rolling angle (rad) and speed (rad/s) for the wheel visuals. */
  spin: number;
  omega: number;
  /** Sliding speed across/along the contact (m/s), for skids, smoke and squeal. */
  slip: number;
  /** World contact point and normal (valid while grounded). */
  readonly contact: { x: number; y: number; z: number };
  readonly normal: { x: number; y: number; z: number };
  /** Collider under the wheel (for surface lookups); null in the air. */
  ground: RAPIER.Collider | null;
}

/**
 * Collision groups of the chassis. Rapier tests a pair both ways (each side's membership against
 * the other's filter), so the filter also names what may FIND a car: characters (the player's
 * controller walks round cars and stands on them, the camera boom stops at them), people on foot
 * and bullets. The player's own body collider leaves vehicles out of its filter (player/body.ts),
 * so a car is never stopped dead by the kinematic capsule: characters are not pushed by contacts.
 */
export const VEHICLE_GROUPS = interactionGroups(
  Layer.Vehicle,
  Layer.Static | Layer.Terrain | Layer.Vehicle | Layer.Debris | Layer.Character | Layer.Npc | Layer.Projectile,
);
const RAY_GROUPS = interactionGroups(Layer.Vehicle, Layer.Static | Layer.Terrain | Layer.Vehicle | Layer.Debris);

const ROLL_CENTRE = 0.45;
/** Below this rolling speed (m/s) the slip angle is measured against it (keeps forces finite). */
const SLIP_SPEED = 2.5;
const BUMP_STOP = 0.015;
const GRAVITY = 9.81;
/** Yaw rate beyond the steering's (rad/s) that stability control lets pass. */
const ESC_DEADBAND = 0.15;
/** Body slip angle (rad) stability control lets pass, and how hard it turns the nose back
 * beyond it (rad/s² per rad). */
const ESC_SLIP = 0.08;
const ESC_SLIP_GAIN = 20;
/** Reverse speed limit (m/s, about 43 km/h). */
const REVERSE_LIMIT = 12;

const wrapQuat = { x: 0, y: 0, z: 0, w: 1 };

/** Rotates (x, y, z) by quaternion q into out. */
function rotate(q: { x: number; y: number; z: number; w: number }, x: number, y: number, z: number, out: { x: number; y: number; z: number }) {
  const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x);
  out.x = x + q.w * tx + (q.y * tz - q.z * ty);
  out.y = y + q.w * ty + (q.z * tx - q.x * tz);
  out.z = z + q.w * tz + (q.x * ty - q.y * tx);
  return out;
}

/** Normalised lateral grip at slip angle a >= 0 (1 at the peak). */
export function lateralCurve(a: number, peak: number, slide: number): number {
  if (a < peak) {
    const u = a / peak;
    return u * (2 - u);
  }
  const t = Math.min(1, (a - peak) / (2.5 * peak));
  return 1 - (1 - slide) * t * t * (3 - 2 * t);
}

export interface SimSpawn {
  x: number;
  y: number;
  z: number;
  /** 0 = north, clockwise. */
  heading: number;
}

export class VehicleSim {
  readonly def: VehicleDef;
  readonly body: RAPIER.RigidBody;
  readonly wheels: WheelState[];
  readonly powertrain: Powertrain;
  /** Forward speed (m/s, + forward) after the last step. */
  speed = 0;
  /** Smoothed controls actually applied (for snapshots, lights and audio). */
  throttle = 0;
  brake = 0;
  steer = 0;
  handbrake = false;
  /** Nobody in it and left with the brakes on (set by the owner for driverless cars). */
  parked = false;
  /** Grounded wheels after the last step. */
  grounded = 0;
  /** Seconds the car has been airborne. */
  airTime = 0;
  /** Tyre grip on the road right now, relative to dry (rain: about 0.7). */
  gripScale = 1;

  readonly #world: RAPIER.World;
  readonly #ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  readonly #drag: number;
  readonly #invInertia = new RAPIER.SdpMatrix3(new Float32Array(6));
  #reverseTimer = 0;
  #restTimer = 0;
  #spinSpeed = 0;
  /** Seconds left with stability control off after the handbrake. */
  #escGrace = 0;
  #steerTarget = 0;

  // scratch
  readonly #q = { x: 0, y: 0, z: 0, w: 1 };
  readonly #pos = { x: 0, y: 0, z: 0 };
  readonly #vel = { x: 0, y: 0, z: 0 };
  readonly #ang = { x: 0, y: 0, z: 0 };
  readonly #com = { x: 0, y: 0, z: 0 };
  readonly #up = { x: 0, y: 1, z: 0 };
  readonly #fwd = { x: 0, y: 0, z: -1 };
  readonly #right = { x: 1, y: 0, z: 0 };
  readonly #tmp = { x: 0, y: 0, z: 0 };
  readonly #mount = { x: 0, y: 0, z: 0 };
  readonly #imp = { x: 0, y: 0, z: 0 };
  readonly #at = { x: 0, y: 0, z: 0 };

  constructor(world: RAPIER.World, def: VehicleDef, spawn: SimSpawn) {
    this.def = def;
    this.#world = world;
    this.powertrain = new Powertrain(def);
    this.#drag = dragCoefficient(def, -world.gravity.y || 9.81);
    const b = def.body;

    // --- rigid body: explicit mass properties, massless hull colliders --------------------
    const comZ = b.rear.z + (b.front.z - b.rear.z) * def.frontWeight;
    const L = b.length, W = b.width, H = b.height;
    const m = def.mass;
    // Box inertia, with the mass a little concentrated towards the middle (engine, people).
    const inertia = {
      x: (m * (H * H + L * L)) / 12 * 0.85, // pitch
      y: (m * (W * W + L * L)) / 12 * 0.9, // yaw
      z: (m * (W * W + H * H)) / 12 * 1.1, // roll
    };
    const half = spawn.heading / 2;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y, spawn.z)
      .setRotation({ x: 0, y: -Math.sin(half), z: 0, w: Math.cos(half) })
      .setAdditionalMassProperties(m, { x: 0, y: def.comHeight, z: comZ }, inertia, wrapQuat)
      .setCcdEnabled(true)
      .setAngularDamping(0.05)
      .setCanSleep(true);
    this.body = world.createRigidBody(desc);

    const lowerTop = b.hull.belt;
    const lowerBottom = Math.max(b.clearance + 0.06, 0.22);
    const lowerHalfY = (lowerTop - lowerBottom) / 2;
    const border = Math.min(0.12, lowerHalfY * 0.6);
    const lower = RAPIER.ColliderDesc.roundCuboid(W / 2 - border, lowerHalfY - border, L / 2 - border, border)
      .setTranslation(0, lowerBottom + lowerHalfY, 0)
      .setDensity(0).setFriction(0.35).setRestitution(0.05)
      .setCollisionGroups(VEHICLE_GROUPS)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(m * 25);
    world.createCollider(lower, this.body);
    const cabHalfY = (b.hull.roof - lowerTop) / 2;
    if (cabHalfY > 0.05) {
      const cb = Math.min(0.08, cabHalfY * 0.5);
      const cabin = RAPIER.ColliderDesc.roundCuboid(b.hull.cabinWidth / 2 - cb, cabHalfY - cb, b.hull.cabinLength / 2 - cb, cb)
        .setTranslation(0, lowerTop + cabHalfY, b.hull.cabinZ)
        .setDensity(0).setFriction(0.35).setRestitution(0.05)
        .setCollisionGroups(VEHICLE_GROUPS)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(m * 25);
      world.createCollider(cabin, this.body);
    }

    // --- wheels ------------------------------------------------------------------------------
    const g = -world.gravity.y || 9.81;
    const make = (front: boolean, left: boolean): WheelState => {
      const axle = front ? b.front : b.rear;
      const h = front ? def.front : def.rear;
      const corner = (m * (front ? def.frontWeight : 1 - def.frontWeight)) / 2;
      const omega = 2 * Math.PI * h.frequency;
      const spring = corner * omega * omega;
      const crit = 2 * Math.sqrt(spring * corner);
      const sag = (corner * g) / spring;
      return {
        front, left,
        x: left ? -axle.halfTrack : axle.halfTrack,
        y: axle.y + h.bumpTravel,
        z: axle.z,
        length: sag + h.bumpTravel,
        radius: axle.radius,
        width: h.tyreWidth,
        spring, bump: crit * h.bump, rebound: crit * h.rebound,
        antiRoll: spring * h.antiRoll,
        grip: h.grip,
        compression: sag, grounded: false, load: 0, steer: 0, spin: 0, omega: 0, slip: 0,
        contact: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, ground: null,
      };
    };
    this.wheels = [make(true, true), make(true, false), make(false, true), make(false, false)];
  }

  /** Puts the car somewhere at rest (y = ground height under it). */
  teleport(p: SimSpawn): void {
    const half = p.heading / 2;
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.body.setRotation({ x: 0, y: -Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.powertrain.select(1);
    this.#spinSpeed = 0;
  }

  /**
   * Set the car moving as if it had been driving all along: velocity (world, m/s), yaw rate
   * (rad/s, clockwise), wheels turning at road speed and the gearbox in the gear for that speed.
   * Used when a car that was moved along its lane becomes a physics car.
   */
  launch(vx: number, vy: number, vz: number, yawRate = 0): void {
    this.body.setLinvel({ x: vx, y: vy, z: vz }, true);
    this.body.setAngvel({ x: 0, y: -yawRate, z: 0 }, true);
    rotate(this.body.rotation(), 0, 0, -1, this.#tmp);
    const speed = vx * this.#tmp.x + vy * this.#tmp.y + vz * this.#tmp.z;
    this.speed = speed;
    for (const w of this.wheels) w.omega = speed / w.radius;
    if (speed > 0.5) this.powertrain.engageAt(speed / this.wheels[2]!.radius);
  }

  /** Heading of the body (0 = north, clockwise). */
  get heading(): number {
    const q = this.body.rotation();
    rotate(q, 0, 0, -1, this.#tmp);
    return Math.atan2(this.#tmp.x, -this.#tmp.z);
  }

  /** Steering lock available at a speed. */
  maxSteer(speed: number): number {
    const s = this.def.steering;
    return s.maxAngle / (1 + Math.abs(speed) / s.speedRef);
  }

  /**
   * Applies one step of suspension, tyre, drivetrain and aero impulses. Call once per fixed
   * step before the physics world steps.
   */
  step(input: Readonly<DriveInput>, dt: number, occupied = true): void {
    const body = this.body;
    const def = this.def;
    if (body.isSleeping()) {
      if (!occupied) return;
      body.wakeUp();
    }
    const q = this.#q;
    const r = body.rotation();
    q.x = r.x; q.y = r.y; q.z = r.z; q.w = r.w;
    const p = body.translation();
    this.#pos.x = p.x; this.#pos.y = p.y; this.#pos.z = p.z;
    body.linvel(this.#vel as RAPIER.Vector);
    body.angvel(this.#ang as RAPIER.Vector);
    body.worldCom(this.#com as RAPIER.Vector);
    body.effectiveWorldInvInertia(this.#invInertia);
    const up = rotate(q, 0, 1, 0, this.#up);
    const fwd = rotate(q, 0, 0, -1, this.#fwd);
    const right = rotate(q, 1, 0, 0, this.#right);
    const v = this.#vel;
    const speed = v.x * fwd.x + v.y * fwd.y + v.z * fwd.z;
    this.speed = speed;
    const mass = def.mass;

    // --- driver: reverse selection, burnouts, smoothing -------------------------------------
    const pt = this.powertrain;
    let throttleIn = occupied ? input.throttle : 0;
    let brakeIn = occupied ? input.brake : 0;
    if (pt.gear >= 1 && brakeIn > 0.1 && throttleIn < 0.1 && speed < 0.6) {
      this.#reverseTimer += dt;
      if (this.#reverseTimer > 0.25) pt.select(-1);
    } else if (pt.gear === -1 && throttleIn > 0.1 && brakeIn < 0.1 && speed > -0.6) {
      this.#reverseTimer += dt;
      if (this.#reverseTimer > 0.15) pt.select(1);
    } else {
      this.#reverseTimer = 0;
    }
    if (pt.gear === -1) {
      [throttleIn, brakeIn] = [brakeIn, throttleIn];
      // Reverse is limited well below what the gear could reach at the redline.
      throttleIn *= Math.min(1, Math.max(0, (REVERSE_LIMIT + speed) / 1.5));
    }
    // Left parked: in gear with the handbrake on. Shoved, it drags its wheels instead of rolling away.
    if (!occupied && this.parked) brakeIn = 1;
    const burnout = pt.gear >= 1 && throttleIn > 0.5 && brakeIn > 0.5 && Math.abs(speed) < 4;
    // Pedals ramp in (keyboards are on/off) and release faster.
    this.throttle = approach(this.throttle, throttleIn, throttleIn > this.throttle ? 4 : 8, dt);
    this.brake = approach(this.brake, brakeIn, brakeIn > this.brake ? 6 : 10, dt);
    this.handbrake = occupied && input.handbrake;
    const lock = this.maxSteer(speed);
    this.#steerTarget = (occupied ? input.steer : 0) * lock;
    const returning = Math.abs(this.#steerTarget) < Math.abs(this.steer) && Math.sign(this.#steerTarget) !== -Math.sign(this.steer);
    this.steer = approach(this.steer, this.#steerTarget, def.steering.rate * (returning ? 1.6 : 1), dt);

    // --- suspension rays ---------------------------------------------------------------------
    const ray = this.#ray;
    ray.dir.x = -up.x; ray.dir.y = -up.y; ray.dir.z = -up.z;
    let grounded = 0;
    for (const w of this.wheels) {
      const m = rotate(q, w.x, w.y, w.z, this.#mount);
      m.x += p.x; m.y += p.y; m.z += p.z;
      ray.origin.x = m.x; ray.origin.y = m.y; ray.origin.z = m.z;
      const hit = this.#world.castRayAndGetNormal(ray, w.length + w.radius, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, RAY_GROUPS, undefined, body);
      if (hit && hit.normal.x * up.x + hit.normal.y * up.y + hit.normal.z * up.z > 0.2) {
        w.grounded = true;
        w.compression = Math.min(w.length, Math.max(0, w.length + w.radius - hit.timeOfImpact));
        w.contact.x = m.x - up.x * hit.timeOfImpact;
        w.contact.y = m.y - up.y * hit.timeOfImpact;
        w.contact.z = m.z - up.z * hit.timeOfImpact;
        w.normal.x = hit.normal.x; w.normal.y = hit.normal.y; w.normal.z = hit.normal.z;
        w.ground = hit.collider;
        grounded++;
      } else {
        w.grounded = false;
        w.compression = 0;
        w.ground = null;
      }
    }
    this.grounded = grounded;
    this.airTime = grounded ? 0 : this.airTime + dt;

    // --- loads -------------------------------------------------------------------------------
    for (const w of this.wheels) {
      if (!w.grounded) { w.load = 0; continue; }
      const pv = this.#pointVelocity(w.contact, this.#tmp);
      // Strut speed, + when compressing: the body's approach to the road along its normal,
      // measured along the strut (a tilted body cruising over flat ground compresses nothing).
      const n = w.normal;
      const cosStrut = Math.max(0.3, n.x * up.x + n.y * up.y + n.z * up.z);
      const strut = -(pv.x * n.x + pv.y * n.y + pv.z * n.z) / cosStrut;
      const damp = Math.max(-4, Math.min(4, strut));
      let f = w.spring * w.compression + (damp > 0 ? w.bump : w.rebound) * damp;
      const stop = w.compression - (w.length - BUMP_STOP);
      if (stop > 0) f += w.spring * 12 * stop;
      w.load = f;
    }
    for (let a = 0; a < 4; a += 2) {
      const l = this.wheels[a], rgt = this.wheels[a + 1];
      const bar = l.antiRoll * (l.compression - rgt.compression);
      if (l.grounded) l.load += bar;
      if (rgt.grounded) rgt.load -= bar;
    }
    for (const w of this.wheels) w.load = Math.max(0, w.load);

    // --- drivetrain --------------------------------------------------------------------------
    const driven = (w: WheelState) => (def.drivetrain === 'awd' ? true : def.drivetrain === 'fwd' ? w.front : !w.front);
    let omegaSum = 0, drivenCount = 0;
    for (const w of this.wheels) if (driven(w)) { omegaSum += w.omega; drivenCount++; }
    let wheelTorque = pt.update(this.throttle, omegaSum / drivenCount, dt);
    // Stability control: sliding sideways, the engine is cut back (more on safer cars).
    const sideways = v.x * right.x + v.y * right.y + v.z * right.z;
    const bodySlip = Math.atan2(Math.abs(sideways), Math.max(Math.abs(speed), 2));
    const escOn = def.stability > 0 && occupied && !this.handbrake && this.#escGrace <= 0 && Math.abs(speed) > 4;
    if (escOn && wheelTorque * Math.sign(speed) > 0) wheelTorque *= 1 - 0.9 * def.stability * clamp((bodySlip - ESC_SLIP) / 0.15, 0, 1);
    const frontShare = def.drivetrain === 'awd' ? (def.awdFront ?? 0.4) : def.drivetrain === 'fwd' ? 1 : 0;

    // --- tyre forces -------------------------------------------------------------------------
    // A driver off both pedals at a standstill is held there (no rolling back down a hill).
    const hillHold = occupied && this.throttle < 0.02 && this.brake < 0.02 && !this.handbrake && !burnout && Math.abs(speed) < 0.3;
    const ib = this.#invInertia;
    const share = grounded > 0 ? 1 / grounded : 1;
    const raise = def.comHeight * ROLL_CENTRE;
    let spinning = 0;
    for (const w of this.wheels) {
      // Steering: Ackermann, the inner wheel turns more.
      if (w.front && Math.abs(this.steer) > 1e-4) {
        const wb = this.def.body.rear.z - this.def.body.front.z;
        const radius = wb / Math.tan(Math.abs(this.steer));
        const inner = (this.steer > 0) !== w.left;
        w.steer = Math.sign(this.steer) * Math.atan(wb / (radius + (inner ? -1 : 1) * Math.abs(w.x)));
      } else if (w.front) {
        w.steer = 0;
      }
      if (!w.grounded || w.load <= 0) {
        // Free wheel in the air: keeps turning, driven wheels spin up with the throttle.
        if (driven(w) && this.throttle > 0.2 && pt.gear !== 0) w.omega += Math.sign(pt.ratio()) * 60 * this.throttle * dt;
        w.omega *= Math.exp(-0.6 * dt);
        if (this.handbrake && !w.front) w.omega = 0;
        w.slip = 0;
        continue;
      }
      const n = w.normal;
      // Wheel heading, projected onto the contact plane.
      const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
      let fx = fwd.x * cs + right.x * sn, fy = fwd.y * cs + right.y * sn, fz = fwd.z * cs + right.z * sn;
      const dn = fx * n.x + fy * n.y + fz * n.z;
      fx -= n.x * dn; fy -= n.y * dn; fz -= n.z * dn;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
      // Side axis = forward x normal (points to the car's right).
      const sx = fy * n.z - fz * n.y, sy = fz * n.x - fx * n.z, sz = fx * n.y - fy * n.x;
      const pv = this.#pointVelocity(w.contact, this.#tmp);
      const vl = pv.x * fx + pv.y * fy + pv.z * fz;
      const vs = pv.x * sx + pv.y * sy + pv.z * sz;
      const N = w.load;
      const fmax = def.tyres.grip * w.grip * this.gripScale * N;
      const mL = this.#effectiveMass(w.contact, fx, fy, fz, ib) * share;
      const mS = this.#effectiveMass(w.contact, sx, sy, sz, ib) * share;
      const stopL = (-vl * mL) / dt; // force that would stop rolling this step
      const stopS = (-vs * mS) / dt;

      // Longitudinal request: drive + brakes + rolling resistance.
      const isDriven = driven(w);
      const axleShare = w.front ? frontShare : 1 - frontShare;
      let drive = isDriven ? (wheelTorque * axleShare * 0.5) / w.radius : 0;
      let brakeT = this.brake * def.brakes.torque * (w.front ? def.brakes.frontBias : 1 - def.brakes.frontBias) * 0.5;
      // Burnout (throttle and brake together near a standstill): the driven wheels (the rear
      // on an AWD car) spin in place while the other axle holds the car.
      const spinsInBurnout = def.drivetrain === 'awd' ? !w.front : isDriven;
      if (burnout && spinsInBurnout) {
        brakeT = 0;
        drive = 0;
        spinning = Math.max(spinning, 1.6 * this.throttle);
      }
      const brakeF = brakeT / w.radius;
      // What holds this wheel's share of the car against gravity along and across the road
      // (nose uphill: push forward), so a car held still does not creep down a hill.
      const holdL = mass * GRAVITY * fy * share, holdS = mass * GRAVITY * sy * share;
      let fxReq = drive;
      if (burnout && !spinsInBurnout) fxReq += clamp(stopL + holdL, -fmax, fmax);
      const roll = def.tyres.rollingResistance * N;
      const slow = Math.abs(vl) < 0.8;
      if (brakeF > 0 && slow) {
        // Near a standstill the brakes hold the car.
        fxReq += clamp(stopL + holdL, -brakeF - roll, brakeF + roll);
      } else {
        // ABS: brakes never ask for more than the grip.
        if (brakeF > 0) fxReq -= Math.sign(vl) * Math.min(brakeF, fmax * 0.97);
        fxReq += Math.abs(vl) < 0.5 ? clamp(stopL, -roll, roll) : -Math.sign(vl) * roll;
      }
      // Parked (in gear, handbrake on) or a driver waiting off the pedals (hill hold): held.
      const held = slow && (!occupied || hillHold || (brakeF > 0 && !burnout));
      if (slow && (!occupied || hillHold)) {
        fxReq = clamp(stopL + holdL, -fmax, fmax);
        drive = 0;
      }

      // Lateral request from the slip angle.
      const alpha = Math.atan2(Math.abs(vs), Math.max(Math.abs(vl), SLIP_SPEED));
      let fyReq = -Math.sign(vs) * fmax * lateralCurve(alpha, def.tyres.peakSlip, def.tyres.slide);
      // Never push past zero sideways speed within a step; held still, not across a slope either.
      if (held) fyReq = clamp(stopS + holdS, -fmax, fmax);
      else if (Math.abs(fyReq) > Math.abs(stopS)) fyReq = stopS;

      let Fx: number, Fy: number;
      let slip = 0;
      if (this.handbrake && !w.front) {
        // Locked: sliding friction against the contact's velocity.
        const vm = Math.hypot(vl, vs);
        if (vm > 0.6) {
          const k = (fmax * def.tyres.slide) / vm;
          Fx = -vl * k;
          Fy = -vs * k;
          slip = vm;
        } else {
          Fx = clamp(stopL, -fmax, fmax);
          Fy = clamp(stopS, -fmax, fmax);
        }
        w.omega = 0;
      } else if (isDriven && drive !== 0 && !burnout && Math.sign(fxReq) === Math.sign(drive) && def.traction > 0) {
        // Under power with traction control: the drive asked of the tyre is held near its grip
        // (a looser system lets it overpower the tyre), and at the limit the grip is shared
        // between drive and cornering in proportion to what each asks for.
        const limit = fmax * (1 + 1.5 * (1 - def.traction));
        const ask = clamp(fxReq, -limit, limit);
        const over = Math.hypot(ask, fyReq) / fmax;
        if (over > 1) {
          // Past the limit: the share of the spin the system allows costs some grip.
          const keep = (1 - (1 - def.traction) * (1 - def.tyres.slide)) / over;
          Fx = ask * keep;
          Fy = fyReq * keep;
          if (Math.abs(fxReq) > fmax) spinning = Math.max(spinning, (Math.abs(fxReq) / fmax - 1) * (1 - def.traction));
        } else {
          Fx = ask;
          Fy = fyReq;
        }
        slip = Math.abs(vs) * (alpha > def.tyres.peakSlip * 0.8 ? 1 : 0.3);
      } else {
        Fx = fxReq;
        if (Math.abs(Fx) > fmax) {
          // Wheelspin (or a locked wheel without ABS): sliding grip, little left sideways.
          Fx = Math.sign(Fx) * fmax * def.tyres.slide;
          if (isDriven && Math.abs(drive) > 0) spinning = Math.max(spinning, Math.abs(fxReq) / fmax - 1);
        }
        const cap = Math.sqrt(Math.max(0, fmax * fmax - Fx * Fx));
        Fy = clamp(fyReq, -cap, cap);
        // Squeal starts as the tyre nears its peak slip angle.
        slip = Math.abs(vs) * (alpha > def.tyres.peakSlip * 0.8 ? 1 : 0.3);
      }
      w.slip = slip;

      // Apply at the contact raised towards the roll centre.
      const at = this.#at;
      at.x = w.contact.x + up.x * raise; at.y = w.contact.y + up.y * raise; at.z = w.contact.z + up.z * raise;
      const imp = this.#imp;
      imp.x = (Fx * fx + Fy * sx) * dt;
      imp.y = (Fx * fy + Fy * sy) * dt;
      imp.z = (Fx * fz + Fy * sz) * dt;
      body.applyImpulseAtPoint(imp, at, true);
      // The road pushes back along its normal (along the strut it would also push a tilted car
      // along the road, with nothing in the free-rolling tyre to resist it).
      imp.x = n.x * N * dt; imp.y = n.y * N * dt; imp.z = n.z * N * dt;
      body.applyImpulseAtPoint(imp, w.contact, true);

      // Wheel speed for visuals and the engine: rolling, plus spin when the drive overpowers grip.
      w.omega = vl / w.radius;
    }

    // Driven wheels spinning up (burnouts, launches): visual and engine speed only.
    const spinTarget = spinning > 0 ? Math.min(25, 4 + spinning * 10) * Math.sign(pt.ratio() || 1) : 0;
    this.#spinSpeed = approach(this.#spinSpeed, spinTarget, spinning > 0 ? 18 : 10, dt);
    if (this.#spinSpeed !== 0) {
      for (const w of this.wheels) {
        if (!driven(w) || !w.grounded || (this.handbrake && !w.front)) continue;
        w.omega += this.#spinSpeed / w.radius;
        w.slip = Math.max(w.slip, Math.abs(this.#spinSpeed));
      }
    }
    for (const w of this.wheels) w.spin = (w.spin + w.omega * dt) % (Math.PI * 2);

    // --- stability control: yaw ------------------------------------------------------------------
    // Off with the handbrake and for a moment after it, so handbrake turns still swing round.
    if (escOn && grounded >= 3) {
      const iUp = this.#inertiaAbout(up);
      // Turning faster than the steering asks for (or than the tyres could hold) is pulled back.
      const wb = def.body.rear.z - def.body.front.z;
      const limit = (def.tyres.grip * 9.81) / Math.abs(speed);
      const target = clamp((speed * Math.tan(this.steer)) / wb, -limit, limit);
      // Clockwise (to the right) positive, like the heading.
      const yaw = -(this.#ang.x * up.x + this.#ang.y * up.y + this.#ang.z * up.z);
      const excess = yaw - target;
      const over = excess * Math.sign(yaw) - ESC_DEADBAND;
      if (over > 0) this.#torque(up, Math.sign(excess) * over * Math.min(1, 6 * def.stability * dt) * iUp);
      // Sliding sideways (the back stepping out): the nose is turned back towards where the car
      // is going. Moving left of the nose (sideways < 0) turns it left: anticlockwise, +up.
      const slide = bodySlip - ESC_SLIP;
      if (slide > 0) this.#torque(up, -Math.sign(sideways * Math.sign(speed)) * Math.min(slide, 0.5) * ESC_SLIP_GAIN * def.stability * dt * iUp);
    }
    this.#escGrace = this.handbrake ? 0.6 : Math.max(0, this.#escGrace - dt);

    // --- aerodynamics --------------------------------------------------------------------------
    const v2 = v.x * v.x + v.y * v.y + v.z * v.z;
    const vm = Math.sqrt(v2);
    if (vm > 0.5) {
      const k = this.#drag * vm * dt;
      this.#imp.x = -v.x * k; this.#imp.y = -v.y * k; this.#imp.z = -v.z * k;
      body.applyImpulse(this.#imp, true);
    }
    if (def.aero.downforce > 0 && grounded > 0) {
      const df = def.aero.downforce * (speed * speed) / 2500 * dt;
      const b = def.body;
      for (const [z, s] of [[b.front.z, def.aero.downforceFront], [b.rear.z, 1 - def.aero.downforceFront]] as const) {
        const at = rotate(q, 0, b.hull.belt, z, this.#at);
        at.x += p.x; at.y += p.y; at.z += p.z;
        this.#imp.x = -up.x * df * s; this.#imp.y = -up.y * df * s; this.#imp.z = -up.z * df * s;
        body.applyImpulseAtPoint(this.#imp, at, true);
      }
    }

    // --- air control and righting ------------------------------------------------------------
    if (grounded === 0 && occupied && this.airTime > 0.15) {
      // A little pitch (throttle/brake) and roll (steer) in the air, like most action games.
      const pitch = (input.brake - input.throttle) * 1.2 * dt;
      const rollIn = -input.steer * 1.5 * dt;
      this.#torque(right, pitch * this.#inertiaAbout(right));
      this.#torque(fwd, rollIn * this.#inertiaAbout(fwd));
    } else if (grounded < 2 && occupied && up.y < 0.4 && vm < 3) {
      // On its side or roof: steering rocks it back over.
      this.#torque(fwd, -input.steer * 14 * dt * this.#inertiaAbout(fwd));
    }

    // --- sleep when parked ---------------------------------------------------------------------
    const quiet = vm < 0.08 && Math.hypot(this.#ang.x, this.#ang.y, this.#ang.z) < 0.05 && grounded === 4;
    this.#restTimer = !occupied && quiet ? this.#restTimer + dt : 0;
    if (this.#restTimer > 1.5) {
      body.setLinvel({ x: 0, y: 0, z: 0 }, false);
      body.setAngvel({ x: 0, y: 0, z: 0 }, false);
      body.sleep();
      this.#restTimer = 0;
    }
  }

  /** Velocity of the body at a world point. */
  #pointVelocity(pt: { x: number; y: number; z: number }, out: { x: number; y: number; z: number }) {
    const rx = pt.x - this.#com.x, ry = pt.y - this.#com.y, rz = pt.z - this.#com.z;
    const w = this.#ang, v = this.#vel;
    out.x = v.x + (w.y * rz - w.z * ry);
    out.y = v.y + (w.z * rx - w.x * rz);
    out.z = v.z + (w.x * ry - w.y * rx);
    return out;
  }

  /** Mass the body presents at a point along a direction: 1 / (1/m + (r x d)^T I^-1 (r x d)). */
  #effectiveMass(pt: { x: number; y: number; z: number }, dx: number, dy: number, dz: number, ib: RAPIER.SdpMatrix3): number {
    const rx = pt.x - this.#com.x, ry = pt.y - this.#com.y, rz = pt.z - this.#com.z;
    const cx = ry * dz - rz * dy, cy = rz * dx - rx * dz, cz = rx * dy - ry * dx;
    const e = ib.elements; // m11 m12 m13 m22 m23 m33
    const ix = e[0] * cx + e[1] * cy + e[2] * cz;
    const iy = e[1] * cx + e[3] * cy + e[4] * cz;
    const iz = e[2] * cx + e[4] * cy + e[5] * cz;
    return 1 / (1 / this.def.mass + cx * ix + cy * iy + cz * iz);
  }

  /** Moment of inertia about a world axis. */
  #inertiaAbout(axis: { x: number; y: number; z: number }): number {
    const e = this.#invInertia.elements;
    const ix = e[0] * axis.x + e[1] * axis.y + e[2] * axis.z;
    const iy = e[1] * axis.x + e[3] * axis.y + e[4] * axis.z;
    const iz = e[2] * axis.x + e[4] * axis.y + e[5] * axis.z;
    const inv = axis.x * ix + axis.y * iy + axis.z * iz;
    return inv > 0 ? 1 / inv : 0;
  }

  /** Applies an angular impulse about a world axis. */
  #torque(axis: { x: number; y: number; z: number }, amount: number): void {
    this.#imp.x = axis.x * amount; this.#imp.y = axis.y * amount; this.#imp.z = axis.z * amount;
    this.body.applyTorqueImpulse(this.#imp, true);
  }

  dispose(): void {
    this.#world.removeRigidBody(this.body);
  }
}

function approach(a: number, b: number, rate: number, dt: number): number {
  const d = b - a;
  const step = rate * dt;
  return Math.abs(d) <= step ? b : a + Math.sign(d) * step;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
