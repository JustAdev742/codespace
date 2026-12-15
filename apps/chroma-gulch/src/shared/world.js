// The valley. One deterministic description of the world that the server (physics,
// stealth, AI) and every client (rendering, prediction) build identically from a seed.
//
// Height and ground colour live on a regular grid so a query is a few array reads and
// the rendered terrain is exactly the surface the physics collides with.
import { makeNoise2D, fbm, ridged } from './noise.js';
import { Rng } from './rng.js';
import { clamp, clamp01, lerp, smoothstep, distToSegment, TAU } from './math.js';
import { hexToRgb } from './colors.js';
import { buildNests } from './nests.js';
import { SURF } from './surfaces.js';

export const WORLD_HALF = 640; // world spans [-640, 640] on x and z
export const GRID_N = 513; // vertices per side
export const CELL = (WORLD_HALF * 2) / (GRID_N - 1); // 2.5 m
export const WATER_Y = 0;
export const WORLD_SEED = 0xc47a6a1c; // the valley is hand-directed; the seed only feeds detail noise

/** Gameplay ground colours. The camouflage system reads these, so they are the game's real palette. */
export const GROUND = {
  sand: hexToRgb('#D7A862'),
  sandPale: hexToRgb('#E5CB93'),
  redDust: hexToRgb('#C8754A'),
  redRock: hexToRgb('#A94F2E'),
  grass: hexToRgb('#8BA353'),
  dryGrass: hexToRgb('#C6B45C'),
  forest: hexToRgb('#55703F'),
  needles: hexToRgb('#7C5C3C'),
  marsh: hexToRgb('#4C8177'),
  reed: hexToRgb('#77984A'),
  salt: hexToRgb('#EAE2CE'),
  road: hexToRgb('#B48A5B'),
  rock: hexToRgb('#7E746C'),
  snow: hexToRgb('#F2F0EB'),
  lakebed: hexToRgb('#6E8A6C'),
};

const RUT_COLOR = hexToRgb('#8C6844');
export { SURF };

// ---------------------------------------------------------------------------
// Authored geography
// ---------------------------------------------------------------------------
export const LAKE = { x: 20, z: -40, r: 150 };
export const MESA = { x: 100, z: -380, r: 105, top: 70 };
const SMALL_MESAS = [
  { x: 330, z: 70, r: 40, h: 34 },
  { x: 508, z: 118, r: 50, h: 46 },
  { x: 455, z: 278, r: 44, h: 38 },
  { x: 385, z: -60, r: 36, h: 28 },
  { x: -470, z: 300, r: 30, h: 16 },
];

export const TOWN = { x: -60, z: 400, r: 76 };
export const AIRSTRIPS = [
  // heading is the take-off direction (yaw); a/b are the runway ends
  { id: 'town', name: 'Dusty Fork Strip', ax: 40, az: 426, bx: 228, bz: 426, width: 24 },
  { id: 'roost', name: 'Skyhook Strip', ax: 188, az: -328, bx: 14, bz: -328, width: 20 },
];

export const NEST_SITES = [
  { id: 'magpie', gang: 'magpie', name: 'Glint Hollow', x: -400, z: 130, r: 48, staging: { x: -360, z: 180 }, camp: { x: -306, z: 112 } },
  { id: 'vulture', gang: 'vulture', name: 'Bonewash Canyon', x: 420, z: 150, r: 48, staging: { x: 378, z: 193 }, camp: { x: 282, z: 162 } },
  { id: 'heron', gang: 'heron', name: 'Reedwater', x: -118, z: -170, r: 48, staging: { x: -182, z: -192 }, camp: { x: -252, z: -92 } },
  { id: 'roost', gang: 'rooster', name: 'The Roost', x: 100, z: -402, r: 46, staging: { x: 172, z: -372 }, camp: null, final: true },
];

export const LANDMARKS = [
  { id: 'windmill', name: 'The Creaking Windmill', x: -172, z: 328, r: 7 },
  { id: 'arch', name: "Hangman's Arch", x: 292, z: -22, r: 12 },
  { id: 'sisters', name: 'The Three Sisters', x: 398, z: 334, r: 12 },
  { id: 'steamboat', name: 'The Sunken Belle', x: -22, z: 116, r: 12 },
  { id: 'prickly', name: 'Old Prickly', x: 138, z: 250, r: 6 },
  { id: 'mine', name: 'The Ghost Mine', x: -468, z: -38, r: 10 },
  { id: 'hollow', name: 'The Hollow Giant', x: -330, z: -300, r: 8 },
  { id: 'lookout', name: 'Buzzard Lookout', x: -28, z: -246, r: 7 },
];

// Roads: control points, smoothed into splines. `y` forces a height (used by the Roost ramp).
export const RAMP_FOOT = { x: 98, z: -232 };
const RAMP_R = MESA.r + 19; // centreline radius of the spiral
const RAMP_SHOULDER = 5.6; // solid ground beyond the centreline on the drop side
function rampPoints(base) {
  const pts = [{ x: RAMP_FOOT.x, z: RAMP_FOOT.z, y: base }];
  const R = RAMP_R;
  for (let deg = 90; deg <= 360; deg += 10) {
    const a = (deg * Math.PI) / 180;
    const t = (deg - 90) / 270;
    pts.push({ x: MESA.x + Math.cos(a) * R, z: MESA.z + Math.sin(a) * R, y: lerp(base, MESA.top, t) });
  }
  pts.push({ x: MESA.x + R - 22, z: MESA.z + 6, y: MESA.top });
  pts.push({ x: 172, z: -372, y: MESA.top });
  return pts;
}
const ROAD_DEFS = [
  { id: 'west', w: 7, pts: [[-60, 400], [-150, 372], [-235, 318], [-292, 262], [-338, 216], [-360, 180]] },
  { id: 'east', w: 7, pts: [[-60, 400], [30, 394], [130, 380], [215, 330], [300, 268], [352, 222], [378, 193]] },
  { id: 'westlake', w: 6.5, pts: [[-292, 262], [-306, 170], [-292, 60], [-268, -50], [-236, -130], [-190, -200], [-170, -262], [-100, -288], [0, -268], [98, -232]] },
  { id: 'eastlake', w: 6.5, pts: [[215, 330], [240, 230], [254, 120], [250, 10], [240, -90], [232, -118], [215, -170], [172, -212], [98, -232]] },
  { id: 'ramp', w: 7.5, pts: null },
  { id: 'strip', w: 6, pts: [[-20, 402], [14, 418], [40, 426]] },
];
export const CREEK = [[452, -338], [372, -258], [296, -176], [232, -118], [196, -84], [166, -62], [140, -52]];

