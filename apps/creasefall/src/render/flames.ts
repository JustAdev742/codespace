import { BufferAttribute, DoubleSide, MeshBasicNodeMaterial } from 'three/webgpu';
import type { Vector3 } from 'three/webgpu';
import { Fn, attribute, cameraPosition, float, mix, positionLocal, smoothstep, uniform, uv, varying, vec3, vec4 } from 'three/tsl';
import { BALANCE, DT, STOCKS } from '../config/balance.ts';
import { clamp01, hypot, lerp } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Piece } from '../sim/build.ts';
import { pieceSheets } from '../sim/pieceShapes.ts';
import type { Sim } from '../sim/sim.ts';
import { PAPER, hex } from './palette.ts';
import type { Node, PaperWorld } from './paper.ts';
import { Cut, Pool, STRIDE } from './particles.ts';
import type { Puffs } from './particles.ts';

/** The three papers a flame is cut from, hottest first. */
const HOT = hex('#ffe59a'), MID = hex('#ff9a35'), COOL = hex('#e4431c');
const SMOKE = hex('#4a4a52'), HAZE = hex('#a59a92');
const lin = (c: readonly [number, number, number], k: number): Node => vec3(c[0] ** 2.2 * k, c[1] ** 2.2 * k, c[2] ** 2.2 * k) as Node;

/** One tongue: two folded strips set crosswise, wide low down and pointed at the top. */
function tongue(): Record<string, BufferAttribute> {
  const rows: ReadonlyArray<readonly [y: number, half: number]> = [[0, 0.3], [0.3, 0.46], [0.66, 0.27], [1, 0]];
  const pos: number[] = [], tex: number[] = [];
  for (const turn of [0, 1]) {
    const put = (x: number, y: number, fold: number): void => {
      const z = (1 - Math.abs(x) * 2) * fold;
      if (turn) pos.push(-z, y, x); else pos.push(x, y, z);
      tex.push(x === 0 ? 0 : Math.sign(x), y);
    };
    for (let i = 0; i + 1 < rows.length; i++) {
      const [y0, a] = rows[i]!, [y1, b] = rows[i + 1]!;
      for (const s of [-1, 1]) {
        put(0, y0, 0.15); put(s * a, y0, 0.15); put(0, y1, 0.15);
        if (b > 0) { put(s * a, y0, 0.15); put(s * b, y1, 0.15); put(0, y1, 0.15); }
      }
    }
  }
  return { position: new BufferAttribute(new Float32Array(pos), 3), uv: new BufferAttribute(new Float32Array(tex), 2) };
}

const hash = (n: number): number => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };

/**
 * Every flame in the world in one draw call. A tongue knows when it rises and when it dies, so a fire
 * only costs work when it spreads. The shader does the flickering and leans all of them with the wind.
 */
export class Flames extends Pool {
  private readonly now = uniform(0) as Node;
  private standing = 0;
  private seen = '';
  /** Places smoke can rise from, refreshed with the flames. */
  private readonly vents: Vec3[] = [];
  private owed = 0;
  private sparks = 0;

  constructor(world: PaperWorld, capacity: number) {
    const m = new MeshBasicNodeMaterial() as unknown as Node;
    const now = uniform(0) as Node;
    const at = attribute('iAt', 'vec4') as Node, look = attribute('iLook', 'vec4') as Node, more = attribute('iMore', 'vec4') as Node;
    m.positionNode = Fn(() => {
      const p = positionLocal as Node, seed = look.y.mul(6.2832), y = p.y;
      const life = smoothstep(look.z, look.z.add(0.35), now).mul(float(1).sub(smoothstep(look.w.sub(0.55), look.w, now))) as Node;
      const near = smoothstep(1.1, 3, at.xyz.sub(cameraPosition).length()) as Node;
      const flick = now.mul(more.y.mul(5).add(9)).add(seed.mul(3)).sin().mul(0.17).add(now.mul(21).add(seed.mul(7)).sin().mul(0.08)).add(0.86) as Node;
      const tall = at.w.mul(flick).mul(life).mul(near) as Node, wide = at.w.mul(near).mul(more.x).mul(life.mul(0.6).add(0.4).mul(life.greaterThan(0.01).select(1, 0))) as Node;
      const c = look.x.cos(), s = look.x.sin();
      const wobble = now.mul(6.3).add(seed.mul(5)).add(y.mul(3.4)).sin().mul(y).mul(0.13).mul(at.w) as Node;
      const x = p.x.mul(wide).add(wobble) as Node, z = p.z.mul(wide) as Node;
      const lean = y.mul(y).mul(tall).mul(0.19) as Node;
      return at.xyz.add(vec3(x.mul(c).add(z.mul(s)).add(world.wind.x.mul(lean)), y.mul(tall), z.mul(c).sub(x.mul(s)).add(world.wind.y.mul(lean))));
    })();
    const p = uv() as Node, heat = varying(more.z) as Node, lick = varying(now.mul(8).add(look.y.mul(40)).sin().mul(0.05)) as Node;
    // Three flat papers one over the other, each with a crease down its middle.
    const h = p.y.add(p.x.abs().mul(0.24)).add(lick).sub(heat.mul(0.16)) as Node;
    const side = p.x.greaterThan(0).select(1, 0.82) as Node;
    m.colorNode = vec4(mix(mix(lin(HOT, 1.7), lin(MID, 1.55), h.greaterThan(0.28).select(1, 0)) as Node, lin(COOL, 1.35), h.greaterThan(0.62).select(1, 0)).mul(side), 1);
    m.side = DoubleSide;
    m.fog = true;
    super(tongue(), ['iAt', 'iLook', 'iMore'], capacity, m, 'flames');
    this.now = now;
  }

