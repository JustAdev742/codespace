import { Matrix4, Quaternion, Vector3, Euler } from 'three/webgpu';
import { BALANCE, RARITIES, WEAPONS } from '../config/balance.ts';
import type { WeaponId } from '../config/balance.ts';
import { TAU, clamp, clamp01, damp, lerp, smoothstep, wrapAngle, yawOf } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import { strideLength } from '../sim/movement.ts';
import type { Look } from '../looks/looks.ts';
import { BODY, PART_COUNT, Part, SPARE, TIPS, crestPart, planeParts } from './fighterModel.ts';
import type { RigBatch } from './rig.ts';
import { GUNS, GUN_PARTS, Gun } from './weaponModels.ts';
import type { GunModel } from './weaponModels.ts';

/** A critically tunable spring: the source of every overshoot in the game. */
export class Spring {
  x = 0;
  v = 0;
  readonly stiffness: number;
  readonly damping: number;
  constructor(stiffness: number, damping: number) { this.stiffness = stiffness; this.damping = damping; }
  step(dt: number, target = 0): number {
    // Two half steps keep it stable when a frame takes long.
    const n = dt > 0.02 ? 3 : 1, h = Math.min(dt, 0.1) / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.stiffness - this.v * this.damping) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  reset(): void { this.x = 0; this.v = 0; }
}

export const easeOutBack = (t: number, s = 1.7): number => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2;
const easeOut = (t: number): number => 1 - (1 - t) ** 3;
/** 0 at the ends and 1 between b and c. */
const plateau = (t: number, a: number, b: number, c: number, d: number): number => smoothstep(a, b, t) * (1 - smoothstep(c, d, t));

const V = (): Vector3 => new Vector3();
const e = new Euler(0, 0, 0, 'YXZ');
const q = new Quaternion(), q2 = new Quaternion();
const one = new Vector3(1, 1, 1);
const bx = V(), by = V(), bz = V(), t0 = V(), t1 = V(), t2 = V(), t3 = V();
const mPelvis = new Matrix4(), mTorso = new Matrix4(), mHead = new Matrix4(), mGun = new Matrix4(), mTmp = new Matrix4(), mLocal = new Matrix4(), mAim = new Matrix4(), mFold = new Matrix4(), mSheet = new Matrix4(), mHalfL = new Matrix4(), mHalfR = new Matrix4();
const hipP = V(), foot = V(), mid = V(), shoulder = V(), hand = V(), pole = V(), front = V(), centre = V(), s = V(), n = V();

function frame(out: Matrix4, p: Vector3, yaw: number, pitch: number, roll: number): Matrix4 {
  return out.compose(p, q.setFromEuler(e.set(pitch, yaw, roll)), one);
}

function reach(root: Vector3, target: Vector3, l1: number, l2: number, bend: Vector3, out: Vector3): void {
  t0.subVectors(target, root);
  const far = t0.length();
  const d = clamp(far, Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.002);
  t0.multiplyScalar(1 / Math.max(far, 1e-5));
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  t1.copy(bend).addScaledVector(t0, -bend.dot(t0));
  if (t1.lengthSq() < 1e-8) t1.set(0, 0, 1);
  t1.normalize();
  out.copy(root).addScaledVector(t0, a).addScaledVector(t1, h);
  target.copy(root).addScaledVector(t0, d);
}

/** Bones are modelled hanging down from their joint. `zDir` picks which way their back faces. */
function bone(out: Matrix4, from: Vector3, to: Vector3, zDir: Vector3, rest: number): Matrix4 {
  by.subVectors(from, to);
  const l = by.length();
  by.multiplyScalar(1 / Math.max(l, 1e-5));
  bz.copy(zDir).addScaledVector(by, -zDir.dot(by));
  if (bz.lengthSq() < 1e-8) bz.set(by.y, by.z, by.x).addScaledVector(by, -(by.y * by.x + by.z * by.y + by.x * by.z));
  bz.normalize();
  bx.crossVectors(by, bz);
  by.multiplyScalar(l / rest);
  out.makeBasis(bx, by, bz);
  return out.setPosition(from);
}

export interface ViewPose {
  /** Feet, interpolated. */
  x: number; y: number; z: number;
  yaw: number;
  pitch: number;
  ads: number;
  fade: number;
  /** How much of the cut-out edge it has, 0-1. */
  edge: number;
}

/** Turns simulation state into a pose. It only reads the simulation and never feeds back into it. */
export class FighterAnim {
  hipsYaw = 0;
  phase = 0;
  private turning = false;
  private crouchK = 0;
  private airK = 0;
  private slideK = 0;
  private sprintK = 0;
  private moveK = 0;
  private mantleK = 0;
  private reloadK = 0;
  /** Carried across the chest, 0-1: nobody is being aimed at. */
  private restK = 0;
  /** Where the muzzle would be right now if it were not at rest: a shot begins there, on its own frame. */
  private readonly levelMuzzle = new Vector3();
  private readonly levelEject = new Vector3();
  /** 1 with a sheet of paper in hand instead of the weapon. */
  foldK = 0;
  /** Seconds this one has been celebrating, or -1. */
  cheer = -1;
  private cheerK = 0;
  private sinceFold = 9;
  private sinceFan = 9;
  /** How far the hand fan is open, 0-1, and where it is. */
  fanK = 0;
  readonly fan = new Matrix4();
  glideK = 0;
  /** 0 is a standing figure and 1 the flat sheet it was folded from. */
  downK = 0;
  private bank = 0;
  private headingWas = 0;
  private dirX = 0;
  private dirZ = -1;
  private rise = 0;
  private readonly leanF = new Spring(150, 17);
  private readonly leanR = new Spring(150, 17);
  private readonly squash = new Spring(320, 20);
  private readonly kickBack = new Spring(520, 30);
  private readonly kickUp = new Spring(380, 25);
  private readonly kickRoll = new Spring(300, 20);
  private readonly flinchF = new Spring(240, 17);
  private readonly flinchR = new Spring(240, 17);
  private readonly swayYaw = new Spring(130, 16);
  private readonly swayPitch = new Spring(130, 16);
  private readonly slope = V().set(0, 1, 0);
  private reloadDuration = 1;
  private equipDuration = 1;
  private equipT = 1;
  private lastWeapon: WeaponId | null = null;
  private prevVX = 0;
  private prevVZ = 0;
  private prevYaw = 0;
  private prevPitch = 0;
  private flash = 0;
  private clock = 0;
  private started = false;
  /** Whether anybody has looked at this one yet. */
  private met = false;
  readonly muzzle = V();
  readonly eject = V();
  readonly chest = V();
  readonly head = V();
  /** Wing tips while gliding. */
  readonly tipL = V();
  readonly tipR = V();
  private readonly scarf = [V(), V(), V(), V()];
  private readonly scarfWas = [V(), V(), V(), V()];