// ---------------------------------------------------------------------------
function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
/** Resample control points into a smooth polyline with ~`step` metre spacing. */
function spline(ctrl, step) {
  const out = [];
  const n = ctrl.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(n - 1, i + 2)];
    const segLen = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const k = Math.max(1, Math.round(segLen / step));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const pt = { x: catmull(p0.x, p1.x, p2.x, p3.x, t), z: catmull(p0.z, p1.z, p2.z, p3.z, t) };
      if (p1.y !== undefined && p2.y !== undefined) pt.y = lerp(p1.y, p2.y, t);
      out.push(pt);
    }
  }
  const last = ctrl[n - 1];
  out.push({ x: last.x, z: last.z, ...(last.y !== undefined ? { y: last.y } : {}) });
  return out;
}

class SpatialHash {
  constructor(cell) {
    this.cell = cell;
    this.n = Math.ceil((WORLD_HALF * 2) / cell);
    this.buckets = new Array(this.n * this.n);
  }
  _idx(x, z) {
    const cx = clamp(Math.floor((x + WORLD_HALF) / this.cell), 0, this.n - 1);
    const cz = clamp(Math.floor((z + WORLD_HALF) / this.cell), 0, this.n - 1);
    return cz * this.n + cx;
  }
  insert(item, x, z, r) {
    const c = this.cell, n = this.n;
    const x0 = clamp(Math.floor((x - r + WORLD_HALF) / c), 0, n - 1), x1 = clamp(Math.floor((x + r + WORLD_HALF) / c), 0, n - 1);
    const z0 = clamp(Math.floor((z - r + WORLD_HALF) / c), 0, n - 1), z1 = clamp(Math.floor((z + r + WORLD_HALF) / c), 0, n - 1);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const i = cz * n + cx;
      (this.buckets[i] || (this.buckets[i] = [])).push(item);
    }
  }
  /** Calls fn(item) for every item whose bucket overlaps the box; items may repeat across buckets. */
  query(x, z, r, fn) {
    const c = this.cell, n = this.n;
    const x0 = clamp(Math.floor((x - r + WORLD_HALF) / c), 0, n - 1), x1 = clamp(Math.floor((x + r + WORLD_HALF) / c), 0, n - 1);
    const z0 = clamp(Math.floor((z - r + WORLD_HALF) / c), 0, n - 1), z1 = clamp(Math.floor((z + r + WORLD_HALF) / c), 0, n - 1);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const b = this.buckets[cz * n + cx];
      if (b) for (let i = 0; i < b.length; i++) fn(b[i]);
    }
  }
}

// ---------------------------------------------------------------------------
export class World {
  constructor(seed = WORLD_SEED, { later = false } = {}) {
    this.seed = seed;
    this.half = WORLD_HALF;
    this.n = GRID_N;
    this.cell = CELL;
    this.waterY = WATER_Y;
    this.heights = new Float32Array(GRID_N * GRID_N);
    this.colors = new Float32Array(GRID_N * GRID_N * 3); // base ground colour, sRGB 0..1
    this.surface = new Uint8Array(GRID_N * GRID_N);
    this.rough = new Float32Array(GRID_N * GRID_N); // 0..1 bumpiness (vehicles, eggs)
    this.roadMask = new Float32Array(GRID_N * GRID_N);
    this.shade = new Float32Array(GRID_N * GRID_N); // 0 open sun .. 1 deep shade (tree cover, cliffs)
    this.colliders = [];
    this.colliderHash = new SpatialHash(8);
    this.zones = []; // crisp colour patches (nest floors, decks) layered over the base colour
    this.zoneHash = new SpatialHash(16);
    this.props = []; // render + collider source: { t, x, y, z, s, r, v }
    this.roads = [];
    this.nests = [];
    this.landmarks = LANDMARKS.map((l) => ({ ...l }));
    this.airstrips = AIRSTRIPS.map((a) => ({ ...a, heading: Math.atan2(a.bx - a.ax, a.bz - a.az), length: Math.hypot(a.bx - a.ax, a.bz - a.az) }));
    this.town = { ...TOWN };
    this.lake = { ...LAKE };
    this.mesa = { ...MESA };
    this.creek = null;
    this._queryStamp = 0;
    if (!later) this._generate(); // later: whoever made it runs _generateSteps (buildWorldSoon)
  }

