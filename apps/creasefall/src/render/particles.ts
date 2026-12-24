import {
  BufferAttribute, DoubleSide, DynamicDrawUsage, Euler, InstancedBufferGeometry, InstancedInterleavedBuffer,
  InterleavedBufferAttribute, Mesh, MeshBasicNodeMaterial, Quaternion, Vector3,
} from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, cameraWorldMatrix, cross, float, max, min, mix, normalLocal, positionLocal, smoothstep, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { Vec3 } from '../core/math.ts';
import { clamp01, hypot } from '../core/math.ts';
import type { Rgb } from './palette.ts';
import { PaperMesh } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { Node, PaperWorld } from './paper.ts';

const lin = (c: number): number => c ** 2.2;

/** Numbers per instance: three groups of four. */
export const STRIDE = 12;

/**
 * A fixed block of per-instance numbers with one draw call. Nothing is allocated while playing.
 * The numbers share one interleaved buffer, because WebGPU only promises eight vertex buffers a draw.
 */
export class Pool {
  readonly mesh: Mesh;
  protected readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  protected readonly geometry: InstancedBufferGeometry;
  readonly capacity: number;

  constructor(base: Record<string, BufferAttribute>, names: readonly [string, string, string], capacity: number, material: Node, name: string) {
    this.capacity = capacity;
    const g = new InstancedBufferGeometry();
    for (const [k, a] of Object.entries(base)) g.setAttribute(k, a);
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(DynamicDrawUsage);
    names.forEach((n, i) => g.setAttribute(n, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    g.instanceCount = 0;
    this.geometry = g;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = name;
    this.mesh.visible = false;
  }

  protected commit(count: number): void {
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, count * STRIDE);
    this.buffer.needsUpdate = true;
  }
}

const unitQuad = (): Record<string, BufferAttribute> => ({
  position: new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  normal: new BufferAttribute(new Float32Array(Array.from({ length: 6 }, () => [0, 0, 1]).flat()), 3),
  uv: new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), 2),
});

// ------------------------------------------------------------------ scraps

interface Scrap {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  q: Quaternion; spin: Vector3; size: number; life: number; age: number; floor: number;
  r: number; g: number; b: number; weight: number; shine: number; resting: boolean;
}

export interface ScrapOptions {
  size?: number; life?: number; weight?: number; shine?: number; floor?: number;
}

const dq = new Quaternion();
const de = new Euler();

/** Bits of torn paper: they burst out, then flutter down on the wind and lie on the ground. */
export class Scraps extends Pool {
  private readonly list: Scrap[];
  private live = 0;
  clear(): void { this.live = 0; this.commit(0); }

  constructor(world: PaperWorld, capacity: number) {
    const m = new PaperMesh();
    m.tri([-0.5, 0, -0.35], [0.1, 0.12, 0.5], [0.45, 0, -0.42], [1, 1, 1], 7, { thin: 0.5 });
    m.tri([-0.5, 0, -0.35], [-0.42, 0.05, 0.4], [0.1, 0.12, 0.5], [0.92, 0.92, 0.92], 7, { thin: 0.5 });
    const g = m.build();
    const base: Record<string, BufferAttribute> = {};
    for (const k of Object.keys(g.attributes)) base[k] = g.getAttribute(k) as BufferAttribute;
    const at = attribute('iAt', 'vec4') as Node, turn = attribute('iTurn', 'vec4') as Node, col = attribute('iColour', 'vec4') as Node;
    const rotate = (v: Node): Node => v.add((cross as Node)(turn.xyz, (cross as Node)(turn.xyz, v).add(v.mul(turn.w))).mul(2));
    const position = Fn(() => {
      normalLocal.assign(rotate(vec3(normalLocal as Node)));
      return rotate(positionLocal as Node).mul(at.w).add(at.xyz);
    })();
    const tone = varying((attribute('tone', 'vec4') as Node).rgb.mul(col.rgb));
    const material = paperMaterial(world, { double: true, position, color: tone, creaseWidth: 0.012, uvScale: 0.4, wicks: false, gloss: varying(col.w) });
    super(base, ['iAt', 'iTurn', 'iColour'], capacity, material, 'scraps');
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.list = Array.from({ length: capacity }, () => ({
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, q: new Quaternion(), spin: new Vector3(), size: 0, life: 0, age: 0, floor: -99,
      r: 0, g: 0, b: 0, weight: 0, shine: 0, resting: false,
    }));
  }

