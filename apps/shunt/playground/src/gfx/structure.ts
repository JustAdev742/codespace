// Draws what holds a car together from the members that the physics reports. Two uses: suspension arms and springs that are always there to be seen
// through the wheel arches, and a view through the skin in which every member of the frame has the colour of its load.
import * as THREE from 'three';
import type { Member, Vehicle } from 'shunt-physics';

const calm = new THREE.Color(0x5f8fc0), busy = new THREE.Color(0xfbb315), over = new THREE.Color(0xff3a14), gone = new THREE.Color(0x3a3d42);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3(), mid = new THREE.Vector3(), size = new THREE.Vector3(), up = new THREE.Vector3(), right = new THREE.Vector3(), c = new THREE.Color();

/** A bar from one end to the other; its height stands as upright as it can. */
function bar(mesh: THREE.InstancedMesh, i: number, k: Member, w: number, h: number): void {
  a.set(k.from.x, k.from.y, k.from.z); b.set(k.to.x, k.to.y, k.to.z); mid.addVectors(a, b).multiplyScalar(0.5); b.sub(a); const l = Math.max(1e-3, b.length()); b.divideScalar(l);
  up.set(0, 1, 0); if (Math.abs(b.y) > 0.95) up.set(1, 0, 0); right.crossVectors(b, up).normalize(); up.crossVectors(right, b);
  m4.makeBasis(b, up, right); q.setFromRotationMatrix(m4); mesh.setMatrixAt(i, m4.compose(mid, q, size.set(l, h, w)));
}

export class SuspensionView {
  private arms: THREE.InstancedMesh; private coils: THREE.InstancedMesh; private members: Member[] = [];
  constructor(root: THREE.Object3D, private vehicle: Vehicle) {
    const n = Math.max(1, vehicle.members(this.members).filter(k => k.kind !== 'frame').length), rod = new THREE.CylinderGeometry(0.5, 0.5, 1, 10).rotateZ(Math.PI / 2);
    this.arms = new THREE.InstancedMesh(rod, new THREE.MeshStandardMaterial({ color: 0x3b3e43, roughness: 0.5, metalness: 0.6 }), n); this.coils = new THREE.InstancedMesh(rod, new THREE.MeshStandardMaterial({ color: 0xb4481c, roughness: 0.45, metalness: 0.3 }), n);
    for (const m of [this.arms, this.coils]) { m.castShadow = true; m.frustumCulled = false; root.add(m); }
  }
  update(): void {
    this.vehicle.members(this.members); let i = 0, j = 0;
    for (const k of this.members) { if (k.broken || k.kind === 'frame') continue; if (k.kind === 'spring') bar(this.coils, j++, k, 0.07, 0.07); else { const w = Math.min(0.05, Math.max(0.018, k.width || 0.026)); bar(this.arms, i++, k, w, w); } }
    this.arms.count = i; this.coils.count = j; this.arms.instanceMatrix.needsUpdate = this.coils.instanceMatrix.needsUpdate = true;
  }
  remove(): void { for (const m of [this.arms, this.coils]) { m.removeFromParent(); m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); } }
}

export class StressOverlay {
  readonly mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.92, depthTest: false, toneMapped: false }), 1500); private members: Member[] = []; private held = new Float32Array(1500); private of: Vehicle | null = null;
  constructor() { this.mesh.visible = false; this.mesh.renderOrder = 20; this.mesh.frustumCulled = false; this.mesh.setColorAt(0, calm); }
  /** `root` carries the car's pose. Peaks are held for a moment, or a crash would be over before it can be seen. */
  update(v: Vehicle, root: THREE.Object3D, dt: number): void {
    if (!this.mesh.visible) return; if (this.of !== v) { this.held.fill(0); this.of = v; } if (this.mesh.parent !== root) root.add(this.mesh); v.members(this.members); const n = Math.min(1500, this.members.length), fade = Math.exp(-3 * dt);
    for (let i = 0; i < n; ++i) {
      const k = this.members[i], l = (this.held[i] = Math.max(Math.min(1, k.load), this.held[i] * fade)); bar(this.mesh, i, k, Math.max(0.02, Math.min(0.09, k.width)), Math.max(0.02, Math.min(0.09, k.height)));
      this.mesh.setColorAt(i, k.broken ? gone : l < 0.5 ? c.lerpColors(calm, busy, l * 2) : c.lerpColors(busy, over, l * 2 - 1));
    }
    this.mesh.count = n; this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true;
  }
}