  // --- queries -------------------------------------------------------------
  /** Terrain height, exact to the rendered triangles (cell diagonal runs (1,0)-(0,1)). */
  heightAt(x, z) {
    const fx = (x + WORLD_HALF) / CELL, fz = (z + WORLD_HALF) / CELL;
    let ix = Math.floor(fx), iz = Math.floor(fz);
    if (ix < 0) ix = 0; else if (ix > GRID_N - 2) ix = GRID_N - 2;
    if (iz < 0) iz = 0; else if (iz > GRID_N - 2) iz = GRID_N - 2;
    const tx = clamp01(fx - ix), tz = clamp01(fz - iz);
    const H = this.heights, i = iz * GRID_N + ix;
    const h00 = H[i], h10 = H[i + 1], h01 = H[i + GRID_N], h11 = H[i + GRID_N + 1];
    if (tx + tz <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
    return h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
  }
  /** Upward surface normal (finite differences over `span` metres). */
  normalAt(x, z, out = [0, 1, 0], span = 1.2) {
    const dx = this.heightAt(x + span, z) - this.heightAt(x - span, z);
    const dz = this.heightAt(x, z + span) - this.heightAt(x, z - span);
    const nx = -dx, ny = 2 * span, nz = -dz;
    const l = Math.hypot(nx, ny, nz);
    out[0] = nx / l; out[1] = ny / l; out[2] = nz / l;
    return out;
  }
  _bilinear(arr, x, z, stride = 1, off = 0) {
    const fx = clamp((x + WORLD_HALF) / CELL, 0, GRID_N - 1.001), fz = clamp((z + WORLD_HALF) / CELL, 0, GRID_N - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const i = (iz * GRID_N + ix) * stride + off;
    const a = arr[i], b = arr[i + stride], c = arr[i + GRID_N * stride], d = arr[i + GRID_N * stride + stride];
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }
  _nearestIdx(x, z) {
    const ix = clamp(Math.round((x + WORLD_HALF) / CELL), 0, GRID_N - 1), iz = clamp(Math.round((z + WORLD_HALF) / CELL), 0, GRID_N - 1);
    return iz * GRID_N + ix;
  }
  /** Crisp colour zone covering this point, or null. Later zones win. */
  zoneAt(x, z) {
    let found = null;
    this.zoneHash.query(x, z, 0.01, (zn) => {
      if ((!found || zn.order > found.order) && zn.contains(x, z)) found = zn;
    });
    return found;
  }
  /** The colour a chameleon standing here would sample, and that birds compare against. */
  groundColorAt(x, z, out = [0, 0, 0]) {
    const zn = this.zoneAt(x, z);
    if (zn) {
      const c = zn.colorAt(x, z);
      out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
      return out;
    }
    out[0] = this._bilinear(this.colors, x, z, 3, 0);
    out[1] = this._bilinear(this.colors, x, z, 3, 1);
    out[2] = this._bilinear(this.colors, x, z, 3, 2);
    return out;
  }
  surfaceAt(x, z) {
    const zn = this.zoneAt(x, z);
    if (zn && zn.surfaceAt) {
      const s = zn.surfaceAt(x, z);
      if (s !== undefined) return s;
    }
    return this.surface[this._nearestIdx(x, z)];
  }
  roughnessAt(x, z) { return this._bilinear(this.rough, x, z); }
  roadAt(x, z) { return this._bilinear(this.roadMask, x, z); }
  shadeAt(x, z) { return this._bilinear(this.shade, x, z); }
  /** Depth of standing water above the terrain here (0 when dry). */
  waterDepthAt(x, z) {
    const h = this.heightAt(x, z);
    if (h < WATER_Y && this._inLakeBasin(x, z)) return WATER_Y - h;
    return 0;
  }
  _inLakeBasin(x, z) {
    const lx = x - LAKE.x, lz = (z - LAKE.z) * 1.12;
    return lx * lx + lz * lz < 235 * 235;
  }
  inBounds(x, z, margin = 8) {
    return Math.abs(x) < WORLD_HALF - margin && Math.abs(z) < WORLD_HALF - margin;
  }

  // --- colliders -------------------------------------------------------------
  /**
   * Static colliders are vertical prisms: circles or oriented boxes with a height.
   * { k:0, x, z, r, h, sight } | { k:1, x, z, hx, hz, rot, h, sight }
   * A box's `rot` is its yaw in the game's convention (local +z faces (sin rot, cos rot)),
   * i.e. the same number a renderer puts in rotation.y.
   * `sight` = tall and solid enough to block a bird's line of sight.
   */
  addCollider(col) {
    col.id = this.colliders.length;
    col.stamp = 0;
    if (col.k === 1) {
      if (col.c === undefined) { col.c = Math.cos(col.rot || 0); col.s = Math.sin(col.rot || 0); }
      col.br = Math.hypot(col.hx, col.hz);
    } else col.br = col.r;
    col.baseY = col.baseY ?? this.heightAt(col.x, col.z);
    this.colliders.push(col);
    this.colliderHash.insert(col, col.x, col.z, col.br);
    return col;
  }
  /**
   * Push a circle (radius r, feet at height y) out of static colliders.
   * Mutates and returns `pos` {x,z}; pos.hit is the last collider touched or null.
   */
  resolveCircle(pos, r, y = null) {
    pos.hit = null;
    const stamp = ++this._queryStamp;
    this.colliderHash.query(pos.x, pos.z, r + 0.5, (c) => {
      if (c.stamp === stamp) return;
      c.stamp = stamp;
      if (c.ghost) return;
      if (y !== null && y > c.baseY + c.h - 0.05) return; // above it
      if (c.k === 0) {
        const dx = pos.x - c.x, dz = pos.z - c.z, rr = r + c.r;
        const d2 = dx * dx + dz * dz;
        if (d2 < rr * rr) {
          const d = Math.sqrt(d2);
          if (d > 1e-5) { pos.x = c.x + (dx / d) * rr; pos.z = c.z + (dz / d) * rr; } else pos.x = c.x + rr;
          pos.hit = c;
        }
      } else {
        // into box space
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        const qx = clamp(lx, -c.hx, c.hx), qz = clamp(lz, -c.hz, c.hz);
        const ox = lx - qx, oz = lz - qz;
        const d2 = ox * ox + oz * oz;
        if (d2 < r * r) {
          let nx, nz, pen;
          if (d2 > 1e-9) {
            const d = Math.sqrt(d2);
            nx = ox / d; nz = oz / d; pen = r - d;
          } else {
            // centre is inside the box: exit through the nearest face
            const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
            if (px < pz) { nx = Math.sign(lx) || 1; nz = 0; pen = px + r; } else { nx = 0; nz = Math.sign(lz) || 1; pen = pz + r; }
          }
          const nlx = lx + nx * pen, nlz = lz + nz * pen;
          pos.x = c.x + nlx * c.c + nlz * c.s;
          pos.z = c.z - nlx * c.s + nlz * c.c;
          pos.hit = c;
        }
      }
    });
    return pos;
  }
  /** True if the 2D segment a->b is blocked by a sight-blocking collider. */
  sightBlocked(ax, az, bx, bz) {
    const stamp = ++this._queryStamp;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    const half = Math.hypot(bx - ax, bz - az) / 2;
    let blocked = false;
    this.colliderHash.query(mx, mz, half + 1, (c) => {
      if (blocked || c.stamp === stamp) return;
      c.stamp = stamp;
      if (!c.sight) return;
      if (c.k === 0) {
        if (distToSegment(c.x, c.z, ax, az, bx, bz) < c.r) blocked = true;
      } else {
        // segment vs OBB via slab test in box space
        const tax = ax - c.x, taz = az - c.z, tbx = bx - c.x, tbz = bz - c.z;
        const lax = tax * c.c - taz * c.s, laz = tax * c.s + taz * c.c;
        const lbx = tbx * c.c - tbz * c.s, lbz = tbx * c.s + tbz * c.c;
        let t0 = 0, t1 = 1;
        const dx = lbx - lax, dz = lbz - laz;
        const slab = (p, d, h) => {
          if (Math.abs(d) < 1e-9) return Math.abs(p) <= h;
          let ta = (-h - p) / d, tb = (h - p) / d;
          if (ta > tb) { const t = ta; ta = tb; tb = t; }
          if (ta > t0) t0 = ta;
          if (tb < t1) t1 = tb;
          return t0 <= t1;
        };
        if (slab(lax, dx, c.hx) && slab(laz, dz, c.hz)) blocked = true;
      }
    });
    return blocked;
  }
  /** Colliders near a point (deduplicated) - used by vehicles and AI steering. */
  collidersNear(x, z, r, out = []) {
    out.length = 0;
    const stamp = ++this._queryStamp;
    this.colliderHash.query(x, z, r, (c) => {
      if (c.stamp === stamp) return;
      c.stamp = stamp;
      out.push(c);
    });
    return out;
  }

  /**
   * Stamp a soft-edged patch of shade (tree cover, the lee of a wagon). Camouflage is judged
   * more kindly in shade, so where the shade is matters as much as what colour the ground is.
   */
  addShade(x, z, r, amount) {
    const i0 = Math.max(0, Math.floor((x - r + WORLD_HALF) / CELL)), i1 = Math.min(GRID_N - 1, Math.ceil((x + r + WORLD_HALF) / CELL));
    const j0 = Math.max(0, Math.floor((z - r + WORLD_HALF) / CELL)), j1 = Math.min(GRID_N - 1, Math.ceil((z + r + WORLD_HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i * CELL - WORLD_HALF - x, j * CELL - WORLD_HALF - z) / r;
      if (d >= 1) continue;
      const v = amount * (d < 0.6 ? 1 : (1 - d) / 0.4), k = j * GRID_N + i;
      if (v > this.shade[k]) this.shade[k] = v;
    }
  }

  addZone(zone) {
    zone.order = zone.order ?? this.zones.length;
    this.zones.push(zone);
    this.zoneHash.insert(zone, zone.x, zone.z, zone.br);
    return zone;
  }

  // --- generation ----------------------------------------------------------
  _generate() {
    const steps = this._generateSteps();
    let r;
    do r = steps.next(); while (!r.done);
  }

  /**
   * The valley, laid out in steps (a road, a row of the grid, a stage): _generate takes them all
   * at once, buildWorldSoon a few milliseconds' worth at a time. The steps are the same either way.
   */
  *_generateSteps() {
    const seed = this.seed;
    const nA = makeNoise2D(seed + 1), nB = makeNoise2D(seed + 2), nC = makeNoise2D(seed + 3);
    const nD = makeNoise2D(seed + 4), nE = makeNoise2D(seed + 5), nF = makeNoise2D(seed + 6);
    const nBump = makeNoise2D(seed + 7), nCol = makeNoise2D(seed + 8);
    this._noise = { nCol, nBump };
    const N = GRID_N, H = this.heights;

    const lakeEdge = (x, z) => {
      const lx = x - LAKE.x, lz = (z - LAKE.z) * 1.12;
      const la = Math.atan2(lz, lx);
      const R = LAKE.r + 26 * Math.sin(la * 3 + 0.6) + 13 * Math.sin(la * 5 + 2.1) + nF(lx * 0.018, lz * 0.018) * 9;
      return R - Math.hypot(lx, lz); // > 0 inside the lake
    };
    this.lakeEdge = lakeEdge;
    const mesaShape = (x, z, m, wob) => {
      const mx = x - m.x, mz = z - m.z;
      const a = Math.atan2(mz, mx);
      const R = m.r + wob * (Math.sin(a * 4 + m.x) * 0.05 + Math.sin(a * 7 + m.z) * 0.035) * m.r;
      return R - Math.hypot(mx, mz); // > 0 on top
    };

    const macro = (x, z) => {
      let h = 3.6 + fbm(nA, x * 0.0035, z * 0.0035, 4) * 5.5;
      const west = smoothstep(-70, -330, x);
      h += west * (5 + fbm(nB, x * 0.0065 + 3, z * 0.0065, 3) * 10);
      const east = smoothstep(120, 320, x);
      h += east * (1.5 + Math.abs(nC(x * 0.009, z * 0.009)) * 4.5);
      // mountain wall: a rounded-square valley, with a notch to the west (Sundown Pass)
      const vn = Math.cbrt(Math.abs(x * x * x) + Math.abs(z * z * z)) + fbm(nD, x * 0.006, z * 0.006, 2) * 26;
      let m = smoothstep(480, 640, vn);
      let foot = smoothstep(452, 500, vn);
      if (x < 0) {
        const pass = Math.exp(-(z * z) / (88 * 88)) * smoothstep(-220, -430, x);
        m *= 1 - 0.93 * pass;
        foot *= 1 - 0.8 * pass;
      }
      h += m * m * 205 + m * ridged(nE, x * 0.0065, z * 0.0065, 4) * 100 + foot * 7;
      // lake basin
      const d = lakeEdge(x, z);
      if (d > -46) {
        h = lerp(h, 0.7, smoothstep(-46, -5, d) * 0.94);
        if (d > -5) h = lerp(h, -0.9 - 6.5 * smoothstep(0, 75, d), smoothstep(-5, 15, d));
        // Egg Rock, a little island
        const ix = x - 44, iz = z + 58;
        h += 3.4 * Math.exp(-(ix * ix + iz * iz) / (13 * 13));
      }
      // mesas
      const md = mesaShape(x, z, MESA, 1);
      if (md > -30) {
        const mask = smoothstep(-26, 0, md);
        const top = MESA.top + nA(x * 0.03, z * 0.03) * 0.5;
        let hm = lerp(h, Math.max(top, h), mask);
        const band = mask * (1 - mask) * 4; // 1 mid-cliff
        hm = lerp(hm, Math.round(hm / 9) * 9, band * 0.3); // strata ledges
        h = hm;
      }
      for (const sm of SMALL_MESAS) {
        const d2 = mesaShape(x, z, sm, 1.6);
        if (d2 > -22) {
          const mask = smoothstep(-20, 0, d2);
          const top = sm.h + nA(x * 0.04, z * 0.04) * 0.8;
          let hm = lerp(h, Math.max(top, h), mask);
          const band = mask * (1 - mask) * 4;
          hm = lerp(hm, Math.round(hm / 7) * 7, band * 0.35);
          h = hm;
        }
      }
      return h;
    };

    // Flat pads for sites so nests, camps and the town sit level.
    const pads = [];
    const pad = (x, z, r, blend, y) => pads.push({ x, z, r, blend, y: y ?? macro(x, z) });
    pad(TOWN.x, TOWN.z, TOWN.r, 40, 4.2);
    for (const s of NEST_SITES) {
      const y = s.final ? MESA.top : Math.max(1.6, macro(s.x, s.z));
      pad(s.x, s.z, s.r + 6, 30, y);
      pad(s.staging.x, s.staging.z, 13, 16, s.final ? MESA.top : undefined);
      if (s.camp) pad(s.camp.x, s.camp.z, 20, 22);
    }
    const stripPads = this.airstrips.map((a) => ({ ...a, y: a.id === 'roost' ? MESA.top : 4.0 }));
    const sited = (x, z) => {
      let h = macro(x, z);
      for (const p of pads) {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < p.r + p.blend) h = lerp(h, p.y, smoothstep(p.r + p.blend, p.r, d));
      }
      for (const a of stripPads) {
        const d = distToSegment(x, z, a.ax, a.az, a.bx, a.bz);
        const hw = a.width / 2 + 3;
        if (d < hw + 30) h = lerp(h, a.y, smoothstep(hw + 30, hw, d));
      }
      return h;
    };

    // --- roads ---
    const roadH = new Float32Array(N * N).fill(NaN);
    const roadD = new Float32Array(N * N).fill(1e9);
    const roadHalf = new Float32Array(N * N);
    const roadRut = new Float32Array(N * N); // 0 smooth .. 1 badly rutted stretch
    this._roadRut = roadRut;
    const built = []; // points of roads already laid, so junctions meet at one height
    const pinY = (p) => {
      let best = null, bd = 9 * 9;
      for (const q of built) {
        const d = (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z);
        if (d < bd) { bd = d; best = q.y; }
      }
      return best;
    };
    for (const def of ROAD_DEFS) {
      const ctrl = def.id === 'ramp'
        ? rampPoints(pinY(RAMP_FOOT) ?? sited(RAMP_FOOT.x, RAMP_FOOT.z))
        : def.pts.map(([x, z]) => ({ x, z }));
      const pts = spline(ctrl, 4);
      // longitudinal profile: follow the land, but smoothed so the road is a road
      const fixed = pts.map((p) => p.y !== undefined);
      const raw = pts.map((p) => (p.y !== undefined ? p.y : sited(p.x, p.z)));
      const ys = raw.map((_, i) => {
        if (fixed[i]) return pts[i].y;
        let s = 0, c = 0;
        for (let j = Math.max(0, i - 6); j <= Math.min(raw.length - 1, i + 6); j++) { s += raw[j]; c++; }
        return Math.max(s / c, 0.9);
      });
      const meet = (end, dir) => {
        const target = pinY(pts[end]);
        if (target === null || fixed[end]) return;
        const delta = target - ys[end];
        for (let s = 0; s < 16; s++) {
          const i = end + dir * s;
          if (i < 0 || i >= ys.length || fixed[i]) break;
          ys[i] += delta * (1 - s / 16);
        }
      };
      meet(0, 1); meet(ys.length - 1, -1);
      // stretches of washboard: the road is not uniformly kind to eggs
      let along = 0;
      const ridx = this.roads.length;
      pts.forEach((p, i) => {
        if (i > 0) along += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
        const ends = Math.min(along, 60) / 60; // town streets and junction approaches stay smooth
        p.rut = def.id === 'strip' ? 0 : smoothstep(0.18, 0.5, nBump(along * 0.011 + ridx * 17.3, ridx * 3.1)) * ends;
      });
      pts.forEach((p, i) => { p.y = ys[i]; });
      const half = def.w / 2, reach = half + 7;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const minX = Math.min(a.x, b.x) - reach, maxX = Math.max(a.x, b.x) + reach;
        const minZ = Math.min(a.z, b.z) - reach, maxZ = Math.max(a.z, b.z) + reach;
        const ix0 = clamp(Math.floor((minX + WORLD_HALF) / CELL), 0, N - 1), ix1 = clamp(Math.ceil((maxX + WORLD_HALF) / CELL), 0, N - 1);
        const iz0 = clamp(Math.floor((minZ + WORLD_HALF) / CELL), 0, N - 1), iz1 = clamp(Math.ceil((maxZ + WORLD_HALF) / CELL), 0, N - 1);
        const o = { t: 0 };
        for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
          const x = ix * CELL - WORLD_HALF, z = iz * CELL - WORLD_HALF;
          const d = distToSegment(x, z, a.x, a.z, b.x, b.z, o);
          const k = iz * N + ix;
          if (d < roadD[k]) {
            roadD[k] = d; roadH[k] = lerp(a.y, b.y, o.t); roadHalf[k] = half; roadRut[k] = lerp(a.rut, b.rut, o.t);
            this.roadMask[k] = 1 - smoothstep(half - 0.5, half + 2.2, d);
          }
        }
      }
      for (const p of pts) built.push(p);
      this.roads.push({ id: def.id, width: def.w, pts });
      yield;
    }

    // --- creek ---
    const creekPts = spline(CREEK.map(([x, z]) => ({ x, z })), 5);
    const creekD = (x, z) => {
      let best = 1e9;
      for (let i = 0; i < creekPts.length - 1; i++) {
        const a = creekPts[i], b = creekPts[i + 1];
        if (Math.abs(x - (a.x + b.x) / 2) > 40 || Math.abs(z - (a.z + b.z) / 2) > 40) continue;
        const d = distToSegment(x, z, a.x, a.z, b.x, b.z);
        if (d < best) best = d;
      }
      return best;
    };

    // --- assemble heights ---
    const rampBase = this.roads.find((r) => r.id === 'ramp').pts[0].y;
    this._flat = new Float32Array(N * N);
    this._creekD = new Float32Array(N * N).fill(1e9);
    for (let iz = 0; iz < N; iz++) {
      const z = iz * CELL - WORLD_HALF;
      for (let ix = 0; ix < N; ix++) {
        const x = ix * CELL - WORLD_HALF;
        const k = iz * N + ix;
        let h = sited(x, z);
        // The Roost ramp is a ledge cut into the mesa, not a causeway: the rock under it and
        // inside it is solid all the way to the wall, and only the outside falls away.
        const mdx = x - MESA.x, mdz = z - MESA.z, mr = Math.hypot(mdx, mdz);
        if (mr < RAMP_R + 36) {
          let deg = Math.atan2(mdz, mdx) * 57.29578;
          if (deg < 0) deg += 360;
          const ledge = deg >= 90 ? lerp(rampBase, MESA.top, (deg - 90) / 270) : MESA.top;
          const keep = deg >= 90 ? 1 : 1 - smoothstep(3, 32, deg); // past the top the shelf fades back into the wall
          if (ledge > h && keep > 0) {
            const outer = RAMP_R + RAMP_SHOULDER;
            const apron = clamp((ledge - h) * 0.42, 3, 26);
            h = lerp(h, ledge, keep * smoothstep(outer + apron, outer, mr));
          }
        }
        let flat = 0; // 1 where the ground has been graded (pads, roads): no bumps there
        for (const p of pads) {
          const d = Math.hypot(x - p.x, z - p.z);
          if (d < p.r + p.blend) flat = Math.max(flat, smoothstep(p.r + p.blend, p.r, d));
        }
        for (const a of stripPads) {
          const d = distToSegment(x, z, a.ax, a.az, a.bx, a.bz);
          if (d < a.width / 2 + 20) flat = Math.max(flat, smoothstep(a.width / 2 + 20, a.width / 2, d));
        }
        // creek channel (shallow where a road fords it)
        let cd = 1e9;
        if (x > 120 && z < -30 && z > -360) {
          cd = creekD(x, z);
          if (cd < 16) {
            const ford = this.roadMask[k];
            h -= (1 - smoothstep(3.5, 15, cd)) * lerp(2.0, 0.55, ford);
          }
        }
        if (roadD[k] < 20) {
          const half = roadHalf[k];
          const m = 1 - smoothstep(half, half + 7, roadD[k]);
          let rh = roadH[k];
          if (cd < 16) rh -= (1 - smoothstep(3.5, 15, cd)) * 0.55;
          h = lerp(h, rh, m);
          flat = Math.max(flat, m);
        }
        this._flat[k] = flat;
        this._creekD[k] = cd;
        H[k] = h;
      }
      yield;
    }
    this.creek = creekPts.map((p) => ({ x: p.x, z: p.z }));

    yield* this._paintBiomes(nBump, nCol, lakeEdge);
    for (const c of this.creek) c.y = this.heightAt(c.x, c.z) + 0.5;
    this._buildTown();
    yield;
    buildNests(this, NEST_SITES, new Rng(seed ^ 0x51ed));
    yield;
    this._buildLandmarks();
    yield;
    this._scatterProps(new Rng(seed ^ 0xa11ce), lakeEdge);
    yield;
    this._buildRampKerb(new Rng(seed ^ 0x6e7b));
    this._buildNav();
  }