  add(at: Vec3, vx: number, vy: number, vz: number, c: Rgb, o: ScrapOptions = {}): void {
    // When full, the oldest piece makes room.
    let s: Scrap;
    if (this.live < this.capacity) s = this.list[this.live++]!;
    else {
      let old = 0;
      for (let i = 1; i < 24; i++) { const k = (Math.random() * this.live) | 0; if (this.list[k]!.age / this.list[k]!.life > this.list[old]!.age / this.list[old]!.life) old = k; }
      s = this.list[old]!;
    }
    s.x = at.x; s.y = at.y; s.z = at.z; s.vx = vx; s.vy = vy; s.vz = vz;
    s.q.setFromEuler(de.set(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3));
    s.spin.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(26);
    s.size = (o.size ?? 0.09) * (0.6 + Math.random() * 0.8);
    s.life = (o.life ?? 2.6) * (0.7 + Math.random() * 0.6);
    s.age = 0; s.floor = o.floor ?? -99; s.weight = o.weight ?? 1; s.shine = o.shine ?? 0; s.resting = false;
    const k = 0.93 + Math.random() * 0.12;
    s.r = lin(c[0]) * k; s.g = lin(c[1]) * k; s.b = lin(c[2]) * k;
  }

  burst(at: Vec3, dir: Vec3, count: number, speed: number, spread: number, c: Rgb | readonly Rgb[], o: ScrapOptions = {}): void {
    for (let i = 0; i < count; i++) {
      const s = speed * (0.35 + Math.random() * 0.9);
      const colour = typeof c[0] === 'number' ? (c as Rgb) : (c as readonly Rgb[])[(Math.random() * c.length) | 0]!;
      this.add(at,
        dir.x * s + (Math.random() - 0.5) * 2 * spread, dir.y * s + (Math.random() - 0.5) * 2 * spread, dir.z * s + (Math.random() - 0.5) * 2 * spread, colour, o);
    }
  }

  step(dt: number, wind: Vec3): void {
    const D = this.data;
    for (let i = 0; i < this.live; i++) {
      let s = this.list[i]!;
      s.age += dt;
      while (s.age >= s.life) {
        // Swap the last live one in, so the block stays packed.
        const last = --this.live;
        if (i >= last) { s = null!; break; }
        const keep = this.list[last]!;
        this.list[last] = s; this.list[i] = keep; s = keep;
        s.age += dt;
      }
      if (!s) break;
      if (!s.resting) {
        const drag = Math.exp(-(3.4 / s.weight) * dt);
        s.vx = wind.x * 0.6 + (s.vx - wind.x * 0.6) * drag;
        s.vz = wind.z * 0.6 + (s.vz - wind.z * 0.6) * drag;
        s.vy = (s.vy - 9.5 * dt) * Math.exp(-(2.6 / s.weight) * dt);
        s.x += (s.vx + Math.sin(s.age * 9 + i) * 0.5) * dt; s.y += s.vy * dt; s.z += (s.vz + Math.cos(s.age * 8 + i) * 0.5) * dt;
        const a = s.spin.length() * dt * Math.exp(-s.age * 0.8);
        if (a > 1e-4) { dq.setFromAxisAngle(s.spin.clone().normalize(), a); s.q.premultiply(dq); }
        if (s.y < s.floor + 0.015 && s.vy < 0) {
          s.y = s.floor + 0.015 + Math.random() * 0.01;
          s.resting = true;
          de.setFromQuaternion(s.q, 'YXZ'); de.x = (Math.random() - 0.5) * 0.3; de.z = (Math.random() - 0.5) * 0.3;
          s.q.setFromEuler(de);
        }
      }
      const shrink = Math.min(1, (s.life - s.age) * 3);
      const j = i * STRIDE;
      D[j] = s.x; D[j + 1] = s.y; D[j + 2] = s.z; D[j + 3] = s.size * shrink;
      D[j + 4] = s.q.x; D[j + 5] = s.q.y; D[j + 6] = s.q.z; D[j + 7] = s.q.w;
      D[j + 8] = s.r; D[j + 9] = s.g; D[j + 10] = s.b; D[j + 11] = s.shine;
    }
    this.commit(this.live);
  }
}

