// Builds the proving ground once and hands the same triangles to the physics world and the renderer.
import * as THREE from 'three';
import { surfaces, type SurfaceName, type World } from 'shunt-physics';
import { COURSE, COURSE_HALF, CRASH_LANE, BLOCKS, GRAVEL, HILL, JUMP, LAMPS, MUD, POLE, ROUGH, SKIDPAD, STRIP, WALL, WET, fbm, noise, sampleLoop, smooth, type Sample } from './layout';

const sid = (n: SurfaceName): number => surfaces.indexOf(n);

/** Triangle collector. Colour carries (wear, wetness, kind) for the road shader. */
class Soup {
  pos: number[] = []; idx: number[] = []; col: number[] = []; surf: number[] = [];
  v(x: number, y: number, z: number, c: readonly number[] = [0, 0, 0]): number { this.pos.push(x, y, z); this.col.push(c[0], c[1], c[2]); return this.pos.length / 3 - 1; }
  /** Two triangles; a, b, c, d counter-clockwise seen from outside. */
  quad(a: number, b: number, c: number, d: number, s: number): void { this.idx.push(a, b, c, a, c, d); this.surf.push(s, s); }
  geometry(): THREE.BufferGeometry { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3)); g.setIndex(this.idx); g.computeVertexNormals(); return g; }
}

export const FIELD = { x0: -720, z0: -760, nx: 361, nz: 331, cell: 4 };

export class Ground {
  readonly course: Sample[]; readonly road = new Soup(); readonly paint = new Soup(); readonly kerb = new Soup(); readonly block = new Soup();
  /** Posts and buildings: drawn by the scenery, solid here. */
  readonly solid = new Soup();
  readonly heights: Float32Array; readonly surf: Uint8Array;

  constructor() {
    this.course = sampleLoop(COURSE, 3);
    // Terrain: flat around the facilities, hills beyond, graded to meet the course.
    const { nx, nz, cell, x0, z0 } = FIELD; this.heights = new Float32Array(nx * nz); this.surf = new Uint8Array((nx - 1) * (nz - 1));
    const near = this.nearest();
    for (let j = 0; j < nz; ++j) for (let i = 0; i < nx; ++i) this.heights[j * nx + i] = this.terrain(x0 + i * cell, z0 + j * cell, near);
    for (let j = 0; j < nz - 1; ++j) for (let i = 0; i < nx - 1; ++i) { const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell; let s = sid('grass'); if (Math.abs(x - GRAVEL.x) < GRAVEL.hx && Math.abs(z - GRAVEL.z) < GRAVEL.hz) s = sid('gravel'); this.surf[j * (nx - 1) + i] = s; }
    this.build();
  }

