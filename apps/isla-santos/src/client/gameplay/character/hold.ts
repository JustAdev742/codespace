/**
 * Upper-body layer for holding a weapon, applied on top of the locomotion pose.
 *
 * Character space throughout (x right, y up, facing -z; see rig.ts). Given where the
 * character aims (yaw and pitch relative to the body), the layer:
 * 1. turns the spine and chest toward the aim and steadies them against the gait's twist;
 * 2. places the weapon: a shouldered weapon (rifle style) puts its stock in the right
 *    shoulder pocket and points along the aim, a pistol is held out in both hands with its
 *    sights just under the line of sight; lowered (raise 0), the muzzle drops to a ready position;
 * 3. solves both arms with two-bone IK so the right hand holds the grip and the left
 *    hand the support point (wrapped over the right hand, a vertical foregrip, or under
 *    the handguard), with the elbows out and down;
 * 4. turns each hand so its palm faces the grip, sharing the twist between forearm and hand.
 *
 * The weapon's transform (weapon frame of src/shared/content/weapons.ts → character space)
 * is the layer's output, so the model can be placed exactly where the hands are.
 */
import * as THREE from 'three';
import { frameRotation, solveTwoBone } from './ik';
import type { BindData, Pose } from './pose';
import { BONE_INDEX as BI, type Rig } from './rig';

export type V3 = readonly [number, number, number];

export interface HoldInput {
  style: 'pistol' | 'rifle';
  /** Blend of the whole layer: 0 = the locomotion arms, 1 = holding (draw/holster fade it). */
  weight: number;
  /** 0 = lowered to the ready position, 1 = raised to aim. */
  raise: number;
  /** Aim relative to the body: yaw clockwise and pitch up (rad). */
  yaw: number;
  pitch: number;
  /** Recoil kick, 0..1 (decays after each shot). */
  kick: number;
  /** Weapon-frame anchors (grip = origin). */
  support: V3 | null;
  supportGrip: 'wrap' | 'vertical' | 'under';
  stock: V3 | null;
}

const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, -1);
const X = new THREE.Vector3(1, 0, 0);

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3();
const _wf = new THREE.Vector3(), _wr = new THREE.Vector3(), _wu = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _spineJ = new THREE.Vector3(), _chestJ = new THREE.Vector3();
const _clav = [new THREE.Vector3(), new THREE.Vector3()];
const _shoulder = [new THREE.Vector3(), new THREE.Vector3()];
const _elbow = new THREE.Vector3(), _wrist = new THREE.Vector3(), _reach = new THREE.Vector3();
const _origin = new THREE.Vector3(), _pivot = new THREE.Vector3();
const _hand = new THREE.Vector3(), _palm = new THREE.Vector3(), _pole = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _locoUpper = new THREE.Quaternion(), _locoFore = new THREE.Quaternion(), _locoHand = new THREE.Quaternion(), _locoClav = new THREE.Quaternion();

export class HoldSolver {
  /** Weapon frame → character space, valid after solve() while the layer is active. */
  readonly weapon = new THREE.Matrix4();
  /** Where each hand's palm ended up (character space), for tests and debugging. */
  readonly palms = [new THREE.Vector3(), new THREE.Vector3()];
  /** How far each hand fell short of its target (m). */
  readonly miss = [0, 0];
  /**
   * Weapon frame relative to the right hand bone (joint position and character-space
   * rotation) at full weight. attach() uses it to keep the gun in the hand while the layer
   * blends in and out (draw, holster), when `weapon` alone would leave it floating.
   */
  readonly grip = new THREE.Matrix4();

  readonly #upperLen: number[];
  readonly #foreLen: number[];
  readonly #handLen: number[];
  readonly #bindArmDir: THREE.Vector3[];
  readonly #bindForeDir: THREE.Vector3[];
  readonly #bindHandDir: THREE.Vector3[];
  readonly #bindPalm: THREE.Vector3[];
  /** Eye height above the shoulder line in the bind pose (m). */
  readonly #eyeAboveShoulders: number;