// ------------------------------------------------------------------ puffs

/** Silhouettes a puff can be cut to. */
export const Cut = { cloud: 0, star: 1, ring: 2, drop: 3, smoke: 4 } as const;

interface Puff {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  from: number; to: number; age: number; life: number; roll: number; spin: number; cut: number; lift: number; drift: number;
  r: number; g: number; b: number; r2: number; g2: number; b2: number;
}

export interface PuffOptions {
  from?: number; to?: number; life?: number; cut?: number; lift?: number; drift?: number; end?: Rgb; spin?: number; glow?: number;
}

/** Cut-out smoke: flat paper shapes that swell, turn and shrink instead of blurring away. */
export class Puffs extends Pool {
  private readonly list: Puff[];
  private live = 0;
  clear(): void { this.live = 0; this.commit(0); }

  constructor(world: PaperWorld, capacity: number) {
    const m = new MeshBasicNodeMaterial() as unknown as Node;
    const at = attribute('iAt', 'vec4') as Node, look = attribute('iLook', 'vec4') as Node, col = attribute('iColour', 'vec4') as Node;
    m.positionNode = Fn(() => {
      const c = look.x.cos(), s = look.x.sin();
      const p = (positionLocal as Node).xy;
      const r = vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c))).mul(at.w).mul(smoothstep(0.7, 2.6, at.xyz.sub(cameraPosition).length()));
      const right = (cameraWorldMatrix as Node).element(0).xyz, up = (cameraWorldMatrix as Node).element(1).xyz;
      return at.xyz.add(right.mul(r.x)).add(up.mul(r.y));
    })();
    const vLook = varying(look) as Node, vCol = varying(col) as Node;
    const p = uv() as Node;
    const cut = Fn(() => {
      const r = p.length(), a = p.y.atan(p.x);
      // Clouds and smoke billow in a few uneven lobes.
      const cloud = float(0.6).add(a.mul(2.5).add(vLook.z.mul(5)).sin().abs().mul(0.26)).add(a.mul(3.5).add(vLook.z.mul(2)).sin().abs().mul(0.13)).sub(r);
      const spikes = float(0.34).add(a.mul(4).add(vLook.z).cos().abs().pow(5).mul(0.66));
      const star = spikes.sub(r);
      const ring = float(0.98).sub(r).min(r.sub(float(0.98).sub(vLook.w)));
      const drop = float(0.9).sub(r);
      const k = vLook.y;
      return k.lessThan(0.5).select(cloud, k.lessThan(1.5).select(star, k.lessThan(2.5).select(ring, k.lessThan(3.5).select(drop, cloud))));
    })();
    // A pale cut edge and a two-tone fold keep the shapes reading as card.
    const edge = float(1).sub(smoothstep(0.035, 0.07, cut));
    const fold = p.x.mul(vLook.z.cos()).add(p.y.mul(vLook.z.sin())).greaterThan(0).select(1.0, 0.86);
    m.colorNode = vec4(mix(vCol.rgb.mul(fold), vCol.rgb.mul(0.55).add(0.45), edge.mul(vCol.w)), 1);
    m.maskNode = (cut as Node).greaterThan(0);
    m.fog = true;
    super(unitQuad(), ['iAt', 'iLook', 'iColour'], capacity, m, 'puffs');
    void world;
    this.list = Array.from({ length: capacity }, () => ({
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, from: 0, to: 0, age: 0, life: 0, roll: 0, spin: 0, cut: 0, lift: 0, drift: 0,
      r: 0, g: 0, b: 0, r2: 0, g2: 0, b2: 0,
    }));
  }

  add(at: Vec3, vx: number, vy: number, vz: number, c: Rgb, o: PuffOptions = {}): void {
    const p = this.live < this.capacity ? this.list[this.live++]! : this.list[(Math.random() * this.live) | 0]!;
    p.x = at.x; p.y = at.y; p.z = at.z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.from = o.from ?? 0.05; p.to = o.to ?? 0.3; p.age = 0; p.life = (o.life ?? 0.5) * (0.8 + Math.random() * 0.4);
    p.roll = Math.random() * 6.28; p.spin = (o.spin ?? 1.4) * (Math.random() - 0.5) * 2; p.cut = o.cut ?? Cut.cloud;
    p.lift = o.lift ?? 0; p.drift = o.drift ?? 0.6;
    const g = o.glow ?? 1, end = o.end ?? c;
    p.r = lin(c[0]) * g; p.g = lin(c[1]) * g; p.b = lin(c[2]) * g;
    p.r2 = lin(end[0]); p.g2 = lin(end[1]); p.b2 = lin(end[2]);
  }

  step(dt: number, wind: Vec3): void {
    const D = this.data;
    let n = 0;
    for (let i = 0; i < this.live; i++) {
      const p = this.list[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        const last = --this.live;
        this.list[i] = this.list[last]!; this.list[last] = p;
        i--;
        continue;
      }
      const k = p.age / p.life;
      const drag = Math.exp(-4 * dt);
      p.vx *= drag; p.vz *= drag; p.vy = p.vy * drag + p.lift * dt;
      p.x += (p.vx + wind.x * p.drift * k) * dt; p.y += p.vy * dt; p.z += (p.vz + wind.z * p.drift * k) * dt;
      p.roll += p.spin * dt;
      const grow = p.from + (p.to - p.from) * (1 - (1 - k) ** 3);
      const size = p.cut === Cut.ring ? grow : grow * Math.min(1, (1 - k) * 2.6);
      const j = n * STRIDE;
      D[j] = p.x; D[j + 1] = p.y; D[j + 2] = p.z; D[j + 3] = size;
      D[j + 4] = p.roll; D[j + 5] = p.cut; D[j + 6] = (i * 1.7) % 6.28; D[j + 7] = 0.3 * (1 - k) ** 1.5;
      const t = clamp01(k * 1.8);
      D[j + 8] = p.r + (p.r2 - p.r) * t; D[j + 9] = p.g + (p.g2 - p.g) * t; D[j + 10] = p.b + (p.b2 - p.b) * t; D[j + 11] = p.cut === Cut.star ? 0 : p.cut === Cut.smoke ? 0.22 : 0.7;
      n++;
    }
    this.commit(n);
  }
}