  // ------------------------------------------------------------ events

  onStep(left: boolean): void {
    const want = left ? 0 : 0.5;
    this.phase += (((want - this.phase + 1.5) % 1) - 0.5) * 0.4;
  }

  onShot(gun: GunModel, scale: number): void {
    // Level on the same frame, however it was held before.
    if (this.restK > 0.01) { this.muzzle.copy(this.levelMuzzle); this.eject.copy(this.levelEject); }
    this.restK = 0;
    // An impulse that peaks at the wanted offset for these springs.
    this.kickBack.v += gun.kick[0] * scale * 34;
    this.kickUp.v += gun.kick[1] * scale * 30;
    this.kickRoll.v += gun.kick[2] * scale * 26 * (Math.random() < 0.5 ? -1 : 1);
  }

  onLand(speed: number): void { this.squash.v -= clamp(speed * 0.16, 0.3, 2.7); }
  onJump(): void { this.squash.v += 1.1; }

  onHurt(dirX: number, dirZ: number, amount: number): void {
    const k = clamp(amount / 30, 0.35, 1.6);
    const c = Math.cos(this.prevYaw), sn = Math.sin(this.prevYaw);
    // Push away from the shot, in the body's own frame.
    this.flinchF.v += (-dirX * sn - dirZ * c) * 4.5 * k;
    this.flinchR.v += (dirX * c - dirZ * sn) * 4.5 * k;
    this.flash = 1;
  }

  onReload(duration: number): void { if (duration > 0) this.reloadDuration = duration; }
  onEquip(duration: number): void { this.equipDuration = Math.max(0.05, duration); this.equipT = 0; }
  /** Both hands snap the sheet shut and push it away. */
  onFold(): void { this.sinceFold = 0; }
  onGust(): void { this.sinceFan = 0; }
  /** Folds back up from a flat sheet at a new place. */
  onRefold(): void { this.downK = 1; this.started = false; this.met = true; }

  /** Nobody can see this one now. Keeps the places that effects start from, and forgets the pose. */
  rest(f: Fighter, x: number, y: number, z: number): void {
    this.started = false;
    this.glideK = f.motion === 'glide' ? 1 : 0;
    this.downK = f.alive ? 0 : 1;
    const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    this.muzzle.set(x - s * 0.8 + c * 0.2, y + 1.3, z - c * 0.8 - s * 0.2);
    this.chest.set(x, y + 1.1, z); this.head.set(x, y + 1.6, z); this.eject.copy(this.chest); this.tipL.copy(this.chest); this.tipR.copy(this.chest);
  }

  // ------------------------------------------------------------ pose