  /** Biome colour, surface kind, roughness, and the micro-bumps that make off-road driving risky. A row a step. */
  *_paintBiomes(nBump, nCol, lakeEdge) {
    const N = GRID_N, H = this.heights;
    const col = this.colors, G = GROUND;
    const tmp = [0, 0, 0];
    const mix = (c, t) => { tmp[0] += (c[0] - tmp[0]) * t; tmp[1] += (c[1] - tmp[1]) * t; tmp[2] += (c[2] - tmp[2]) * t; };
    const macroH = new Float32Array(H); // heights before bumps, for slope
    for (let iz = 0; iz < N; iz++) {
      const z = iz * CELL - WORLD_HALF;
      for (let ix = 0; ix < N; ix++) {
        const x = ix * CELL - WORLD_HALF;
        const k = iz * N + ix;
        const h = macroH[k];
        const hx = macroH[iz * N + Math.min(N - 1, ix + 1)] - macroH[iz * N + Math.max(0, ix - 1)];
        const hz = macroH[Math.min(N - 1, iz + 1) * N + ix] - macroH[Math.max(0, iz - 1) * N + ix];
        const slope = Math.hypot(hx, hz) / (2 * CELL);
        const w1 = nCol(x * 0.006, z * 0.006), w2 = nCol(x * 0.013 + 40, z * 0.013 - 17), w3 = nCol(x * 0.03 + 9, z * 0.03 + 71);
        const desert = smoothstep(70, 220, x + w1 * 70 + (z > 250 ? (z - 250) * 0.9 : 0));
        const forest = smoothstep(-30, -170, x + w1 * 60) * smoothstep(-70, -200, z + w2 * 60);
        const d = lakeEdge(x, z);
        const lx = x - LAKE.x, lz = z - LAKE.z;
        const nwShore = smoothstep(0.1, 0.75, (-lx * 0.62 - lz * 0.78) / (Math.hypot(lx, lz) + 1));
        const marsh = smoothstep(-92, -30, d) * nwShore * (1 - smoothstep(60, 110, d));
        let surf = SURF.GRASS, rough = 0.42;
        // grassland base
        tmp[0] = G.grass[0]; tmp[1] = G.grass[1]; tmp[2] = G.grass[2];
        mix(G.dryGrass, smoothstep(-0.05, 0.45, w2) * 0.85);
        if (forest > 0.01) {
          mix(G.forest, forest);
          mix(G.needles, forest * smoothstep(0.0, 0.5, w3) * 0.8);
          if (forest > 0.5) { surf = SURF.FOREST; rough = 0.5; }
        }
        if (desert > 0.01) {
          const c0 = tmp.slice();
          tmp[0] = G.sand[0]; tmp[1] = G.sand[1]; tmp[2] = G.sand[2];
          mix(G.redDust, smoothstep(-0.1, 0.5, w2 + smoothstep(250, 420, x) * 0.35));
          tmp[0] = lerp(c0[0], tmp[0], desert); tmp[1] = lerp(c0[1], tmp[1], desert); tmp[2] = lerp(c0[2], tmp[2], desert);
          if (desert > 0.5) { surf = SURF.SAND; rough = 0.55; }
        }
        // salt flat around the town airstrip
        const sx = (x - 134) / 150, sz = (z - 428) / 46;
        const salt = 1 - smoothstep(0.55, 1.05, Math.sqrt(sx * sx + sz * sz) + w3 * 0.12);
        if (salt > 0.01) { mix(G.salt, salt); if (salt > 0.5) { surf = SURF.SALT; rough = 0.08; } }
        if (marsh > 0.01) {
          mix(G.marsh, marsh);
          mix(G.reed, marsh * smoothstep(0.1, 0.5, w3) * 0.7);
          if (marsh > 0.5) { surf = SURF.MUD; rough = 0.35; }
        }
        // beach and lake bed
        if (d > -16) {
          mix(G.sandPale, smoothstep(-16, -4, d) * (1 - marsh * 0.8));
          if (d > -3) { mix(G.lakebed, smoothstep(-3, 14, d)); }
          if (h < WATER_Y - 0.05) { surf = SURF.WATER; rough = 0.2; }
        }
        // rock on steep ground, snow up high
        const rocky = smoothstep(0.55, 0.95, slope + w3 * 0.08);
        if (rocky > 0.01) {
          const red = Math.max(desert, smoothstep(40, 10, Math.hypot(x - MESA.x, z - MESA.z) - MESA.r - 30));
          const rc = [lerp(G.rock[0], G.redRock[0], red), lerp(G.rock[1], G.redRock[1], red), lerp(G.rock[2], G.redRock[2], red)];
          mix(rc, rocky);
          if (rocky > 0.5) { surf = SURF.ROCK; rough = 0.9; }
        }
        // mesa tops: red dust
        if (h > 20 && slope < 0.5 && Math.hypot(x - MESA.x, z - MESA.z) < MESA.r + 10) mix(G.redDust, 0.85);
        const snow = smoothstep(120, 165, h + w2 * 18);
        if (snow > 0.01) mix(G.snow, snow * (1 - rocky * 0.5));
        // creek bed
        const cd = this._creekD[k];
        if (cd < 9) { mix(G.lakebed, 1 - smoothstep(3, 9, cd)); if (cd < 4) surf = SURF.WATER; }
        const road = this.roadMask[k];
        let roadRough = -1;
        if (road > 0.01) {
          const rut = this._roadRut[k];
          mix(G.road, road);
          mix(RUT_COLOR, road * rut * 0.45);
          if (road > 0.5) { surf = SURF.ROAD; roadRough = 0.04 + rut * 0.36; if (cd < 7) { roadRough = 0.5; surf = SURF.WATER; } }
        }
        // gentle large-scale tint variation so the land is not flat-coloured (kept small: camo reads this)
        const v = 1 + w3 * 0.025;
        col[k * 3] = clamp01(tmp[0] * v); col[k * 3 + 1] = clamp01(tmp[1] * v); col[k * 3 + 2] = clamp01(tmp[2] * v);
        this.surface[k] = surf;
        const flat = this._flat[k];
        rough *= 1 - flat;
        if (roadRough >= 0) rough = roadRough;
        this.rough[k] = rough;
        // micro relief: what the buggy's suspension has to deal with off-road
        if (rough > 0.01 && h > WATER_Y - 0.3) {
          const b = nBump(x * 0.085, z * 0.085) * 0.55 + nBump(x * 0.19 + 5, z * 0.19 - 3) * 0.3;
          H[k] += b * rough * 0.62;
        }
      }
      yield;
    }
  }