// ------------------------------------------------------------------ streaks

interface Streak {
  ax: number; ay: number; az: number; bx: number; by: number; bz: number;
  width: number; age: number; life: number; r: number; g: number; b: number;
  /** Metres per second along the path; 0 means the whole line shows at once and thins out. */
  speed: number; length: number; reach: number;
}

/** Camera-facing ribbons: tracers, needle trails, wing-tip lines and the dashes of a throw arc. */
export class Streaks extends Pool {
  private readonly list: Streak[];
  private live = 0;
  clear(): void { this.live = 0; this.commit(0); }
  private now = 0;

  constructor(capacity: number) {
    const m = new MeshBasicNodeMaterial() as unknown as Node;
    const a = attribute('iA', 'vec4') as Node, b = attribute('iB', 'vec4') as Node, col = attribute('iColour', 'vec4') as Node;
    m.positionNode = Fn(() => {
      const t = (positionLocal as Node).x.mul(0.5).add(0.5), side = (positionLocal as Node).y;
      const p = mix(a.xyz, b.xyz, t);
      const along = b.xyz.sub(a.xyz).add(vec3(1e-5, 0, 0)).normalize();
      const view = (cameraPosition as Node).sub(p);
      const across = (cross as Node)(along, view.normalize()).normalize();
      // Never thinner than about a pixel and a half.
      const w = max(mix(a.w, b.w, t), view.length().mul(0.0011));
      return p.add(across.mul(side.mul(w)));
    })();
    m.colorNode = varying(vec4(col.rgb, 1));
    m.opacityNode = varying(col.w);
    m.transparent = true;
    m.depthWrite = false;
    m.side = DoubleSide;
    super(unitQuad(), ['iA', 'iB', 'iColour'], capacity, m, 'streaks');
    this.mesh.renderOrder = 3;
    this.list = Array.from({ length: capacity }, () => ({ ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, width: 0, age: 0, life: 0, r: 0, g: 0, b: 0, speed: 0, length: 0, reach: 0 }));
  }