  update(f: Fighter, view: ViewPose, wind: Vec3, dt: number, body: RigBatch, index: number, gun: RigBatch | null, gunIndex: number, sheet: RigBatch | null, sheetIndex: number, look: Look, gloss: number): void {
    this.clock += dt;
    for (const p of SPARE) body.hidePart(index, p);
    this.sinceFold += dt;
    this.sinceFan += dt;
    this.fanK = f.alive ? plateau(this.sinceFan, -0.01, 0.045, 0.24, 0.36) : 0;
    this.foldK = lerp(this.foldK, f.folding >= 0 || ((this.sinceFold < 0.24 || this.sinceFan < 0.28) && f.alive) ? 1 : 0, damp(24, dt));
    const vx = f.vel.x, vz = f.vel.z;
    const speed = Math.hypot(vx, vz);
    const yaw = view.yaw, pitch = view.pitch;
    if (!this.started) {
      this.started = true;
      // Seen for the first time part-way through something: that part is over.
      if (!this.met) { this.met = true; this.downK = f.alive ? 0 : clamp01(f.downTime / 0.85); this.glideK = f.motion === 'glide' && f.glideTime > 0.1 ? 1 : 0; }
      this.hipsYaw = yaw;
      this.prevYaw = yaw; this.prevPitch = pitch;
      this.prevVX = vx; this.prevVZ = vz;
      this.slope.set(0, 1, 0);
      for (let i = 0; i < 4; i++) { this.scarf[i]!.set(view.x, view.y + 1.4 - i * 0.2, view.z); this.scarfWas[i]!.copy(this.scarf[i]!); }
    }
    this.flash = Math.max(0, this.flash - dt * 9);

    // --- a win: one great leap, small ones after it, and then a wave
    if (this.cheer >= 0) this.cheer += dt;
    this.cheerK = lerp(this.cheerK, this.cheer >= 0 && f.alive ? 1 : 0, damp(12, dt));
    const joy = this.cheer, leap = (at: number, length: number, high: number): number => { const u = (joy - at) / length; return u > 0 && u < 1 ? 4 * u * (1 - u) * high : 0; };
    const hop = joy < 0 ? 0 : leap(0.3, 0.62, 0.62) + leap(1.12, 0.34, 0.16) + leap(1.56, 0.34, 0.16) + leap(2.0, 0.34, 0.16), ground = view.y;
    if (joy >= 0) for (const t of [0.92, 1.46, 1.9, 2.34]) if (joy >= t && joy - dt < t) this.squash.v -= t < 1 ? 2.2 : 1;
    view.y += hop;

    // --- what the fighter is doing
    const onGround = f.grounded;
    this.airK = lerp(this.airK, (!onGround && f.motion === 'air' && f.airTime > 0.05) || hop > 0.3 ? 1 : 0, damp(onGround ? 20 : 13, dt));
    this.slideK = lerp(this.slideK, f.motion === 'slide' ? 1 : 0, damp(17, dt));
    this.sprintK = lerp(this.sprintK, f.sprinting && onGround && speed > 3 ? 1 : 0, damp(11, dt));
    this.mantleK = lerp(this.mantleK, f.motion === 'mantle' ? 1 : 0, damp(24, dt));
    this.moveK = lerp(this.moveK, onGround && speed > 0.5 && f.motion !== 'slide' ? 1 : 0, damp(15, dt));
    this.crouchK = lerp(this.crouchK, f.crouched && f.motion !== 'slide' ? 1 : 0, damp(16, dt));
    this.reloadK = lerp(this.reloadK, f.reloadLeft > 0 ? 1 : 0, damp(13, dt));
    const ready = view.ads > 0.02 || f.sinceShot < 1.3 || f.reloadLeft > 0 || this.equipT < 1;
    this.restK = lerp(this.restK, ready ? 0 : 1, damp(ready ? 26 : 6, dt));
    this.rise = lerp(this.rise, f.vel.y, damp(16, dt));
    const foldRate = dt / BALANCE.glide.foldTime;
    this.glideK = clamp01(this.glideK + (f.motion === 'glide' ? foldRate : -foldRate * 1.1));
    this.downK = clamp01(this.downK + (f.alive ? -dt / 0.42 : dt / 0.85));

    // --- hips and stride
    const rel = speed > 0.4 ? wrapAngle(yawOf(vx, vz) - yaw) : 0;
    const back = Math.abs(rel) > 1.85;
    const turn = back ? wrapAngle(rel - Math.PI) : rel;
    if (onGround && speed < 0.5 && f.motion === 'ground') {
      const off = wrapAngle(yaw - 0.42 - this.hipsYaw);
      if (Math.abs(off) > 0.85) this.turning = true;
      if (this.turning) {
        this.hipsYaw += off * damp(11, dt);
        if (Math.abs(off) < 0.08) this.turning = false;
      }
    } else {
      this.turning = false;
      const want = f.motion === 'slide' ? turn * 0.7 : clamp(turn, -1.25, 1.25) * 0.72;
      this.hipsYaw += wrapAngle(yaw + want - this.hipsYaw) * damp(14, dt);
    }
    // Never let the spine twist further than it can.
    const twist = wrapAngle(yaw - this.hipsYaw);
    if (Math.abs(twist) > 1.45) this.hipsYaw = yaw - Math.sign(twist) * 1.45;

    const stride = strideLength(Math.max(speed, 0.8));
    if (onGround && f.motion === 'ground') this.phase = (this.phase + (speed * dt) / (2 * stride)) % 1;
    if (speed > 0.4) {
      const c = Math.cos(this.hipsYaw), sn = Math.sin(this.hipsYaw);
      // World velocity into the hips' frame.
      const lx = (vx * c - vz * sn) / speed, lz = (vx * sn + vz * c) / speed;
      const k = damp(16, dt);
      this.dirX = lerp(this.dirX, lx, k); this.dirZ = lerp(this.dirZ, lz, k);
    }
    const run = clamp01((speed - 2.6) / 4.6);

    // --- springs driven by acceleration
    const c0 = Math.cos(yaw), s0 = Math.sin(yaw);
    const inv = 1 / Math.max(dt, 1 / 240);
    const ax = clamp((vx - this.prevVX) * inv, -60, 60), az = clamp((vz - this.prevVZ) * inv, -60, 60);
    this.prevVX = vx; this.prevVZ = vz;
    const accF = -ax * s0 - az * c0, accR = ax * c0 - az * s0;
    const leanF = this.leanF.step(dt, onGround ? clamp(accF * 0.006, -0.22, 0.22) : 0) + this.flinchF.step(dt) * 0.9;
    const leanR = this.leanR.step(dt, onGround ? clamp(accR * 0.006, -0.22, 0.22) : 0) + this.flinchR.step(dt) * 0.9;
    const squash = clamp(this.squash.step(dt), -0.34, 0.12);
    const yawRate = clamp(wrapAngle(yaw - this.prevYaw) * inv, -14, 14), pitchRate = clamp((pitch - this.prevPitch) * inv, -10, 10);
    this.prevYaw = yaw; this.prevPitch = pitch;
    const swayYaw = this.swayYaw.step(dt, yawRate * -0.012 * (1 - view.ads * 0.7));
    const swayPitch = this.swayPitch.step(dt, pitchRate * -0.012 * (1 - view.ads * 0.7));
    const kickBack = this.kickBack.step(dt), kickUp = this.kickUp.step(dt), kickRoll = this.kickRoll.step(dt);
    if (onGround) this.slope.lerp(n.set(f.groundNormal.x, f.groundNormal.y, f.groundNormal.z), damp(14, dt)).normalize();
    else this.slope.lerp(n.set(0, 1, 0), damp(8, dt)).normalize();

    // --- pelvis
    const breathe = Math.sin(this.clock * 1.9 + index) * 0.006 * (1 - this.moveK);
    const beat = this.phase * TAU;
    const bob = Math.cos(beat * 2 + 0.7) * lerp(0.014, 0.042, run) * this.moveK * (1 - this.crouchK * 0.5);
    let hipH = lerp(0.885, 0.85, run * this.moveK) - (joy >= 0 ? plateau(joy, 0, 0.16, 0.2, 0.34) * 0.2 : 0);
    hipH = lerp(hipH, 0.6, this.crouchK);
    hipH = lerp(hipH, 0.3, this.slideK);
    hipH = lerp(hipH, 0.84, this.airK);
    hipH += squash * 0.7 + bob + breathe;
    const sideways = Math.sin(beat) * 0.022 * this.moveK;
    const hc = Math.cos(this.hipsYaw), hs = Math.sin(this.hipsYaw);
    hipP.set(view.x + hc * sideways, view.y + hipH, view.z - hs * sideways);
    const pelvisPitch = lerp(-0.1 * run * this.moveK - 0.16 * this.crouchK, 0.75, this.slideK) - leanF * 0.5;
    frame(mPelvis, hipP, this.hipsYaw, pelvisPitch, Math.sin(beat) * -0.05 * this.moveK - leanR * 0.4);

    // --- torso, twisting from the hips towards the aim
    const armed = f.weapon !== null;
    const stance = armed ? -0.24 * (1 - this.sprintK) : 0;
    const torsoYaw = yaw + stance + wrapAngle(this.hipsYaw - yaw) * lerp(0.12, 0.62, this.sprintK) + Math.sin(beat) * 0.14 * this.sprintK * this.moveK;
    let torsoPitch = pitch * lerp(0.42, 0.16, this.sprintK) - lerp(0.05, 0.3, this.sprintK) - 0.3 * this.crouchK - leanF * 1.2;
    torsoPitch = lerp(torsoPitch, 0.42 + pitch * 0.3, this.slideK) - this.airK * clamp(-this.rise * 0.012, -0.12, 0.2);
    torsoPitch -= view.ads * 0.06 + squash * -0.5;
    torsoPitch = lerp(torsoPitch, 0.1, this.cheerK);
    s.set(0, 0.055, 0).applyMatrix4(mPelvis);
    frame(mTorso, s, torsoYaw, torsoPitch, -leanR * 0.9 - this.sprintK * clamp(yawRate * 0.02, -0.16, 0.16));

    // --- head
    s.set(0, BODY.neck - 0.015, 0).applyMatrix4(mTorso);
    frame(mHead, s, yaw, pitch * 0.82 * (1 - this.cheerK) + 0.16 * this.cheerK + this.sprintK * 0.05 - squash * 0.4, -view.ads * 0.13 - leanR * 0.3);
    this.head.set(0, 0.2, 0).applyMatrix4(mHead);
    this.chest.set(0, 0.3, 0).applyMatrix4(mTorso);

    // --- the whole figure folds towards one point when it becomes a plane or a sheet
    const down = this.downK;
    const gone = Math.max(this.glideK, smoothstep(0, 0.42, down));
    const fold = clamp01(1 - gone);
    centre.set(view.x, view.y + lerp(hipH + 0.2, 0.8, this.glideK), view.z);
    const squeeze = gone > 0.001;
    if (squeeze) {
      // Flattens first, then shrinks, like a sheet being pressed shut.
      const flat = clamp01(fold * 1.15 - 0.15), len = clamp01(fold * 1.6);
      mFold.makeTranslation(centre.x, centre.y, centre.z)
        .multiply(mTmp.makeRotationY(yaw + down * 2.4))
        .multiply(mTmp.makeScale(len, len, Math.max(0.02, flat)))
        .multiply(mTmp.makeRotationY(-yaw))
        .multiply(mTmp.makeTranslation(-centre.x, -centre.y, -centre.z));
    }
    const put = (part: number, m: Matrix4): void => {
      if (fold < 0.02) { body.hidePart(index, part); return; }
      body.setPart(index, part, squeeze ? mTmp.multiplyMatrices(mFold, m) : m);
    };
    put(Part.pelvis, mPelvis);
    put(Part.torso, mTorso);
    put(Part.head, mHead);
    put(crestPart(look.crest), mHead);
    if (f.brain.kind === 'still' || f.brain.kind === 'strafe') put(Part.badge, mTorso); else body.hidePart(index, Part.badge);
    for (const [part, side] of [[Part.packL, -1], [Part.packR, 1]] as const) {
      put(part, mLocal.multiplyMatrices(mTorso, frame(mAim, s.set(0, 0.16, 0.135), side * (0.16 + 0.08 * Math.sin(beat * 2) * this.sprintK), 0, 0)));
    }

    // --- legs
    const duty = lerp(0.62, 0.4, run);
    const sweep = Math.min(2 * stride * duty, 1.16) * (1 - this.crouchK * 0.25);
    front.set(-hs, 0, -hc);
    const slopeAt = (dx: number, dz: number): number => clamp(-(this.slope.x * dx + this.slope.z * dz) / Math.max(0.4, this.slope.y), -0.4, 0.4);
    for (const side of [-1, 1] as const) {
      const p = (this.phase + (side > 0 ? 0.5 : 0)) % 1;
      let along: number, lift: number, toe: number;
      if (p < duty) {
        const u = p / duty;
        along = sweep * (0.5 - u) - 0.06 * run;
        lift = 0;
        toe = 0.34 * (1 - smoothstep(0, 0.2, u)) - 0.75 * smoothstep(0.6, 1, u) * lerp(0.6, 1, run);
      } else {
        const u = (p - duty) / (1 - duty);
        along = sweep * (-0.5 + smoothstep(0, 1, u)) - 0.06 * run;
        lift = Math.sin(Math.PI * u ** 0.8) * lerp(0.1, 0.34, run);
        toe = lerp(-0.75 - run * 0.5, 0.34, smoothstep(0.05, 0.85, u));
      }
      const m = this.moveK;
      // At rest: left foot forward, right foot back and turned out.
      let fx = side * lerp(0.145, 0.095, m) + this.dirX * along * m;
      let fz = lerp(side < 0 ? -0.13 : 0.12, this.dirZ * along, m);
      if (back) toe = -toe * 0.5;
      toe *= m;
      let fy = lift * m;
      if (this.turning) fy += Math.abs(Math.sin(this.clock * 11 + (side > 0 ? 1.57 : 0))) * 0.05;
      const wx = hc * fx + hs * fz, wz = -hs * fx + hc * fz;
      fy += slopeAt(wx, wz) + Math.max(0, -Math.sin(toe)) * 0.13 + BODY.ankle;

      // In the air: gather on the way up, reach for the floor on the way down.
      if (this.airK > 0.001) {
        const falling = smoothstep(2, -6, this.rise);
        const ay = hipH - lerp(side < 0 ? 0.52 : 0.66, side < 0 ? 0.74 : 0.8, falling);
        const az2 = lerp(side < 0 ? -0.26 : 0.24, side < 0 ? -0.14 : 0.08, falling);
        fx = lerp(fx, side * 0.12, this.airK); fz = lerp(fz, az2, this.airK); fy = lerp(fy, ay, this.airK);
        toe = lerp(toe, lerp(-0.7, -0.35, falling), this.airK);
      }
      if (this.slideK > 0.001) {
        fx = lerp(fx, side * 0.13, this.slideK); fz = lerp(fz, side > 0 ? -0.84 : -0.4, this.slideK);
        fy = lerp(fy, (side > 0 ? 0.13 : 0.06) + slopeAt(-hs * -0.6, -hc * -0.6), this.slideK);
        toe = lerp(toe, side > 0 ? 0.75 : 0.1, this.slideK);
      }
      if (this.mantleK > 0.001) {
        const u = f.mantle.t;
        fz = lerp(fz, side < 0 ? lerp(-0.1, -0.34, u) : 0.14, this.mantleK);
        fy = lerp(fy, side < 0 ? lerp(0.35, 0.3, u) : 0.05, this.mantleK);
      }
      foot.set(view.x + hc * fx + hs * fz, view.y + fy, view.z - hs * fx + hc * fz);
      s.set(side * BODY.hipX, -0.03, 0).applyMatrix4(mPelvis);
      pole.copy(front).addScaledVector(t2.set(hc, 0, -hs), side * (0.18 + this.slideK * (side < 0 ? 0.9 : 0)));
      if (this.slideK > 0.4) pole.y += 0.5;
      reach(s, foot, BODY.thigh, BODY.shin, pole, mid);
      t3.copy(pole).negate();
      put(side < 0 ? Part.thighL : Part.thighR, bone(mLocal, s, mid, t3, BODY.thigh));
      put(side < 0 ? Part.shinL : Part.shinR, bone(mLocal, mid, foot, t3, BODY.shin));
      put(side < 0 ? Part.footL : Part.footR, frame(mLocal, foot, this.hipsYaw - side * 0.16 * (1 - m), toe, 0));
    }

    // --- weapon
    const w = f.weapon;
    const spec = w ? WEAPONS[w.id] : null;
    const model = w ? GUNS[w.id] : null;
    if (w && w.id !== this.lastWeapon) {
      if (this.lastWeapon === null) this.equipT = 1;
      this.lastWeapon = w.id;
    }
    this.equipT = Math.min(1, this.equipT + dt / this.equipDuration);
    const reloading = f.reloadLeft > 0;
    const rt = reloading ? clamp01(1 - f.reloadLeft / this.reloadDuration) : 1;
    let handOff = 0;
    if (w && spec && model) {
      const ads = smoothstep(0, 1, view.ads);
      s.set(0, BODY.shoulderY - 0.015, 0).applyMatrix4(mTorso);
      frame(mAim, s, yaw + swayYaw, pitch + swayPitch, 0);
      const hip = model.hip, aim = model.ads;
      const carry = this.sprintK * (1 - view.ads), rest = this.restK * (1 - carry) * (1 - ads);
      const draw = 1 - easeOut(this.equipT);
      const pumped = w.id === 'punch' ? plateau(f.sinceShot, 0.2, 0.36, 0.46, 0.72) : 0;
      s.set(
        lerp(lerp(hip[0], aim[0], ads), 0.13, carry) + Math.sin(beat) * 0.02 * this.moveK * (1 - ads * 0.8),
        lerp(lerp(hip[1], aim[1], ads), -0.27, carry) + Math.abs(Math.cos(beat)) * -0.018 * this.moveK * (1 - ads * 0.8) - draw * 0.3 - pumped * 0.02,
        lerp(lerp(hip[2], aim[2], ads), -0.23, carry) + kickBack - this.reloadK * 0.02 + draw * 0.1,
      );
      const tilt = this.reloadK * (w.id === 'stapler' ? 0.5 : 0.34);
      const pitchG = -0.42 * carry + kickUp + tilt * 0.75 - draw * 1.0 + this.mantleK * 0.9 - pumped * 0.1 - this.crouchK * 0.0;
      const yawG = 0.035 * (1 - ads) + 0.95 * carry + this.reloadK * 0.24 + draw * 0.5;
      const rollG = kickRoll + tilt * -0.75 + 0.5 * carry - draw * 0.4 + Math.sin(beat) * 0.02 * this.moveK;
      mGun.multiplyMatrices(mAim, frame(mLocal, s, yawG, pitchG, rollG));
      if (rest > 0.01) {
        this.levelMuzzle.set(...model.muzzle).applyMatrix4(mGun); this.levelEject.set(0.05, 0.03, 0.02).applyMatrix4(mGun);
        // At rest it lies across the chest with its far end up, where its shape can be seen from behind as well.
        s.x = lerp(s.x, 0.17, rest); s.y = lerp(s.y, -0.28, rest); s.z = lerp(s.z, -0.28, rest);
        mGun.multiplyMatrices(mAim, frame(mLocal, s, yawG + 1.14 * rest, pitchG + 0.6 * rest, rollG));
      }
      const shown = fold > 0.02 && this.foldK < 0.45 && this.cheerK < 0.45;
      if (gun && shown) {
        // A freshly drawn weapon folds out of a flat strip.
        const open = this.equipT < 1 ? Math.max(0.05, easeOutBack(clamp01(this.equipT * 1.25), 1.2)) : 1;
        this.poseGun(gun, gunIndex, w.id, model, f, rt, reloading, open, squeeze);
      } else if (gun) for (let i = 0; i < GUN_PARTS; i++) gun.hidePart(gunIndex, i);
      this.muzzle.set(...model.muzzle).applyMatrix4(mGun);
      this.eject.set(0.05, 0.03, 0.02).applyMatrix4(mGun);
      handOff = reloading ? plateau(rt, 0.04, 0.16, 0.86, 0.98) : 0;
    } else {
      frame(mAim, s.set(0, BODY.shoulderY, 0).applyMatrix4(mTorso), yaw, pitch, 0);
      this.muzzle.copy(this.chest);
    }

    // --- a sheet of paper, held by both edges
    const clap = plateau(this.sinceFold, 0, 0.05, 0.09, 0.24), held = this.foldK * (fold > 0.02 ? 1 : 0);
    if (sheet && held > 0.01) {
      s.set(0, BODY.shoulderY - 0.02, 0).applyMatrix4(mTorso);
      frame(mAim, s, yaw + swayYaw, pitch * 0.7 + swayPitch, 0);
      const bend = 0.3 + clap * 1.05 + Math.sin(this.clock * 2.1) * 0.03, size = 0.35 + 0.65 * held;
      mSheet.multiplyMatrices(mAim, frame(mLocal, t2.set(0.07, -0.24 + clap * 0.12 + Math.sin(beat) * 0.02 * this.moveK, -0.33 - clap * 0.2), 0, -0.62 + clap * 0.5, 0));
      if (this.fanK > 0) {
        // Swung from over the shoulder down to the front in one hard sweep.
        const beat2 = easeOut(clamp01((this.sinceFan - 0.02) / 0.13));
        this.fan.multiplyMatrices(mAim, frame(mLocal, t2.set(0.12 * (1 - beat2), -0.2 + 0.1 * (1 - beat2), -0.34 - 0.1 * beat2), 0, lerp(1.15, -0.5, beat2), lerp(-0.5, 0.05, beat2)))
          .scale(t2.set(this.fanK, this.fanK, this.fanK));
      }
      for (const side of [-1, 1] as const) {
        // Behind a fan there is no sheet, only the hands that hold it.
        const seen = this.fanK > 0 ? 0.001 : size;
        mLocal.makeRotationY(side * bend).scale(t2.set(seen, seen, seen));
        const half = side < 0 ? mHalfL : mHalfR;
        half.multiplyMatrices(mSheet, mLocal);
        sheet.setPart(sheetIndex, side < 0 ? 0 : 1, half);
      }
      sheet.setMisc(sheetIndex, view.fade, clap * 0.12);
    }

    // --- arms
    const cr = Math.cos(torsoYaw), sr = Math.sin(torsoYaw);
    for (const side of [-1, 1] as const) {
      shoulder.set(side * BODY.shoulderX, BODY.shoulderY, 0).applyMatrix4(mTorso);
      if (model && w) {
        const at = side > 0 ? model.right : model.left;
        hand.set(at[0], at[1], at[2]);
        if (side < 0 && handOff > 0) hand.lerp(this.reloadHand(w.id, model, rt, t2), handOff);
        if (side < 0 && w.id === 'punch') hand.y += plateau(f.sinceShot, 0.2, 0.36, 0.46, 0.72) * 0.03;
        hand.applyMatrix4(mGun);
        if (side < 0 && this.mantleK > 0.01) hand.lerp(t2.set(f.mantle.to.x, f.mantle.to.y + 0.03, f.mantle.to.z), this.mantleK * (1 - smoothstep(0.75, 1, f.mantle.t)));
        if (side < 0 && this.airK > 0.01 && view.ads < 0.1) hand.y += 0.05 * this.airK;
      } else {
        // Unarmed: arms swing against the legs.
        const swing = Math.sin(beat + (side > 0 ? 0 : Math.PI)) * lerp(0.12, 0.34, run) * this.moveK;
        hand.set(side * 0.33, -0.02 + Math.abs(swing) * 0.35 + this.airK * 0.18, -0.06 - swing).applyMatrix4(mTorso);
      }
      if (held > 0.01 && this.fanK > 0) hand.lerp(t2.set(side * 0.03, side * 0.04, 0.02).applyMatrix4(this.fan), held);
      else if (held > 0.01) hand.lerp(t2.set(side * 0.235, -0.05, 0.012).applyMatrix4(side < 0 ? mHalfL : mHalfR), held);
      // Elbows hang down and out.
      pole.set(cr * side * 0.75, -1, -sr * side * 0.75).addScaledVector(t2.set(sr, 0, cr), 0.35);
      if (this.cheerK > 0.001) {
        // Both arms up at first; later the left goes to the hip and the right one waves.
        const calm = smoothstep(2.6, 3.2, joy), beatUp = Math.sin(this.clock * 9.5 + side) * 0.07;
        t2.set(side * 0.44 + beatUp, BODY.shoulderY + 0.5 - smoothstep(0, 0.2, joy) * (1 - smoothstep(0.2, 0.36, joy)) * 0.75, -0.06);
        if (side < 0) t2.lerp(t3.set(-0.245, 0.03, -0.02), calm); else t2.x += calm * Math.sin(this.clock * 7) * 0.13;
        hand.lerp(t2.applyMatrix4(mTorso), this.cheerK);
        pole.lerp(t2.set(cr * side, -0.25, -sr * side), this.cheerK * 0.8);
      }
      reach(shoulder, hand, BODY.upperArm, BODY.foreArm, pole, mid);
      put(side < 0 ? Part.upperArmL : Part.upperArmR, bone(mLocal, shoulder, mid, pole, BODY.upperArm));
      put(side < 0 ? Part.foreArmL : Part.foreArmR, bone(mLocal, mid, hand, pole, BODY.foreArm));
    }

    this.posePlane(f, view, body, index, dt, look);
    this.poseSheet(f, view, body, index, hipH);
    this.poseScarf(wind, dt, body, index, down);
    body.setMisc(index, view.fade, this.flash * 0.5, gloss, f.alive && view.fade === 1 ? view.edge : 0);
    view.y = ground;
    gun?.setMisc(gunIndex, view.fade, this.flash * 0.25, w ? (w.rarity === 4 ? 0.75 : w.rarity === 3 ? 0.12 : 0) : 0);
  }

