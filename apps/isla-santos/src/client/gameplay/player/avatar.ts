/**
 * A visible, animated character: a Meshy model from the CharacterLibrary driven by the
 * procedural Animator. Used for the local player, remote players and (later) NPCs. The
 * model streams in asynchronously; until it arrives the avatar simply has no body.
 */
import * as THREE from 'three';
import type { Vec3Like } from '../../core/contracts';
import { Animator, type FootstepEvent, type LocomotionInput } from '../character/animator';
import type { CharacterLibrary } from '../character/library';
import type { SkeletalCharacter } from '../character/skeletal';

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
}

export interface AvatarOptions {
  /** Walkable height under a point (feet placement on kerbs, stairs and slopes). */
  ground?: LocomotionInput['ground'];
  /** Footsteps and landings, with the surface under the foot. */
  onFootstep?: (e: FootstepEvent) => void;
  castShadow?: boolean;
}

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();

export class CharacterAvatar {
  /** Add this to the scene; the model is parented under it when it loads. */
  readonly root = new THREE.Group();
  model: SkeletalCharacter | null = null;
  anim: Animator | null = null;
  #disposed = false;
  #visible = true;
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
    });
    model.applyPose(pose);
    model.root.position.set(m.position.x, anim.rootY, m.position.z);
    model.root.rotation.y = -m.heading;
  }

  dispose(): void {
    this.#disposed = true;
    this.root.removeFromParent();
    this.model?.dispose();
    this.model = null;
    this.anim = null;
  }
}

