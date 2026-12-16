/**
 * Top-down rasteriser for the generated world — visual verification without a renderer.
 *
 *   npx tsx tools/world-top.ts --out-dir <dir> [--views island,downtown,...] [--seed 1337]
 *   npx tsx tools/world-top.ts --out-dir <dir> --view custom --center -800,-4800 --mpp 2 --size 1600x1600 --name sr9
 *
 * Draws graded-terrain hillshade with hypsometric tint, water by depth, parks/beaches/zones, the
 * road network by class (bridges magenta-cased, viaducts orange-cased, tunnels dashed), rail,
 * blocks, lots and building footprints, landmarks — whatever the world provides. Writes PNGs
 * with a minimal encoder (node:zlib deflate, no dependencies).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { islaSantosGeo, islaSantosSpec } from '../src/shared/world/mapData';
import { generateWorld, type WorldData } from '../src/shared/world/gen/world';
import { STRUCTURES, type NetClass } from '../src/shared/world/gen/roadTypes';
import { M_BEACH, M_PARK, M_PLAZA, M_RESTRICTED } from '../src/shared/world/gen/mask';
import type { BuildingKind } from '../src/shared/world/gen/cityTypes';
import type { Vec2 } from '../src/shared/math/geom2d';

// ------------------------------------------------------------------------------------------------
// PNG
// ------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head.subarray(0, 4), body, crc]);
}

export function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 6 })), pngChunk('IEND', new Uint8Array(0))]);
}

// ------------------------------------------------------------------------------------------------
// Canvas
// ------------------------------------------------------------------------------------------------

type RGB = readonly [number, number, number];

class Canvas {
  readonly rgb: Uint8Array;
  constructor(readonly w: number, readonly h: number, readonly x0: number, readonly z0: number, readonly mpp: number) {
    this.rgb = new Uint8Array(w * h * 3);
  }

  px(x: number): number {
    return (x - this.x0) / this.mpp;
  }
  pz(z: number): number {
    return (z - this.z0) / this.mpp;
  }

  blend(ix: number, iy: number, c: RGB, a: number): void {
    if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h) return;
    const o = (iy * this.w + ix) * 3;
    const d = this.rgb;
    d[o] = d[o]! + (c[0] - d[o]!) * a;
    d[o + 1] = d[o + 1]! + (c[1] - d[o + 1]!) * a;
    d[o + 2] = d[o + 2]! + (c[2] - d[o + 2]!) * a;
  }

  /** Even–odd scanline fill of a polygon given in pixel coordinates. */
  fillPx(xs: ArrayLike<number>, ys: ArrayLike<number>, c: RGB, a = 1): void {
    const n = xs.length;
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (let i = 0; i < n; i++) {
      minY = Math.min(minY, ys[i]!); maxY = Math.max(maxY, ys[i]!);
      minX = Math.min(minX, xs[i]!); maxX = Math.max(maxX, xs[i]!);
    }
    if (maxY < 0 || minY >= this.h || maxX < 0 || minX >= this.w) return;
    const y0 = Math.max(0, Math.ceil(minY - 0.5)), y1 = Math.min(this.h - 1, Math.floor(maxY - 0.5));
    const cross: number[] = [];
    for (let y = y0; y <= y1; y++) {
      const sy = y + 0.5;
      cross.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = ys[i]!, yj = ys[j]!;
        if (yi > sy !== yj > sy) cross.push(xs[i]! + ((sy - yi) / (yj - yi)) * (xs[j]! - xs[i]!));
      }
      cross.sort((p, q) => p - q);
      for (let k = 0; k + 1 < cross.length; k += 2) {
        const xa = Math.max(0, Math.ceil(cross[k]! - 0.5)), xb = Math.min(this.w - 1, Math.floor(cross[k + 1]! - 0.5));
        for (let x = xa; x <= xb; x++) this.blend(x, y, c, a);
      }
    }
  }

  fillPoly(pts: ReadonlyArray<readonly [number, number]>, c: RGB, a = 1): void {
    this.fillPx(pts.map((p) => this.px(p[0])), pts.map((p) => this.pz(p[1])), c, a);
  }

  /** Thick polyline; width in metres with a minimum in pixels. `xz` is flat [x, z, x, z...]. */
  stroke(xz: ArrayLike<number>, widthM: number, minPx: number, c: RGB, a = 1, dash = 0): void {
    const wPx = Math.max(minPx, widthM / this.mpp);
    const r = wPx / 2;
    const n = xz.length / 2;
    let run = 0;
    for (let i = 0; i + 1 < n; i++) {
      const ax = this.px(xz[i * 2]!), ay = this.pz(xz[i * 2 + 1]!);
      const bx = this.px(xz[i * 2 + 2]!), by = this.pz(xz[i * 2 + 3]!);
      const len = Math.hypot(bx - ax, by - ay);
      if (dash > 0) {
        run += len;
        if (Math.floor(run / dash) % 2 === 1) continue;
      }
      if (Math.max(ax, bx) < -r || Math.min(ax, bx) > this.w + r || Math.max(ay, by) < -r || Math.min(ay, by) > this.h + r) continue;
      if (len < 1e-6) continue;
      const nx = (-(by - ay) / len) * r, ny = ((bx - ax) / len) * r;
      this.fillPx([ax + nx, bx + nx, bx - nx, ax - nx], [ay + ny, by + ny, by - ny, ay - ny], c, a);
      if (r > 1.2) this.discPx(bx, by, r, c, a);
    }
  }

  discPx(cx: number, cy: number, r: number, c: RGB, a = 1): void {
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      const half = Math.sqrt(Math.max(0, r * r - dy * dy));
      const x0 = Math.max(0, Math.ceil(cx - half - 0.5)), x1 = Math.min(this.w - 1, Math.floor(cx + half - 0.5));
      for (let x = x0; x <= x1; x++) this.blend(x, y, c, a);
    }
  }

  disc(x: number, z: number, rM: number, minPx: number, c: RGB, a = 1): void {
    this.discPx(this.px(x), this.pz(z), Math.max(minPx, rM / this.mpp), c, a);
  }
}