  private nearest(): (x: number, z: number) => { d: number; y: number } {
    const cs = 40, grid = new Map<number, number[]>(), key = (a: number, b: number) => (a + 512) * 4096 + b + 512;
    this.course.forEach((p, i) => { const a = Math.floor(p.x / cs), b = Math.floor(p.z / cs); for (let u = -1; u <= 1; ++u) for (let v = -1; v <= 1; ++v) { const k = key(a + u, b + v); let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(i); } });
    return (x, z) => { const l = grid.get(key(Math.floor(x / cs), Math.floor(z / cs))); let d = 1e9, y = 0, wy = 0, ws = 0; if (l) for (const i of l) { const p = this.course[i], q = Math.hypot(p.x - x, p.z - z); if (q < d) d = q; const w = 1 / (1 + q * q * q * q * 0.02); wy += w * p.y; ws += w; } if (ws) y = wy / ws; return { d, y }; };
  }
  private terrain(x: number, z: number, near: (x: number, z: number) => { d: number; y: number }): number {
    const out = Math.max(-505 - x, x - 480, -72 - z, z - 235, 0);
    let h = -0.05 + smooth(0, 170, out) * (4 + 26 * fbm(x * 0.0055 + 3, z * 0.0055) - 6) + smooth(120, 420, out) * 30 * fbm(x * 0.004, z * 0.004 + 7) + smooth(0, 40, out) * 0.5 * (noise(x * 0.07, z * 0.07) - 0.5);
    const n = near(x, z); if (n.d < 45) { const w = smooth(COURSE_HALF + 3, 40, n.d); h = n.y - 0.10 - 0.5 * smooth(COURSE_HALF + 1.5, COURSE_HALF + 9, n.d) * (1 - w) + (h - n.y + 0.10) * w; }
    // Mud pit bowl and hill mound.
    if (Math.abs(x - MUD.x) < MUD.hx - 0.1 && Math.abs(z - MUD.z) < MUD.hz - 0.1) h -= 1.2;    // the pit's edges lie on terrain vertices, so no gap opens
    const zc = HILL.z0 + HILL.lane * 1.5, dz = Math.max(0, Math.abs(z - zc) - HILL.lane * 1.5 - 1), dx = Math.max(0, x - HILL.top); if (x > HILL.x - 2) { const up = Math.min(1, Math.max(0, (x - HILL.x) / 48)); const m = HILL.height * up * smooth(30, 0, dz) * smooth(46, 0, dx); if (dz > 0 || dx > 0) h = Math.max(h, m - 0.35); else h = Math.min(h, -0.3); }
    return h;
  }
  /** Terrain height without the paved surfaces. */
  height(x: number, z: number): number {
    const { nx, nz, cell, x0, z0 } = FIELD, u = Math.min(nx - 1.001, Math.max(0, (x - x0) / cell)), v = Math.min(nz - 1.001, Math.max(0, (z - z0) / cell)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, H = this.heights, k = j * nx + i;
    return (H[k] * (1 - a) + H[k + 1] * a) * (1 - b) + (H[k + nx] * (1 - a) + H[k + nx + 1] * a) * b;
  }

  // ---- pieces ---------------------------------------------------------------------------
  private strip(x0: number, x1: number, z: number, half: number, surface: SurfaceName, y: (x: number, t: number) => number = () => 0, step = 12, across = 4, tint: (x: number, t: number) => readonly number[] = () => [0, 0, 0]): void {
    const R = this.road, n = Math.max(1, Math.round((x1 - x0) / step)), s = sid(surface), prev: number[] = [];
    for (let i = 0; i <= n; ++i) { const x = x0 + ((x1 - x0) * i) / n, row: number[] = [];
      for (let k = -1; k <= across + 1; ++k) { const t = Math.max(-1, Math.min(1, -1 + (2 * k) / across)), edge = k < 0 || k > across, zz = z + t * half + (k < 0 ? -0.9 : k > across ? 0.9 : 0); row.push(R.v(x, y(x, t) - (edge ? 0.12 : 0), zz, tint(x, t))); }
      if (i) for (let k = 0; k < row.length - 1; ++k) R.quad(prev[k], prev[k + 1], row[k + 1], row[k], s); prev.splice(0, prev.length, ...row); }
  }
  private line(x0: number, z0: number, x1: number, z1: number, w: number, y = 0.006, c: readonly number[] = [1, 1, 1]): void {
    const l = Math.hypot(x1 - x0, z1 - z0), nx = (-(z1 - z0) / l) * w * 0.5, nz = ((x1 - x0) / l) * w * 0.5, P = this.paint, a = P.v(x0 - nx, y, z0 - nz, c), b = P.v(x0 + nx, y, z0 + nz, c), d = P.v(x1 + nx, y, z1 + nz, c), e = P.v(x1 - nx, y, z1 - nz, c); P.quad(a, b, d, e, 0);
  }
  private ring(cx: number, cz: number, r: number, w: number, c: readonly number[] = [1, 1, 1], dash = false): void { const n = 3 * Math.ceil(r * 2.2); for (let i = 0; i < n; ++i) { if (dash && i % 18 > 8) continue; const a = (2 * Math.PI * i) / n, b = (2 * Math.PI * (i + 1)) / n; this.line(cx + r * Math.cos(a), cz + r * Math.sin(a), cx + r * Math.cos(b), cz + r * Math.sin(b), w, 0.006, c); } }
  box(x: number, y: number, z: number, hx: number, hy: number, hz: number, c: readonly number[], surface: SurfaceName = 'concrete', yaw = 0, B = this.block): void {
    const cs = Math.cos(yaw), sn = Math.sin(yaw), P = (a: number, b: number, d: number) => B.v(x + a * hx * cs + d * hz * sn, y + b * hy, z - a * hx * sn + d * hz * cs, c), f = (q: number[][]) => { const i = q.map(p => P(p[0], p[1], p[2])); B.quad(i[0], i[1], i[2], i[3], sid(surface)); };
    f([[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]); f([[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]); f([[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]); f([[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]); f([[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]);
  }

  private post(x: number, z: number, r0: number, r1: number, h: number, n = 12): void {
    const S = this.solid, s = sid('metal'), top = S.v(x, h, z), ring = (r: number, y: number) => Array.from({ length: n }, (_, i) => S.v(x + r * Math.cos((2 * Math.PI * i) / n), y, z - r * Math.sin((2 * Math.PI * i) / n))), a = ring(r0, -0.3), b = ring(r1, h);
    for (let i = 0; i < n; ++i) { const j = (i + 1) % n; S.quad(a[i], a[j], b[j], b[i], s); S.idx.push(top, b[i], b[j]); S.surf.push(s); }
  }

  private build(): void {
    this.post(POLE.x, POLE.z, POLE.r, POLE.r, POLE.height, 16); for (let x = LAMPS.x0; x <= LAMPS.x1; x += LAMPS.step) this.post(x, LAMPS.z, LAMPS.r0, LAMPS.r1, LAMPS.height);
    for (const b of BLOCKS) this.box(b.x, b.y, b.z, b.hx, b.hy, b.hz, [0, 0, 0], 'concrete', 0, this.solid);
    // Launch strip with distance marks; the crash wall stands at its east end.
    this.strip(STRIP.x0, STRIP.x1 + 6, STRIP.z, STRIP.half, 'asphalt'); const Y = [1, 0.78, 0.12] as const;
    for (const s of [-1, 1]) this.line(STRIP.x0 + 3, s * (STRIP.half - 0.5), STRIP.x1 - 14, s * (STRIP.half - 0.5), 0.16); for (let x = STRIP.x0 + 10; x < STRIP.x1 - 40; x += 12) this.line(x, 0, x + 4, 0, 0.14);
    this.line(-400, -11.5, -400, 11.5, 0.6); this.line(2.3, -11.5, 2.3, 11.5, 0.4); for (let k = 1; k <= 8; ++k) for (const s of [-1, 1]) this.line(-400 + 50 * k, s * 11, -400 + 50 * k, s * (k % 2 ? 9.5 : 8), 0.3, 0.006, Y);
    for (let k = 0; k < 14; ++k) this.line(WALL.x - 6 - 1.6 * k, -11, WALL.x - 6 - 1.6 * k, 11, 0.5, 0.006, k % 2 ? Y : [0.08, 0.08, 0.08]);
    const wx = WALL.x + WALL.depth / 2; this.box(wx, WALL.height / 2, 0, WALL.depth / 2, WALL.height / 2, WALL.half, [0.62, 0.61, 0.58]); for (const s of [-1, 1]) this.box(wx + 3.5, 1.2, s * 6, 2, 1.2, 1, [0.5, 0.5, 0.48]);
    // Car-to-car lane.
    this.strip(CRASH_LANE.x0, CRASH_LANE.x1, CRASH_LANE.z, CRASH_LANE.half, 'asphalt'); for (const s of [-1, 1]) { this.line(CRASH_LANE.x0 + 2, CRASH_LANE.z + s * 6.6, CRASH_LANE.x1 - 2, CRASH_LANE.z + s * 6.6, 0.14); this.line(CRASH_LANE.x0 + 2, CRASH_LANE.z + s * 1.2, CRASH_LANE.x1 - 2, CRASH_LANE.z + s * 1.2, 0.08, 0.006, Y); }
    for (let k = -4; k <= 4; ++k) this.line(k * 1.2, CRASH_LANE.z - 6, k * 1.2, CRASH_LANE.z + 6, 0.35, 0.006, k & 1 ? [0.9, 0.12, 0.08] : [1, 1, 1]);
    // Jump: curved kicker, gap, landing slope.
    const J = JUMP, up = (x: number) => { const t = (x - (J.lip - J.ramp)) / J.ramp; return t <= 0 ? 0 : J.height * (t < 1 ? 0.35 * t + 0.65 * t * t : 1); }, dn = (x: number) => { const t = (x - (J.lip + J.gap)) / J.land; return J.height * 0.92 * (1 - t) * (1 - t) * (1 + 0.6 * t); };
    this.strip(J.x0, J.lip, J.z, J.half, 'asphalt', x => up(x), 1.6, 2); this.strip(J.lip + J.gap, J.x1, J.z, J.half, 'asphalt', x => (x < J.lip + J.gap + J.land ? dn(x) : 0), 1.6, 2);
    const c1 = [0.55, 0.54, 0.52]; this.side(J.lip - J.ramp, J.lip, J.z, J.half, up, c1, 1); this.side(J.lip + J.gap, J.lip + J.gap + J.land, J.z, J.half, dn, c1, -1); for (const s of [-1, 1]) { this.line(J.x0 + 5, J.z + s * 6.5, J.lip - J.ramp, J.z + s * 6.5, 0.14); this.line(J.lip + J.gap + J.land, J.z + s * 6.5, J.x1 - 2, J.z + s * 6.5, 0.14); }
    this.disc(SKIDPAD.x, SKIDPAD.z, SKIDPAD.r); this.ring(SKIDPAD.x, SKIDPAD.z, 30.5, 0.16); this.ring(SKIDPAD.x, SKIDPAD.z, 15, 0.12, Y); this.ring(SKIDPAD.x, SKIDPAD.z, 50, 0.14, [1, 1, 1], true); this.ring(SKIDPAD.x, SKIDPAD.z, SKIDPAD.r - 1.2, 0.18); this.line(SKIDPAD.x - 2, SKIDPAD.z, SKIDPAD.x + 2, SKIDPAD.z, 0.16); this.line(SKIDPAD.x, SKIDPAD.z - 2, SKIDPAD.x, SKIDPAD.z + 2, 0.16);
    this.strip(-270, CRASH_LANE.x0 + 4, 45, 7, 'asphalt', () => -0.003); this.strip(-272, ROUGH.x0 + 3, ROUGH.z, ROUGH.half, 'asphalt', () => -0.003);
    // Rough road, three lanes: washboard, cobbles, potholes. Then alternating humps that twist the chassis.
    this.strip(ROUGH.x0, ROUGH.x1, ROUGH.z, ROUGH.half, 'concrete', (x, t) => {
      const e = Math.min(smooth(ROUGH.x0, ROUGH.x0 + 8, x), smooth(ROUGH.x1, ROUGH.x1 - 8, x)); if (Math.abs(t) > 0.97) return 0; if (x > ROUGH.x1 - 70) { const s = Math.sin(((x - ROUGH.x1) * Math.PI) / 6.5) * (t < 0 ? 1 : -1); return e * 0.11 * Math.max(0, s) * smooth(0.02, 0.2, Math.abs(t)); }
      if (t < -0.34) return e * 0.022 * Math.sin((x * 2 * Math.PI) / 0.75); if (t < 0.34) return e * 0.022 * (noise(x * 4.1, t * 30) * 2 - 1); const p = noise(x * 0.33, t * 3 + 5); return -e * 0.075 * smooth(0.62, 0.72, p); }, 0.19, 26, () => [0, 0, 1]);
    this.strip(WET.x0, WET.x1, WET.z - WET.half / 2, WET.half / 2, 'asphalt-wet', () => 0, 6, 2, () => [0, 1, 0]); this.strip(WET.x0, WET.x1, WET.z + WET.half / 2 + 0.9, WET.half / 2, 'ice', () => -0.002, 6, 2, () => [0, 0, 0.5]);
    // Test hill: three grades side by side up to a plateau.
    HILL.grades.forEach((g, i) => { const z = HILL.z0 + HILL.lane * (i + 0.5), xt = HILL.top - 40, xb = xt - HILL.height / g, h = (x: number) => HILL.height * smooth3((x - xb) / (xt - xb)); this.strip(HILL.x - 20, HILL.top, z, HILL.lane / 2 - 0.02, i === 1 ? 'concrete' : 'asphalt', x => Math.max(0.01, h(x)), 2, 2, () => [0, 0, i === 1 ? 1 : 0]); if (i) this.box(xb + 4, 0.5, z - HILL.lane / 2, 0.1, 0.5, 0.1, [0.9, 0.5, 0.05]); });
    this.wallTo(HILL);
    // Mud pit: soft bowl with its own fine grid.
    this.course3d(); this.course.length;
  }
  /** Vertical sides below a raised strip. */
  private side(x0: number, x1: number, z: number, half: number, y: (x: number) => number, c: readonly number[], face: number): void {
    const B = this.block, n = Math.ceil((x1 - x0) / 1.6), s = sid('concrete'); for (const sg of [-1, 1]) for (let i = 0; i < n; ++i) { const a = x0 + ((x1 - x0) * i) / n, b = x0 + ((x1 - x0) * (i + 1)) / n, zz = z + sg * (half + 0.02), q = [B.v(a, -0.2, zz, c), B.v(b, -0.2, zz, c), B.v(b, y(b) - 0.02, zz, c), B.v(a, y(a) - 0.02, zz, c)]; if (sg > 0) B.quad(q[0], q[1], q[2], q[3], s); else B.quad(q[1], q[0], q[3], q[2], s); }
    const xe = face > 0 ? x1 : x0, h = y(xe) - 0.02, q = [B.v(xe, -0.2, z - half, c), B.v(xe, -0.2, z + half, c), B.v(xe, h, z + half, c), B.v(xe, h, z - half, c)]; if (face > 0) B.quad(q[1], q[0], q[3], q[2], s); else B.quad(q[0], q[1], q[2], q[3], s);
  }
  private wallTo(h: typeof HILL): void { const B = this.block, s = sid('concrete'), c = [0.5, 0.49, 0.46], n = 40; for (const [z, sg, g] of [[h.z0, -1, h.grades[0]], [h.z0 + 3 * h.lane, 1, h.grades[2]]] as const) { const xt = h.top - 40, xb = xt - h.height / g, y = (x: number) => h.height * smooth3((x - xb) / (xt - xb)); for (let i = 0; i < n; ++i) { const a = h.x - 20 + ((h.top - h.x + 20) * i) / n, b = h.x - 20 + ((h.top - h.x + 20) * (i + 1)) / n, zz = z + sg * 0.88, q = [B.v(a, -0.5, zz, c), B.v(b, -0.5, zz, c), B.v(b, y(b) - 0.11, zz, c), B.v(a, y(a) - 0.11, zz, c)]; if (sg > 0) B.quad(q[0], q[1], q[2], q[3], s); else B.quad(q[1], q[0], q[3], q[2], s); } } }
  private disc(cx: number, cz: number, r: number): void { const R = this.road, s = sid('asphalt'), rings = [0, 12, 24, 36, 48, 60, 72, r, r + 0.9], n = 72; let prev: number[] = []; rings.forEach((q, k) => { const row: number[] = []; for (let i = 0; i <= n; ++i) { const a = (2 * Math.PI * i) / n; row.push(R.v(cx + q * Math.cos(a), k === rings.length - 1 ? -0.12 : 0, cz + q * Math.sin(a))); } if (k) for (let i = 0; i < n; ++i) R.quad(prev[i], prev[i + 1], row[i + 1], row[i], s); prev = row; }); }

  private course3d(): void {
    const C = this.course, n = C.length, R = this.road, K = this.kerb, W = COURSE_HALF, as = sid('asphalt'), rs = sid('rumble'), cross = [-W - 1.6, -W, -W * 0.5, 0, W * 0.5, W, W + 1.6];
    const bank = (i: number) => { let k = 0; for (let j = -6; j <= 6; ++j) k += C[(i + j + n) % n].k; return Math.max(-0.05, Math.min(0.05, (k / 13) * 2.2)); };   // leans into the corner
    const at = (i: number, o: number, dy: number): [number, number, number] => { const p = C[((i % n) + n) % n]; return [p.x - p.tz * o, p.y + bank(((i % n) + n) % n) * o + dy, p.z + p.tx * o]; };     // o > 0 is to the right
    const first: number[] = []; let prev: number[] = [];
    for (let i = 0; i < n; ++i) { const row = cross.map((o, k) => { const e = k === 0 || k === cross.length - 1; const a = at(i, o, e ? -0.22 : 0); return R.v(a[0], a[1], a[2], [Math.abs(o) < W * 0.6 ? 0.5 : 0, 0, 0]); }); if (i) for (let k = 0; k < row.length - 1; ++k) R.quad(prev[k], prev[k + 1], row[k + 1], row[k], as); else first.push(...row); prev = row; }
    for (let k = 0; k < cross.length - 1; ++k) R.quad(prev[k], prev[k + 1], first[k + 1], first[k], as);
    // Edge lines, and red-white kerbs on the inside of each corner and the outside of its exit.
    const line = (i: number, o: number, w: number) => { const P = this.paint, q = [at(i, o - w, 0.008), at(i, o + w, 0.008), at(i + 1, o + w, 0.008), at(i + 1, o - w, 0.008)].map(a => P.v(a[0], a[1], a[2], [1, 1, 1])); P.quad(q[0], q[1], q[2], q[3], 0); };
    for (let i = 0; i < n; ++i) { line(i, -W + 0.35, 0.07); line(i, W - 0.35, 0.07);
      for (const sg of [-1, 1]) { const inside = -sg * C[i].k > 1 / 95, exit = sg * C[(i + n - 8) % n].k > 1 / 60 && Math.abs(C[(i + 3) % n].k) < 1 / 70; if (!inside && !exit) continue;
        for (let m = 0; m < 3; ++m) { const col = (i * 3 + m) % 2 ? [0.78, 0.06, 0.04] : [0.93, 0.92, 0.88]; const mix = (o: number, dy: number, t: number) => { const a = at(i, o, dy), b = at(i + 1, o, dy); return K.v(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, col); };
          const o0 = sg * (W - 0.05), o1 = sg * (W + 0.65), o2 = sg * (W + 1.05), t0 = m / 3, t1 = (m + 1) / 3, a = [mix(o0, 0.004, t0), mix(o1, 0.06, t0), mix(o2, -0.03, t0)], b = [mix(o0, 0.004, t1), mix(o1, 0.06, t1), mix(o2, -0.03, t1)];
          for (let k = 0; k < 2; ++k) if (sg > 0) K.quad(a[k], a[k + 1], b[k + 1], b[k], rs); else K.quad(a[k + 1], a[k], b[k], b[k + 1], rs); } } }
    // Start line.
    const s0 = 24; for (let k = 0; k < 2; ++k) for (let m = 0; m < 14; ++m) { const w = (2 * W - 1) / 14, o = -W + 0.5 + m * w, P = this.paint, a = at(s0, o, 0.009), b = at(s0, o + w, 0.009), p = C[s0], c = (k + m) % 2 ? [1, 1, 1] : [0.05, 0.05, 0.05]; const f = (q: number[], d: number) => P.v(q[0] + p.tx * d, q[1], q[2] + p.tz * d, c); P.quad(f(a, k * 0.7), f(b, k * 0.7), f(b, k * 0.7 + 0.7), f(a, k * 0.7 + 0.7), 0); }
  }

  /** The mud pit has its own fine field so that ruts can form in it. */
  mudField(): { nx: number; nz: number; cell: number; x0: number; z0: number; heights: Float32Array } {
    const cell = 0.5, nx = Math.round((2 * MUD.hx) / cell) + 1, nz = Math.round((2 * MUD.hz) / cell) + 1, x0 = MUD.x - MUD.hx, z0 = MUD.z - MUD.hz, h = new Float32Array(nx * nz);
    for (let j = 0; j < nz; ++j) for (let i = 0; i < nx; ++i) { const x = x0 + i * cell, z = z0 + j * cell, e = Math.min(i, nx - 1 - i, j, nz - 1 - j) * cell, d = smooth(0, 9, e); h[j * nx + i] = -0.03 - d * (0.42 + 0.30 * fbm(x * 0.13, z * 0.13)) + d * 0.10 * (noise(x * 0.8, z * 0.8) - 0.5); }
    return { nx, nz, cell, x0, z0, heights: h };
  }

  addTo(world: World): void {
    for (const s of [this.road, this.kerb, this.block, this.solid]) world.addMesh({ positions: s.pos, indices: s.idx, surfaces: s.surf });
    // Core heightfields run along -z (north), so rows are written south to north.
    const field = (nx: number, nz: number, cell: number, x0: number, z0: number, h: Float32Array, surf: Uint8Array | null, surface: SurfaceName) => { const H = new Float32Array(nx * nz), S = surf ? new Uint8Array((nx - 1) * (nz - 1)) : undefined; for (let j = 0; j < nz; ++j) H.set(h.subarray((nz - 1 - j) * nx, (nz - j) * nx), j * nx); if (S && surf) for (let j = 0; j < nz - 1; ++j) S.set(surf.subarray((nz - 2 - j) * (nx - 1), (nz - 1 - j) * (nx - 1)), j * (nx - 1)); world.addHeightfield({ nx, ny: nz, cell, heights: H, surfaces: S, surface, origin: { x: x0, y: 0, z: z0 + (nz - 1) * cell } }); };
    field(FIELD.nx, FIELD.nz, FIELD.cell, FIELD.x0, FIELD.z0, this.heights, this.surf, 'grass'); const m = this.mudField(); field(m.nx, m.nz, m.cell, m.x0, m.z0, m.heights, null, 'mud');
  }
}
function smooth3(t: number): number { t = Math.max(0, Math.min(1, t)); const e = 0.12; return t < e ? (t * t) / (2 * e) / (1 - e) : t > 1 - e ? 1 - ((1 - t) * (1 - t)) / (2 * e) / (1 - e) : (t - e / 2) / (1 - e); }   // constant grade with rounded ends