  /** Where the free hand goes during a reload, in weapon space. */
  private reloadHand(id: WeaponId, model: GunModel, t: number, out: Vector3): Vector3 {
    const [mx, my, mz] = model.mag;
    // Fetch from the belt: down and towards the body.
    const away = id === 'punch' ? plateau(t, 0.05, 0.4, 0.45, 0.85) : plateau(t, 0.2, 0.42, 0.5, 0.74);
    out.set(mx - 0.01, my - 0.045, mz);
    out.x += -0.1 * away; out.y += -0.34 * away; out.z += 0.22 * away;
    // Finish on the action: rack, close or snap it.
    const act = id === 'punch' ? 0 : smoothstep(0.76, 0.86, t);
    if (act > 0) out.lerp(t3.set(model.action[0] - 0.02, model.action[1] + 0.04, model.action[2] + (id === 'wax' ? 0.02 : -0.06)), act);
    return out;
  }

  private poseGun(gun: RigBatch, gi: number, id: WeaponId, model: GunModel, f: Fighter, rt: number, reloading: boolean, open: number, squeeze: boolean): void {
    const since = f.sinceShot;
    const spec = WEAPONS[id];
    const put = (part: number, m: Matrix4): void => gun.setPart(gi, part, squeeze ? mTmp.multiplyMatrices(mFold, m) : m);
    if (open < 1 || open > 1) mGun.multiply(mTmp.makeScale(open, 1, Math.min(1, 0.4 + open * 0.6)));
    put(Gun.body, mGun);

    const [ax, ay, az] = model.action;
    let pitch = 0, slide = 0, yaw = 0;
    const empty = f.weapon!.mag === 0;
    const swap = reloading ? plateau(rt, 0.08, 0.2, 0.8, 0.88) : 0;
    if (id === 'band') {
      // Slams forward with the band, then is drawn back in time for the next shot.
      const beat = 1 / spec.shotsPerSecond;
      const cocked = smoothstep(0.03, beat * 0.92, since);
      slide = -0.56 * (1 - cocked);
      if (empty) slide = -0.56;
      if (reloading) slide = lerp(-0.56, 0, smoothstep(0.84, 0.96, rt));
    } else if (id === 'stapler') {
      pitch = 0.13 * smoothstep(0.012, 0.06, since);
      if (reloading) pitch = lerp(pitch, 0.95, swap);
    } else if (id === 'punch') {
      pitch = -0.16 * (1 - smoothstep(0, 0.14, since)) + 0.42 * plateau(since, 0.2, 0.36, 0.46, 0.72);
      if (reloading) pitch = 0.42 * plateau(rt, 0.0, 0.2, 0.8, 1);
    } else if (id === 'compass') {
      pitch = -0.13 - 0.62 * plateau(since, 0.28, 0.55, 0.75, 1.15);
      if (reloading) pitch = -0.13 - 0.62 * swap;
      yaw = 0;
    } else {
      pitch = -1.7 * (reloading ? swap : 0) - 0.35 * plateau(since, 0.02, 0.07, 0.12, 0.34);
    }
    mLocal.multiplyMatrices(mGun, frame(mAim, s.set(ax, ay, az + slide), yaw, pitch, 0));
    put(Gun.action, mLocal);

    if (id === 'band') {
      const zf = -0.772, zb = az + slide - 0.03;
      put(Gun.cord, mLocal.multiplyMatrices(mGun, mAim.makeScale(1, 1, zb - zf).setPosition(0, 0.112 + Math.sin(since * 190) * 0.006 * Math.exp(-since * 26), zf)));
    } else gun.hidePart(gi, Gun.cord);

    const [mx, my, mz] = model.mag;
    if (reloading && id !== 'punch') {
      // The old magazine leaves with the hand; the new one arrives with it.
      const hidden = rt > 0.42 && rt < 0.5;
      if (hidden) gun.hidePart(gi, Gun.mag);
      else {
        this.reloadHand(id, model, Math.min(rt, 0.74), t2);
        const held = plateau(rt, 0.16, 0.22, 0.68, 0.76);
        s.set(mx, my, mz).lerp(t2.add(t3.set(0.01, 0.045, 0)), held);
        put(Gun.mag, mLocal.multiplyMatrices(mGun, frame(mAim, s, 0, held * -0.35, held * 0.5)));
      }
    } else {
      // Spools and strips advance a notch with each shot.
      const step = id === 'band' ? (f.weapon!.mag * 0.7) - 0.7 * easeOut(clamp01(since / 0.12)) : 0;
      put(Gun.mag, mLocal.multiplyMatrices(mGun, frame(mAim, s.set(mx, my, mz), 0, step, 0)));
    }
  }