// ------------------------------------------------------------------------------------------------
// Styling
// ------------------------------------------------------------------------------------------------

const ROAD_COLOUR: Record<NetClass, RGB> = {
  freeway: [244, 163, 58], ramp: [236, 150, 70], highway: [233, 196, 106], mountain: [217, 181, 106],
  arterial: [250, 250, 250], collector: [222, 226, 230], local: [205, 208, 212], service: [170, 170, 160],
};

function hypso(h: number): RGB {
  const stops: Array<[number, RGB]> = [
    [0, [122, 156, 96]], [40, [140, 166, 100]], [120, [168, 172, 110]], [300, [176, 160, 112]],
    [600, [160, 136, 104]], [900, [146, 128, 112]], [1200, [170, 164, 160]], [1400, [214, 212, 208]],
  ];
  if (h <= stops[0]![0]) return stops[0]![1];
  for (let i = 1; i < stops.length; i++) {
    const [h1, c1] = stops[i]!;
    const [h0, c0] = stops[i - 1]!;
    if (h <= h1) {
      const t = (h - h0) / (h1 - h0);
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
    }
  }
  return stops[stops.length - 1]![1];
}

// ------------------------------------------------------------------------------------------------
// Views
// ------------------------------------------------------------------------------------------------

interface View {
  name: string;
  cx: number;
  cz: number;
  mpp: number;
  w: number;
  h: number;
}

const VIEWS: Record<string, View> = {
  island: { name: 'island', cx: 0, cz: -200, mpp: 8, w: 2000, h: 2150 },
  downtown: { name: 'downtown', cx: -150, cz: 150, mpp: 1.1, w: 1600, h: 1600 },
  switchbacks: { name: 'switchbacks', cx: -700, cz: -4900, mpp: 2.4, w: 1600, h: 1500 },
  highland: { name: 'highland', cx: 2400, cz: -5600, mpp: 2.4, w: 1600, h: 1500 },
  harbor: { name: 'harbor', cx: 2000, cz: 5500, mpp: 1.8, w: 1600, h: 1300 },
  airport: { name: 'airport', cx: -3300, cz: 5300, mpp: 2.8, w: 1600, h: 1300 },
  suburb: { name: 'suburb', cx: 4000, cz: -1500, mpp: 1.6, w: 1600, h: 1600 },
  richman: { name: 'richman', cx: -2400, cz: -3400, mpp: 2, w: 1600, h: 1600 },
  /** Diamond interchanges: I-2 × Grand Meridian Ave (at grade) and I-3 × Santos Ave (viaduct). */
  interchange: { name: 'interchange', cx: 3068, cz: 205, mpp: 0.6, w: 1600, h: 1600 },
  'interchange-dt': { name: 'interchange-dt', cx: 0, cz: -818, mpp: 0.6, w: 1600, h: 1600 },
};

