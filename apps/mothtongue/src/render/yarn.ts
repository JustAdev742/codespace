// Loose yarn. A row of stitches is one long thread, and when it comes out of the cloth it has to go somewhere.
// Each of these is a real length of it: fast at one end for as long as there is any of the row left to come
// out, and at the other gone wherever the wind, and whoever has stopped believing it, are taking it.

import * as THREE from 'three';
import { AIR, PARTED, night } from './paint.ts';
import { SATIN, her, type Embroidery, type Rgb, type Row } from './stitch.ts';

const V = THREE.Vector3;
const ROPES = 44;
const POINTS = 40;
/** How finely each length between two points is drawn. */
const FINE = 3;
/** Thread is longer than the row it was: it went up and down through the cloth as well as along. */
const EXTRA = 1.35;

interface Rope {
  /** What it is still coming out of, if it is. */
  of: Watched | null;
  row: number;
  n: number;
  /** Where each point is, and how fast it is going. The first is the one nearest the cloth. */
  p: Float32Array;
  v: Float32Array;
  /** How far apart they are, and how much has come out since the last one. */
  seg: number;
  spare: number;
  width: number;
  color: Rgb;
  seed: number;
  big: number;
  /** How long since it came right away, and how much of it has gone since then. */
  age: number;
  gone: number;
  who: THREE.Vector3;
}

interface Watched {
  e: Embroidery;
  /** How many stitches of each row are in. */
  front: Float32Array;
  rope: (Rope | null)[];
  big: number;
}

const VERT = /* glsl */ `
attribute vec4 sA;
attribute vec4 sB;
attribute vec4 sC;
attribute vec4 sD;
attribute vec3 sCol;
uniform float uPixel;
uniform float uTime;
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vWide;
uniform vec4 uSeen;
${AIR}
${SATIN}
${PARTED}
void main() {
  float t = position.x;
  float s = position.y;
  vec3 a = sA.xyz;
  vec3 b = sB.xyz;
  vec3 c = sC.xyz;
  vec3 d = sD.xyz;
  vec3 k1 = c - a;
  vec3 k2 = 2.0 * a - 5.0 * b + 4.0 * c - d;
  vec3 k3 = 3.0 * b - a - 3.0 * c + d;
  vec3 p = 0.5 * (2.0 * b + k1 * t + k2 * t * t + k3 * t * t * t);
  vec3 tan = normalize(k1 + 2.0 * k2 * t + 3.0 * k3 * t * t + vec3(0.0, 1e-5, 0.0));
  vec3 v = cameraPosition - p;
  float far = length(v);
  v /= far;
  vec3 side = normalize(cross(tan, v));
  vec3 n = normalize(cross(side, tan));
  // Never so fine that it breaks up into dots, and never a rope because it happens to blow past the lens.
  float own = mix(sB.w, sC.w, t);
  // What comes off a giant is as thick as a finger, and would be a cage if it came as close as a coat's does.
  float close = own > 0.02 ? 2.6 : 0.7;
  float w = max(own, far * uPixel * 1.7) * parted(p, own > 0.02 ? 1.3 : 0.4, close, close * 2.4);
  p += side * s * w * 0.5;
  vec3 nn = normalize(n + side * s * 0.95);
  vCol = satin(p, nn, tan, v, sCol, 0.5) + sCol * 0.1;
  vCol = throughAir(vCol, p, cameraPosition);
  vAt = vec2(mix(sA.w, sD.w, t), s);
  vWide = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
uniform float uDrain;
centroid varying vec3 vCol;
centroid varying vec2 vAt;
varying float vWide;
void main() {
  // Two strands, laid together.
  float turns = vAt.x / max(vWide, 1e-4) * 0.42;
  float seen = 1.0 - smoothstep(0.25, 0.7, fwidth(turns));
  float ply = sin((turns + vAt.y * 0.55) * 6.28318) * seen;
  float round = 1.0 - min(1.0, vAt.y * vAt.y);
  vec3 c = clamp(vCol, 0.0, 12.0) * (0.4 + 0.6 * round) * (0.86 + 0.24 * ply);
  gl_FragColor = vec4(mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), uDrain), 1.0);
}`;

