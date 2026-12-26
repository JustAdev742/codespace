// Her hands, as she sees them. Each is told where the middle of its palm is, which way it faces, and what it is
// wrapped round, and the fingers see to themselves.

import * as THREE from 'three';
import { FINGERS, JOINTS, jointOf } from '../sculpt/hands.ts';
import type { Made } from '../sculpt/jobs.ts';
import { geometryOf } from './freight.ts';
import { lerp } from '../sim/vec.ts';
import { Rig } from './rig.ts';

const V3 = THREE.Vector3;
const M4 = THREE.Matrix4;

export interface Grip {
  /** The middle of the palm, which way the fingers go from there, which way the palm looks, and where the elbow is. */
  at: THREE.Vector3;
  along: THREE.Vector3;
  palm: THREE.Vector3;
  elbow: THREE.Vector3;
  /** How tightly what it is holding is curved, the way the fingers go: one over how far it is to the middle of it. */
  curve: number;
  /** More bend than that asks for, in every finger or in one after another towards the little one. */
  bend: number;
  fan: number;
  /** The thumb: how far it is shut against the hand, how far it is bent over, and how far bent at the end. */
  thumb: readonly [number, number, number];
}
export const grip = (): Grip => ({ at: new V3(), along: new V3(0, 1, 0), palm: new V3(0, 0, 1), elbow: new V3(), curve: 5, bend: 0, fan: 0, thumb: [0, 0, 0] });
export function between(a: Grip, b: Grip, k: number, out: Grip): Grip {
  out.at.lerpVectors(a.at, b.at, k);
  out.along.lerpVectors(a.along, b.along, k).normalize();
  out.palm.lerpVectors(a.palm, b.palm, k).normalize();
  out.elbow.lerpVectors(a.elbow, b.elbow, k);
  for (const c of ['curve', 'bend', 'fan'] as const) out[c] = lerp(a[c], b[c], k);
  out.thumb = [lerp(a.thumb[0], b.thumb[0], k), lerp(a.thumb[1], b.thumb[1], k), lerp(a.thumb[2], b.thumb[2], k)];
  return out;
}

/** How far it is from the wrist to the middle of the palm, and how thick a hand is there. */
const PALM = { y: 0.054, z: 0.0165 };
/** The way each finger goes when it is flat, and what each of its joints turns about. */
const RIGHT = FINGERS.map((f, i) => {
  const way = new V3(...f.way).normalize();
  const to = i ? new V3(0, 0, 1) : new V3(-0.42, -0.12, 0.9);
  to.addScaledVector(way, -to.dot(way)).normalize();
  return { long: f.long, hinge: new V3().crossVectors(way, to).normalize(), side: to };
});

/** The same, in a looking glass. */
function mirrored(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of ['position', 'normal']) {
    const a = g.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (a) for (let i = 0; i < a.count; i++) a.setX(i, -a.getX(i));
  }
  const n = g.index as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i += 3) {
    const was = n.getX(i + 1);
    n.setX(i + 1, n.getX(i + 2));
    n.setX(i + 2, was);
  }
  return g;
}
const copied = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.clone();
const p2 = new V3();

export class Hands {
  readonly group = new THREE.Group();
  /** How big they are, next to how big they are going to be. */
  size = 1;
  private readonly rigs: Rig[] = [];

  constructor(made: Made, mat: THREE.Material, layer: number) {
    for (const left of [false, true]) {
      const rig = new Rig(left ? JOINTS.map(([x, y, z]) => [-x, y, z] as const) : JOINTS);
      const [skin, shade] = [made.skin, made.shade].map((b) => (left ? mirrored(copied(geometryOf(b))) : geometryOf(b))) as [THREE.BufferGeometry, THREE.BufferGeometry];
      const seen = new THREE.SkinnedMesh(skin, mat);
      const cast = new THREE.SkinnedMesh(shade, new THREE.MeshBasicMaterial());
      cast.layers.set(layer);
      cast.castShadow = true;
      seen.receiveShadow = true;
      for (const m of [seen, cast]) {
        m.frustumCulled = false;
        m.boundingSphere = new THREE.Sphere();
        m.bind(rig.skeleton, new M4());
        this.group.add(m);
      }
      this.rigs.push(rig);
    }
  }

  private readonly x = new V3();
  private readonly y = new V3();
  private readonly z = new V3();
  private readonly p = new V3();
  private readonly palm = new M4();
  private readonly m = new M4();
  private readonly n = new M4();

  /** 0 is the right one. Everything about the left one is said as if it were in a looking glass with its middle at x = 0. */
  pose(side: 0 | 1, g: Grip): void {
    const rig = this.rigs[side] as Rig;
    const { x, y, z, p, palm, m, n, size } = this;
    const by = (to: THREE.Matrix4, long: number): THREE.Matrix4 => (size === 1 ? to : to.scale(p2.set(size, long, size)));
    y.copy(g.along).normalize();
    z.copy(g.palm).addScaledVector(y, -g.palm.dot(y)).normalize();
    x.crossVectors(y, z);
    p.copy(g.at).addScaledVector(y, -PALM.y * size).addScaledVector(z, -PALM.z * size);
    by(palm.makeBasis(x, y, z).setPosition(p), size);
    this.put(rig, side, 1, palm);
    // The arm goes to the elbow, and is as nearly the same way up as the hand as an arm can be.
    y.copy(p).sub(g.elbow).normalize();
    x.addScaledVector(y, -x.dot(y)).normalize();
    z.crossVectors(x, y);
    // There is always more sleeve than there is of whoever is in it.
    by(m.makeBasis(x, y, z).setPosition(p), 0.35 + 0.65 * size);
    this.put(rig, side, 0, m);
    RIGHT.forEach((f, i) => {
      const [a, b, c] = f.long;
      const [swing, over, tip] = g.thumb;
      const k = g.curve / (1 + 0.011 * g.curve);
      const more = g.bend + g.fan * (i - 2);
      const turns = i ? [k * size * (0.042 + a / 2) + more, k * size * ((a + b) / 2) + more * 1.1, k * size * ((b + c) / 2) + more * 0.7] : [over, over * 0.6 + tip, tip];
      m.copy(palm);
      for (let j = 0; j < 3; j++) {
        const at = JOINTS[jointOf(i, j)] as readonly [number, number, number];
        const was = j ? (JOINTS[jointOf(i, j - 1)] as readonly [number, number, number]) : ([0, 0, 0] as const);
        m.multiply(n.makeTranslation(at[0] - was[0], at[1] - was[1], at[2] - was[2]));
        if (!i && !j) m.multiply(n.makeRotationAxis(f.side, swing));
        m.multiply(n.makeRotationAxis(f.hinge, turns[j] as number));
        this.put(rig, side, jointOf(i, j), m);
      }
    });
  }

  private put(rig: Rig, side: 0 | 1, bone: number, m: THREE.Matrix4): void {
    const to = rig.at(bone).copy(m);
    if (!side) return;
    // Turned over, and over again: what was a right hand in the glass is a left one here.
    const e = to.elements;
    for (const i of [1, 2, 4, 8, 12]) e[i] = -(e[i] as number);
  }
}
