// Skid marks, tire smoke, dust, spray, sparks and grit. Everything here is driven by
// numbers the physics reports (sliding power, surface, contact force), never by input.
import * as THREE from 'three';
import type { SurfaceName, Vehicle } from 'shunt-physics';
import { sunDirection, type AirUniforms } from './stage';
import { Debris } from './debris';
import { canvas, tileNoise } from './textures';

const MARKS = 6000, PUFFS = 1400, STREAKS = 900;
const loose: Partial<Record<SurfaceName, [number, number, number]>> = { gravel: [0.60, 0.55, 0.47], dirt: [0.52, 0.41, 0.30], sand: [0.72, 0.60, 0.42], grass: [0.36, 0.32, 0.20], mud: [0.20, 0.145, 0.10], snow: [0.92, 0.94, 0.97] };

/** Ribbons left on the ground by sliding tires, in one ring buffer. */
class SkidMarks {
  readonly mesh: THREE.Mesh; private pos = new Float32Array(MARKS * 12); private col = new Float32Array(MARKS * 16); private next = 0; private used = 0;
  private trail = new Map<string, { l: THREE.Vector3; r: THREE.Vector3; a: number }>();
  constructor() {
    const g = new THREE.BufferGeometry(), ix = new Uint32Array(MARKS * 6), uv = new Float32Array(MARKS * 8); for (let i = 0; i < MARKS; ++i) { ix.set([4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3], 6 * i); uv.set([0, 0, 1, 0, 1, 1, 0, 1], 8 * i); }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.setDrawRange(0, 0);
    const tex = canvas(64, 64, c => { const d = c.createImageData(64, 64); for (let y = 0; y < 64; ++y) for (let x = 0; x < 64; ++x) { const u = Math.abs(x / 31.5 - 1), k = 4 * (y * 64 + x), rib = 0.72 + 0.28 * Math.min(1, Math.abs(Math.sin((x / 64) * Math.PI * 4)) * 3); d.data[k] = d.data[k + 1] = d.data[k + 2] = 255; d.data[k + 3] = 255 * rib * (1 - Math.pow(u, 7)) * (0.82 + 0.18 * ((x * 7 + y * 13) % 5) / 4); } c.putImageData(d, 0, 0); });
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, transparent: true, depthWrite: false, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.renderOrder = 1;
  }
  /** Extends the mark of one tire. `a` is darkness 0..1; zero ends the ribbon. */
  add(key: string, at: THREE.Vector3, axle: THREE.Vector3, n: THREE.Vector3, width: number, a: number, rgb: readonly number[]): void {
    const last = this.trail.get(key); if (a <= 0.02) { if (last) this.trail.delete(key); return; }
    const l = at.clone().addScaledVector(axle, -width / 2).addScaledVector(n, 0.012), r = at.clone().addScaledVector(axle, width / 2).addScaledVector(n, 0.012);
    if (!last) { this.trail.set(key, { l, r, a }); return; }
    const step = last.l.distanceTo(l); if (step > 4) { this.trail.set(key, { l, r, a }); return; } if (step < 0.10) return;
    const i = this.next; for (const [k, p] of [last.l, last.r, r, l].entries()) { p.toArray(this.pos, i * 12 + k * 3); this.col.set([rgb[0], rgb[1], rgb[2], k < 2 ? last.a : a], i * 16 + k * 4); }
    // Counter-clockwise from above whichever way the car travels.
    const cross = (r.x - last.l.x) * (last.r.z - last.l.z) - (r.z - last.l.z) * (last.r.x - last.l.x); if (cross < 0) { for (const [k, p] of [last.r, last.l, l, r].entries()) p.toArray(this.pos, i * 12 + k * 3); }
    const g = this.mesh.geometry, P = g.attributes.position as THREE.BufferAttribute, C = g.attributes.color as THREE.BufferAttribute; P.addUpdateRange(i * 12, 12); C.addUpdateRange(i * 16, 16); P.needsUpdate = C.needsUpdate = true;
    this.next = (i + 1) % MARKS; this.used = Math.min(MARKS, this.used + 1); g.setDrawRange(0, this.used * 6); this.trail.set(key, { l, r, a });
  }
  flushed(): void { const g = this.mesh.geometry; (g.attributes.position as THREE.BufferAttribute).clearUpdateRanges(); (g.attributes.color as THREE.BufferAttribute).clearUpdateRanges(); }
  cut(): void { this.trail.clear(); }
  clear(): void { this.trail.clear(); this.next = this.used = 0; this.mesh.geometry.setDrawRange(0, 0); }
}

