// Draws one vehicle: the generated body merged into one draw call per material, wheels, lights.
import * as THREE from 'three';
import { LooseBelt, type GroundAt } from './loosebelt';
import type { BeltPoses, DeformingMesh, MeshData, MeshPart, PanelName, Vehicle } from 'shunt-physics';
import { SuspensionView } from './structure';
import { canvas, normalMap, tileNoise } from './textures';

export interface Livery { paint: number; metal?: number; rim?: number; /** Without a clear coat. */ matte?: boolean }

function cracks(): THREE.CanvasTexture {
  let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return canvas(1024, 512, c => {
    c.fillStyle = 'rgba(12,18,22,.62)'; c.fillRect(0, 0, 1024, 512);
    for (const [x, y, size] of [[330, 170, 1], [742, 250, 0.8]] as [number, number, number][]) {
      const n = 30, ray = Array.from({ length: n }, (_, i) => ({ a: ((i + 0.7 * R()) / n) * 2 * Math.PI, l: (170 + 330 * R()) * size })), g = c.createRadialGradient(x, y, 2, x, y, 95 * size); g.addColorStop(0, 'rgba(235,242,245,.9)'); g.addColorStop(0.35, 'rgba(220,230,235,.35)'); g.addColorStop(1, 'rgba(220,230,235,0)'); c.fillStyle = g; c.fillRect(0, 0, 1024, 512);
      for (const r of ray) { let px = x, py = y, a = r.a; for (let d = 0; d < r.l; d += 14) { const t = d / r.l; a += (R() - 0.5) * 0.16; const qx = px + 14 * Math.cos(a), qy = py + 14 * Math.sin(a); c.strokeStyle = `rgba(232,240,244,${0.85 * (1 - t)})`; c.lineWidth = 2.4 - 1.7 * t; c.beginPath(); c.moveTo(px, py); c.lineTo(qx, qy); c.stroke(); px = qx; py = qy; } }
      for (let d = 12; d < 210 * size; d *= 1.32) for (let i = 0; i < n; ++i) { if (R() < 0.18 + d / 420) continue; const a = ray[i].a, b = ray[(i + 1) % n].a + (i === n - 1 ? 2 * Math.PI : 0), k = d * (0.92 + 0.16 * R()); c.strokeStyle = `rgba(232,240,244,${0.75 * (1 - d / (230 * size))})`; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x + k * Math.cos(a), y + k * Math.sin(a)); c.lineTo(x + k * Math.cos(b), y + k * Math.sin(b)); c.stroke(); }
    }
  });
}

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
    grille: new M({ map: mesh, roughness: 0.5, metalness: 0.4 }), plate: new M({ map: plate, roughness: 0.45 }), frame: new M({ color: 0x9aa0a6, roughness: 0.34, metalness: 0.9 }), shoe: new M({ color: 0x55524d, roughness: 0.55, metalness: 0.75 }), rubber: new M({ color: 0x17181a, roughness: 0.93 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0a1014, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.62, envMapIntensity: 1.35, specularIntensity: 1, side: THREE.DoubleSide, depthWrite: false }),
    cargo: new M({ color: 0xe6e8ea, roughness: 0.42, metalness: 0.15, side: THREE.DoubleSide }), suit: new M({ color: 0x23272e, roughness: 0.6, side: THREE.DoubleSide }),
    structure: new M({ color: 0x33363b, roughness: 0.55, metalness: 0.45, side: THREE.DoubleSide }), engine: new M({ color: 0x6d7074, roughness: 0.48, metalness: 0.75, side: THREE.DoubleSide }), smashed: new M({ color: 0x24282d, roughness: 0.35, metalness: 0.6, side: THREE.DoubleSide }),
    // Laminated glass stays in one piece: rings and spokes around where it was hit, milky where it is crushed.
    cracked: new THREE.MeshPhysicalMaterial({ map: cracks(), color: 0xffffff, roughness: 0.22, transparent: true, envMapIntensity: 1.1, side: THREE.DoubleSide, depthWrite: false }),
    shell: new M({ color: 0x9fb2c4, roughness: 0.3, metalness: 0.2, transparent: true, opacity: 0.13, depthWrite: false }),
    rims: new Map<number, THREE.Material>(),
  };
}

