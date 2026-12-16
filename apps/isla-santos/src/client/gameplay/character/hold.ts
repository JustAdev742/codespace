/**
 * Upper-body layer for holding a weapon, applied on top of the locomotion pose.
 *
 * Character space throughout (x right, y up, facing -z; see rig.ts). Given where the
 * character aims (yaw and pitch relative to the body), the layer:
 * 1. turns the spine and chest toward the aim and steadies them against the gait's twist;
 * 2. places the weapon: a shouldered weapon (rifle style) puts its stock in the right
 *    shoulder pocket and points along the aim, a pistol is held out in both hands with its
 *    sights just under the line of sight; lowered (raise 0), the muzzle drops to a ready position;
 * 3. finds where the hands go. The right hand closes on the grip: its palm lies on the grip's
 *    right side and its knuckles along the grip's front face, just clear of it, so the
 *    closing fingers wrap the grip (the grip's lean, depth and width are measured per weapon,
 *    the palm's middle, thickness and knuckles per hand: rig.ts HandFrame). The left hand
 *    wraps over the right hand, holds a vertical foregrip the same way, or cups the handguard
 *    from below. A support point beyond the left arm's reach brings the weapon in a little
 *    (a foregrip) and then slides the hand back along it;
 * 4. solves both arms with two-bone IK, elbows out and down, turns each hand to its grip
 *    sharing the twist between forearm and hand, and closes the hands (Pose.curl).
 *
 * A punch (jab) is the same arms with fists.
 *
 * The weapon's transform (weapon frame of src/shared/content/weapons.ts → character space)
 * is the layer's output, so the model can be placed exactly where the hands are.
 */
import * as THREE from 'three';
import { KNUCKLE_SLANT } from './hands';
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
  /** The grip the right hand closes around (shared/content/weapons.ts GripShape); a plain pistol grip when absent. */
  grip?: { angle: number; front: number; half: number } | null;
  /** Weapon-frame anchors (grip = origin); a wrapped left hand uses the grip, not `support`. */
  support: V3 | null;
  supportGrip: 'wrap' | 'vertical' | 'under';
  stock: V3 | null;
}

const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, -1);
const X = new THREE.Vector3(1, 0, 0);

