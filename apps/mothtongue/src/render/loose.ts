// The end of the thread. When the last of them ran off with the story he had the other end of it, and now that it
// has caught up with her it is hanging down the back of her coat. Anybody would want to pull it.

import * as THREE from 'three';
import { BONE } from '../sculpt/rig.ts';
import type { P3 } from '../sculpt/shape.ts';
import type { Hero, World } from '../sim/types.ts';
import { loose } from '../sim/unravel.ts';
import { clamp, smooth } from '../sim/vec.ts';
import type { Body } from './body.ts';
import { GOLD_LAYER } from './set.ts';
import type { Yarns } from './yarn.ts';

const V = THREE.Vector3;

/** Down to the ground, and a yard behind her on it. */
const LONG = 1.62;
/** How far down it whatever is pinned to it is pinned. */
const PINNED = 0.2;
const HIGH = 0.29;

export class Loose {
  /** A scrap of cloth with what to press on it. */
  readonly tag = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.35 }));
  private readonly body: Body;
  private readonly yarns: Yarns;
  private readonly seam: readonly P3[];
  private pinned = false;
  private out = 0;
  private swing = 0;
  private spin = 0;
  private readonly was = new V();
  private readonly at = new V();
  private readonly spare = new V();
  private t = 0;
  /** Somebody has pointed it out, and she hasn't seen to it yet. */
  asking = false;
  /** A picture has been set up, and nobody wants a label in it. */
  staged = false;
  /** Whoever has hold of the end of it, if it isn't her. */
  given: Body | null = null;

  /** `layer`: whoever may read the label. */
  constructor(body: Body, yarns: Yarns, seam: readonly P3[], layer: number = GOLD_LAYER) {
    this.body = body;
    this.yarns = yarns;
    this.seam = seam;
    this.tag.layers.set(layer);
    this.tag.visible = false;
  }

  /** Pins a label on, or takes it off for good. */
  label(cloth: HTMLCanvasElement | null): void {
    this.pinned = cloth !== null;
    if (!cloth) return;
    const m = this.tag.material;
    m.map?.dispose();
    m.map = new THREE.CanvasTexture(cloth);
    m.map.colorSpace = THREE.SRGBColorSpace;
    m.map.anisotropy = 4;
    m.color.setScalar(0.92);
    m.needsUpdate = true;
    this.tag.userData.wide = cloth.width / cloth.height;
  }

  /** `real` is everybody's time: hers has all but stopped by the time there is anything to see. `done` once she has ever pulled one. */
  update(world: World, h: Hero, real: number, cam: THREE.PerspectiveCamera, done: boolean): void {
    this.t += real;
    const { tail } = this.yarns;
    const town = world.country?.town;
    const named = (h.said.length > 0 || h.shed !== null) && (world.phase === 'town' || world.phase === 'over') && (town?.becoming?.named ?? true);
    tail.long = named && this.body.mesh.visible ? LONG : 0;
    // Down the lacing, wherever the coat has got to.
    this.seam.forEach((p, i) => {
      const o = tail.coat[i];
      if (!o) return;
      if (i < 2) this.body.point(BONE.hips, p[0], p[1], p[2] - 0.012, o);
      else {
        this.body.point(BONE.coatBL, p[0], p[1], p[2] - 0.012, o);
        this.body.point(BONE.coatBR, p[0], p[1], p[2] - 0.012, this.spare);
        o.lerp(this.spare, 0.5);
      }
    });
    tail.out.set(-Math.sin(this.body.yaw), 0, -Math.cos(this.body.yaw));
    // Taut, off to the side of the picture, where the end of it is being wound on to something.
    const held = h.pull !== null || this.given !== null;
    const k = held ? 1 - Math.exp(-real * 7) : 0;
    tail.pull = held ? tail.pull + (1 - tail.pull) * k : 0;
    if (this.given) this.given.joint(BONE.handL, tail.to);
    if (h.pull) tail.to.set(-1.15, -0.28, -1.5).applyMatrix4(cam.matrixWorld);
    this.asking = named && !done && town?.becoming === null && (loose(world, h) || h.pull !== null);
    // A gleam runs down it now and then, until she has.
    const beat = this.t % 2.3;
    tail.gleam = this.asking && !h.pull && beat < 1.1 ? beat / 1.1 : -1;
    this.yarns.hang(real, world.ground);

    const on = this.asking && this.pinned && !h.pull && !this.staged;
    this.out = clamp(this.out + (on ? real / 0.35 : -real / 0.12), 0, 1);
    this.tag.visible = this.out > 0.02 && this.yarns.along(PINNED, this.at);
    if (!this.tag.visible) return;
    // Swings after the thread like anything else that is pinned to one.
    const right = this.spare.set(1, 0, 0).transformDirection(cam.matrixWorld);
    const side = this.was.sub(this.at).dot(right) / Math.max(real, 1e-3);
    this.was.copy(this.at);
    this.spin += (-this.swing * 60 - this.spin * 6 + clamp(side, -4, 4) * 9) * Math.min(real, 0.03);
    this.swing = clamp(this.swing + this.spin * Math.min(real, 0.03), -0.9, 0.9);
    const size = HIGH * smooth(this.out) * (1 + 0.12 * (1 - this.out));
    this.tag.quaternion.copy(cam.quaternion);
    this.tag.rotateZ(this.swing + 0.05 * Math.sin(this.t * 1.9) - 0.05);
    this.tag.scale.set(size * (this.tag.userData.wide as number), size, 1);
    // Hung by its top edge, a little nearer than the thread.
    this.tag.position.copy(this.at).addScaledVector(this.spare.set(0, 0, 1).transformDirection(cam.matrixWorld), 0.06).addScaledVector(this.spare.set(0, 1, 0).applyQuaternion(this.tag.quaternion), -size * 0.42);
  }
}