  _buildTown() {
    const t = this.town;
    const y = this.heightAt(t.x, t.z);
    // Main street runs east-west. rot 0 = door faces +z (south side of street faces north -> rot PI).
    const B = (type, dx, dz, w, d, h, rot, extra = {}) => {
      const x = t.x + dx, z = t.z + dz;
      this.props.push({ t: 'building', v: type, x, y: this.heightAt(x, z), z, r: rot, w, d, h, ...extra });
      this.addCollider({ k: 1, x, z, hx: w / 2, hz: d / 2, rot, h, sight: true });
    };
    B('saloon', -34, -17, 15, 10, 8.5, 0);
    B('store', -14, -17, 11, 9, 6.5, 0);
    B('sheriff', 6, -17, 10, 9, 6, 0);
    B('bank', 26, -18, 11, 10, 7, 0);
    B('stable', -52, 17, 15, 11, 6.5, Math.PI);
    B('barn', -28, 18, 13, 12, 8, Math.PI);
    B('hotel', -4, 17, 12, 9, 9.5, Math.PI);
    B('smithy', 18, 17, 10, 8, 5.5, Math.PI);
    B('hangar', 96, 40, 16, 13, 7, -Math.PI / 2);
    // water tower
    this.props.push({ t: 'watertower', x: t.x + 44, y, z: t.z + 14, r: 0.4, s: 1 });
    this.addCollider({ k: 0, x: t.x + 44, z: t.z + 14, r: 2.2, h: 10, sight: true });
    this.spawn = { x: t.x - 6, z: t.z + 2, r: 7 };
    this.buggyStart = { x: t.x - 22, z: t.z + 1, yaw: Math.PI / 2 };
    this.horseStarts = [{ x: t.x - 46, z: t.z + 6 }, { x: t.x - 50, z: t.z + 3 }, { x: t.x - 54, z: t.z + 6 }, { x: t.x - 58, z: t.z + 3 }];
    this.planeStart = { x: 52, z: 426, yaw: Math.PI / 2 };
    this.townCamp = { x: t.x + 6, z: t.z + 2 };
  }