  add(a: Vec3, b: Vec3, c: Rgb, width: number, life: number, speed = 0, length = 2): void {
    const s = this.live < this.capacity ? this.list[this.live++]! : this.list[(Math.random() * this.live) | 0]!;
    s.ax = a.x; s.ay = a.y; s.az = a.z; s.bx = b.x; s.by = b.y; s.bz = b.z;
    s.reach = Math.max(0.01, hypot(b.x - a.x, b.y - a.y, b.z - a.z));
    s.width = width; s.age = 0; s.speed = speed; s.length = length;
    s.life = speed > 0 ? (s.reach + length) / speed : life;
    s.r = lin(c[0]); s.g = lin(c[1]); s.b = lin(c[2]);
  }

  private write(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number, r: number, g: number, b: number, o: number): void {
    if (this.now >= this.capacity) return;
    const j = this.now++ * STRIDE, D = this.data;
    D[j] = ax; D[j + 1] = ay; D[j + 2] = az; D[j + 3] = aw;
    D[j + 4] = bx; D[j + 5] = by; D[j + 6] = bz; D[j + 7] = bw;
    D[j + 8] = r; D[j + 9] = g; D[j + 10] = b; D[j + 11] = o;
  }

  step(dt: number): void {
    this.now = 0;
    for (let i = 0; i < this.live; i++) {
      const s = this.list[i]!;
      // Drawn at least once before it can expire, however long the frame took.
      const k = s.age / s.life;
      if (k >= 1) {
        const last = --this.live;
        this.list[i] = this.list[last]!; this.list[last] = s;
        i--;
        continue;
      }
      if (s.speed > 0) {
        const head = s.age * s.speed + s.length, tail = head - s.length;
        const t0 = clamp01(tail / s.reach), t1 = clamp01(head / s.reach);
        const dx = s.bx - s.ax, dy = s.by - s.ay, dz = s.bz - s.az;
        this.write(s.ax + dx * t0, s.ay + dy * t0, s.az + dz * t0, s.width * 0.25, s.ax + dx * t1, s.ay + dy * t1, s.az + dz * t1, s.width, s.r, s.g, s.b, 1);
      } else {
        const f = 1 - k;
        this.write(s.ax, s.ay, s.az, s.width * f, s.bx, s.by, s.bz, s.width * f, s.r, s.g, s.b, Math.min(1, f * 1.5));
      }
      s.age += dt;
    }
  }

  /** A line that exists for this frame only. Call after `step`. */
  dash(a: Vec3, b: Vec3, c: Rgb, width: number, opacity = 1): void {
    this.write(a.x, a.y, a.z, width, b.x, b.y, b.z, width, lin(c[0]), lin(c[1]), lin(c[2]), opacity);
  }

  flush(): void { this.commit(this.now); }
}

// ------------------------------------------------------------------ marks

export const Mark = { hole: 0, staple: 1, band: 2, splat: 3, needle: 4 } as const;

/** Marks left on surfaces. The oldest is reused when the block is full. */
export class Marks extends Pool {
  private next = 0;
  private used = 0;
  private dirty = false;
  private readonly born: Float32Array;
  private clock = 0;
  clear(): void { this.next = this.used = 0; this.commit(0); }

