// Draws one vehicle: the generated body merged into one draw call per material, wheels, lights.
import * as THREE from 'three';
import type { MeshData, Vehicle } from 'shunt-physics';
import { canvas, normalMap, tileNoise } from './textures';

export interface Livery { paint: number; metal?: number; rim?: number }

let shared: ReturnType<typeof makeShared> | null = null;
function makeShared() {
  const flake = normalMap(tileNoise(128, 64, 7, 1), 128, 0.35); flake.repeat.set(40, 40);
  const lamp = (lit: boolean) => canvas(256, 128, c => {
    c.fillStyle = lit ? '#000' : '#15181c'; c.fillRect(0, 0, 256, 128);
    if (!lit) { const g = c.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, '#3a4048'); g.addColorStop(0.5, '#0c0e11'); g.addColorStop(1, '#2a2f36'); c.fillStyle = g; c.fillRect(0, 0, 256, 128); }
    for (const x of [92, 168]) { if (!lit) { c.fillStyle = '#9aa4af'; c.beginPath(); c.arc(x, 62, 33, 0, 7); c.fill(); c.fillStyle = '#0a0c0f'; c.beginPath(); c.arc(x, 62, 29, 0, 7); c.fill(); }
      const g = c.createRadialGradient(x - 5, 56, 2, x, 62, 25); g.addColorStop(0, lit ? '#fff' : '#eef6ff'); g.addColorStop(0.5, lit ? '#9fb4d0' : '#6f8094'); g.addColorStop(1, lit ? '#1b2430' : '#1a2028'); c.fillStyle = g; c.beginPath(); c.arc(x, 62, 25, 0, 7); c.fill(); }
    c.strokeStyle = lit ? '#fff' : '#cfd8e2'; c.lineWidth = 9; c.lineCap = 'round'; c.beginPath(); c.moveTo(14, 112); c.lineTo(214, 112); c.quadraticCurveTo(240, 108, 242, 24); c.stroke();
  });
  const tail = (lit: boolean) => canvas(256, 128, c => { c.fillStyle = lit ? '#1a0000' : '#3a0306'; c.fillRect(0, 0, 256, 128); c.strokeStyle = lit ? '#ff2414' : '#a80d12'; c.lineWidth = 16; for (const y of [30, 64, 98]) { c.beginPath(); c.moveTo(10, y); c.lineTo(246, y); c.stroke(); } c.fillStyle = lit ? '#401008' : '#d8d2cc'; c.fillRect(150, 76, 60, 18); });
  const mesh = canvas(128, 128, c => { c.fillStyle = '#040405'; c.fillRect(0, 0, 128, 128); c.strokeStyle = '#3b3e44'; c.lineWidth = 7; for (let y = -1; y < 5; ++y) for (let x = -1; x < 5; ++x) { const px = x * 37 + (y & 1 ? 18 : 0), py = y * 32 + 16; c.beginPath(); for (let k = 0; k < 7; ++k) { const a = (k * Math.PI) / 3 + Math.PI / 6; c.lineTo(px + 20 * Math.cos(a), py + 20 * Math.sin(a)); } c.stroke(); } }, { repeat: [9, 3] });
  const plate = canvas(256, 64, c => { c.fillStyle = '#f2f0e6'; c.fillRect(0, 0, 256, 64); c.fillStyle = '#1a4fa3'; c.fillRect(0, 0, 26, 64); c.fillStyle = '#16181b'; c.font = 'bold 46px "Arial Narrow", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('SHUNT 1', 142, 34); });
  const tread = canvas(64, 256, c => { c.fillStyle = '#fff'; c.fillRect(0, 0, 64, 256); c.strokeStyle = '#7a7a7a'; c.lineWidth = 5; for (let y = -32; y < 288; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(24, y + 14); c.moveTo(40, y + 14); c.lineTo(64, y); c.stroke(); } }, { repeat: [1, 1] });
  const M = THREE.MeshStandardMaterial;
  return {
    flake, lampOff: lamp(false), lampOn: lamp(true), tailOff: tail(false), tailOn: tail(true), tread,
    trim: new M({ color: 0x15161a, roughness: 0.62, metalness: 0.05 }), chrome: new M({ color: 0xc9ced4, roughness: 0.16, metalness: 1 }), interior: new M({ color: 0x1b1c20, roughness: 0.85 }), underbody: new M({ color: 0x0c0d0e, roughness: 0.92 }),
    grille: new M({ map: mesh, roughness: 0.5, metalness: 0.4 }), plate: new M({ map: plate, roughness: 0.45 }), frame: new M({ color: 0x9aa0a6, roughness: 0.34, metalness: 0.9 }), rubber: new M({ color: 0x17181a, roughness: 0.93 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0a1014, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.62, envMapIntensity: 1.35, specularIntensity: 1, side: THREE.DoubleSide, depthWrite: false }),
    rims: new Map<number, THREE.Material>(),
  };
}

function geometry(m: MeshData, order: string[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3)); g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
  const idx = new Uint32Array(m.indices.length); let n = 0;
  order.forEach((mat, k) => { const start = n; for (const p of m.parts) if (p.material === mat) { idx.set(m.indices.subarray(p.firstIndex, p.firstIndex + p.indexCount), n); n += p.indexCount; } if (n > start) g.addGroup(start, n - start, k); });
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere(); return g;
}

export class CarView {
  readonly root = new THREE.Group(); readonly wheels: THREE.Group[] = [];
  private lamp: THREE.MeshPhysicalMaterial; private tail: THREE.MeshPhysicalMaterial; private blob: THREE.Mesh; readonly body: THREE.Mesh; readonly glass: THREE.Mesh;