  constructor(rig: Rig, readonly bind: BindData) {
    const j = (b: keyof typeof BI) => bind.joint[BI[b]]!;
    const sides = [
      { up: j('upperArmL'), fore: j('forearmL'), hand: j('handL'), tip: new THREE.Vector3(...rig.tips.handL), medial: 1 },
      { up: j('upperArmR'), fore: j('forearmR'), hand: j('handR'), tip: new THREE.Vector3(...rig.tips.handR), medial: -1 },
    ];
    // Eyes sit about 11.5 cm below the top of an adult's head.
    this.#eyeAboveShoulders = rig.tips.head[1] - 0.115 * (rig.dims.height / 1.8) - (sides[0]!.up.y + sides[1]!.up.y) / 2;
    this.#upperLen = sides.map((s) => s.up.distanceTo(s.fore));
    this.#foreLen = sides.map((s) => s.fore.distanceTo(s.hand));
    this.#handLen = sides.map((s) => Math.max(0.12, s.hand.distanceTo(s.tip)));
    this.#bindArmDir = sides.map((s) => s.fore.clone().sub(s.up).normalize());
    this.#bindForeDir = sides.map((s) => s.hand.clone().sub(s.fore).normalize());
    this.#bindHandDir = sides.map((s) => s.tip.clone().sub(s.hand).normalize());
    // Bind palms face the thighs (A-pose): the medial direction, square to the hand.
    this.#bindPalm = sides.map((s, i) => {
      const d = this.#bindHandDir[i]!;
      const n = new THREE.Vector3(s.medial, 0, 0);
      return n.addScaledVector(d, -n.dot(d)).normalize();
    });
  }

  /**
   * Apply the layer to a locomotion pose. `lean` is the locomotion's forward lean (rad), which
   * the aim steadies. Writes `weapon`.
   */
  solve(pose: Pose, h: HoldInput, lean: number): void {
    const w = THREE.MathUtils.clamp(h.weight, 0, 1);
    const raise = THREE.MathUtils.clamp(h.raise, 0, 1);
    const rifle = h.style === 'rifle';
    const bind = this.bind;

    // --- 1. spine and chest toward the aim ------------------------------------------------
    const yaw = THREE.MathUtils.clamp(h.yaw, -1.1, 1.1);
    const pitch = THREE.MathUtils.clamp(h.pitch, -1.0, 1.0);
    const bodyPitch = pitch * (0.3 + 0.6 * raise);
    aimQuat(yaw * 0.4, bodyPitch * 0.35, _q);
    const rSpine = pose.rot[BI.spine]!;
    _q2.copy(_q).multiply(rSpine);
    rSpine.slerp(_q2, w);
    // Chest: the aim, with a little of the forward lean kept, steadied against the gait.
    aimQuat(yaw * 0.85, bodyPitch * 0.8, _q);
    _q.multiply(_q3.setFromAxisAngle(X, -lean * 0.5 - 0.04 * raise));
    const rChest = pose.rot[BI.chest]!;
    rChest.slerp(_q, w * (0.55 + 0.35 * raise));
    pose.rot[BI.neck]!.copy(rChest).slerp(pose.rot[BI.head]!, 0.5);

    // Joints down to the shoulders, with the clavicles following the chest.
    const rHips = pose.rot[BI.hips]!;
    _spineJ.copy(bind.offset[BI.spine]!).applyQuaternion(rHips).add(pose.hips);
    _chestJ.copy(bind.offset[BI.chest]!).applyQuaternion(rSpine).add(_spineJ);
    for (let s = 0; s < 2; s++) {
      const clavB = s === 0 ? BI.clavicleL : BI.clavicleR;
      const rClav = pose.rot[clavB]!;
      _locoClav.copy(rClav);
      rClav.copy(_locoClav).slerp(rChest, w);
      _clav[s]!.copy(bind.offset[clavB]!).applyQuaternion(rChest).add(_chestJ);
      _shoulder[s]!.copy(bind.offset[s === 0 ? BI.upperArmL : BI.upperArmR]!).applyQuaternion(rClav).add(_clav[s]!);
    }

    // --- 2. the weapon ---------------------------------------------------------------------
    // Aim frame: forward f, right r, up u.
    _f.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    _r.crossVectors(_f, UP).normalize();
    _u.crossVectors(_r, _f).normalize();
    // Weapon axes before lowering and kick.
    _wf.copy(_f);
    _wr.copy(_r);
    _wu.copy(_u);
    const lower = 1 - raise;
    if (rifle) {
      // Stock in the shoulder pocket: inside the right shoulder joint, a little forward and down.
      _pivot.copy(_shoulder[1]!).addScaledVector(_r, -0.045).addScaledVector(_u, -0.03).addScaledVector(_f, 0.04);
      // Low ready: muzzle down and across the body, turning about the stock.
      rotateFrame(_wr, -0.72 * lower, _wf, _wu);
      rotateFrame(UP, 0.3 * lower, _wf, _wr, _wu);
      // Kick: muzzle climbs, the stock slides back.
      rotateFrame(_wr, 0.07 * h.kick, _wf, _wu);
      _pivot.addScaledVector(_wf, -0.025 * h.kick);
      const st = h.stock ?? [0, 0, 0.3];
      _origin.copy(_pivot).addScaledVector(_wr, -st[0]).addScaledVector(_wu, -st[1]).addScaledVector(_wf, st[2]);
    } else {
      // Both hands out in front with the sights just under the line of sight (a pistol's
      // sights are about 9 cm above the middle of its grip); lowered, close to the chest
      // pointing down.
      const reach = (this.#upperLen[1]! + this.#foreLen[1]!) * 0.8;
      _a.addVectors(_shoulder[0]!, _shoulder[1]!).multiplyScalar(0.5);
      _origin.copy(_a).addScaledVector(_f, reach).addScaledVector(_u, this.#eyeAboveShoulders - 0.135).addScaledVector(_r, 0.03);
      _b.copy(_chestJ).addScaledVector(FWD, 0.3).addScaledVector(UP, -0.14).addScaledVector(X, 0.06);
      _origin.lerp(_b, lower * 0.85);
      rotateFrame(_wr, -0.95 * lower, _wf, _wu);
      // Kick: the muzzle flips up about the grip and the hands come back.
      rotateFrame(_wr, 0.3 * h.kick, _wf, _wu);
      _origin.addScaledVector(_wf, -0.045 * h.kick);
    }
    // Weapon frame: x = right, y = up, z = back.
    _c.copy(_wf).negate();
    _m.makeBasis(_wr, _wu, _c);
    _q.setFromRotationMatrix(_m);
    this.weapon.compose(_origin, _q, _a.set(1, 1, 1));

    // --- 3 and 4. arms and hands -------------------------------------------------------------
    // Right hand: palm on the grip's right side, facing left, hand along the barrel and down.
    _hand.copy(_wf).applyAxisAngle(_wr, rifle ? -0.55 : -0.3).normalize();
    _palm.copy(_wr).negate();
    _d.copy(_origin).addScaledVector(_wr, 0.032);
    this.#arm(pose, 1, _d, _hand, _palm, rifle ? polar(_u, _r, _f, -0.6, 0.72, -0.25) : polar(_u, _r, _f, -0.85, 0.5, 0), w);

    // Left hand.
    const sp = h.support ?? [-0.03, -0.012, -0.006];
    _d.copy(_origin).addScaledVector(_wr, sp[0]).addScaledVector(_wu, sp[1]).addScaledVector(_wf, -sp[2]);
    let pole: THREE.Vector3;
    if (h.supportGrip === 'under') {
      // Cupping the handguard from below: palm up and toward the gun, fingers forward and over.
      _palm.copy(_wu).multiplyScalar(0.8).addScaledVector(_wr, 0.6).normalize();
      _hand.copy(_wf).multiplyScalar(0.85).addScaledVector(_wr, 0.45).addScaledVector(_wu, 0.25);
      _hand.addScaledVector(_palm, -_hand.dot(_palm)).normalize();
      _d.addScaledVector(_palm, -0.008);
      pole = polar(_u, _r, _f, -0.9, -0.35, 0);
    } else if (h.supportGrip === 'vertical') {
      // A vertical foregrip held like a pistol grip from the left.
      _hand.copy(_wf).applyAxisAngle(_wr, -0.35).normalize();
      _palm.copy(_wr);
      _d.addScaledVector(_wr, -0.032);
      pole = polar(_u, _r, _f, -0.85, -0.45, 0);
    } else {
      // Wrapped over the right hand's fingers: palm facing right, angled forward and down.
      _hand.copy(_wf).applyAxisAngle(_wr, -0.5).applyAxisAngle(_wu, -0.3).normalize();
      _palm.copy(_wr);
      _d.addScaledVector(_wr, -0.012);
      pole = polar(_u, _r, _f, -0.85, -0.5, 0);
    }
    // A long weapon's support point may be out of a short arm's reach: slide it back.
    const reachL = (this.#upperLen[0]! + this.#foreLen[0]!) * 0.97 + this.#handLen[0]! * 0.4;
    const over = _shoulder[0]!.distanceTo(_d) - reachL;
    if (rifle && over > 0) _d.addScaledVector(_wf, -over);
    this.#arm(pose, 0, _d, _hand, _palm, pole, w);
  }

  /**
   * One arm: palm centre at `palm`, hand pointing along `dir` with its palm facing `normal`,
   * the elbow toward `pole`. Blended with the locomotion arm by w.
   */
  #arm(pose: Pose, s: 0 | 1, palmAt: THREE.Vector3, dir: THREE.Vector3, normal: THREE.Vector3, pole: THREE.Vector3, w: number): void {
    const upperB = s === 0 ? BI.upperArmL : BI.upperArmR;
    const foreB = s === 0 ? BI.forearmL : BI.forearmR;
    const handB = s === 0 ? BI.handL : BI.handR;
    _locoUpper.copy(pose.rot[upperB]!);
    _locoFore.copy(pose.rot[foreB]!);
    _locoHand.copy(pose.rot[handB]!);

    // The wrist sits behind the palm centre along the hand, on the back-of-hand side.
    const handLen = this.#handLen[s]!;
    _wrist.copy(palmAt).addScaledVector(dir, -0.42 * handLen).addScaledVector(normal, -0.012);
    const S = _shoulder[s]!;
    this.miss[s] = solveTwoBone(S, _wrist, this.#upperLen[s]!, this.#foreLen[s]!, pole, _elbow, _reach);
    this.palms[s]!.copy(_reach).addScaledVector(dir, 0.42 * handLen).addScaledVector(normal, 0.012);

    // Upper arm: along shoulder→elbow, bending toward the forearm.
    _a.subVectors(_elbow, S).normalize();
    _b.subVectors(_reach, _elbow).normalize();
    _c.copy(_b).addScaledVector(_a, -_b.dot(_a));
    if (_c.lengthSq() < 1e-6) _c.copy(pole).negate().addScaledVector(_a, -pole.dot(_a) * -1);
    _c.normalize();
    const upper = frameRotation(this.#bindArmDir[s]!, FWD, _a, _c, _q);
    // Forearm: the bend continued (reference = hinge × forearm), then twisted halfway to the hand.
    _d.crossVectors(_a, _c).normalize();
    _c.crossVectors(_d, _b).normalize();
    const fore = frameRotation(this.#bindForeDir[s]!, FWD, _b, _c, _q2);
    const hand = frameRotation(this.#bindHandDir[s]!, this.#bindPalm[s]!, dir, normal, _q3);
    // Twist between the untwisted forearm's palm and the hand's palm, about the forearm.
    _d.copy(this.#bindPalm[s]!).applyQuaternion(fore);
    _d.addScaledVector(_b, -_d.dot(_b));
    _c.copy(normal).addScaledVector(_b, -normal.dot(_b));
    if (_d.lengthSq() > 1e-8 && _c.lengthSq() > 1e-8) {
      _d.normalize();
      _c.normalize();
      const twist = Math.atan2(_e.crossVectors(_d, _c).dot(_b), _d.dot(_c));
      fore.premultiply(_qt.setFromAxisAngle(_b, twist * 0.5));
    }
    if (s === 1) this.grip.compose(_reach, hand, _one).invert().multiply(this.weapon);
    pose.rot[upperB]!.copy(_locoUpper).slerp(upper, w);
    pose.rot[foreB]!.copy(_locoFore).slerp(fore, w);
    pose.rot[handB]!.copy(_locoHand).slerp(hand, w);
  }

  /**
   * A straight right-hand punch on top of the locomotion pose; `phase` runs 0..1 over the
   * whole punch (guard up, strike, back). The left hand stays up as a guard and the torso
   * turns into the blow.
   */
  jab(pose: Pose, phase: number): void {
    const p = THREE.MathUtils.clamp(phase, 0, 1);
    if (p <= 0 || p >= 1) return;
    const smooth = (x: number) => x * x * (3 - 2 * x);
    const w = p < 0.14 ? smooth(p / 0.14) : p > 0.62 ? 1 - smooth((p - 0.62) / 0.38) : 1;
    const strike = p < 0.16 ? 0 : p < 0.36 ? smooth((p - 0.16) / 0.2) : Math.max(0, 1 - smooth(Math.min(1, (p - 0.36) / 0.3)));
    const bind = this.bind;
    // Torso: right shoulder forward with the strike.
    aimQuat(-0.42 * strike * w, -0.06 * w, _q);
    const rSpine = pose.rot[BI.spine]!;
    rSpine.premultiply(_q2.identity().slerp(_q, 0.4));
    const rChest = pose.rot[BI.chest]!;
    rChest.premultiply(_q);
    const rHips = pose.rot[BI.hips]!;
    _spineJ.copy(bind.offset[BI.spine]!).applyQuaternion(rHips).add(pose.hips);
    _chestJ.copy(bind.offset[BI.chest]!).applyQuaternion(rSpine).add(_spineJ);
    for (let s = 0; s < 2; s++) {
      const clavB = s === 0 ? BI.clavicleL : BI.clavicleR;
      const rClav = pose.rot[clavB]!;
      rClav.slerp(rChest, w);
      _clav[s]!.copy(bind.offset[clavB]!).applyQuaternion(rChest).add(_chestJ);
      _shoulder[s]!.copy(bind.offset[s === 0 ? BI.upperArmL : BI.upperArmR]!).applyQuaternion(rClav).add(_clav[s]!);
    }
    // Aim frame of the turned chest.
    _f.copy(FWD).applyQuaternion(rChest);
    _f.y = 0;
    _f.normalize();
    _r.crossVectors(_f, UP).normalize();
    const reach = (this.#upperLen[1]! + this.#foreLen[1]!) * 0.95;
    // Right fist: from the guard beside the chin, straight out at chin height, and back.
    _a.copy(_chestJ).addScaledVector(_r, 0.15).addScaledVector(UP, 0.11).addScaledVector(_f, 0.24);
    _b.copy(_shoulder[1]!).addScaledVector(_r, -0.1).addScaledVector(UP, 0.03).addScaledVector(_f, reach);
    _d.lerpVectors(_a, _b, strike);
    _hand.copy(UP).multiplyScalar(0.8 * (1 - strike)).addScaledVector(_f, 0.6 + 0.4 * strike).normalize();
    _palm.copy(_r).multiplyScalar(-(1 - strike)).addScaledVector(UP, -strike);
    _palm.addScaledVector(_hand, -_palm.dot(_hand)).normalize();
    this.#arm(pose, 1, _d, _hand, _palm, _pole.copy(_r).multiplyScalar(0.55).addScaledVector(UP, -0.8).normalize(), w);
    // Left fist stays up.
    _d.copy(_chestJ).addScaledVector(_r, -0.14).addScaledVector(UP, 0.1).addScaledVector(_f, 0.22);
    _hand.copy(UP).multiplyScalar(0.8).addScaledVector(_f, 0.6).normalize();
    _palm.copy(_r);
    _palm.addScaledVector(_hand, -_palm.dot(_hand)).normalize();
    this.#arm(pose, 0, _d, _hand, _palm, _pole.copy(_r).multiplyScalar(-0.55).addScaledVector(UP, -0.8).normalize(), w);
  }

  /**
   * Where the weapon is in the final pose: the right hand bone (forward kinematics of the
   * pose) times `grip`. Equals `weapon` at full weight; follows the hand while blending.
   */
  attach(pose: Pose, out: THREE.Matrix4): THREE.Matrix4 {
    const b = this.bind, r = pose.rot;
    _fk.copy(b.offset[BI.spine]!).applyQuaternion(r[BI.hips]!).add(pose.hips);
    _fk.add(_fk2.copy(b.offset[BI.chest]!).applyQuaternion(r[BI.spine]!));
    _fk.add(_fk2.copy(b.offset[BI.clavicleR]!).applyQuaternion(r[BI.chest]!));
    _fk.add(_fk2.copy(b.offset[BI.upperArmR]!).applyQuaternion(r[BI.clavicleR]!));
    _fk.add(_fk2.copy(b.offset[BI.forearmR]!).applyQuaternion(r[BI.upperArmR]!));
    _fk.add(_fk2.copy(b.offset[BI.handR]!).applyQuaternion(r[BI.forearmR]!));
    return out.compose(_fk, r[BI.handR]!, _one).multiply(this.grip);
  }
}

const _one = new THREE.Vector3(1, 1, 1);
const _fk = new THREE.Vector3(), _fk2 = new THREE.Vector3();

const _e = new THREE.Vector3();
const _qt = new THREE.Quaternion();
const _polar = new THREE.Vector3();

/** Elbow pole from aim-frame weights: up, right, forward. */
function polar(u: THREE.Vector3, r: THREE.Vector3, f: THREE.Vector3, wu: number, wr: number, wf: number): THREE.Vector3 {
  return _polar.copy(u).multiplyScalar(wu).addScaledVector(r, wr).addScaledVector(f, wf).normalize();
}

/** Yaw (clockwise) then pitch (up) as a character-space rotation of the forward axis. */
function aimQuat(yaw: number, pitch: number, out: THREE.Quaternion): THREE.Quaternion {
  // Pitch about +x, then yaw about +y (clockwise yaw is a negative rotation about +y).
  out.setFromAxisAngle(UP, -yaw);
  return out.multiply(_qa.setFromAxisAngle(X, pitch));
}
const _qa = new THREE.Quaternion();

/** Rotate vectors in place about an axis. */
function rotateFrame(axis: THREE.Vector3, angle: number, ...vs: THREE.Vector3[]): void {
  if (angle === 0) return;
  _qr.setFromAxisAngle(_ax.copy(axis).normalize(), angle);
  for (const v of vs) v.applyQuaternion(_qr);
}
const _qr = new THREE.Quaternion();
const _ax = new THREE.Vector3();