  _buildLandmarks() {
    for (const l of this.landmarks) {
      l.y = this.heightAt(l.x, l.z);
      this.props.push({ t: 'landmark', v: l.id, x: l.x, y: l.y, z: l.z, r: 0, s: 1 });
    }
    const lm = (id) => this.landmarks.find((l) => l.id === id);
    const c = (id, dx, dz, r, h, sight = true) => { const l = lm(id); this.addCollider({ k: 0, x: l.x + dx, z: l.z + dz, r, h, sight }); };
    c('windmill', 0, 0, 2.6, 14);
    c('arch', -7, 0, 3, 12); c('arch', 7, 0, 3, 12);
    c('sisters', -6, 2, 3.2, 26); c('sisters', 1, -4, 3.8, 34); c('sisters', 7, 3, 2.8, 22);
    c('prickly', 0, 0, 1.3, 9);
    c('hollow', 0, 0, 3, 16);
    c('lookout', 0, 0, 2.4, 12);
    c('mine', 0, -4, 5, 6);
    // the Sunken Belle lies bow-up on a slant: hull, deckhouse, stern, and the paddle box
    c('steamboat', -1.5, -5.8, 3, 6); c('steamboat', 0, 0, 3, 6); c('steamboat', 1.4, 5.3, 2.6, 6); c('steamboat', -2.3, -9.1, 2.4, 4);
  }

