// Pieces that come off in a crash and stay on the ground: splinters of bumper covers, flakes of paint, bits of lens.
import * as THREE from 'three';

const PIECES = 320;
export class Debris {
  readonly mesh: THREE.InstancedMesh; private p = new Float32Array(PIECES * 3); private v = new Float32Array(PIECES * 3); private spin = new Float32Array(PIECES * 4); private size = new Float32Array(PIECES * 3); private floor = new Float32Array(PIECES); private q = Array.from({ length: PIECES }, () => new THREE.Quaternion());
  /** 0 none, 1 flying, 2 at rest. */ private state = new Uint8Array(PIECES); private next = 0; private moving = false; private readonly M = new THREE.Matrix4(); private readonly turn = new THREE.Quaternion(); private readonly a = new THREE.Vector3(); private readonly b = new THREE.Vector3();
  constructor() {
    // A thin splinter with five uneven corners.
    const c = [[-0.5, -0.18], [-0.12, -0.42], [0.5, -0.26], [0.34, 0.30], [-0.28, 0.44]], pos: number[] = []; const at = (i: number, up: number): void => { pos.push(c[i][0], up + 0.12 * c[i][0] * c[i][0], c[i][1]); };
    for (let i = 1; i < 4; ++i) { at(0, 0.5); at(i + 1, 0.5); at(i, 0.5); at(0, -0.5); at(i, -0.5); at(i + 1, -0.5); } for (let i = 0; i < 5; ++i) { const j = (i + 1) % 5; at(i, -0.5); at(i, 0.5); at(j, 0.5); at(i, -0.5); at(j, 0.5); at(j, -0.5); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.05, side: THREE.DoubleSide }), PIECES); this.mesh.setColorAt(0, new THREE.Color(0)); this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.count = 0;
  }
  /** One piece, `size` across [m]; `floor` is how high the ground is. */
  add(at: THREE.Vector3, v: THREE.Vector3, colour: THREE.Color, size: number, floor: number): void {
    const i = this.next, R = Math.random; this.next = (i + 1) % PIECES; at.toArray(this.p, 3 * i); v.toArray(this.v, 3 * i); this.a.set(R() - 0.5, R() - 0.5, R() - 0.5).normalize().toArray(this.spin, 4 * i); this.spin[4 * i + 3] = 8 + 26 * R(); this.size.set([size * (0.7 + 0.6 * R()), 0.003 + 0.03 * size, size * (0.4 + 0.6 * R())], 3 * i); this.floor[i] = floor + 0.004;
    this.q[i].setFromAxisAngle(this.a, R() * 6); this.state[i] = 1; this.moving = true; this.mesh.count = Math.max(this.mesh.count, i + 1); this.mesh.setColorAt(i, colour); this.mesh.instanceColor!.needsUpdate = true;
  }
  update(dt: number): void {
    if (!this.moving || dt <= 0) return; this.moving = false; const { p, v, spin } = this, drag = Math.exp(-0.5 * dt);
    for (let i = 0; i < this.mesh.count; ++i) {
      if (this.state[i] === 1) {
        const k = 3 * i; this.moving = true; v[k + 1] -= 9.81 * dt; for (let j = 0; j < 3; ++j) { v[k + j] *= drag; p[k + j] += v[k + j] * dt; } this.a.fromArray(spin, 4 * i); this.q[i].premultiply(this.turn.setFromAxisAngle(this.a, spin[4 * i + 3] * dt));
        if (p[k + 1] < this.floor[i]) {
          p[k + 1] = this.floor[i]; const hard = -v[k + 1]; v[k + 1] = hard * 0.28; const slide = Math.max(0, 1 - (0.6 * (1.28 * hard + 9.81 * dt)) / (Math.hypot(v[k], v[k + 2]) + 1e-3)); v[k] *= slide; v[k + 2] *= slide; spin[4 * i + 3] *= 0.6;
          // Too slow to bounce: it falls flat and slides to a stop.
          if (hard < 0.9) { this.b.set(0, 1, 0).applyQuaternion(this.q[i]); if (this.b.y < 0) this.b.negate(); this.q[i].premultiply(this.turn.setFromUnitVectors(this.b, this.a.set(0, 1, 0))); spin[4 * i + 3] = 0; v[k + 1] = 0; if (Math.hypot(v[k], v[k + 2]) < 0.12) this.state[i] = 2; }
        }
      }
      if (this.state[i]) this.mesh.setMatrixAt(i, this.M.compose(this.a.fromArray(p, 3 * i), this.q[i], this.b.fromArray(this.size, 3 * i)));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear(): void { this.state.fill(0); this.mesh.count = 0; this.next = 0; this.moving = false; }
}