  private posePlane(f: Fighter, view: ViewPose, body: RigBatch, index: number, dt: number, look: Look): void {
    const [wingL, wingR, keel] = planeParts(look.plane), [tipX, tipZ] = TIPS[look.plane];
    const heading = Math.hypot(f.vel.x, f.vel.z) > 1 ? yawOf(f.vel.x, f.vel.z) : view.yaw;
    if (this.glideK <= 0.001) {
      this.headingWas = heading; this.bank = 0;
      return;
    }
    const rate = clamp(wrapAngle(heading - this.headingWas) / Math.max(dt, 1 / 240), -4, 4);
    this.headingWas = heading;
    this.bank = lerp(this.bank, rate * 0.34 + Math.sin(this.clock * 2.3) * 0.035, damp(7, dt));
    const nose = clamp(Math.atan2(f.vel.y, Math.hypot(f.vel.x, f.vel.z)) * 0.62, -0.9, 0.5) + Math.sin(this.clock * 3.1) * 0.02;
    const k = this.glideK;
    const size = Math.max(0.001, easeOutBack(k, 1.1));
    centre.set(view.x, view.y + 0.95, view.z);
    frame(mPelvis, centre, heading, nose, this.bank);
    mPelvis.multiply(mTmp.makeScale(size, size, size));
    body.setPart(index, keel, mPelvis);
    // Wings open like a book, and flex a little with the load.
    const spread = lerp(1.5, 0.2 + Math.sin(this.clock * 9) * 0.012, easeOutBack(clamp01((k - 0.25) / 0.75), 2.2));
    for (const [part, side] of [[wingL, -1], [wingR, 1]] as const) {
      body.setPart(index, part, mLocal.multiplyMatrices(mPelvis, mTmp.makeRotationZ(side * spread)));
      (side < 0 ? this.tipL : this.tipR).set(side * tipX, 0, tipZ).applyMatrix4(mLocal);
    }
  }