/**
 * Railway in runs by structure: a dark bed (at least 3 px so it reads at island scale) with a
 * dashed light centre; elevated runs get the bridge / viaduct casing colour, tunnels are faded.
 */
function drawRail(cv: Canvas, world: WorldData, v: View, elevated: boolean): void {
  for (const r of world.roads.rails) {
    const n = r.pts.length / 3;
    let i0 = 0;
    for (let i = 1; i <= n; i++) {
      if (i < n && r.structure[i] === r.structure[i0]) continue;
      const st = r.structure[i0]!;
      const up = st === 1 || st === 2;
      if (up === elevated) {
        const xz: number[] = [];
        for (let k = i0; k <= Math.min(n - 1, i); k++) xz.push(r.pts[k * 3]!, r.pts[k * 3 + 2]!);
        if (up) cv.stroke(xz, r.halfWidth * 2 + 4 * v.mpp, 4, st === 1 ? [210, 40, 200] : [235, 110, 20], 0.95);
        cv.stroke(xz, r.halfWidth * 2, 3, [62, 62, 70], st === 3 ? 0.45 : 0.95);
        cv.stroke(xz, 1.4, 1, [225, 225, 230], st === 3 ? 0.4 : 0.95, Math.max(3, 8 / v.mpp));
      }
      i0 = i;
    }
  }
}

