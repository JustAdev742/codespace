// How much of a thing is worth drawing. Everything sculpted comes with plainer lists of triangles over the same points,
// and from far enough off nobody can tell which one it is they are looking at.

import * as THREE from 'three';
import type { Baked } from '../sculpt/jobs.ts';

/** From how far away each of the plainer ones will do. */
const FROM = [8, 20, 46] as const;
/** Not worth the bother for anything with fewer triangles than this. */
const FEW = 500;

/** Somewhere that something stands, and how big it is. */
export interface Spot {
  x: number;
  y: number;
  z: number;
  r: number;
}

/** The same points, joined up with fewer triangles. */
export function plainer(g: THREE.BufferGeometry, list: Uint32Array): THREE.BufferGeometry {
  const to = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) to.setAttribute(name, a);
  to.setIndex(new THREE.BufferAttribute((g.getAttribute('position') as THREE.BufferAttribute).count > 65535 ? list : Uint16Array.from(list), 1));
  if (!g.boundingSphere) g.computeBoundingSphere();
  to.boundingSphere = g.boundingSphere;
  return to;
}

const sizes = new WeakMap<Baked, number>();
/** How far the furthest bit of it is from its own middle. */
export function reachOf(b: Baked): number {
  let r = sizes.get(b);
  if (r === undefined) {
    r = 0;
    for (let i = 0; i < b.position.length; i += 3) r = Math.max(r, (b.position[i] as number) ** 2 + (b.position[i + 1] as number) ** 2 + (b.position[i + 2] as number) ** 2);
    r = Math.sqrt(r);
    sizes.set(b, r);
  }
  return r;
}

interface Thing {
  mesh: THREE.Mesh;
  /** All of it, and then less and less. */
  levels: readonly THREE.BufferGeometry[];
  /** Where the things are that it is made of, if it is made of several. */
  spots: readonly Spot[] | null;
  /** Which of them each pair of eyes had last. */
  now: [number, number];
  /** Whether it has been put anywhere yet, that it knows of. */
  placed?: boolean;
}

/** Everything that stands about anywhere. */
class Thinner {
  private readonly things: Thing[] = [];
  private readonly known = new WeakMap<THREE.BufferGeometry, readonly THREE.BufferGeometry[]>();
  private readonly eye = new THREE.Vector3();
  private readonly back = new THREE.Matrix4();

  /** Two things with the same shape can share the plainer ones as well. */
  private levels(g: THREE.BufferGeometry): readonly THREE.BufferGeometry[] {
    let l = this.known.get(g);
    if (!l) {
      const lists = (g.userData.less as Uint32Array[] | undefined) ?? [];
      const out = [g];
      lists.forEach((list, i) => out.push(i > 0 && list === lists[i - 1] ? (out.at(-1) as THREE.BufferGeometry) : plainer(g, list)));
      this.known.set(g, (l = out));
      for (const x of out) this.known.set(x, l);
    }
    return l;
  }

  add(mesh: THREE.Mesh, spots: readonly Spot[] | null = null): void {
    if (!mesh.geometry.userData.less || (mesh.geometry.index?.count ?? 0) / 3 < FEW) return;
    this.things.push({ mesh, levels: this.levels(mesh.geometry), spots, now: [0, 0] });
  }

  /** It has been taken away again. */
  drop(mesh: THREE.Mesh): void {
    const i = this.things.findIndex((t) => t.mesh === mesh);
    if (i >= 0) this.things.splice(i, 1);
  }

  private step(d: number, was: number): number {
    let n = 0;
    // Whatever has been plain for a while waits a little before it isn't.
    FROM.forEach((from, i) => {
      if (d > from - (was > i ? 0.7 : 0)) n = i + 1;
    });
    return n;
  }

  /** For a flock of the same thing, by whichever of them is the nearest. */
  flock(mesh: THREE.Mesh, d: number): void {
    const l = this.levels(mesh.geometry);
    mesh.geometry = l[Math.min(l.length - 1, this.step(d, 0))] as THREE.BufferGeometry;
  }

  /** `short` is how many times further off everything looks than it is, on a small picture. */
  look(eye: THREE.Vector3, short: number, who: 0 | 1): void {
    for (const t of this.things) {
      const { mesh, levels, spots } = t;
      if (!mesh.visible || !mesh.parent?.visible) continue;
      if (!t.placed) mesh.updateWorldMatrix(true, false);
      t.placed = true;
      let d = Infinity;
      if (spots) {
        // They are where they are in the place they belong to, which may have been put down anywhere.
        this.eye.copy(eye).applyMatrix4(this.back.copy(mesh.matrixWorld).invert());
        for (const s of spots) d = Math.min(d, Math.hypot(this.eye.x - s.x, this.eye.y - s.y, this.eye.z - s.z) - s.r);
      } else {
        // A house is a good deal taller than it is thick, and somebody can be under the eaves of a ball that is all the way round it and nowhere near the house.
        const g = levels[0] as THREE.BufferGeometry;
        if (!g.boundingBox) g.computeBoundingBox();
        this.eye.copy(eye).applyMatrix4(this.back.copy(mesh.matrixWorld).invert());
        d = (g.boundingBox as THREE.Box3).distanceToPoint(this.eye) * this.back.getMaxScaleOnAxis() ** -1;
      }
      t.now[who] = this.step(d * short, t.now[who]);
      mesh.geometry = levels[Math.min(levels.length - 1, t.now[who])] as THREE.BufferGeometry;
    }
  }
}

export const thinner = new Thinner();