  private poseSheet(f: Fighter, view: ViewPose, body: RigBatch, index: number, hipH: number): void {
    const d = this.downK;
    if (d <= 0.06) { for (let i = Part.sheet; i <= Part.flapW; i++) body.hidePart(index, i); return; }
    const grow = smoothstep(0.06, 0.34, d);
    // Floats down while the four corners open one after another.
    const fall = smoothstep(0.3, 0.92, d);
    const y = lerp(hipH + 0.25, 0.035, fall * fall);
    const flutter = (1 - fall) * 0.32;
    q.setFromUnitVectors(t2.set(0, 1, 0), t3.copy(this.slope).lerp(t2, 1 - fall).normalize());
    q2.setFromEuler(e.set(Math.sin(d * 13) * flutter, view.yaw + (1 - fall) * 2.2 + index, Math.cos(d * 11) * flutter));
    q.multiply(q2);
    const size = grow * 1.12;
    mPelvis.compose(centre.set(view.x, view.y + y, view.z), q, s.set(size, size, size));
    body.setPart(index, Part.sheet, mPelvis);
    const h = 0.62;
    for (let i = 0; i < 4; i++) {
      const a = -Math.PI / 4 - (i * Math.PI) / 2;
      const out = easeOutBack(smoothstep(0.24 + i * 0.09, 0.62 + i * 0.09, d), 0.9);
      const angle = Math.PI * 0.985 * (1 - out) + 0.05 + (f.alive ? 0 : Math.sin(this.clock * 1.3 + i * 2) * 0.03 + 0.05);
      const r = h / Math.SQRT2;
      frame(mAim, s.set(-Math.sin(a) * r, 0.004 + i * 0.002, -Math.cos(a) * r), a, angle, 0);
      body.setPart(index, Part.flapN + i, mLocal.multiplyMatrices(mPelvis, mAim));
    }
  }

