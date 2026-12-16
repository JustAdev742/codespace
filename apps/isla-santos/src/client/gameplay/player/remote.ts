/**
 * Other players: avatars created by the online client through RemoteAvatarFactory.
 *
 * The client may call apply() at the network rate (20–30 Hz) or every frame with interpolated
 * snapshots; either works. Between updates the avatar extrapolates along the last velocity
 * (at most a quarter second) and blends corrections in over ~100 ms, so the body never pops.
 * The animator turns velocity and heading into steps, exactly as for the local player.
 */
import * as THREE from 'three';
import type { Context } from '../../core/context';
import { AudioToken, WorldQueryToken, type AudioApi, type CharacterAppearance, type PlayerSnapshot, type RemoteAvatar, type RemoteAvatarFactory, type WorldQueryApi } from '../../core/contracts';
import { Phase, type System } from '../../core/engine';
import { interactionGroups, Layer, PhysicsToken, type PhysicsWorld } from '../../physics/physics';
import { CameraToken, SceneToken } from '../../render/renderer';
import { assetForAppearance } from '../character/catalog';
import type { CharacterLibrary } from '../character/library';
import { CharacterAvatar } from './avatar';

const GROUND_FILTER = interactionGroups(Layer.Npc, Layer.Static | Layer.Terrain | Layer.Vehicle);
const TAU = Math.PI * 2;
const wrap = (a: number) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};

/** A name drawn into a canvas sprite that keeps its size on screen. */
function nameSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = '600 30px Inter, system-ui, sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 28;
  c.width = w;
  c.height = 46;
  g.font = font;
  g.fillStyle = 'rgba(12,14,18,0.55)';
  g.beginPath();
  g.roundRect(0, 0, w, 46, 12);
  g.fill();
  g.fillStyle = '#f4f1ea';
  g.textBaseline = 'middle';
  g.fillText(text, 14, 24);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthWrite: false, sizeAttenuation: false, transparent: true });
  const s = new THREE.Sprite(mat);
  // Height ~2.6 % of the viewport.
  s.scale.set((0.026 * w) / 46, 0.026, 1);
  s.renderOrder = 10;
  return s;
}

class Remote implements RemoteAvatar {
  readonly avatar: CharacterAvatar;
  readonly #target = new THREE.Vector3();
  readonly #pos = new THREE.Vector3();
  readonly #vel = new THREE.Vector3();
  #heading = 0;
  #targetHeading = 0;
  #since = 0;
  #has = false;
  #mode: PlayerSnapshot['mode'] = 'onfoot';
  #crouch = 0;
  #crouched = false;
  #label: THREE.Sprite | null = null;
  #name = '';

  constructor(
    readonly id: string,
    readonly system: RemoteAvatarSystem,
    appearance: CharacterAppearance,
  ) {
    this.avatar = new CharacterAvatar(system.library, assetForAppearance(appearance).id, {
      ground: (x, z, yHint) => system.groundAt(x, z, yHint),
      onFootstep: (e) => system.audio?.play(e.kind === 'land' ? 'land' : 'footstep', { position: e.position, surface: system.world?.surfaceType?.(e.position.x, e.position.z) ?? 'concrete', intensity: e.intensity * 0.8 }),
    });
    this.avatar.setVisible(false);
    system.scene.add(this.avatar.root);
  }

