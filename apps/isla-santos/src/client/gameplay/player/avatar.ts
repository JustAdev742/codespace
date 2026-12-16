/**
 * A visible, animated character: a Meshy model from the CharacterLibrary driven by the
 * procedural Animator. Used for the local player, remote players and (later) NPCs. The
 * model streams in asynchronously; until it arrives the avatar simply has no body.
 */
import * as THREE from 'three';
import type { Vec3Like } from '../../core/contracts';
import { Animator, type FootstepEvent, type LocomotionInput } from '../character/animator';
import type { DownInput } from '../character/down';
import type { HoldInput } from '../character/hold';
import type { CharacterLibrary } from '../character/library';
import type { SkeletalCharacter } from '../character/skeletal';
import { CharacterHitbox, type BodyHit } from '../combat/hitboxes';
import type { WeaponModels } from '../combat/weaponModels';

export interface AvatarMotion {
  /** Feet position (bottom of the body). */
  position: Vec3Like;
  /** Facing: radians, 0 = north (−z), clockwise. */
  heading: number;
  velocity: Vec3Like;
  grounded: boolean;
  swimming: boolean;
  /** 0 standing .. 1 crouched. */
  crouch: number;
  /** Head look relative to the body (radians). */
  lookYaw: number;
  lookPitch: number;
  /** Upper-body weapon layer (null or absent: arms swing with the gait). */
  hold?: HoldInput | null;
  /** Weapon id whose model is shown in the right hand while `hold` is active. */
  weapon?: string | null;
  /** A punch in progress, 0..1 through it. */
  punch?: number | null;
  /** Falling or lying on the ground (character/down.ts). */
  down?: DownInput | null;
}

export interface AvatarOptions {
  /** Walkable height under a point (feet placement on kerbs, stairs and slopes). */
  ground?: LocomotionInput['ground'];
  /** Footsteps and landings, with the surface under the foot. */
  onFootstep?: (e: FootstepEvent) => void;
  castShadow?: boolean;
  /** Weapon models to show in the hands (none: weapons are invisible). */
  weapons?: WeaponModels;
}

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _tmp = new THREE.Vector3();

export class CharacterAvatar {
  /** Add this to the scene; the model is parented under it when it loads. */
  readonly root = new THREE.Group();
  model: SkeletalCharacter | null = null;
  anim: Animator | null = null;
  #disposed = false;
  #visible = true;
  #weaponId: string | null = null;
  #weaponObj: THREE.Object3D | null = null;
  /** Where the body was drawn last (feet, with the animator's smoothed height) and its facing. */
  readonly #at = new THREE.Vector3();
  #heading = 0;
  #hitbox: CharacterHitbox | null = null;
  #hitboxStale = true;
  readonly ready: Promise<void>;

  constructor(
    library: CharacterLibrary,
    readonly modelId: string,
    readonly opts: AvatarOptions = {},
  ) {
    this.root.name = `avatar:${modelId}`;
    this.ready = library.create(modelId).then((m) => {
      if (this.#disposed) {
        m.dispose();
        return;
      }
      this.model = m;
      this.anim = new Animator(m.rig);
      if (opts.onFootstep) this.anim.onFootstep = opts.onFootstep;
      if (opts.castShadow === false) for (const mesh of m.meshes) mesh.castShadow = false;
      m.root.visible = this.#visible;
      this.root.add(m.root);
    });
  }

  get loaded(): boolean {
    return this.model !== null;
  }

  /** Height of the loaded model (m), or a default before it loads. */
  get height(): number {
    return this.model?.rig.dims.height ?? 1.8;
  }

  /** Visual root height (the animator smooths steps); the feet position before the model loads. */
  rootY(fallback: number): number {
    return this.anim?.rootY ?? fallback;
  }

  setVisible(v: boolean): void {
    this.#visible = v;
    if (this.model) this.model.root.visible = v;
  }

  /** Snap the feet under the body (spawns, teleports). */
  reset(position: Vec3Like, heading: number): void {
    if (!this.anim) return;
    this.anim.reset(_pos.set(position.x, position.y, position.z), heading, this.opts.ground);
  }