function render(world: WorldData, v: View): Canvas {
  const x0 = v.cx - (v.w / 2) * v.mpp, z0 = v.cz - (v.h / 2) * v.mpp;
  const cv = new Canvas(v.w, v.h, x0, z0, v.mpp);
  // ---- terrain heights at pixel centres ----
  const H = new Float32Array(v.w * v.h);
  for (let y = 0; y < v.h; y++) {
    const z = z0 + (y + 0.5) * v.mpp;
    for (let x = 0; x < v.w; x++) H[y * v.w + x] = world.groundHeight(x0 + (x + 0.5) * v.mpp, z);
  }
  for (let y = 0; y < v.h; y++) {
    const z = z0 + (y + 0.5) * v.mpp;
    for (let x = 0; x < v.w; x++) {
      const wx = x0 + (x + 0.5) * v.mpp;
      const i = y * v.w + x;
      const h = H[i]!;
      const hx = H[y * v.w + Math.min(v.w - 1, x + 1)]! - H[y * v.w + Math.max(0, x - 1)]!;
      const hz = H[Math.min(v.h - 1, y + 1) * v.w + x]! - H[Math.max(0, y - 1) * v.w + x]!;
      const k = 1 / (2 * v.mpp);
      // Light from the north-west.
      const nx = -hx * k, nz = -hz * k;
      const shade = Math.max(0.35, Math.min(1.25, 0.82 + (-nx * 0.55 - nz * 0.55) / Math.hypot(nx, 1, nz) * 1.4));
      const water = world.waterLevel(wx, z);
      let c: RGB;
      if (water !== null && h < water) {
        const depth = water - h;
        const t = Math.min(1, depth / 40);
        c = [62 - 30 * t, 128 - 50 * t, 178 - 40 * t];
        cv.rgb[i * 3] = c[0]; cv.rgb[i * 3 + 1] = c[1]; cv.rgb[i * 3 + 2] = c[2];
        continue;
      }
      c = hypso(h);
      const m = world.mask.at(wx, z);
      if (m & M_BEACH) c = [226, 210, 160];
      else if (m & M_PARK) c = [104, 156, 88];
      else if (m & M_PLAZA) c = [200, 196, 186];
      else if (m & M_RESTRICTED) c = [176, 174, 164];
      cv.rgb[i * 3] = Math.min(255, c[0] * shade);
      cv.rgb[i * 3 + 1] = Math.min(255, c[1] * shade);
      cv.rgb[i * 3 + 2] = Math.min(255, c[2] * shade);
    }
  }
  // ---- city layers (pavements, blocks, lots) ----
  const x1 = x0 + v.w * v.mpp, z1 = z0 + v.h * v.mpp;
  const city = world.city;
  if (city) {
    for (const pv of city.pavements) {
      const col: RGB = pv.kind === 'runway' ? [84, 86, 92] : pv.kind === 'taxiway' ? [112, 114, 120] : pv.kind === 'apron' ? [150, 150, 152] : [172, 168, 158];
      cv.fillPoly(pv.poly, col, pv.kind === 'yard' ? 0.55 : 1);
      if (pv.kind === 'runway') {
        const [a, b, c, d] = pv.poly as [Vec2, Vec2, Vec2, Vec2];
        cv.stroke([(a[0] + d[0]) / 2, (a[1] + d[1]) / 2, (b[0] + c[0]) / 2, (b[1] + c[1]) / 2], 1, 1, [240, 240, 240], 0.9, 30 / v.mpp);
      }
    }
    for (const b of city.blocks) {
      if (b.bbox[0] > x1 || b.bbox[2] < x0 || b.bbox[1] > z1 || b.bbox[3] < z0) continue;
      if (b.poly) cv.fillPoly(b.poly, [226, 220, 206], 0.55);
    }
    if (v.mpp <= 2.5) {
      for (const l of city.lotsIn(x0, z0, x1, z1)) {
        if (l.use !== 'building') continue;
        const xz: number[] = [];
        for (const q of l.poly) xz.push(q[0], q[1]);
        xz.push(l.poly[0]![0], l.poly[0]![1]);
        cv.stroke(xz, 0.4, 0.7, [150, 140, 124], 0.55);
      }
    }
  }
  // ---- rail at ground level and in tunnels (below the roads) ----
  drawRail(cv, world, v, false);
  // ---- roads: casings first, then fills, minor classes first ----
  const order: NetClass[] = ['service', 'local', 'collector', 'mountain', 'arterial', 'highway', 'ramp', 'freeway'];
  const edges = world.roads.edges.slice().sort((a, b) => order.indexOf(a.cls) - order.indexOf(b.cls));
  for (const e of edges) {
    const xz = xzOf(e.pts);
    const w = e.halfWidth * 2;
    const s = e.structure;
    const casing: RGB = s === 'bridge' ? [210, 40, 200] : s === 'viaduct' ? [235, 110, 20] : s === 'tunnel' ? [60, 60, 60] : [70, 66, 62];
    cv.stroke(xz, w + 4 * v.mpp, s === 'ground' ? 1.6 : 3, casing, s === 'tunnel' ? 0.5 : 0.95, s === 'tunnel' ? 6 : 0);
  }
  for (const e of edges) {
    const xz = xzOf(e.pts);
    const c = ROAD_COLOUR[e.cls];
    cv.stroke(xz, e.halfWidth * 2, e.cls === 'freeway' ? 2 : e.cls === 'local' || e.cls === 'service' ? 0.8 : 1.2, c, e.structure === 'tunnel' ? 0.35 : 1, e.structure === 'tunnel' ? 6 : 0);
  }
  // ---- rail on bridges and viaducts (above the roads) ----
  drawRail(cv, world, v, true);
  // ---- buildings (lower parts first, upper parts darker) ----
  if (city) {
    for (const b of city.buildingsIn(x0 - 200, z0 - 200, x1 + 200, z1 + 200)) {
      const base = KIND_COLOUR[b.kind] ?? [140, 130, 120];
      if (b.driveway) {
        const xz: number[] = [];
        for (const q of b.driveway) xz.push(q[0], q[1]);
        cv.stroke(xz, 4, 1, [196, 190, 178], 0.9);
      }
      b.parts.forEach((p, k) => {
        const t = Math.min(1, (p.y1 - b.groundY) / 250);
        const shade = k === 0 ? 1 : 0.88 - 0.25 * t;
        const col: RGB = b.kind === 'container_stack' ? STACK_COLOURS[hashId(b.id) % STACK_COLOURS.length]! : [base[0] * shade, base[1] * shade, base[2] * shade];
        cv.fillPoly(p.footprint, col, 1);
      });
      // Outline for definition at high zoom.
      if (v.mpp <= 1.6) {
        const f = b.footprint;
        const xz: number[] = [];
        for (const q of f) xz.push(q[0], q[1]);
        xz.push(f[0]![0], f[0]![1]);
        cv.stroke(xz, 0.3, 0.6, [40, 36, 34], 0.6);
      }
    }
  }
  // ---- nodes at high zoom ----
  if (v.mpp <= 1.5) {
    for (const n of world.roads.nodes) {
      if (n.kind !== 'junction') continue;
      const col: RGB = n.control === 'signal' ? [40, 170, 60] : n.control === 'stop' || n.control === 'allway_stop' ? [200, 40, 40] : n.control === 'priority' || n.control === 'yield' ? [230, 200, 40] : [120, 120, 120];
      cv.disc(n.x, n.z, 1.6, 1.5, col, 0.9);
    }
  }
  // ---- POIs ----
  for (const p of world.spec.pois) cv.disc(p.position[0], p.position[1], 6, 3, [220, 30, 40], 1);
  return cv;
}