  apply(s: PlayerSnapshot): void {
    this.#target.set(s.position.x, s.position.y, s.position.z);
    this.#vel.set(s.velocity.x, s.velocity.y, s.velocity.z);
    this.#targetHeading = s.heading;
    this.#mode = s.mode;
    this.#crouched = s.crouched;
    this.#since = 0;
    if (!this.#has) {
      this.#has = true;
      this.#pos.copy(this.#target);
      this.#heading = s.heading;
      this.avatar.reset(this.#pos, this.#heading);
    }
    // In a vehicle the vehicle system draws the driver; dead players lie still (ragdoll later).
    this.avatar.setVisible(s.mode !== 'vehicle');
  }

  setDisplayName(name: string): void {
    if (name === this.#name) return;
    this.#name = name;
    if (this.#label) {
      this.#label.removeFromParent();
      this.#label.material.map?.dispose();
      this.#label.material.dispose();
    }
    this.#label = name ? nameSprite(name) : null;
    if (this.#label) this.avatar.root.add(this.#label);
  }

  update(dt: number, camera: THREE.Camera): void {
    if (!this.#has) return;
    this.#since += dt;
    // Extrapolate the last report a little, then ease the drawn position toward it.
    const ahead = Math.min(this.#since, 0.25);
    const tx = this.#target.x + this.#vel.x * ahead, tz = this.#target.z + this.#vel.z * ahead;
    const ty = this.#target.y + (this.#mode === 'onfoot' ? 0 : this.#vel.y * ahead);
    const k = 1 - Math.exp(-dt / 0.1);
    const far = (this.#pos.x - tx) ** 2 + (this.#pos.z - tz) ** 2 > 25;
    if (far) {
      this.#pos.set(tx, ty, tz);
      this.avatar.reset(this.#pos, this.#targetHeading);
    } else this.#pos.set(this.#pos.x + (tx - this.#pos.x) * k, this.#pos.y + (ty - this.#pos.y) * k, this.#pos.z + (tz - this.#pos.z) * k);
    this.#heading = wrap(this.#heading + wrap(this.#targetHeading - this.#heading) * (1 - Math.exp(-dt / 0.08)));
    this.#crouch += ((this.#crouched ? 1 : 0) - this.#crouch) * (1 - Math.exp(-10 * dt));
    const grounded = this.#mode === 'onfoot';
    this.avatar.update(dt, {
      position: this.#pos,
      heading: this.#heading,
      velocity: this.#vel,
      grounded,
      swimming: this.#mode === 'swimming',
      crouch: this.#crouch,
      lookYaw: 0,
      lookPitch: 0,
    });
    if (this.#label) {
      this.#label.position.set(this.#pos.x, this.avatar.rootY(this.#pos.y) + this.avatar.height + 0.32, this.#pos.z);
      // Labels fade out with distance.
      const d = camera.position.distanceTo(this.#label.position);
      this.#label.material.opacity = THREE.MathUtils.clamp((80 - d) / 30, 0, 1);
      this.#label.visible = this.#label.material.opacity > 0.01;
    }
  }

  dispose(): void {
    this.system.remove(this);
    this.setDisplayName('');
    this.avatar.dispose();
  }
}

export class RemoteAvatarSystem implements System, RemoteAvatarFactory {
  readonly name = 'remote-avatars';
  readonly phase = Phase.Animation;
  scene!: THREE.Scene;
  world: WorldQueryApi | null = null;
  audio: AudioApi | null = null;
  #physics!: PhysicsWorld;
  #camera!: THREE.Camera;
  readonly #all = new Set<Remote>();

  constructor(readonly library: CharacterLibrary) {}

  init(ctx: Context): void {
    this.scene = ctx.get(SceneToken);
    this.#physics = ctx.get(PhysicsToken);
    this.#camera = ctx.get(CameraToken);
    this.world = ctx.tryGet(WorldQueryToken) ?? null;
    this.audio = ctx.tryGet(AudioToken) ?? null;
  }

  create(id: string, appearance: CharacterAppearance): RemoteAvatar {
    const r = new Remote(id, this, appearance);
    this.#all.add(r);
    return r;
  }

  remove(r: Remote): void {
    this.#all.delete(r);
  }

  get count(): number {
    return this.#all.size;
  }

  groundAt(x: number, z: number, yHint: number): number | null {
    const hit = this.#physics.raycast({ x, y: yHint + 0.6, z }, { x: 0, y: -1, z: 0 }, 3, GROUND_FILTER);
    return hit ? hit.point.y : null;
  }

  lateUpdate(dt: number): void {
    for (const r of this.#all) r.update(dt, this.#camera);
  }

  dispose(): void {
    for (const r of [...this.#all]) r.dispose();
  }
}
