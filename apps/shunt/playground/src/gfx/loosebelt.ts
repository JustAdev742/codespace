import * as THREE from 'three';

const STEP = 1 / 240, ROUNDS = 12;
/** Height of the ground below a point. */
export type GroundAt = (x: number, y: number, z: number) => number;

/**
 * A track that has come off. The engine lets go of it when it no longer runs round its wheels; what happens to it then is only for
 * the eye: a chain of shoes, open at one link, that falls, folds up on the ground and stays there.
 */
export class LooseBelt {
  readonly mesh: THREE.InstancedMesh; private p: Float64Array; private q: Float64Array; private side = new THREE.Vector3(); private floor: Float32Array; private time = 0; private spare = 0; private readonly n: number; private readonly link: number; private readonly half: number; private readonly lift: number;
  /** from: the belt as it was last drawn, part of the vehicle; velocity: of the vehicle [m/s]. Add `mesh` to where the vehicle is. */
  constructor(from: THREE.InstancedMesh, velocity: THREE.Vector3, ground: GroundAt) {
    const n = this.n = from.count, root = from.parent!.matrix, m = new THREE.Matrix4(), v = new THREE.Vector3(); this.mesh = new THREE.InstancedMesh(from.geometry, from.material, n); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
    this.p = new Float64Array(3 * n); this.q = new Float64Array(3 * n); this.floor = new Float32Array(n); from.geometry.computeBoundingBox(); const b = from.geometry.boundingBox!; this.half = -b.min.y; this.lift = Math.max(b.max.y + b.min.y, 0); from.parent!.updateMatrix();
    // It opens at the shoe highest up at the back, where a thrown track usually runs off its sprocket.
    let open = 0, best = -Infinity; for (let i = 0; i < n; ++i) { from.getMatrixAt(i, m); v.setFromMatrixPosition(m); if (v.y - 0.3 * v.x > best) { best = v.y - 0.3 * v.x; open = i; } }
    for (let k = 0; k < n; ++k) {
      from.getMatrixAt((open + k) % n, m); v.setFromMatrixPosition(m).applyMatrix4(root); v.toArray(this.p, 3 * k); this.floor[k] = ground(v.x, v.y + 1, v.z) + this.half;
      for (let a = 0; a < 3; ++a) this.q[3 * k + a] = this.p[3 * k + a] - velocity.getComponent(a) * STEP * 0.8;
    }
    let sum = 0; for (let k = 1; k < n; ++k) sum += Math.hypot(this.p[3 * k] - this.p[3 * k - 3], this.p[3 * k + 1] - this.p[3 * k - 2], this.p[3 * k + 2] - this.p[3 * k - 1]); this.link = sum / (n - 1);
    from.getMatrixAt(0, m); this.side.setFromMatrixColumn(m.premultiply(root), 2).normalize(); this.pose();
  }
  /** Returns false once it lies still. */
  update(dt: number, ground: GroundAt): boolean {
    if (this.time > 5) return false; this.spare = Math.min(this.spare + dt, 0.05); if (this.spare < STEP) return true;
    const { p, q, n, floor, link } = this; for (let k = 0; k < n; ++k) floor[k] = ground(p[3 * k], p[3 * k + 1] + 0.3, p[3 * k + 2]) + this.half;
    for (; this.spare >= STEP; this.spare -= STEP) {
      this.time += STEP;
      for (let k = 0; k < n; ++k) {
        const o = 3 * k, down = p[o + 1] <= floor[k] + 0.004, keep = down ? 0.94 : 0.9995;                       // steel shoes slide on the ground, but not far
        for (let a = 0; a < 3; ++a) { const now = p[o + a], v = (now - q[o + a]) * keep; q[o + a] = now; p[o + a] = now + v - (a === 1 ? 9.81 * STEP * STEP : 0); }
      }
      for (let r = 0; r < ROUNDS; ++r) {
        for (let k = 1; k < n; ++k) { const o = 3 * k, x = p[o] - p[o - 3], y = p[o + 1] - p[o - 2], z = p[o + 2] - p[o - 1], l = Math.hypot(x, y, z) || 1e-6, c = 0.5 * (l - link) / l; p[o] -= x * c; p[o + 1] -= y * c; p[o + 2] -= z * c; p[o - 3] += x * c; p[o - 2] += y * c; p[o - 1] += z * c; }
        for (let k = 0; k < n; ++k) if (p[3 * k + 1] < floor[k]) p[3 * k + 1] = floor[k];
      }
    }
    this.pose(); return true;
  }
  private pose(): void {
    const { p, n } = this, m = new THREE.Matrix4(), x = new THREE.Vector3(), z = new THREE.Vector3(), y = new THREE.Vector3();
    for (let k = 0; k < n; ++k) {
      const a = 3 * Math.max(k - 1, 0), b = 3 * Math.min(k + 1, n - 1); x.set(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]).normalize(); y.crossVectors(this.side, x).normalize(); z.crossVectors(x, y);
      m.makeBasis(x, y, z).setPosition(p[3 * k], p[3 * k + 1] + this.lift * Math.max(-y.y, 0), p[3 * k + 2]); this.mesh.setMatrixAt(k, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  remove(): void { this.mesh.removeFromParent(); this.mesh.dispose(); }
}