/** Soft billboards lit by the sun: smoke, dust and spray. */
class Puffs {
  readonly mesh: THREE.InstancedMesh | THREE.Mesh; private a: Float32Array; private b: Float32Array; private vel = new Float32Array(PUFFS * 4); private life = new Float32Array(PUFFS * 3); private next = 0; private geo: THREE.InstancedBufferGeometry;
  constructor(air: AirUniforms) {
    const g = (this.geo = new THREE.InstancedBufferGeometry()); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); this.a = new Float32Array(PUFFS * 4); this.b = new Float32Array(PUFFS * 4);
    g.setAttribute('ia', new THREE.InstancedBufferAttribute(this.a, 4).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('ib', new THREE.InstancedBufferAttribute(this.b, 4).setUsage(THREE.DynamicDrawUsage)); g.instanceCount = 0;
    const N = 128, n = tileNoise(N, 5, 91, 4), tex = canvas(N, N, c => { const d = c.createImageData(N, N); for (let y = 0; y < N; ++y) for (let x = 0; x < N; ++x) { const u = x / 63.5 - 1, v = y / 63.5 - 1, r = Math.hypot(u, v), k = 4 * (y * N + x), q = n[y * N + x]; const al = Math.max(0, Math.min(1, (1 - r) * 1.9 - (1 - q) * 0.95)); d.data[k] = 255 * (0.5 + 0.5 * u * 0.9); d.data[k + 1] = 255 * (0.5 - 0.5 * v * 0.9); d.data[k + 2] = 255 * q; d.data[k + 3] = 255 * al * al * (3 - 2 * al); } c.putImageData(d, 0, 0); }, { srgb: false });
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, uniforms: { map: { value: tex }, sun: { value: sunDirection }, ...air },
      vertexShader: 'attribute vec4 ia, ib; varying vec2 vU, vZ; varying vec4 vC; varying vec3 vL; uniform vec3 sun; void main(){ float s = ia.w, r = ib.w*37.; float al = fract(ib.w)*1.001; float c = cos(r), q = sin(r); vec2 p = mat2(c,q,-q,c)*position.xy; vec4 mv = viewMatrix*vec4(ia.xyz,1.); mv.xy += p*s; vZ = vec2(-mv.z, s); vU = position.xy*.5+.5; vC = vec4(ib.rgb, al); vec3 l = (viewMatrix*vec4(sun,0.)).xyz; vL = vec3(mat2(c,-q,q,c)*l.xy, l.z); gl_Position = projectionMatrix*mv; }',
      fragmentShader: 'uniform sampler2D map, depth; uniform vec2 pixel, lens; varying vec2 vU, vZ; varying vec4 vC; varying vec3 vL; void main(){ vec4 t = texture2D(map, vU); float room = lens.x*lens.y/(lens.y - texture2D(depth, gl_FragCoord.xy*pixel).r*(lens.y - lens.x)) - vZ.x; float a = t.a*vC.a*clamp(room/(.6*vZ.y + .02), 0., 1.)*clamp(vZ.x*1.2 - .3, 0., 1.); if (a < .004) discard; vec3 n = vec3(t.rg*2.-1., .55); float d = clamp(dot(normalize(n), vL)*.5+.55, 0., 1.); vec3 c = vC.rgb*(vec3(.42,.47,.55)*(.8+.4*t.b) + vec3(1.75,1.42,1.05)*d*d); gl_FragColor = vec4(c, a); }' });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }
  /** size, growth [m/s], life [s], opacity; `lift` is buoyancy [m/s^2], negative for spray. */
  add(p: THREE.Vector3, v: THREE.Vector3, rgb: readonly number[], size: number, grow: number, life: number, alpha: number, lift: number): void {
    const i = this.next; this.next = (i + 1) % PUFFS; this.a.set([p.x, p.y, p.z, size], 4 * i); this.b.set([rgb[0], rgb[1], rgb[2], 0], 4 * i); this.vel.set([v.x, v.y, v.z, lift], 4 * i); this.life.set([life, life, grow], 3 * i); this.alpha[i] = alpha; this.spin[i] = Math.floor(Math.random() * 40);
  }
  private alpha = new Float32Array(PUFFS); private spin = new Float32Array(PUFFS);
  update(dt: number, wind: THREE.Vector3): void {
    const drag = Math.exp(-1.9 * dt); let top = 0;
    for (let i = 0; i < PUFFS; ++i) { const L = 3 * i, A = 4 * i; if (this.life[L] <= 0) { this.a[A + 3] = 0; continue; } this.life[L] -= dt; const t = 1 - Math.max(0, this.life[L]) / this.life[L + 1];
      this.vel[A] = wind.x + (this.vel[A] - wind.x) * drag; this.vel[A + 1] = this.vel[A + 1] * drag + this.vel[A + 3] * dt; this.vel[A + 2] = wind.z + (this.vel[A + 2] - wind.z) * drag;
      this.a[A] += this.vel[A] * dt; this.a[A + 1] += this.vel[A + 1] * dt; this.a[A + 2] += this.vel[A + 2] * dt; this.a[A + 3] += this.life[L + 2] * dt * (1.2 - t);
      this.b[A + 3] = this.spin[i] + Math.min(0.995, this.alpha[i] * Math.min(1, t * 9) * (1 - t) * (1 - t)); top = i + 1; }
    this.geo.instanceCount = top; (this.geo.attributes.ia as THREE.BufferAttribute).needsUpdate = (this.geo.attributes.ib as THREE.BufferAttribute).needsUpdate = true;
  }
  clear(): void { this.life.fill(0); this.geo.instanceCount = 0; }
}