  private poseScarf(wind: Vec3, dt: number, body: RigBatch, index: number, down: number): void {
    const plane = this.glideK > 0.5;
    if (down > 0.12) { for (let i = 0; i < 3; i++) body.hidePart(index, Part.scarf0 + i); return; }
    const root = this.scarf[0]!;
    if (plane) root.set(0, 0.0, 0.98).applyMatrix4(mPelvis); else root.set(0.0, 0.49, 0.095).applyMatrix4(mTorso);
    const h = clamp(dt, 1 / 240, 1 / 30);
    const l = 0.2 * (plane ? 1.6 : 1);
    for (let i = 1; i < 4; i++) {
      const p = this.scarf[i]!, was = this.scarfWas[i]!;
      t0.subVectors(p, was).multiplyScalar(0.93);
      was.copy(p);
      const gust = 1 + 0.6 * Math.sin(this.clock * (5.2 + i) + index * 2);
      p.add(t0);
      p.x += wind.x * 1.4 * gust * h * h * 10;
      p.z += wind.z * 1.4 * gust * h * h * 10;
      p.y -= (9 - 3.2 * gust) * h * h * 2.4;
      if (p.distanceToSquared(root) > 4) p.copy(this.scarf[i - 1]!).y -= l;
      const above = this.scarf[i - 1]!;
      t0.subVectors(p, above);
      p.copy(above).addScaledVector(t0, l / Math.max(1e-4, t0.length()));
      // Stay out of the back.
      if (!plane) {
        t0.set(0, 0.25, 0.15).applyMatrix4(mTorso).sub(p);
        const inside = t0.dot(t1.set(mTorso.elements[8]!, mTorso.elements[9]!, mTorso.elements[10]!));
        if (inside > 0) p.addScaledVector(t1, inside * 0.7);
      }
    }
    t1.set(mTorso.elements[8]!, mTorso.elements[9]!, mTorso.elements[10]!);
    if (plane) t1.set(0, 1, 0);
    for (let i = 0; i < 3; i++) body.setPart(index, Part.scarf0 + i, bone(mLocal, this.scarf[i]!, this.scarf[i + 1]!, t1, 0.21));
  }
}

export { PART_COUNT };
export const kickScale = (f: Fighter): number => (f.weapon ? RARITIES[f.weapon.rarity]!.recoil : 1);