// One index buffer with a group per material. `pick` says which group a part goes to; the runs say where its triangles went,
// so that they can be copied again after some have been torn out.
interface Run { from: number; to: number; count: number }
function arrange(m: MeshData, groups: number, pick: (p: MeshPart) => number): { index: Uint32Array; runs: Run[]; groups: [number, number][] } {
  const index = new Uint32Array(m.indices.length), runs: Run[] = [], out: [number, number][] = []; let n = 0;
  for (let k = 0; k < groups; ++k) { const start = n; for (const p of m.parts) if (pick(p) === k) { runs.push({ from: p.firstIndex, to: n, count: p.indexCount }); index.set(m.indices.subarray(p.firstIndex, p.firstIndex + p.indexCount), n); n += p.indexCount; } out.push([start, n - start]); }
  return { index: index.slice(0, n), runs, groups: out };
}
function geometry(m: MeshData, order: string[], keep: (p: MeshPart) => boolean = () => true): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), a = arrange(m, order.length, p => (keep(p) ? order.indexOf(p.material) : -1)); g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3)); g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
  a.groups.forEach(([start, count], k) => { if (count) g.addGroup(start, count, k); }); g.setIndex(new THREE.BufferAttribute(a.index, 1)); g.computeBoundingSphere(); return g;
}
const lampPanels: PanelName[] = ['headlight-l', 'headlight-r', 'taillight-l', 'taillight-r'];



export class CarView {
  readonly root = new THREE.Group(); readonly wheels: THREE.Group[] = []; private mounts: { wheel: number; mesh: THREE.Mesh }[] = []; private belts: { belt: BeltPoses; mesh: THREE.InstancedMesh; loose: LooseBelt | null }[] = [];
  /** How high the ground is, for tracks that come off. */
  groundAt: GroundAt = () => 0;
  private suspension: SuspensionView; private lamp: THREE.MeshPhysicalMaterial; private tail: THREE.MeshPhysicalMaterial; private blob: THREE.Mesh; readonly body: THREE.Mesh; readonly glass: THREE.Mesh;
  private shape: DeformingMesh; private runs: Run[]; private paneRuns: Run[]; private materials: THREE.Material[]; private intact: THREE.Material[]; private firstLamp: number; private seen = 0; private broken = new Set<PanelName>();
  /** Called for every window and lamp that breaks, with a point on it and its panel. */
  onBreak: ((at: THREE.Vector3, panel: PanelName, size: number) => void) | null = null;