/** Short bright or dark lines that fall and bounce: sparks, gravel, mud, glass. */
class Streaks {
  readonly mesh: THREE.Mesh; private geo: THREE.InstancedBufferGeometry; private p = new Float32Array(STREAKS * 4); private q = new Float32Array(STREAKS * 4); private c = new Float32Array(STREAKS * 4); private v = new Float32Array(STREAKS * 3); private s = new Float32Array(STREAKS * 4); private next = 0;
  constructor() {
    const g = (this.geo = new THREE.InstancedBufferGeometry()); g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); for (const [n, a] of [['ia', this.p], ['ib', this.q], ['ic', this.c]] as const) g.setAttribute(n, new THREE.InstancedBufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage)); g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: 'attribute vec4 ia, ib, ic; varying vec4 vC; varying float vS; void main(){ vec4 a = viewMatrix*vec4(ia.xyz,1.), b = viewMatrix*vec4(ib.xyz,1.); vec2 d = b.xy-a.xy; float l = length(d); d = l > 1e-4 ? d/l : vec2(cos(ia.w*4e4), sin(ia.w*4e4)); vec4 m = mix(a,b,position.x); m.xy += vec2(-d.y,d.x)*position.y*ia.w + d*(position.x-.5)*2.*ia.w; vS = position.y; vC = ic; gl_Position = projectionMatrix*m; }', fragmentShader: 'varying vec4 vC; varying float vS; void main(){ gl_FragColor = vec4(vC.rgb, vC.a*(1.-vS*vS*.7)); }' })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
  }
  /** `hot` > 0 glows and cools; width [m]; `trail` is exposure time [s]. */
  add(at: THREE.Vector3, v: THREE.Vector3, rgb: readonly number[], width: number, life: number, trail: number, hot: number, floor: number): void { const i = this.next; this.next = (i + 1) % STREAKS; this.p.set([at.x, at.y, at.z, width], 4 * i); this.v.set([v.x, v.y, v.z], 3 * i); this.c.set([...rgb, 1] as number[], 4 * i); this.s.set([life, trail, hot, floor], 4 * i); }
  update(dt: number): void {
    let top = 0; for (let i = 0; i < STREAKS; ++i) { const k = 4 * i, j = 3 * i; if (this.s[k] <= 0) { this.p[k + 3] = 0; continue; } this.s[k] -= dt; this.v[j + 1] -= 9.8 * dt; const dr = Math.exp(-0.7 * dt); for (let a = 0; a < 3; ++a) { this.v[j + a] *= dr; this.p[k + a] += this.v[j + a] * dt; }
      if (this.p[k + 1] < this.s[k + 3]) { this.p[k + 1] = this.s[k + 3]; this.v[j + 1] = Math.abs(this.v[j + 1]) * 0.35; this.v[j] *= 0.6; this.v[j + 2] *= 0.6; } const T = this.s[k + 1]; for (let a = 0; a < 3; ++a) this.q[k + a] = this.p[k + a] - this.v[j + a] * T; if (this.s[k + 2] > 0) this.c[k + 3] = Math.min(1, this.s[k] * 5); else this.c[k + 3] = Math.min(1, this.s[k] * 4); top = i + 1; }
    this.geo.instanceCount = top; for (const n of ['ia', 'ib', 'ic']) (this.geo.attributes[n] as THREE.BufferAttribute).needsUpdate = true;
  }
  clear(): void { this.s.fill(0); this.geo.instanceCount = 0; }
}

