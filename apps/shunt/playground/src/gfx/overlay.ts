// Force arrows at every contact patch: up is load, along the ground is grip. The ring
// is the grip the tire could reach at this load, so you can see how much is left.
import * as THREE from 'three';
import type { SurfaceName, Vehicle } from 'shunt-physics';

const SCALE = 1 / 5200;         // metres of arrow per newton
export class ForceOverlay {
  readonly group = new THREE.Group(); private lines: THREE.Mesh; private pos = new Float32Array(18 * 60 * 9); private col = new Float32Array(18 * 60 * 9); private n = 0;
  constructor() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3)); this.lines = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95, side: THREE.DoubleSide, fog: false })); this.lines.frustumCulled = false; this.lines.renderOrder = 20; this.group.add(this.lines); this.group.visible = false; }
  private tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, k: readonly number[]): void { if (this.n + 9 > this.pos.length) return; for (const p of [a, b, c]) { p.toArray(this.pos, this.n); this.col.set(k, this.n); this.n += 3; } }
  private arrow(o: THREE.Vector3, d: THREE.Vector3, eye: THREE.Vector3, w: number, k: readonly number[]): void {
    const l = d.length(); if (l < 0.03) return; const u = d.clone().divideScalar(l), s = new THREE.Vector3().crossVectors(u, eye.clone().sub(o)).normalize(), head = Math.min(l * 0.45, w * 5), e = o.clone().addScaledVector(u, l - head), t = o.clone().addScaledVector(u, l), p = (q: THREE.Vector3, f: number) => q.clone().addScaledVector(s, f * w); this.tri(p(o, -1), p(o, 1), p(e, 1), k); this.tri(p(o, -1), p(e, 1), p(e, -1), k); this.tri(p(e, -2.6), p(e, 2.6), t, k);
  }
  /** grip: what a tire holds on a surface, compared with dry asphalt. */
  update(v: Vehicle, eye: THREE.Vector3, grip: (surface: SurfaceName) => number): void {
    if (!this.group.visible) return; this.n = 0; const Q = v.rotation as THREE.Quaternion;
    v.wheels.forEach((w, i) => { if (!w.onGround) return; const N = new THREE.Vector3(w.normal.x, w.normal.y, w.normal.z), P = new THREE.Vector3(w.contact.x, w.contact.y, w.contact.z).addScaledVector(N, 0.02), axle = new THREE.Vector3(0, 0, -1).applyQuaternion(Q); if (i < 2 && v.info.steerLock) axle.applyAxisAngle(new THREE.Vector3(0, 1, 0).applyQuaternion(Q), v.steer * v.info.steerLock); axle.addScaledVector(N, -axle.dot(N)).normalize(); const fwd = new THREE.Vector3().crossVectors(axle, N).normalize(); if (fwd.dot(new THREE.Vector3(1, 0, 0).applyQuaternion(Q)) < 0) fwd.negate();
      const f = fwd.clone().multiplyScalar(w.forceLong).addScaledVector(axle, w.forceLat), most = 1.05 * grip(w.surface), mu = f.length() / Math.max(w.load, 200), use = Math.min(1, mu / most), k = use < 0.6 ? [0.95, 0.94, 0.9] : use < 0.92 ? [0.98, 0.70, 0.08] : [1, 0.30, 0.14];
      this.arrow(P, N.clone().multiplyScalar(w.load * SCALE), eye, 0.014, [0.35, 0.66, 0.95]); this.arrow(P, f.multiplyScalar(SCALE), eye, 0.022, k);
      const r = w.load * most * SCALE, seg = 28; for (let j = 0; j < seg; ++j) { const a = (2 * Math.PI * j) / seg, b = (2 * Math.PI * (j + 1)) / seg, pt = (t: number, q: number) => P.clone().addScaledVector(fwd, Math.cos(t) * q).addScaledVector(axle, Math.sin(t) * q); this.tri(pt(a, r), pt(b, r), pt(b, r + 0.014), [0.75, 0.75, 0.72]); this.tri(pt(a, r), pt(b, r + 0.014), pt(a, r + 0.014), [0.75, 0.75, 0.72]); } });
    const g = this.lines.geometry; g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true; g.setDrawRange(0, this.n / 3);
  }
}