/** How closed the hands are (Pose.curl): on a grip, and the left hand on each kind of support. */
const CURL_GRIP = 0.86;
const CURL_SUPPORT = { wrap: 0.7, vertical: 0.85, under: 0.62 } as const;
/** Grips when a weapon gives none, and the vertical foregrip the left hand holds. */
const PLAIN_GRIP = { angle: 0.3, front: 0.028, half: 0.016 };
const FOREGRIP = { angle: 0, front: 0.018, half: 0.016 };
/** Where the left hand holds a long weapon that names no support point (weapon frame, m). */
const FOREND: V3 = [0, 0.03, -0.2];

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
  /** The middle of each palm from its wrist joint: along the hand, out of the palm, toward the thumb (m). */
  readonly #palmAt: THREE.Vector3[];
  /** Each hand's size: palm centre to the knuckles, half the palm's thickness (m). */
  readonly #toKnuckles: number[];
  readonly #palmHalf: number[];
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
    this.#handLen = sides.map((s, i) => rig.hands?.[i]?.length ?? Math.max(0.12, s.hand.distanceTo(s.tip)));
    this.#bindArmDir = sides.map((s) => s.fore.clone().sub(s.up).normalize());
    this.#bindForeDir = sides.map((s) => s.hand.clone().sub(s.fore).normalize());
    // A hand measured from its mesh says where its fingers point and its palm faces, whatever
    // pose the asset was modelled in.
    this.#bindHandDir = sides.map((s, i) => (rig.hands ? new THREE.Vector3(...rig.hands[i]!.dir) : s.tip.clone().sub(s.hand).normalize()));
    this.#bindPalm = sides.map((s, i) => {
      if (rig.hands) return new THREE.Vector3(...rig.hands[i]!.palm);
      // Procedural bodies stand in an A-pose with the palms facing the thighs: the medial
      // direction, square to the hand.
      const d = this.#bindHandDir[i]!;
      const n = new THREE.Vector3(s.medial, 0, 0);
      return n.addScaledVector(d, -n.dot(d)).normalize();
    });
    this.#palmAt = sides.map((s, i) => {
      const f = rig.hands?.[i];
      if (!f) return new THREE.Vector3(0.42 * this.#handLen[i]!, 0.012, 0);
      const c = new THREE.Vector3(...f.centre).sub(s.hand);
      return new THREE.Vector3(c.dot(this.#bindHandDir[i]!), c.dot(this.#bindPalm[i]!), c.dot(_a.set(...f.thumb)));
    });
    const k = rig.dims.height / 1.8;
    this.#toKnuckles = sides.map((_, i) => rig.hands?.[i]?.toKnuckles ?? 0.033 * k);
    this.#palmHalf = sides.map((_, i) => rig.hands?.[i]?.halfThickness ?? 0.0125 * k);
  }

  /**
   * Where the middle of a palm goes to close a hand on a grip: `g` runs up the grip and `f`
   * leaves its front face, `side` points from the grip to the hand. Writes the hand's long
   * axis to `dir` and the palm's place to `out`. The knuckles lie along the grip just clear
   * of its front face, so the closing fingers wrap it, and the palm lies on its side.
   */
  #onGrip(s: 0 | 1, at: THREE.Vector3, g: THREE.Vector3, f: THREE.Vector3, side: THREE.Vector3, grip: { front: number; half: number }, out: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 {
    // The fingers leave the knuckle line square to it; the hand's long axis is turned from
    // that by the slant of the knuckles.
    dir.copy(f).multiplyScalar(Math.cos(KNUCKLE_SLANT)).addScaledVector(g, Math.sin(KNUCKLE_SLANT));
    const half = this.#palmHalf[s]!;
    return out.copy(at).addScaledVector(side, grip.half + half).addScaledVector(f, grip.front + 0.6 * half).addScaledVector(dir, -this.#toKnuckles[s]!);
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
    // --- 3. where the hands go ------------------------------------------------------------------
    // Right hand: closed on the grip from its right side, palm facing left.
    const grip = h.grip ?? PLAIN_GRIP;
    const sa = Math.sin(grip.angle), ca = Math.cos(grip.angle);
    _g.copy(_wu).multiplyScalar(ca).addScaledVector(_wf, sa);
    _gf.copy(_wf).multiplyScalar(ca).addScaledVector(_wu, -sa);
    this.#onGrip(1, _origin, _g, _gf, _wr, grip, _d, _hand);
    _palm.copy(_wr).negate();

    // Left hand: at the weapon's support point (a wrapped hand goes to the grip instead).
    const sp = h.support ?? FOREND;
    _dL.copy(_origin).addScaledVector(_wr, sp[0]).addScaledVector(_wu, sp[1]).addScaledVector(_wf, -sp[2]);
    const pole = _poleL;
    _c.copy(_wr).negate();
    if (h.supportGrip === 'under') {
      // Cupping the handguard from below: palm up and toward the gun, fingers forward and over.
      _palmL.copy(_wu).multiplyScalar(0.8).addScaledVector(_wr, 0.6).normalize();
      _handL.copy(_wf).multiplyScalar(0.85).addScaledVector(_wr, 0.45).addScaledVector(_wu, 0.25);
      _handL.addScaledVector(_palmL, -_handL.dot(_palmL)).normalize();
      _dL.addScaledVector(_palmL, -0.008);
      pole.copy(polar(_u, _r, _f, -0.9, -0.35, 0));
    } else if (h.supportGrip === 'vertical') {
      // A vertical foregrip held like a pistol grip from the left.
      this.#onGrip(0, _dL, _wu, _wf, _c, FOREGRIP, _dL, _handL);
      _palmL.copy(_wr);
      pole.copy(polar(_u, _r, _f, -0.85, -0.45, 0));
    } else {
      // Wrapped over the right hand's fingers from the left: the same grip, one finger's
      // thickness larger all round, with the hand turned in and a little lower.
      const over = 1.2 * this.#palmHalf[1]!;
      _wrap.front = grip.front + over;
      _wrap.half = grip.half + over;
      _dL.copy(_origin).addScaledVector(_g, -0.012);
      this.#onGrip(0, _dL, _g, _gf, _c, _wrap, _dL, _handL);
      _handL.applyAxisAngle(_wr, -0.2).applyAxisAngle(_wu, -0.3).normalize();
      _palmL.copy(_wr).addScaledVector(_handL, -_wr.dot(_handL)).normalize();
      pole.copy(polar(_u, _r, _f, -0.85, -0.5, 0));
    }
    if (rifle) {
      // A support point beyond a short arm's reach: a foregrip is one place, so the weapon
      // comes back into the shoulder a little first; then the hand slides back along the weapon.
      const reach = (this.#upperLen[0]! + this.#foreLen[0]!) * 0.985;
      const atL = this.#palmAt[0]!;
      _t.crossVectors(_palmL, _handL);
      _b.copy(_dL).addScaledVector(_handL, -atL.x).addScaledVector(_palmL, -atL.y).addScaledVector(_t, -atL.z).sub(_shoulder[0]!);
      let back = backToReach(_b, _wf, reach);
      if (back > 0 && h.supportGrip === 'vertical') {
        const pull = Math.min(back, 0.03);
        _origin.addScaledVector(_wf, -pull);
        _d.addScaledVector(_wf, -pull);
        _dL.addScaledVector(_wf, -pull);
        back -= pull;
      }
      if (back > 0) _dL.addScaledVector(_wf, -back);
    }

    // Weapon frame: x = right, y = up, z = back.
    _c.copy(_wf).negate();
    _m.makeBasis(_wr, _wu, _c);
    _q.setFromRotationMatrix(_m);
    this.weapon.compose(_origin, _q, _a.set(1, 1, 1));

    // --- 4. arms and hands -------------------------------------------------------------------
    this.#arm(pose, 1, _d, _hand, _palm, rifle ? polar(_u, _r, _f, -0.6, 0.72, -0.25) : polar(_u, _r, _f, -0.85, 0.5, 0), w);
    this.#arm(pose, 0, _dL, _handL, _palmL, pole, w);

    // Hands closed on the weapon.
    pose.curl[1] += (CURL_GRIP - pose.curl[1]) * w;
    pose.curl[0] += (CURL_SUPPORT[h.supportGrip] - pose.curl[0]) * w;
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

    // The wrist joint from the middle of the palm, in the turned hand's own axes (the thumb
    // side follows from the other two by handedness).
    const at = this.#palmAt[s]!;
    if (s === 1) _t.crossVectors(dir, normal);
    else _t.crossVectors(normal, dir);
    _wrist.copy(palmAt).addScaledVector(dir, -at.x).addScaledVector(normal, -at.y).addScaledVector(_t, -at.z);
    const S = _shoulder[s]!;
    this.miss[s] = solveTwoBone(S, _wrist, this.#upperLen[s]!, this.#foreLen[s]!, pole, _elbow, _reach);
    this.palms[s]!.copy(_reach).addScaledVector(dir, at.x).addScaledVector(normal, at.y).addScaledVector(_t, at.z);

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
    // Fists.
    pose.curl[0] += (1 - pose.curl[0]) * w;
    pose.curl[1] += (1 - pose.curl[1]) * w;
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
const _t = new THREE.Vector3(), _g = new THREE.Vector3(), _gf = new THREE.Vector3();
const _dL = new THREE.Vector3(), _handL = new THREE.Vector3(), _palmL = new THREE.Vector3(), _poleL = new THREE.Vector3();
const _wrap = { front: 0, half: 0 };

/**
 * How far a point must move against `along` (a unit vector) to come within `reach` of the
 * origin; 0 when it already is, and the closest approach when it never does.
 */
function backToReach(p: THREE.Vector3, along: THREE.Vector3, reach: number): number {
  const c = p.lengthSq() - reach * reach;
  if (c <= 0) return 0;
  const b = p.dot(along);
  if (b <= 0) return 0;
  const disc = b * b - c;
  return disc <= 0 ? b : b - Math.sqrt(disc);
}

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