export class Yarns {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly ropes: Rope[];
  private readonly watched: Watched[] = [];
  private readonly at: Record<'sA' | 'sB' | 'sC' | 'sD', THREE.InstancedBufferAttribute>;
  private readonly col: THREE.InstancedBufferAttribute;
  private readonly m = new THREE.Matrix4();
  private readonly a = new V();
  private readonly b = new V();
  private readonly was = new Float32Array(POINTS * 3);

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    const p: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= FINE; i++) for (const s of [-1, 0, 1]) p.push(i / FINE, s, 0);
    for (let i = 0; i < FINE; i++)
      for (let k = 0; k < 2; k++) {
        const a = i * 3 + k;
        idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(idx);
    const max = ROPES * (POINTS - 1);
    const make = (n: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.at = { sA: make(4), sB: make(4), sC: make(4), sD: make(4) };
    this.col = make(3);
    for (const [k, a] of Object.entries(this.at)) g.setAttribute(k, a);
    g.setAttribute('sCol', this.col);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: night.uTime, uPixel: night.uPixel, uDrain: night.uDrain, uSeen: night.uSeen, uFire: night.uFire, uMoonDir: night.uMoonDir, uAirDark: night.uAirDark, uAirMoon: night.uAirMoon, ...her },
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.ropes = Array.from({ length: ROPES }, (_, i) => ({ of: null, row: -1, n: 0, p: new Float32Array(POINTS * 3), v: new Float32Array(POINTS * 3), seg: 0.08, spare: 0, width: 0.015, color: [1, 1, 1], seed: (i * 0.618) % 1, big: 1, age: 0, gone: 0, who: new V() }));
  }

  /** From now on, whatever comes out of this can be seen to go somewhere. */
  watch(e: Embroidery, big = 1): void {
    this.watched.push({ e, front: new Float32Array(e.rows.length), rope: e.rows.map(() => null), big });
  }

  /** Where one stitch of a row is, and how many times life size the cloth is there. */
  private spot(e: Embroidery, r: Row, i: number, out: THREE.Vector3): number {
    const { bones, boneInverses } = e.skeleton;
    const a = r.bone[i * 3] as number;
    const w = r.bone[i * 3 + 2] as number;
    const m = this.m.multiplyMatrices((bones[a] as THREE.Bone).matrixWorld, boneInverses[a] as THREE.Matrix4);
    const grow = Math.hypot(m.elements[0], m.elements[1], m.elements[2]);
    out.set(r.at[i * 3] as number, r.at[i * 3 + 1] as number, r.at[i * 3 + 2] as number);
    if (w > 0.001) {
      const b = r.bone[i * 3 + 1] as number;
      this.b.copy(out).applyMatrix4(m);
      m.multiplyMatrices((bones[b] as THREE.Bone).matrixWorld, boneInverses[b] as THREE.Matrix4);
      out.applyMatrix4(m).lerp(this.b, 1 - w);
    } else out.applyMatrix4(m);
    return grow;
  }

  /** The end of what is still sewn: a stitch and a bit along the row. */
  private end(e: Embroidery, r: Row, f: number, out: THREE.Vector3): number {
    const i = Math.max(0, Math.min(r.ord.length - 1, Math.floor(f)));
    const grow = this.spot(e, r, i, out);
    const k = f - i;
    if (k > 0.01 && i + 1 < r.ord.length) {
      this.spot(e, r, i + 1, this.a);
      out.lerp(this.a, k);
    }
    return grow;
  }

  private loosen(w: Watched, row: number): Rope | null {
    let best: Rope | null = null;
    for (const o of this.ropes) {
      if (o.n === 0) {
        best = o;
        break;
      }
      // One that has blown away, or most of the way.
      if (!o.of && o.age > 0.7 && (!best || o.age > best.age)) best = o;
    }
    if (!best) return null;
    const r = w.e.rows[row] as Row;
    best.of = w;
    best.row = row;
    best.n = 0;
    best.spare = 0;
    best.age = best.gone = 0;
    best.big = w.big;
    best.color = r.color;
    best.width = 0.0145 * (w.big > 1 ? 2.1 : 1);
    return best;
  }

  /** Another point, at the end where it is coming out. */
  private lay(o: Rope, at: THREE.Vector3): void {
    if (o.n >= POINTS) return;
    o.p.copyWithin(3, 0, o.n * 3);
    o.v.copyWithin(3, 0, o.n * 3);
    o.p[0] = at.x;
    o.p[1] = at.y;
    o.p[2] = at.z;
    // The rest keeps going the way it was; this bit hasn't started yet.
    if (o.n === 0) o.v[0] = o.v[1] = o.v[2] = 0;
    o.n++;
  }

  private sew(w: Watched, dt: number): void {
    const { e } = w;
    const cover = e.group.visible ? e.cover : 0;
    e.rows.forEach((r, k) => {
      const was = w.front[k] as number;
      const n = r.ord.length;
      let f = was;
      // It only ever moves a little at a time, so look from where it was.
      let i = Math.min(n, Math.floor(f));
      while (i < n && (r.ord[i] as number) < cover) i++;
      while (i > 0 && (r.ord[i - 1] as number) >= cover) i--;
      if (i <= 0) f = 0;
      else if (i >= n) f = n;
      else {
        const a = r.ord[i - 1] as number;
        f = i - 1 + Math.min(0.999, (cover - a) / Math.max(1e-6, (r.ord[i] as number) - a));
      }
      w.front[k] = f;
      let o = w.rope[k] as Rope | null;
      if (o && o.of !== w) o = w.rope[k] = null;
      if (!o) {
        // Half a dozen stitches aren't worth anybody's while.
        if (f >= was || was < 6 || dt <= 0) return;
        o = w.rope[k] = this.loosen(w, k);
        if (!o) return;
        const grow = this.end(e, r, Math.min(was, n - 1), this.b);
        o.seg = Math.max(0.045 * w.big, ((r.run[Math.min(n - 1, Math.floor(was))] as number) * grow * EXTRA) / (POINTS - 3));
        const from = new V();
        this.end(e, r, Math.min(was, n - 1), from);
        this.lay(o, from);
        this.lay(o, from);
      }
      const at = new V();
      const grow = this.end(e, r, Math.min(f, n - 1), at);
      const far = (x: number): number => {
        const j = Math.max(0, Math.min(n - 1, Math.floor(x)));
        const next = r.run[Math.min(n - 1, j + 1)] as number;
        return (r.run[j] as number) + (next - (r.run[j] as number)) * (x - j);
      };
      o.spare += (far(was) - far(f)) * grow * EXTRA;
      while (o.spare > o.seg && o.n < POINTS) {
        this.lay(o, at);
        o.spare -= o.seg;
      }
      // Somebody believes it again: back it goes.
      while (o.spare < 0 && o.n > 2) {
        o.p.copyWithin(3, 6, o.n * 3);
        o.v.copyWithin(3, 6, o.n * 3);
        o.n--;
        o.spare += o.seg;
      }
      if (o.spare < 0) {
        o.n = 0;
        o.of = null;
        w.rope[k] = null;
        return;
      }
      o.p[0] = at.x;
      o.p[1] = at.y;
      o.p[2] = at.z;
      if (f <= 0) {
        o.of = null;
        w.rope[k] = null;
      }
    });
  }

  /** `who` is whoever let go of it last: they still have hold of the other end. */
  update(dt: number, ground: (x: number, z: number) => number, who: THREE.Vector3): void {
    for (const w of this.watched) this.sew(w, dt);
    if (dt > 0) for (const o of this.ropes) if (o.n > 0) this.blow(o, dt, ground, who);
    this.draw();
  }

  private blow(o: Rope, dt: number, ground: (x: number, z: number) => number, who: THREE.Vector3): void {
    const t = night.uTime.value;
    const wind = night.uWind.value;
    const { p, v, seg, big } = o;
    const fast = o.of !== null;
    if (fast) o.who.copy(who);
    else {
      o.age += dt;
      // Wound in from the far end, once it has been let go of.
      o.gone += dt * clampTo(o.age - 0.55, 0, 1) * (POINTS / 0.8);
      while (o.gone >= 1 && o.n > 0) {
        o.gone--;
        o.n--;
        p.copyWithin(0, 3, (o.n + 1) * 3);
        v.copyWithin(0, 3, (o.n + 1) * 3);
      }
      if (o.n < 3) {
        o.n = 0;
        return;
      }
    }
    const { n } = o;
    this.was.set(p.subarray(0, n * 3));
    const drag = 1 - Math.exp(-dt * 3.6);
    const s = o.seed * 40;
    const size = 1 / Math.sqrt(big);
    const from = fast ? 1 : 0;
    for (let i = from; i < n; i++) {
      const j = i * 3;
      const [x, y, z] = [p[j] as number, p[j + 1] as number, p[j + 2] as number];
      const k = i / (n - 1);
      // Whoever has the end of it is pulling, and the end feels it most.
      const [dx, dz] = [o.who.x - x, o.who.z - z];
      const d = Math.hypot(dx, dz) + 0.6;
      const haul = (fast ? 1.1 + 2.4 * k : 3.4) * Math.min(1, d / 1.6) * Math.sqrt(big);
      const up = 0.95 + 0.5 * k - (fast ? 0 : 1.5 * clampTo(o.age - 0.2, 0, 1));
      const gx = (dx / d) * haul + wind.x * 0.8 + 1.35 * Math.sin(y * 2.7 * size - t * 3.3 + s) + 0.75 * Math.sin(z * 4.1 * size + t * 4.7 + s * 1.7);
      const gy = up + 1.15 * Math.sin((x + z) * 2.3 * size - t * 3.9 + s * 0.7) + 0.5 * Math.sin(y * 5.1 * size + t * 5.3 + s);
      const gz = (dz / d) * haul + wind.z * 0.8 + 1.35 * Math.cos(y * 2.4 * size - t * 2.9 + s * 1.3) + 0.75 * Math.sin(x * 4.4 * size - t * 4.1 + s);
      v[j] = (v[j] as number) + (gx - (v[j] as number)) * drag;
      v[j + 1] = (v[j + 1] as number) + (gy - (v[j + 1] as number)) * drag - 1.6 * dt;
      v[j + 2] = (v[j + 2] as number) + (gz - (v[j + 2] as number)) * drag;
      p[j] = x + (v[j] as number) * dt;
      p[j + 1] = y + (v[j + 1] as number) * dt;
      p[j + 2] = z + (v[j + 2] as number) * dt;
    }
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 0; i < n - 1; i++) {
        const a = i * 3;
        const b = a + 3;
        const long = i === 0 && fast ? Math.max(0.01, o.spare) : seg;
        const dx = (p[b] as number) - (p[a] as number);
        const dy = (p[b + 1] as number) - (p[a + 1] as number);
        const dz = (p[b + 2] as number) - (p[a + 2] as number);
        const d = Math.hypot(dx, dy, dz) + 1e-6;
        if (d <= long && d >= long * 0.75) continue;
        const pull = (d - (d > long ? long : long * 0.75)) / d;
        const pinned = i === 0 && fast;
        const ka = pinned ? 0 : 0.5 * pull;
        const kb = pinned ? pull : 0.5 * pull;
        p[a] = (p[a] as number) + dx * ka;
        p[a + 1] = (p[a + 1] as number) + dy * ka;
        p[a + 2] = (p[a + 2] as number) + dz * ka;
        p[b] = (p[b] as number) - dx * kb;
        p[b + 1] = (p[b + 1] as number) - dy * kb;
        p[b + 2] = (p[b + 2] as number) - dz * kb;
      }
      // Wool will bend, but it won't fold.
      for (let i = 0; i < n - 2; i++) {
        const a = i * 3;
        const b = a + 6;
        const dx = (p[b] as number) - (p[a] as number);
        const dy = (p[b + 1] as number) - (p[a + 1] as number);
        const dz = (p[b + 2] as number) - (p[a + 2] as number);
        const d = Math.hypot(dx, dy, dz) + 1e-6;
        const least = seg * 1.72;
        if (d >= least || (i === 0 && fast)) continue;
        const push = ((d - least) / d) * 0.22;
        p[a] = (p[a] as number) + dx * push;
        p[a + 1] = (p[a + 1] as number) + dy * push;
        p[a + 2] = (p[a + 2] as number) + dz * push;
        p[b] = (p[b] as number) - dx * push;
        p[b + 1] = (p[b + 1] as number) - dy * push;
        p[b + 2] = (p[b + 2] as number) - dz * push;
      }
    }
    for (let i = from; i < n; i++) {
      const j = i * 3;
      const floor = ground(p[j] as number, p[j + 2] as number) + 0.03;
      const low = (p[j + 1] as number) < floor;
      if (low) p[j + 1] = floor;
      for (let c = 0; c < 3; c++) {
        const w = ((p[j + c] as number) - (this.was[j + c] as number)) / dt;
        v[j + c] = clampTo(low ? w * 0.7 : w, -11, 11);
      }
    }
  }

  private draw(): void {
    let k = 0;
    const { sA, sB, sC, sD } = this.at;
    for (const o of this.ropes) {
      const { p, n } = o;
      if (n < 2) continue;
      const wide = (i: number): number => o.width * Math.min(1, 0.35 + (n - 1 - i) * 0.3, o.of ? 1 : 0.35 + i * 0.3);
      for (let i = 0; i < n - 1; i++, k++) {
        const a = Math.max(0, i - 1) * 3;
        const b = i * 3;
        const c = b + 3;
        const d = Math.min(n - 1, i + 2) * 3;
        // Counted from the free end, so that the twist doesn't crawl as more of it comes out.
        sA.setXYZW(k, p[a] as number, p[a + 1] as number, p[a + 2] as number, (n - i) * o.seg);
        sB.setXYZW(k, p[b] as number, p[b + 1] as number, p[b + 2] as number, wide(i));
        sC.setXYZW(k, p[c] as number, p[c + 1] as number, p[c + 2] as number, wide(i + 1));
        sD.setXYZW(k, p[d] as number, p[d + 1] as number, p[d + 2] as number, (n - i - 1) * o.seg);
        this.col.setXYZ(k, o.color[0], o.color[1], o.color[2]);
      }
    }
    this.mesh.geometry.instanceCount = k;
    this.mesh.visible = k > 0;
    if (k === 0) return;
    for (const a of [...Object.values(this.at), this.col]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, k * a.itemSize);
      a.needsUpdate = true;
    }
  }

  clear(): void {
    for (const o of this.ropes) {
      o.n = 0;
      o.of = null;
    }
    for (const w of this.watched) {
      w.front.fill(0);
      w.rope.fill(null);
    }
    this.mesh.visible = false;
  }
}

const clampTo = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