const KIND_COLOUR: Partial<Record<BuildingKind, RGB>> = {
  tower: [92, 112, 146], midrise: [134, 124, 118], lowrise: [166, 142, 122], house: [196, 124, 96], garage: [170, 150, 130],
  estate: [212, 170, 126], shed: [150, 158, 166], office: [128, 136, 146], barn: [168, 72, 56], farmhouse: [214, 206, 190],
  hangar: [140, 152, 164], crane: [214, 64, 40], landmark: [196, 52, 64],
};
const STACK_COLOURS: RGB[] = [[180, 70, 50], [60, 110, 160], [70, 140, 90], [200, 150, 50], [150, 150, 150], [120, 70, 120]];

function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function xzOf(pts: Float64Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 3) out.push(pts[i]!, pts[i + 2]!);
  return out;
}

// ------------------------------------------------------------------------------------------------
// CLI
// ------------------------------------------------------------------------------------------------

function main(): void {
  const argv = process.argv.slice(2);
  const one = (k: string, d?: string) => {
    const i = argv.indexOf(k);
    return i >= 0 && argv[i + 1] ? argv[i + 1]! : d;
  };
  const outDir = resolve(one('--out-dir', 'shots')!);
  mkdirSync(outDir, { recursive: true });
  const seed = Number(one('--seed', '1337'));
  const t0 = performance.now();
  const world = generateWorld(islaSantosSpec(), islaSantosGeo(), seed);
  console.log(`[world-top] generated in ${(performance.now() - t0).toFixed(0)} ms`, JSON.stringify(world.timings));
  if (world.city) console.log('[world-top] city', JSON.stringify(world.city.stats));
  const views: View[] = [];
  if (one('--view') === 'custom') {
    const [cx, cz] = one('--center', '0,0')!.split(',').map(Number) as [number, number];
    const [w, h] = one('--size', '1600x1600')!.split('x').map(Number) as [number, number];
    views.push({ name: one('--name', 'custom')!, cx, cz, mpp: Number(one('--mpp', '2')), w, h });
  } else {
    for (const name of one('--views', Object.keys(VIEWS).join(','))!.split(',')) {
      const v = VIEWS[name];
      if (!v) throw new Error(`Unknown view ${name}; known: ${Object.keys(VIEWS).join(', ')}`);
      views.push(v);
    }
  }
  for (const v of views) {
    const t = performance.now();
    const cv = render(world, v);
    const file = join(outDir, `${v.name}.png`);
    writeFileSync(file, encodePng(cv.w, cv.h, cv.rgb));
    console.log(`[world-top] ${file} (${cv.w}x${cv.h}, ${v.mpp} m/px) in ${(performance.now() - t).toFixed(0)} ms`);
  }
  void STRUCTURES;
}

main();