export class Effects {
  readonly group = new THREE.Group(); private marks = new SkidMarks(); private puffs: Puffs; /** Drawn after everything solid, see Stage.air. */ readonly air: THREE.Object3D; private streaks = new Streaks(); private debris = new Debris(); private leaks = new Map<string, { at: number; rate: number }>(); private time = 0; private debt = new Map<string, number>(); wind = new THREE.Vector3(0.9, 0, 0.4);
  constructor(air: AirUniforms) { this.puffs = new Puffs(air); this.air = this.puffs.mesh; this.group.add(this.marks.mesh, this.streaks.mesh, this.debris.mesh); }

  /** Turns one vehicle's state into marks and particles for a frame of `dt` simulated seconds. */
  vehicle(key: string, v: Vehicle, dt: number): void {
    if (dt <= 0) return; const P = new THREE.Vector3(), N = new THREE.Vector3(), A = new THREE.Vector3(), F = new THREE.Vector3(), V = new THREE.Vector3(), R = Math.random;
    const emit = (id: string, rate: number, f: () => void) => { const d = (this.debt.get(id) ?? R()) + rate * dt; let n = Math.min(12, Math.floor(d)); this.debt.set(id, d - Math.floor(d)); while (n-- > 0) f(); };
    v.wheels.forEach((w, i) => {
      const id = key + i, info = v.info.wheel[i]; if (!w.onGround) { this.marks.add(id, P, A, N, 0, 0, [0, 0, 0]); return; }
      P.set(w.contact.x, w.contact.y, w.contact.z); N.set(w.normal.x, w.normal.y, w.normal.z); A.set(0, 0, 1).applyQuaternion(v.rotation as THREE.Quaternion);
      F.set(1, 0, 0).applyQuaternion(v.rotation as THREE.Quaternion); const slide = w.slideSpeed, kW = w.slidePower / 1000, soft = loose[w.surface], sp = Math.hypot(v.velocity.x, v.velocity.z), spinBack = w.spin * info.radius - v.speed;
      const back = () => new THREE.Vector3(F.x, 0, F.z).multiplyScalar(-Math.max(-6, Math.min(9, spinBack * 0.5))).add(new THREE.Vector3((R() - 0.5) * 1.4, 0.3 + R() * 0.7, (R() - 0.5) * 1.4));
      if (soft) {
        const a = Math.min(0.85, (w.surface === 'grass' ? 0.12 : 0.22) + slide * 0.09) * Math.min(1, w.load / 1500); this.marks.add(id, P, A, N, info.width, w.surface !== 'mud' && (sp > 0.3 || slide > 0.5) ? a : 0, soft.map(x => x * 0.42));      // in mud the ground itself shows them
        const dusty = w.surface === 'mud' ? 0.15 : w.surface === 'grass' ? 0.35 : 1, act = Math.min(1, slide / 6) + Math.min(1, sp / 28) * 0.7;
        if (act > 0.08) emit(id + 'd', 46 * act * dusty, () => this.puffs.add(P.clone().addScaledVector(N, 0.15), back().multiplyScalar(0.8), soft, 0.22 + 0.25 * R(), 1.1 + 1.3 * R(), 1.5 + 1.4 * R(), 0.30 * Math.min(1, act + 0.2), 0.12));
        if (slide > 1.5 || sp > 12) emit(id + 'g', (slide * 5 + sp * 0.6) * (w.surface === 'grass' ? 0.4 : 1), () => { V.copy(back()).multiplyScalar(1.4 + R()); V.y += 1 + 2.4 * R(); const shade = 0.35 + 0.4 * R(); this.streaks.add(P.clone().addScaledVector(N, 0.06), V, soft.map(x => x * shade), 0.008 + 0.018 * R(), 0.7 + 0.5 * R(), 0.012, 0, P.y); });
      } else if (w.surface === 'asphalt-wet') {
        this.marks.add(id, P, A, N, 0, 0, [0, 0, 0]); if (sp > 5) emit(id + 'w', Math.min(60, sp * 1.8), () => { V.copy(back()).multiplyScalar(0.6); V.y += sp * 0.05; this.puffs.add(P.clone().addScaledVector(N, 0.12), V, [0.82, 0.88, 0.94], 0.16 + 0.15 * R(), 1.5, 0.7 + 0.5 * R(), 0.20, -1.2); });
      } else {
        // Rubber is laid down where power is spent sliding; smoke follows when there is a lot of it.
        this.marks.add(id, P, A, N, info.width * 0.94, w.surface === 'ice' ? 0 : Math.min(0.72, Math.max(0, (kW - 1.2) * 0.055) + Math.max(0, slide - 1.2) * 0.05), [0.012, 0.012, 0.013]);
        if (kW > 7 && w.surface !== 'ice') emit(id + 's', Math.min(70, (kW - 7) * 2.6), () => { const j = back(); j.addScaledVector(new THREE.Vector3(v.velocity.x, 0, v.velocity.z), 0.12); this.puffs.add(P.clone().add(new THREE.Vector3((R() - 0.5) * 0.25, 0.10, (R() - 0.5) * 0.25)), j, [0.86, 0.87, 0.89], 0.20 + 0.18 * R(), 1.5 + 1.6 * R(), 1.5 + 1.7 * R(), Math.min(0.42, 0.10 + (kW - 7) * 0.012), 0.32); });
        if (w.surface === 'metal' || w.flat) if (slide > 3) this.spark(P, F, 2, P.y);
      }
    });
    // Metal on something hard.
    if (v.contactForce > 2500 && Math.hypot(v.velocity.x, v.velocity.y, v.velocity.z) > 2.5) { P.set(v.contactPoint.x, v.contactPoint.y, v.contactPoint.z); V.set(v.velocity.x, v.velocity.y, v.velocity.z); emit(key + 'k', Math.min(240, v.contactForce * 0.003 * Math.min(1.5, V.length() / 10)), () => this.spark(P, V, 1, P.y - 0.4)); }
    // A holed radiator: the coolant boils off over the engine until there is none left.
    if (v.shape) {
      let l = this.leaks.get(key); if (!l || this.time > l.at) { const d = v.damage(); this.leaks.set(key, (l = { at: this.time + 0.25, rate: d.coolant > 0.03 ? 24 * Math.min(1, d.radiator * 2.5) : 0 })); }
      if (l.rate) emit(key + 'r', l.rate, () => { P.set(0.12 + 0.3 * (R() - 0.5), v.info.height * 0.52, 0.8 * (R() - 0.5)).applyQuaternion(v.rotation as THREE.Quaternion).add(v.position as THREE.Vector3); V.set(v.velocity.x * 0.6 + (R() - 0.5) * 0.5, 0.7 + 0.7 * R(), v.velocity.z * 0.6 + (R() - 0.5) * 0.5); this.puffs.add(P, V, [0.88, 0.90, 0.92], 0.10 + 0.10 * R(), 0.55 + 0.5 * R(), 1.2 + 1.1 * R(), 0.12, 0.8); });
    } else this.leaks.delete(key);
  }
  spark(at: THREE.Vector3, along: THREE.Vector3, n: number, floor: number): void { const R = Math.random; for (let k = 0; k < n; ++k) { const v = new THREE.Vector3(along.x * (0.3 + 0.6 * R()) + (R() - 0.5) * 6, along.y + 1 + 4 * R(), along.z * (0.3 + 0.6 * R()) + (R() - 0.5) * 6); this.streaks.add(at.clone().add(new THREE.Vector3((R() - 0.5) * 0.3, 0, (R() - 0.5) * 0.3)), v, [7, 2.6 + 1.8 * R(), 0.55], 0.0018 + 0.0022 * R(), 0.15 + 0.4 * R(), 0.013, 1, floor); } }
  /** Splinters that stay on the ground. */
  scatter(at: THREE.Vector3, vel: THREE.Vector3, n: number, colours: readonly number[], size: number, floor: number, spread = 1): void {
    const R = Math.random, c = new THREE.Color(); for (let k = 0; k < n; ++k) { const v = new THREE.Vector3((R() - 0.5) * 7 * spread, 0.6 + 3.4 * R() * spread, (R() - 0.5) * 7 * spread).addScaledVector(vel, 0.15 + 0.5 * R()); this.debris.add(at.clone().add(new THREE.Vector3((R() - 0.5) * 0.5, (R() - 0.3) * 0.4, (R() - 0.5) * 0.9)), v, c.setHex(colours[Math.floor(R() * colours.length)]), size * (0.35 + 1.1 * R() * R()), floor); }
  }
  /** One hard knock: dust, grit and splinters from the point of impact. `paint` is the colour of the car. */
  impact(at: THREE.Vector3, vel: THREE.Vector3, dv: number, paint: number, floor: number): void { if (dv > 2.5) this.scatter(at, vel, Math.round(Math.min(26, dv * 2.6)), [0x16171a, 0x16171a, 0x1d1f23, paint, 0x8d9296], 0.10, floor); const R = Math.random, n = Math.min(26, dv * 2.4); for (let k = 0; k < n; ++k) { const v = new THREE.Vector3((R() - 0.5) * dv, R() * dv * 0.3, (R() - 0.5) * dv).addScaledVector(vel, 0.3); this.puffs.add(at, v, [0.62, 0.58, 0.53], 0.25 + 0.3 * R(), 1.4, 1.2 + R(), 0.24, 0.05); this.streaks.add(at, v.clone().multiplyScalar(1.6), [0.05, 0.05, 0.055], 0.006 + 0.012 * R(), 1 + R(), 0.01, 0, at.y - 0.5); } }
  /** A window or lamp that shatters: crumbs of glass that keep the speed of the car. */
  shatter(at: THREE.Vector3, vel: THREE.Vector3, size: number, floor: number, panel: string): void {
    if (panel.startsWith('headlight')) this.scatter(at, vel, 9, [0xb9c4cc, 0x8d989f, 0x202327], 0.08, floor); else if (panel.startsWith('taillight')) this.scatter(at, vel, 9, [0x9c1014, 0x7a0b10, 0x202327], 0.08, floor);
    const R = Math.random, n = Math.round(Math.min(170, 90 * size)); for (let k = 0; k < n; ++k) { const far = 7 * R() * R(), v = new THREE.Vector3((R() - 0.5) * far, R() * 3.2 - 0.4, (R() - 0.5) * far).addScaledVector(vel, 0.45 + 0.45 * R()), g = R() < 0.14 ? 0.95 : 0.2 + 0.3 * R(); this.streaks.add(at.clone().add(new THREE.Vector3((R() - 0.5) * size, (R() - 0.5) * size * 0.4, (R() - 0.5) * size)), v, [g * 0.86, g * 0.97, g], 0.002 + 0.0035 * R(), 6 + 16 * R(), 0.006, 0, floor); }
  }
  update(dt: number): void { this.time += dt; this.debris.update(dt); this.puffs.update(dt, this.wind); this.streaks.update(dt); }
  afterRender(): void { this.marks.flushed(); }
  cut(): void { this.marks.cut(); this.puffs.clear(); this.streaks.clear(); this.debris.clear(); this.leaks.clear(); }
  clear(): void { this.cut(); this.marks.clear(); }
}