  clear(): void { this.seen = ''; this.standing = 0; this.vents.length = 0; }

  private put(n: number, x: number, y: number, z: number, size: number, seed: number, from: number, to: number, wide = 0.62): number {
    if (n >= this.capacity) return n;
    const j = n * STRIDE, D = this.data;
    D[j] = x; D[j + 1] = y; D[j + 2] = z; D[j + 3] = size;
    D[j + 4] = seed * 6.2832; D[j + 5] = seed; D[j + 6] = from; D[j + 7] = to;
    D[j + 8] = wide; D[j + 9] = (seed * 7.3) % 1; D[j + 10] = (seed * 3.7) % 1; D[j + 11] = 0;
    return n + 1;
  }

  /** Draws one tongue under the ground, so the first fire does not wait for a shader. */
  warm(): void { this.commit(this.put(0, 0, -60, 0, 0.5, 0.5, -1, 1e6)); this.seen = ''; }

  private rebuild(sim: Sim): number {
    const { fire, level } = sim, C = BALANCE.fire.cell;
    let n = 0;
    this.vents.length = 0;
    for (const i of fire.burning) {
      const x = fire.xOf(i), z = fire.zOf(i), lit = fire.since[i]! * DT;
      this.vents.push({ x, y: fire.ground[i]! + 0.7, z });
      for (let k = 0; k < 5; k++) {
        const a = hash(i * 7.1 + k * 3.3), b = hash(i * 3.7 + k * 5.9), c = hash(i * 1.3 + k * 9.7);
        const px = x + (a - 0.5) * C * 1.1, pz = z + (b - 0.5) * C * 1.1, from = lit + k * 0.32 + c * 0.7;
        n = this.put(n, px, level.heightAt(px, pz) - 0.05, pz, 0.6 + c * 0.75, (a + b * 0.7) % 1, from, Math.min(lit + BALANCE.fire.grassBurn + 0.4, from + 4.6 + b * 3));
      }
    }
    for (const p of fire.pieces) { this.vents.push({ x: p.x, y: p.y + (p.kind === 2 ? 0.5 : 2.6), z: p.z }); n = this.onPiece(n, p); }
    return n;
  }

  /** Tongues along the edges first and further in as the piece turns to ash. */
  private onPiece(n: number, p: Piece): number {
    const sheets = pieceSheets(p.kind, p.cut), burn = STOCKS[p.stock].burn, lit = p.litAt * DT, end = lit + (1 - p.char) * burn;
    const cs = Math.cos(p.yaw), sn = Math.sin(p.yaw), count = p.kind === 3 ? 20 : 17;
    for (let k = 0; k < count; k++) {
      const s = sheets[(k + (p.id % 3)) % sheets.length]!, q = p.id * 0.71 + k;
      let u = hash(q * 1.7), v = hash(q * 2.9);
      // Two in three start right on an edge.
      if (k % 3) { const e = hash(q * 4.1); if (e < 0.3) u = 0.02; else if (e < 0.6) u = 0.98; else if (e < 0.85) v = 0.98; else v = 0.02; }
      const [a, b, c, d] = s.length >= 4 ? [s[0]!, s[1]!, s[2]!, s[3]!] : [s[0]!, s[1]!, s[2]!, s[2]!];
      const at = (i: 0 | 1 | 2): number => (a[i]! * (1 - u) + b[i]! * u) * (1 - v) + (d[i]! * (1 - u) + c[i]! * u) * v;
      const x = at(0), y = at(1), z = at(2), inner = Math.min(u, 1 - u, v, 1 - v) * 2;
      const from = lit + Math.max(0, inner * 0.7 - p.char) * burn + hash(q * 5.3) * 0.5;
      n = this.put(n, p.x + x * cs + z * sn, p.y + y - 0.08, p.z - x * sn + z * cs, 0.55 + hash(q * 6.7) * 0.65, hash(q * 8.9), from, Math.min(end + 0.3, from + burn * 0.55 + 0.6), 0.7);
    }
    return n;
  }