  constructor(readonly vehicle: Vehicle, readonly livery: Livery) {
    const s = (shared ??= makeShared());
    const paint = new THREE.MeshPhysicalMaterial({ color: livery.paint, metalness: livery.metal ?? 0.35, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04, normalMap: (livery.metal ?? 0.35) > 0.2 ? s.flake : null, normalScale: new THREE.Vector2(0.12, 0.12), envMapIntensity: 1.1 });
    this.lamp = new THREE.MeshPhysicalMaterial({ map: s.lampOff, emissiveMap: s.lampOn, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.02 });
    this.tail = new THREE.MeshPhysicalMaterial({ map: s.tailOff, emissiveMap: s.tailOn, emissive: 0xffffff, emissiveIntensity: 0.6, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.02 });
    const order: [string, THREE.Material][] = [['paint', paint], ['trim', s.trim], ['chrome', s.chrome], ['headlight', this.lamp], ['taillight', this.tail], ['grille', s.grille], ['interior', s.interior], ['underbody', s.underbody], ['plate', s.plate], ['frame', s.frame]];
    this.body = new THREE.Mesh(geometry(vehicle.bodyMesh(), order.map(o => o[0])), order.map(o => o[1])); this.body.castShadow = this.body.receiveShadow = true; this.root.add(this.body);
    // Glass is drawn after smoke and dust, which it should tint; it shares the body's vertices.
    this.glass = new THREE.Mesh(new THREE.BufferGeometry(), s.glass); this.glass.renderOrder = 7; this.root.add(this.glass);
    const all = this.body.geometry, panes = vehicle.bodyMesh(); for (const n of ['position', 'normal', 'uv']) this.glass.geometry.setAttribute(n, all.getAttribute(n));
    this.glass.geometry.setIndex(panes.parts.filter(p => p.material === 'glass').flatMap(p => Array.from(panes.indices.subarray(p.firstIndex, p.firstIndex + p.indexCount)))); this.glass.geometry.computeBoundingSphere();
    const rimColour = livery.rim ?? 0xaab0b6; if (!s.rims.has(rimColour)) s.rims.set(rimColour, new THREE.MeshStandardMaterial({ color: rimColour, roughness: 0.36, metalness: 0.75 }));
    vehicle.wheels.forEach((_, i) => {
      const w = new THREE.Group(), mesh = new THREE.Mesh(geometry(vehicle.wheelMesh(i), ['trim', 'chrome', 'frame']), [s.rubber, s.rims.get(rimColour)!, s.frame]); mesh.castShadow = mesh.receiveShadow = true;
      if (vehicle.info.wheel[i].position.z > 0) mesh.rotation.x = Math.PI;    // right-hand wheels show their outside face too
      w.add(mesh); this.wheels.push(w);
    });
    // Soft contact darkening under the car.
    const i = vehicle.info, tex = canvas(128, 128, c => { const g = c.createRadialGradient(64, 64, 8, 64, 64, 64); g.addColorStop(0, 'rgba(0,0,0,.72)'); g.addColorStop(0.55, 'rgba(0,0,0,.5)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); });
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(i.length * 1.18, i.width * 1.32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); this.blob.position.set((i.boundsMin.x + i.boundsMax.x) / 2, 0.02, 0); this.root.add(this.blob);
  }
  addTo(scene: THREE.Object3D): this { scene.add(this.root, ...this.wheels); return this; }
  remove(): void { for (const o of [this.root, ...this.wheels]) o.removeFromParent(); this.body.geometry.dispose(); }
  // Poses are drawn between the last two physics ticks.
  private prev: Float64Array | null = null; private cur: Float64Array | null = null;
  private sample(into: Float64Array | null): Float64Array {
    const v = this.vehicle, o = into ?? new Float64Array(7 * (1 + v.wheels.length)); let k = 0;
    for (const { position: p, rotation: q } of [v, ...v.wheels]) { o[k++] = p.x; o[k++] = p.y; o[k++] = p.z; o[k++] = q.x; o[k++] = q.y; o[k++] = q.z; o[k++] = q.w; }
    return o;
  }
  /** Call before each tick. */
  remember(): void { this.prev = this.sample(this.prev); }
  /** Forget the past, after the car was put somewhere else. */
  snap(): void { this.prev = this.sample(this.prev); }
  update(alpha = 1): void {
    const v = this.vehicle, b = (this.cur = this.sample(this.cur)), a = this.prev ?? b;
    [this.root, ...this.wheels].forEach((o, i) => {
      const k = 7 * i, u = CarView.qa.set(a[k + 3], a[k + 4], a[k + 5], a[k + 6]), w = CarView.qb.set(b[k + 3], b[k + 4], b[k + 5], b[k + 6]);
      o.position.set(a[k] + (b[k] - a[k]) * alpha, a[k + 1] + (b[k + 1] - a[k + 1]) * alpha, a[k + 2] + (b[k + 2] - a[k + 2]) * alpha); o.quaternion.slerpQuaternions(u, w, alpha);
    });
    this.tail.emissiveIntensity = v.brake > 0.03 ? 5 : 0.6;
    const grounded = v.wheels.reduce((n, w) => n + (w.onGround ? 1 : 0), 0) / v.wheels.length; (this.blob.material as THREE.MeshBasicMaterial).opacity = grounded;
  }
  private static qa = new THREE.Quaternion(); private static qb = new THREE.Quaternion();
}