  constructor(readonly vehicle: Vehicle, readonly livery: Livery) {
    const s = (shared ??= makeShared());
    const paint = new THREE.MeshPhysicalMaterial({ color: livery.paint, metalness: livery.metal ?? 0.35, roughness: livery.matte ? 0.72 : 0.38, clearcoat: livery.matte ? 0 : 1, clearcoatRoughness: 0.04, normalMap: (livery.metal ?? 0.35) > 0.2 ? s.flake : null, normalScale: new THREE.Vector2(0.12, 0.12), envMapIntensity: 1.1, side: THREE.DoubleSide });
    this.lamp = new THREE.MeshPhysicalMaterial({ map: s.lampOff, emissiveMap: s.lampOn, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.02 });
    this.tail = new THREE.MeshPhysicalMaterial({ map: s.tailOff, emissiveMap: s.tailOn, emissive: 0xffffff, emissiveIntensity: 0.6, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.02 });
    const order: [string, THREE.Material][] = [['paint', paint], ['trim', s.trim], ['chrome', s.chrome], ['headlight', this.lamp], ['taillight', this.tail], ['grille', s.grille], ['interior', s.interior], ['underbody', s.underbody], ['plate', s.plate], ['frame', s.frame], ['structure', s.structure], ['engine', s.engine], ['cargo', s.cargo], ['suit', s.suit]];
    // Lamps have a group each, and the windscreen is separate from the other glass, because they break one by one.
    const mesh = vehicle.bodyMesh(), names = order.map(o => o[0]), first = order.length, a = arrange(mesh, first + 4, p => { const k = lampPanels.indexOf(p.panel); return k >= 0 && (p.material === 'headlight' || p.material === 'taillight') ? first + k : names.indexOf(p.material); });
    this.runs = a.runs; this.shape = vehicle.deformBody(); this.materials = [...order.map(o => o[1]), this.lamp, this.lamp, this.tail, this.tail]; this.intact = [...this.materials]; this.firstLamp = first;
    const g = new THREE.BufferGeometry(), dyn = (a: Float32Array) => new THREE.BufferAttribute(a, 3).setUsage(THREE.DynamicDrawUsage); g.setAttribute('position', dyn(this.shape.positions)); g.setAttribute('normal', dyn(this.shape.normals)); g.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2)); g.setIndex(new THREE.BufferAttribute(a.index, 1)); a.groups.forEach(([start, count], k) => { if (count) g.addGroup(start, count, k); }); g.computeBoundingSphere();
    this.body = new THREE.Mesh(g, this.materials); this.body.castShadow = this.body.receiveShadow = true; this.body.frustumCulled = false; this.root.add(this.body);
    // Glass is drawn after smoke and dust, which it should tint; it shares the body's vertices.
    const panes = arrange(mesh, 2, p => (p.material !== 'glass' ? -1 : p.panel === 'windscreen' ? 1 : 0)), gg = new THREE.BufferGeometry(); this.paneRuns = panes.runs; for (const n of ['position', 'normal', 'uv']) gg.setAttribute(n, g.getAttribute(n));
    gg.setIndex(new THREE.BufferAttribute(panes.index, 1)); panes.groups.forEach(([start, count], k) => { if (count) gg.addGroup(start, count, k); });
    this.glass = new THREE.Mesh(gg, [s.glass, s.glass]); this.glass.renderOrder = 7; this.glass.frustumCulled = false; this.root.add(this.glass);
    const rimColour = livery.rim ?? 0xaab0b6; if (!s.rims.has(rimColour)) s.rims.set(rimColour, new THREE.MeshStandardMaterial({ color: rimColour, roughness: 0.36, metalness: 0.75 }));
    vehicle.wheels.forEach((_, i) => {
      const w = new THREE.Group(), data = vehicle.wheelMesh(i), still = (p: MeshPart) => p.name === 'fork' || p.name === 'arm', mesh = new THREE.Mesh(geometry(data, ['trim', 'chrome', 'frame', 'paint'], p => !still(p)), [s.rubber, s.rims.get(rimColour)!, data.parts.some(p => p.name === 'tire' && p.material === 'trim') ? s.frame : s.shoe, paint]); mesh.castShadow = mesh.receiveShadow = true;
      // What a motorcycle's wheel turns on follows it without spinning.
      if (data.parts.some(still)) { const k = new THREE.Mesh(geometry(data, ['trim', 'chrome', 'frame', 'paint', 'structure'], still), [s.trim, s.chrome, s.frame, paint, s.structure]); k.castShadow = k.receiveShadow = true; this.mounts.push({ wheel: i, mesh: k }); }
      if (vehicle.info.wheel[i].position.z > 0) mesh.rotation.x = Math.PI;    // right-hand wheels show their outside face too
      w.add(mesh); this.wheels.push(w);
    });
    // Belts of a tracked vehicle: one shoe, drawn many times.
    const shoe = vehicle.shoeMesh(); if (shoe) {
      const g = geometry(shoe, ['frame', 'trim'], () => true);
      for (const belt of vehicle.belts()) { const o = new THREE.InstancedMesh(g, [s.shoe, s.rubber], 0); o.instanceMatrix = new THREE.InstancedBufferAttribute(belt.matrices, 16).setUsage(THREE.DynamicDrawUsage); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; this.root.add(o); this.belts.push({ belt, mesh: o, loose: null }); }
    }
    this.suspension = new SuspensionView(this.root, vehicle);
    // Soft contact darkening under the car.
    const i = vehicle.info, tex = canvas(128, 128, c => { const g = c.createRadialGradient(64, 64, 8, 64, 64, 64); g.addColorStop(0, 'rgba(0,0,0,.72)'); g.addColorStop(0.55, 'rgba(0,0,0,.5)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); });
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(i.length * 1.18, i.width * 1.32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); this.blob.position.set((i.boundsMin.x + i.boundsMax.x) / 2, 0.02, 0); this.root.add(this.blob);
  }
  addTo(scene: THREE.Object3D): this { scene.add(this.root, ...this.wheels, ...this.mounts.map(m => m.mesh)); return this; }
  remove(): void { for (const o of [this.root, ...this.wheels, ...this.mounts.map(m => m.mesh)]) o.removeFromParent(); this.body.geometry.dispose(); this.glass.geometry.dispose(); this.shape.dispose(); this.suspension.remove(); for (const b of this.belts) b.loose?.remove(); }
  // Poses are drawn between the last two physics ticks.
  private prev: Float64Array | null = null; private cur: Float64Array | null = null;
  private sample(into: Float64Array | null): Float64Array {
    const v = this.vehicle, o = into ?? new Float64Array(7 * (1 + v.wheels.length)); let k = 0;
    for (const { position: p, rotation: q } of [v, ...v.wheels]) { o[k++] = p.x; o[k++] = p.y; o[k++] = p.z; o[k++] = q.x; o[k++] = q.y; o[k++] = q.z; o[k++] = q.w; }
    return o;
  }
  /** Call before each tick. */
  remember(): void { this.prev = this.sample(this.prev); }
  /** Shows the body as a faint shell, so that what is inside can be seen. */
  ghost(on: boolean): void { this.body.material = on ? shared!.shell : this.materials; this.body.castShadow = !on; this.glass.visible = !on; }
  /** Forget the past, after the car was put somewhere else. */
  snap(): void { this.prev = this.sample(this.prev); }
  /** dt: simulated time since the last call [s]. */
  update(alpha = 1, dt = 0): void {
    const v = this.vehicle, b = (this.cur = this.sample(this.cur)), a = this.prev ?? b;
    [this.root, ...this.wheels].forEach((o, i) => {
      const k = 7 * i, u = CarView.qa.set(a[k + 3], a[k + 4], a[k + 5], a[k + 6]), w = CarView.qb.set(b[k + 3], b[k + 4], b[k + 5], b[k + 6]);
      o.position.set(a[k] + (b[k] - a[k]) * alpha, a[k + 1] + (b[k + 1] - a[k + 1]) * alpha, a[k + 2] + (b[k + 2] - a[k + 2]) * alpha); o.quaternion.slerpQuaternions(u, w, alpha);
    });
    for (const m of this.mounts) { const w = this.wheels[m.wheel], q = v.wheels[m.wheel].mount; m.mesh.position.copy(w.position); m.mesh.quaternion.set(q.x, q.y, q.z, q.w); }
    for (const b of this.belts) {
      const { mesh } = b, on = b.belt.update(alpha); if (on && b.loose) { b.loose.remove(); b.loose = null; }
      if (!on && mesh.count && dt > 0) { this.speed.set(v.velocity.x, v.velocity.y, v.velocity.z); b.loose = new LooseBelt(mesh, this.speed, this.groundAt); this.root.parent?.add(b.loose.mesh); }
      mesh.count = on; mesh.instanceMatrix.needsUpdate = true; if (dt > 0) b.loose?.update(dt, this.groundAt);
    }
    this.bend(alpha); this.suspension.update();
    this.tail.emissiveIntensity = v.brake > 0.03 ? 5 : 0.6;
    const grounded = v.wheels.reduce((n, w) => n + (w.onGround ? 1 : 0), 0) / v.wheels.length; (this.blob.material as THREE.MeshBasicMaterial).opacity = grounded;
  }
  /** Brings the meshes in line with the structure. */
  private bend(alpha: number): void {
    const v = this.vehicle, g = this.body.geometry, what = this.shape.update(alpha);
    if (what !== 'same') { g.getAttribute('position').needsUpdate = g.getAttribute('normal').needsUpdate = true; (this.blob.material as THREE.MeshBasicMaterial).visible = true; }
    if (what === 'torn') for (const [geo, runs] of [[g, this.runs], [this.glass.geometry, this.paneRuns]] as const) { const ix = geo.index!; for (const r of runs) (ix.array as Uint32Array).set(this.shape.indices.subarray(r.from, r.from + r.count), r.to); ix.needsUpdate = true; }
    if (v.shape === this.seen) return; this.seen = v.shape;
    const s = shared!, now = new Set(v.shape ? v.damage().broken : []);
    for (const p of now) if (!this.broken.has(p) && this.onBreak) { const c = this.centre(p); if (c) this.onBreak(c.at.applyMatrix4(this.root.matrixWorld), p, c.size); }
    this.broken = now; lampPanels.forEach((p, i) => { this.materials[this.firstLamp + i] = now.has(p) ? s.smashed : this.intact[this.firstLamp + i]; }); (this.glass.material as THREE.Material[])[1] = now.has('windscreen') ? s.cracked : s.glass;
  }
  private centre(panel: PanelName): { at: THREE.Vector3; size: number } | null {
    const p = this.vehicle.bodyMesh().parts.find(q => q.panel === panel && (q.material === 'glass' || q.material === 'headlight' || q.material === 'taillight')); if (!p) return null;
    const box = new THREE.Box3(), t = new THREE.Vector3(); for (let i = p.firstVertex; i < p.firstVertex + p.vertexCount; ++i) box.expandByPoint(t.fromArray(this.shape.positions, 3 * i)); return { at: box.getCenter(new THREE.Vector3()), size: box.getSize(t).length() };
  }
  private speed = new THREE.Vector3(); private static qa = new THREE.Quaternion(); private static qb = new THREE.Quaternion();
}