  /** Trees, rocks, cacti and scrub: deterministic scatter by biome, kept off roads and sites. */
  _scatterProps(rng, lakeEdge) {
    const clearOf = (x, z, pad) => {
      if (this.roadAt(x, z) > 0.02) return false;
      if (Math.hypot(x - this.town.x, z - this.town.z) < this.town.r + pad) return false;
      for (const n of NEST_SITES) {
        if (Math.hypot(x - n.x, z - n.z) < n.r + 10 + pad) return false;
        if (Math.hypot(x - n.staging.x, z - n.staging.z) < 16 + pad) return false;
        if (n.camp && Math.hypot(x - n.camp.x, z - n.camp.z) < 22 + pad) return false;
      }
      for (const a of this.airstrips) if (distToSegment(x, z, a.ax, a.az, a.bx, a.bz) < a.width / 2 + 8 + pad) return false;
      for (const l of this.landmarks) if (Math.hypot(x - l.x, z - l.z) < l.r + 6 + pad) return false;
      // keep the mesa top clear for the finale
      if (Math.hypot(x - MESA.x, z - MESA.z) < MESA.r + 4) return false;
      return true;
    };
    const STEP = 9;
    for (let gz = -WORLD_HALF + 20; gz < WORLD_HALF - 20; gz += STEP) {
      for (let gx = -WORLD_HALF + 20; gx < WORLD_HALF - 20; gx += STEP) {
        const x = gx + rng.range(0, STEP), z = gz + rng.range(0, STEP);
        const roll = rng.next(), s = rng.range(0.8, 1.35), r = rng.range(0, TAU), v = rng.int(4);
        const k = this._nearestIdx(x, z);
        const h = this.heights[k];
        if (h < WATER_Y + 0.4 || h > 150) continue;
        const surf = this.surface[k];
        const vn = Math.cbrt(Math.abs(x * x * x) + Math.abs(z * z * z));
        const n = this.normalAt(x, z);
        if (n[1] < 0.82) { // steep: only the odd boulder, and only on the lower scree, never up the walls
          if (roll < 0.06 && n[1] > 0.62 && h < 42 && vn < 560) this._prop('rock', x, z, s * 1.4, r, v, 1.1 * s, 1.6, true);
          continue;
        }
        if (!clearOf(x, z, 0)) continue;
        const d = lakeEdge(x, z);
        if (surf === SURF.FOREST) {
          if (roll < 0.34) this._prop('pine', x, z, s * 1.15, r, v, 0.5, 9, false);
          else if (roll < 0.4) this._prop('rock', x, z, s, r, v, 0.9 * s, 1.2, s > 1.15);
          else if (roll < 0.5) this._prop('bush', x, z, s, r, v);
          else if (roll < 0.53) this._prop('stump', x, z, s, r, v, 0.5, 0.7, false);
        } else if (surf === SURF.SAND) {
          if (roll < 0.045) this._prop('cactus', x, z, s, r, v, 0.45, 4, false);
          else if (roll < 0.115) this._prop('rock', x, z, s * 1.1, r, v, 0.95 * s, 1.3, s > 1.1);
          else if (roll < 0.17) this._prop('scrub', x, z, s, r, v);
          else if (roll < 0.178) this._prop('deadtree', x, z, s, r, v, 0.4, 5, false);
          else if (roll < 0.186) this._prop('bones', x, z, s, r, v);
        } else if (surf === SURF.GRASS) {
          if (roll < 0.028) this._prop('oak', x, z, s * 1.2, r, v, 0.6, 8, false);
          else if (roll < 0.06) this._prop('rock', x, z, s, r, v, 0.9 * s, 1.2, s > 1.15);
          else if (roll < 0.16) this._prop('bush', x, z, s, r, v);
          else if (roll < 0.17 && d > -60) this._prop('reeds', x, z, s, r, v);
        } else if (surf === SURF.MUD) {
          if (roll < 0.3) this._prop('reeds', x, z, s, r, v);
          else if (roll < 0.33) this._prop('deadtree', x, z, s * 0.9, r, v, 0.4, 5, false);
          else if (roll < 0.36) this._prop('rock', x, z, s * 0.8, r, v, 0.7 * s, 1, false);
        } else if (surf === SURF.ROCK) {
          if (roll < 0.12 && h < 60 && vn < 570) this._prop('rock', x, z, s * 1.3, r, v, 1.05 * s, 1.5, true);
        }
      }
    }
    // shade for the camouflage lighting model: under the forest canopy, and under any big tree
    for (let k = 0; k < this.surface.length; k++) if (this.surface[k] === SURF.FOREST && this.shade[k] < 0.55) this.shade[k] = 0.55;
    for (const pr of this.props) if (pr.t === 'oak' || pr.t === 'pine') this.addShade(pr.x, pr.z, 3.2 * (pr.s || 1) + 1.5, 0.5);
    // soften shade into neighbours
    const N = GRID_N, sh = this.shade, tmp = new Float32Array(sh);
    for (let iz = 1; iz < N - 1; iz++) for (let ix = 1; ix < N - 1; ix++) {
      const k = iz * N + ix;
      sh[k] = (tmp[k] * 2 + tmp[k - 1] + tmp[k + 1] + tmp[k - N] + tmp[k + N]) / 6;
    }
  }
  /**
   * A kerb of boulders along the drop side of the Roost ramp, wherever the fall is worth fearing.
   * Clipping it rattles the crate; without it one bad corner would cost the whole haul.
   */
  _buildRampKerb(rng) {
    const ramp = this.roads.find((r) => r.id === 'ramp');
    const off = ramp.width / 2 + 0.95;
    let prev = null;
    const stone = (x, z) => {
      const dx = x - MESA.x, dz = z - MESA.z, d = Math.hypot(dx, dz);
      if (Math.abs(d - RAMP_R) > 1.5) return; // only the spiral itself, not the foot or the landing
      const ux = dx / d, uz = dz / d;
      const kx = x + ux * off, kz = z + uz * off;
      if (this.heightAt(x, z) - this.heightAt(x + ux * 17, z + uz * 17) < 4) return;
      const s = rng.range(0.72, 1.0);
      this._prop('rock', kx + ux * rng.range(-0.1, 0.25), kz + uz * rng.range(-0.1, 0.25), s, rng.range(0, TAU), rng.int(4), 0.82 * s, 1.2, false);
    };
    for (const p of ramp.pts) {
      if (prev) stone((prev.x + p.x) / 2, (prev.z + p.z) / 2);
      stone(p.x, p.z);
      prev = p;
    }
  }
  _prop(t, x, z, s, r, v, colR = 0, colH = 0, sight = false) {
    const y = this.heightAt(x, z);
    this.props.push({ t, x, y, z, s, r, v });
    if (colR > 0) this.addCollider({ k: 0, x, z, r: colR, h: colH, sight, baseY: y - 0.3 });
  }