  /** Animate one rendered frame. */
  update(dt: number, m: AvatarMotion): void {
    const anim = this.anim, model = this.model;
    if (!anim || !model) return;
    _pos.set(m.position.x, m.position.y, m.position.z);
    _vel.set(m.velocity.x, m.velocity.y, m.velocity.z);
    const pose = anim.update({
      dt,
      position: _pos,
      heading: m.heading,
      velocity: _vel,
      grounded: m.grounded,
      swimming: m.swimming,
      crouch: m.crouch,
      lookYaw: m.lookYaw,
      lookPitch: m.lookPitch,
      ground: this.opts.ground,
      hold: m.down ? null : (m.hold ?? null),
      punch: m.down ? null : (m.punch ?? null),
      down: m.down ?? null,
    });
    model.applyPose(pose);
    model.root.position.set(m.position.x, anim.rootY, m.position.z);
    model.root.rotation.y = -m.heading;
    this.#at.copy(model.root.position);
    this.#heading = m.heading;
    this.#hitboxStale = true;
    this.#updateWeapon(m.weapon ?? null);
  }

  /** A character-space point (x right, y up, facing −z) in the world, as drawn this frame. */
  toWorld(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const c = Math.cos(this.#heading), s = Math.sin(this.#heading);
    return out.set(this.#at.x + p.x * c - p.z * s, this.#at.y + p.y, this.#at.z + p.x * s + p.z * c);
  }

  /** A character-space direction in the world. */
  dirToWorld(d: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const c = Math.cos(this.#heading), s = Math.sin(this.#heading);
    return out.set(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
  }

  /**
   * A point of the held weapon (weapon frame: grip origin, barrel −z) in the world, or false
   * when no weapon is shown.
   */
  weaponPoint(x: number, y: number, z: number, out: THREE.Vector3): boolean {
    const obj = this.#weaponObj;
    if (!obj?.visible) return false;
    this.toWorld(_tmp.set(x, y, z).applyMatrix4(obj.matrix), out);
    return true;
  }

  /** The held weapon's barrel direction in the world, or false when no weapon is shown. */
  weaponForward(out: THREE.Vector3): boolean {
    const obj = this.#weaponObj;
    if (!obj?.visible) return false;
    this.dirToWorld(_tmp.set(0, 0, -1).transformDirection(obj.matrix), out);
    return true;
  }

  /** Hit volumes following the pose of the last update (built on first use). */
  get hitbox(): CharacterHitbox | null {
    const anim = this.anim;
    if (!anim) return null;
    this.#hitbox ??= new CharacterHitbox(anim.bind, anim.rig);
    if (this.#hitboxStale) {
      this.#hitbox.update(anim.pose);
      this.#hitboxStale = false;
    }
    return this.#hitbox;
  }

  /** Nearest hit of a world ray on the body as drawn this frame. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): BodyHit | null {
    return this.hitbox?.raycast(origin, dir, maxDist, this.#at.x, this.#at.y, this.#at.z, this.#heading) ?? null;
  }

  /** The weapon model in the right hand, placed by the hold layer (hidden when not held). */
  #updateWeapon(id: string | null): void {
    const anim = this.anim, model = this.model, lib = this.opts.weapons;
    if (!anim || !model || !lib) return;
    if (id !== this.#weaponId) {
      this.#weaponObj?.removeFromParent();
      this.#weaponObj = null;
      this.#weaponId = id;
    }
    if (id && !this.#weaponObj) {
      const obj = lib.instance(id);
      if (obj) {
        obj.matrixAutoUpdate = false;
        model.root.add(obj);
        this.#weaponObj = obj;
      }
    }
    const obj = this.#weaponObj;
    if (!obj) return;
    obj.visible = anim.weaponInHand(obj.matrix);
    if (obj.visible) obj.matrixWorldNeedsUpdate = true;
  }

  /** The held weapon model (character space under the model root), or null. */
  get weaponObject(): THREE.Object3D | null {
    return this.#weaponObj?.visible ? this.#weaponObj : null;
  }

  dispose(): void {
    this.#disposed = true;
    this.#weaponObj?.removeFromParent();
    this.#weaponObj = null;
    this.root.removeFromParent();
    this.model?.dispose();
    this.model = null;
    this.anim = null;
  }
}