  constructor(capacity: number) {
    const m = new MeshBasicNodeMaterial() as unknown as Node;
    const at = attribute('iAt', 'vec4') as Node, turn = attribute('iTurn', 'vec4') as Node, look = varying(attribute('iLook', 'vec4')) as Node;
    const rotate = (v: Node): Node => v.add((cross as Node)(turn.xyz, (cross as Node)(turn.xyz, v).add(v.mul(turn.w))).mul(2));
    m.positionNode = rotate(positionLocal as Node).mul(at.w).add(at.xyz);
    const p = uv() as Node;
    const box = (c: Node, h: Node): Node => { const d = p.sub(c).abs().sub(h); return max(d.x, d.y).negate(); };
    const shape = Fn(() => {
      const r = p.length(), a = p.y.atan(p.x), k = look.x;
      const hole = float(0.8).sub(r);
      const staple = max(box(vec2(0, 0), vec2(0.78, 0.13)), max(box(vec2(-0.7, 0), vec2(0.12, 0.26)), box(vec2(0.7, 0), vec2(0.12, 0.26))));
      const loop = float(0.17).sub(vec2(p.x, p.y.mul(1.7)).length().sub(0.72).abs());
      const splat = float(0.62).add(a.mul(5).add(look.y).sin().mul(0.13)).add(a.mul(9).add(look.y.mul(2.3)).sin().mul(0.12)).sub(r);
      const needle = max(float(0.16).sub(r), min(float(0.05).sub(p.y.add(p.x.mul(look.y.sin())).abs()), float(0.7).sub(r)));
      return k.lessThan(0.5).select(hole, k.lessThan(1.5).select(staple, k.lessThan(2.5).select(loop, k.lessThan(3.5).select(splat, needle))));
    })() as Node;
    const dark = vec3(0.012, 0.02, 0.035);
    const rim = smoothstep(0.0, 0.16, shape);
    const wax = mix(vec3(0.62, 0.17, 0.09), vec3(0.9, 0.42, 0.2), smoothstep(0.05, 0.4, shape));
    const steel = mix(vec3(0.16, 0.2, 0.24), vec3(0.62, 0.68, 0.72), rim);
    const k = look.x;
    const colour = k.lessThan(0.5).select(mix(vec3(0.95, 0.88, 0.78), dark, rim), k.lessThan(1.5).select(steel, k.lessThan(2.5).select(vec3(0.72, 0.24, 0.15), k.lessThan(3.5).select(wax, dark))));
    m.colorNode = vec4(colour, 1);
    m.maskNode = shape.greaterThan(0);
    m.side = DoubleSide;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
    super(unitQuad(), ['iAt', 'iTurn', 'iLook'], capacity, m, 'marks');
    this.born = new Float32Array(capacity);
  }

  add(at: Vec3, normal: Vec3, size: number, kind: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.used = Math.max(this.used, i + 1);
    const j = i * STRIDE, D = this.data;
    const lift = 0.006 + (i % 7) * 0.0006;
    D[j] = at.x + normal.x * lift; D[j + 1] = at.y + normal.y * lift; D[j + 2] = at.z + normal.z * lift; D[j + 3] = size;
    dq.setFromUnitVectors(Z, N.set(normal.x, normal.y, normal.z));
    dq.multiply(spinQ.setFromAxisAngle(Z, Math.random() * 6.28));
    D[j + 4] = dq.x; D[j + 5] = dq.y; D[j + 6] = dq.z; D[j + 7] = dq.w;
    D[j + 8] = kind; D[j + 9] = Math.random() * 6.28;
    this.born[i] = this.clock;
    this.dirty = true;
  }

  step(dt: number): void {
    this.clock += dt;
    if (!this.dirty) return;
    this.dirty = false;
    this.commit(this.used);
  }
}

const Z = new Vector3(0, 0, 1);
const N = new Vector3();
const spinQ = new Quaternion();