  /** Road graph for bot navigation and the valley map. */
  _buildNav() {
    const nodes = [], edges = [];
    const add = (x, z) => { nodes.push({ x, z, y: this.heightAt(x, z) }); edges.push([]); return nodes.length - 1; };
    const link = (a, b) => { if (a !== b && !edges[a].includes(b)) { edges[a].push(b); edges[b].push(a); } };
    for (const road of this.roads) {
      let prev = -1, acc = 1e9, last = null;
      road.pts.forEach((p, i) => {
        if (last) acc += Math.hypot(p.x - last.x, p.z - last.z);
        last = p;
        if (acc >= 11 || i === road.pts.length - 1) {
          let id = -1;
          // weld to an existing node (junctions)
          for (let j = 0; j < nodes.length; j++) if (Math.hypot(nodes[j].x - p.x, nodes[j].z - p.z) < 6) { id = j; break; }
          if (id < 0) id = add(p.x, p.z);
          if (prev >= 0) link(prev, id);
          prev = id; acc = 0;
        }
      });
    }
    this.nav = { nodes, edges };
  }
  nearestNavNode(x, z) {
    let best = -1, bd = 1e18;
    const nodes = this.nav.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const d = (nodes[i].x - x) * (nodes[i].x - x) + (nodes[i].z - z) * (nodes[i].z - z);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  /** A* over the road graph; returns a list of {x,z} from near (ax,az) to near (bx,bz). */
  findRoute(ax, az, bx, bz) {
    const { nodes, edges } = this.nav;
    const s = this.nearestNavNode(ax, az), g = this.nearestNavNode(bx, bz);
    if (s < 0 || g < 0) return [{ x: bx, z: bz }];
    const open = new Set([s]), came = new Map(), gs = new Map([[s, 0]]), fs = new Map([[s, 0]]);
    const hd = (i) => Math.hypot(nodes[i].x - nodes[g].x, nodes[i].z - nodes[g].z);
    while (open.size) {
      let cur = -1, cf = 1e18;
      for (const i of open) { const f = fs.get(i); if (f < cf) { cf = f; cur = i; } }
      if (cur === g) break;
      open.delete(cur);
      for (const nb of edges[cur]) {
        const t = gs.get(cur) + Math.hypot(nodes[nb].x - nodes[cur].x, nodes[nb].z - nodes[cur].z);
        if (t < (gs.get(nb) ?? 1e18)) { came.set(nb, cur); gs.set(nb, t); fs.set(nb, t + hd(nb)); open.add(nb); }
      }
    }
    const path = [];
    let c = g;
    while (c !== undefined) { path.push({ x: nodes[c].x, z: nodes[c].z }); c = came.get(c); }
    path.reverse();
    path.push({ x: bx, z: bz });
    return path;
  }
}

let _shared = null;
let _building = null; // while buildWorldSoon lays the valley out: { world, steps, done, resolve }

/** The valley is identical for every session, so build it once per process. */
export function getWorld() {
  if (_building) { // asked for before the slices are done: do the rest now
    const b = _building;
    _building = null;
    let r;
    do r = b.steps.next(); while (!r.done);
    _shared = b.world;
    b.resolve(_shared);
  }
  if (!_shared) _shared = new World(WORLD_SEED);
  return _shared;
}

/** Whether the shared valley is laid out, so that getWorld() will not have to finish it. */
export function worldReady() { return _shared !== null; }

/**
 * Builds the shared valley a slice at a time, about sliceMs of work each, with a pause between
 * for whatever else is waiting: a server that has just opened its port can answer its first
 * visitors while the valley is laid out, which is most of its start-up. Resolves to the valley.
 * getWorld() called meanwhile finishes it there and then.
 */
export function buildWorldSoon(sliceMs = 8) {
  if (_shared) return Promise.resolve(_shared);
  if (_building) return _building.done;
  const world = new World(WORLD_SEED, { later: true });
  const b = { world, steps: world._generateSteps() };
  b.done = new Promise((resolve) => { b.resolve = resolve; });
  _building = b;
  const slice = () => {
    if (_building !== b) return; // getWorld() finished it
    const t = performance.now();
    do {
      if (b.steps.next().done) { _building = null; _shared = world; b.resolve(world); return; }
    } while (performance.now() - t < sliceMs);
    setTimeout(slice, 0);
  };
  setTimeout(slice, 0);
  return b.done;
}