  update(sim: Sim, alpha: number, dt: number, puffs: Puffs, eye: Vector3): void {
    const now = (sim.tick - 1 + alpha) * DT, { fire } = sim;
    this.now.value = now;
    const key = `${fire.version}/${fire.pieces.size}/${fire.pieces.size ? sim.folds.version : 0}`;
    const changed = key !== this.seen;
    if (changed) { this.seen = key; this.standing = this.rebuild(sim); }
    let n = this.standing;
    for (const f of sim.fighters) {
      if (f.alight <= 0 || !f.alive) continue;
      const x = lerp(f.prevPos.x, f.pos.x, alpha), y = lerp(f.prevPos.y, f.pos.y, alpha), z = lerp(f.prevPos.z, f.pos.z, alpha);
      for (let k = 0; k < 7; k++) {
        const a = k * 0.9 + f.id, r = 0.2;
        n = this.put(n, x + Math.sin(a) * r, y + (0.1 + (k % 4) * 0.3) * (f.height / 1.8), z + Math.cos(a) * r, 0.42 + (k % 3) * 0.12, hash(k + f.id * 3.1), now - 1, now + 2, 0.66);
      }
    }
    if (n > this.standing || changed || this.mesh.visible !== n > 0) this.commit(n);
    this.smoke(dt, sim, puffs, eye);
  }

  /** Smoke and sparks. A big fire smokes more, but never more than the eye can use. */
  private smoke(dt: number, sim: Sim, puffs: Puffs, eye: Vector3): void {
    const { vents } = this, count = vents.length;
    if (count === 0) { this.owed = this.sparks = 0; return; }
    const pick = (): Vec3 | null => {
      const v = vents[(Math.random() * count) | 0]!;
      return hypot(v.x - eye.x, v.z - eye.z) < 120 ? v : null;
    };
    const { wind } = sim, r = (): number => Math.random() * 2 - 1;
    this.owed += dt * Math.min(30, 5 + count * 0.9);
    while (this.owed > 1) {
      this.owed--;
      const v = pick();
      if (v) puffs.add({ x: v.x + r(), y: v.y + Math.random() * 0.5, z: v.z + r() }, wind.x * 0.4 + r() * 0.3, 1.8, wind.z * 0.4 + r() * 0.3, SMOKE, { cut: Cut.smoke, from: 0.16, to: 0.8 + Math.random() * 0.9, life: 3, end: HAZE, lift: 7.5, drift: 1.25, spin: 0.5 });
    }
    this.sparks += dt * Math.min(26, 4 + count);
    while (this.sparks > 1) {
      this.sparks--;
      const v = pick();
      if (v) puffs.add({ x: v.x + r(), y: v.y + r() * 0.4, z: v.z + r() }, wind.x * 0.5 + r() * 1.2, 2 + Math.random() * 2, wind.z * 0.5 + r() * 1.2, HOT, { from: 0.05, to: 0.015, life: 1.5, cut: Cut.drop, lift: 9, drift: 1.6, end: PAPER.brick, glow: 1.8 });
    }
  }

  /** How loudly fire can be heard here, 0-1, and where it comes from. */
  heard(ear: Vec3): { loud: number; at: Vec3 } {
    let sum = 0, x = 0, y = 0, z = 0;
    for (const v of this.vents) {
      const w = 1 / (1 + ((v.x - ear.x) ** 2 + (v.y - ear.y) ** 2 + (v.z - ear.z) ** 2) / 30);
      sum += w; x += v.x * w; y += v.y * w; z += v.z * w;
    }
    const k = Math.max(sum, 1e-6);
    return { loud: clamp01(Math.sqrt(sum) * 0.62), at: { x: x / k, y: y / k, z: z / k } };
  }
}
