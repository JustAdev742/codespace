/**
 * Grade-constrained road routing over terrain — how mountain roads find their switchbacks.
 *
 * Hybrid A* on a square lattice (default 20 m) whose states are (cell, heading) with 16
 * headings (king + knight moves, so straight runs can follow contours at shallow angles).
 * From each state the road may continue or turn by up to ±90° per move. Each move's grade is
 * measured over the whole move and its steeper half (a half-resolution height raster, so ridges
 * and gullies between lattice points are seen). Up to the search grade a move costs
 * length × (1 + steepness² + cross-slope); beyond it the cost explodes quadratically (the
 * profile will need a bridge, tunnel or deep cut there) and beyond 3× it is impossible — so a
 * route always exists, but leaves the grade only where the mountain leaves no choice.
 * A turn penalty grows with the turn angle. The heuristic max(distance, |Δh| / (1.1·grade))
 * is admissible because climbing faster than the search grade costs more per metre of height.
 * Route on smooth (macro) terrain: metre-scale bumps are cut and filled, not steered around.
 *
 * A switchback emerges as two consecutive 90° turns separated by one short move; `fillet()`
 * turns every corner into a circular arc (radius limited by the neighbouring segments), so
 * those become proper hairpins with a radius of half the move length.
 *
 * Deterministic: integer lattice, typed arrays, a binary heap with a stable tie-break.
 */
import type { Vec2 } from '../../math/geom2d';
import { boxBlur, makeGridSpec, sampleBilinear } from './raster';

export interface RouteTerrain {
  height(x: number, z: number): number;
}

export interface RouteOptions {
  /** Lattice spacing (m). */
  cell: number;
  /** Search grade limit (fraction) on natural terrain; keep below the design grade. */
  maxGrade: number;
  /** Corridor margin around the endpoints' bounding box (m). */
  margin: number;
  /** True where the road may not go (water, airfield, ...). Sampled on the half-res raster. */
  blocked(x: number, z: number): boolean;
  /** Optional heading (radians, atan2(dz, dx)) the road arrives at the start with. */
  startDir?: number;
  /** Per-move cost added for each 22.5° step of turning (index = steps 0..4). */
  turnCost?: readonly number[];
  /** Weight of the steepness term. */
  steepWeight?: number;
  /** Moves steeper than maxGrade · hardFactor are impossible (default 8: only true cliffs). */
  hardFactor?: number;
  /** Cost weight of exceeding maxGrade (quadratic in the excess, default 60). */
  overGradeWeight?: number;
  /** Hard cap on expanded states (safety for pathological inputs). */
  maxExpansions?: number;
}

export interface RouteResult {
  points: Vec2[];
  /** Heading of the last move (radians), to chain the next segment smoothly. */
  endDir: number;
  expanded: number;
  ms: number;
}

/** 16 lattice directions ordered by angle (dx, dz in cells). */
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1],
  [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1],
];
const DIR_LEN = DIRS.map(([dx, dz]) => Math.hypot(dx, dz));
const DEFAULT_TURN = [0, 3, 10, 34, 85] as const;

/**
 * Route from A to B. Returns null when no route exists inside the corridor (the caller then
 * falls back to a straight alignment with cut/fill and structures).
 */
export function routeGradeLimited(ax: number, az: number, bx: number, bz: number, terrain: RouteTerrain, o: RouteOptions): RouteResult | null {
  const t0 = nowMs();
  const c = o.cell;
  const minX = Math.min(ax, bx) - o.margin, maxX = Math.max(ax, bx) + o.margin;
  const minZ = Math.min(az, bz) - o.margin, maxZ = Math.max(az, bz) + o.margin;
  const nx = Math.ceil((maxX - minX) / c) + 1;
  const nz = Math.ceil((maxZ - minZ) / c) + 1;
  // Half-resolution raster: node (ix, iz) is at (2ix, 2iz); move midpoints land on odd indices.
  const hx = 2 * nx - 1, hz = 2 * nz - 1;
  const H = new Float32Array(hx * hz);
  const B = new Uint8Array(hx * hz);
  for (let k = 0; k < hz; k++) {
    const z = minZ + k * c * 0.5;
    for (let i = 0; i < hx; i++) {
      const x = minX + i * c * 0.5;
      H[k * hx + i] = terrain.height(x, z);
      B[k * hx + i] = o.blocked(x, z) ? 1 : 0;
    }
  }
  const sx = clampInt(Math.round((ax - minX) / c), 0, nx - 1), sz = clampInt(Math.round((az - minZ) / c), 0, nz - 1);
  const gx = clampInt(Math.round((bx - minX) / c), 0, nx - 1), gz = clampInt(Math.round((bz - minZ) / c), 0, nz - 1);
  // The endpoints themselves are always allowed (they sit on existing roads).
  B[2 * sz * hx + 2 * sx] = 0;
  B[2 * gz * hx + 2 * gx] = 0;

  const N = nx * nz * 16;
  const gScore = new Float32Array(N).fill(Infinity);
  const parent = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = new StateHeap();
  const g = o.maxGrade;
  const hardG = g * (o.hardFactor ?? 8);
  const overW = o.overGradeWeight ?? 60;
  const turn = o.turnCost ?? DEFAULT_TURN;
  const steepW = o.steepWeight ?? 0.6;
  const goalH = H[2 * gz * hx + 2 * gx]!;
  // Climbing faster than g costs more per metre of height than climbing at g (overW is large),
  // so |dh| / (1.1 g) never overestimates the remaining cost.
  const gH = g * 1.1;
  const heur = (ix: number, iz: number): number => {
    const d = Math.hypot(ix - gx, iz - gz) * c;
    const dh = Math.abs(H[2 * iz * hx + 2 * ix]! - goalH) / gH;
    return d > dh ? d : dh;
  };

  let startDirs: number[];
  if (o.startDir !== undefined) {
    const k = dirIndex(o.startDir);
    startDirs = [k, (k + 1) & 15, (k + 15) & 15];
  } else startDirs = Array.from({ length: 16 }, (_, i) => i);
  for (const d of startDirs) {
    const s = (sz * nx + sx) * 16 + d;
    gScore[s] = 0;
    heap.push(heur(sx, sz), s);
  }

  const maxExp = o.maxExpansions ?? 2_000_000;
  let expanded = 0;
  let goalState = -1;
  while (heap.size > 0) {
    const s = heap.pop();
    if (closed[s]) continue;
    closed[s] = 1;
    const d = s & 15;
    const cellIdx = s >> 4;
    const ix = cellIdx % nx, iz = (cellIdx / nx) | 0;
    if (ix === gx && iz === gz) {
      goalState = s;
      break;
    }
    if (++expanded > maxExp) break;
    const g0 = gScore[s]!;
    const h0 = H[2 * iz * hx + 2 * ix]!;
    for (let dt = -4; dt <= 4; dt++) {
      const nd = (d + dt + 16) & 15;
      const [ddx, ddz] = DIRS[nd]!;
      const jx = ix + ddx, jz = iz + ddz;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const mid = (2 * iz + ddz) * hx + (2 * ix + ddx);
      const end = 2 * jz * hx + 2 * jx;
      if (B[mid] || B[end]) continue;
      const len = DIR_LEN[nd]! * c;
      const h1 = H[end]!, hm = H[mid]!;
      // Grade over the move, and over its steeper half (ridges and gullies between nodes).
      const grade = Math.max(Math.abs(h1 - h0) / len, Math.max(Math.abs(hm - h0), Math.abs(h1 - hm)) * 2 / len * 0.7);
      if (grade > hardG) continue;
      const r = grade / g;
      // Over the search grade the move is allowed but expensive: the profile will need a
      // bridge, tunnel or deep cut there, so the route only does it when nothing else works.
      const over = r > 1 ? overW * (r - 1) * (r - 1) : 0;
      const cross = crossSlope(H, hx, hz, 2 * jx, 2 * jz, c);
      const cost = len * (1 + steepW * (r > 1 ? 1 : r * r) + over + 1.5 * Math.max(0, cross - 0.35)) + turn[Math.abs(dt)]!;
      const ns = (jz * nx + jx) * 16 + nd;
      if (closed[ns]) continue;
      const ng = g0 + cost;
      if (ng < gScore[ns]!) {
        gScore[ns] = ng;
        parent[ns] = s;
        heap.push(ng + heur(jx, jz), ns);
      }
    }
  }
  if (goalState < 0) return null;

  const cells: number[] = [];
  for (let s = goalState; s >= 0; s = parent[s]!) cells.push(s);
  cells.reverse();
  const points: Vec2[] = [];
  for (let i = 0; i < cells.length; i++) {
    const cellIdx = cells[i]! >> 4;
    const ix = cellIdx % nx, iz = (cellIdx / nx) | 0;
    points.push([minX + ix * c, minZ + iz * c]);
  }
  points[0] = [ax, az];
  if (points.length === 1) points.push([bx, bz]);
  else points[points.length - 1] = [bx, bz];
  const last = DIRS[goalState & 15]!;
  return { points: removeLoops(simplifyCollinear(points)), endDir: Math.atan2(last[1], last[0]), expanded, ms: nowMs() - t0 };
}

/**
 * Cut out self-crossing loops (a spiral would need the road to bridge over itself). The road
 * goes straight through the crossing point instead; the profile absorbs the extra climb.
 */
export function removeLoops(pts: Vec2[]): Vec2[] {
  let out = pts;
  for (let guard = 0; guard < 64; guard++) {
    let hit: { i: number; j: number; x: number; z: number } | null = null;
    for (let i = 0; i + 1 < out.length && !hit; i++) {
      const a = out[i]!, b = out[i + 1]!;
      for (let j = i + 2; j + 1 < out.length; j++) {
        const c = out[j]!, d = out[j + 1]!;
        const rx = b[0] - a[0], rz = b[1] - a[1], sx = d[0] - c[0], sz = d[1] - c[1];
        const den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-9) continue;
        const qx = c[0] - a[0], qz = c[1] - a[1];
        const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
        if (t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6) {
          hit = { i, j, x: a[0] + rx * t, z: a[1] + rz * t };
          break;
        }
      }
    }
    if (!hit) return out;
    out = [...out.slice(0, hit.i + 1), [hit.x, hit.z], ...out.slice(hit.j + 1)];
  }
  return out;
}

/**
 * Cut spikes out of a path: a vertex where the path turns by more than `maxTurnDeg` (a loop
 * removal splice, two routed legs meeting head-on) is replaced, together with `cut` metres of path
 * on either side, by a straight chord; repeated until no vertex turns that sharply, so the fillet
 * can round every corner. Hairpin arcs (many vertices of a few tens of degrees each) are kept.
 */
export function despike(pts: readonly Vec2[], maxTurnDeg = 100, cut = 25): Vec2[] {
  let out = pts.slice();
  const cosMax = Math.cos((maxTurnDeg * Math.PI) / 180);
  for (let guard = 0; guard < 200 && out.length >= 3; guard++) {
    let worst = -1, worstCos = cosMax;
    for (let i = 1; i + 1 < out.length; i++) {
      const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;
      const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
      const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
      if (lu < 1e-9 || lv < 1e-9) continue;
      const cos = (ux * vx + uz * vz) / (lu * lv);
      if (cos < worstCos) {
        worstCos = cos;
        worst = i;
      }
    }
    if (worst < 0) return out;
    const cum: number[] = [0];
    for (let i = 1; i < out.length; i++) cum.push(cum[i - 1]! + Math.hypot(out[i]![0] - out[i - 1]![0], out[i]![1] - out[i - 1]![1]));
    const total = cum[cum.length - 1]!;
    const s0 = Math.max(0, cum[worst]! - cut), s1 = Math.min(total, cum[worst]! + cut);
    const at = (s: number): Vec2 => {
      let k = 0;
      while (k + 2 < cum.length && cum[k + 1]! < s) k++;
      const t = (s - cum[k]!) / Math.max(1e-9, cum[k + 1]! - cum[k]!);
      return [out[k]![0] + (out[k + 1]![0] - out[k]![0]) * t, out[k]![1] + (out[k + 1]![1] - out[k]![1]) * t];
    };
    const next: Vec2[] = [];
    for (let k = 0; k < out.length; k++) if (cum[k]! < s0 - 1e-6) next.push(out[k]!);
    next.push(at(s0), at(s1));
    for (let k = 0; k < out.length; k++) if (cum[k]! > s1 + 1e-6) next.push(out[k]!);
    out = next;
  }
  return out;
}

/** Magnitude of the terrain gradient at a half-raster node (central differences). */
function crossSlope(H: Float32Array, hx: number, hz: number, i: number, k: number, c: number): number {
  const i0 = i > 0 ? i - 1 : i, i1 = i < hx - 1 ? i + 1 : i;
  const k0 = k > 0 ? k - 1 : k, k1 = k < hz - 1 ? k + 1 : k;
  const half = c * 0.5;
  const gx = (H[k * hx + i1]! - H[k * hx + i0]!) / ((i1 - i0) * half || 1);
  const gz = (H[k1 * hx + i]! - H[k0 * hx + i]!) / ((k1 - k0) * half || 1);
  return Math.hypot(gx, gz);
}

function dirIndex(angle: number): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < 16; i++) {
    const a = Math.atan2(DIRS[i]![1], DIRS[i]![0]);
    let d = Math.abs(a - angle) % (Math.PI * 2);
    if (d > Math.PI) d = Math.PI * 2 - d;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Drop interior points that continue straight. */
export function simplifyCollinear(pts: Vec2[]): Vec2[] {
  if (pts.length <= 2) return pts;
  const out: Vec2[] = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1]!, b = pts[i]!, c = pts[i + 1]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
    if (Math.abs(cross) < 1e-6 && dot > 0) continue;
    out.push(b);
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/**
 * Replace every corner of a polyline by a circular arc tangent to both neighbouring segments.
 * The arc radius is `maxRadius`, reduced so the tangent points stay within half of each
 * neighbouring segment (the full segment at the polyline ends), but never below `minRadius`
 * (then the corner is kept sharp). Arcs are sampled every `step` metres.
 */
export function fillet(pts: readonly Vec2[], maxRadius: number, minRadius: number, step: number): Vec2[] {
  if (pts.length < 3) return pts.slice();
  const out: Vec2[] = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1]!, p1 = pts[i]!, p2 = pts[i + 1]!;
    const ux = p1[0] - p0[0], uz = p1[1] - p0[1];
    const vx = p2[0] - p1[0], vz = p2[1] - p1[1];
    const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    if (lu < 1e-6 || lv < 1e-6) continue;
    const ax = ux / lu, az = uz / lu, bx = vx / lv, bz = vz / lv;
    const cosT = Math.max(-1, Math.min(1, ax * bx + az * bz));
    const theta = Math.acos(cosT); // turning angle
    if (theta < 1e-3) {
      out.push(p1);
      continue;
    }
    const availU = i === 1 ? lu : lu / 2;
    const availV = i === pts.length - 2 ? lv : lv / 2;
    const tanHalf = Math.tan(theta / 2);
    let r = Math.min(maxRadius, Math.min(availU, availV) / tanHalf);
    if (r < minRadius || !Number.isFinite(r)) {
      out.push(p1);
      continue;
    }
    const t = r * tanHalf;
    const sx = p1[0] - ax * t, sz = p1[1] - az * t;
    // Centre lies on the inner side: rotate the incoming direction towards the turn.
    const side = ax * bz - az * bx >= 0 ? 1 : -1;
    const cx = sx - az * r * side, cz = sz + ax * r * side;
    const a0 = Math.atan2(sz - cz, sx - cx);
    const arcLen = r * theta;
    const n = Math.max(2, Math.ceil(arcLen / step));
    for (let k = 0; k <= n; k++) {
      const a = a0 + side * theta * (k / n);
      out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Min-heap of (priority, state) with a stable tie-break on the state id. */
class StateHeap {
  #f = new Float64Array(1024);
  #s = new Int32Array(1024);
  size = 0;

  push(f: number, s: number): void {
    if (this.size === this.#f.length) {
      const nf = new Float64Array(this.size * 2);
      nf.set(this.#f);
      this.#f = nf;
      const ns = new Int32Array(this.size * 2);
      ns.set(this.#s);
      this.#s = ns;
    }
    let i = this.size++;
    const F = this.#f, S = this.#s;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (F[p]! < f || (F[p] === f && S[p]! <= s)) break;
      F[i] = F[p]!;
      S[i] = S[p]!;
      i = p;
    }
    F[i] = f;
    S[i] = s;
  }

  pop(): number {
    const F = this.#f, S = this.#s;
    const top = S[0]!;
    const n = --this.size;
    if (n > 0) {
      const f = F[n]!, s = S[n]!;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        let m = l;
        if (r < n && (F[r]! < F[l]! || (F[r] === F[l] && S[r]! < S[l]!))) m = r;
        if (F[m]! > f || (F[m] === f && S[m]! >= s)) break;
        F[i] = F[m]!;
        S[i] = S[m]!;
        i = m;
      }
      F[i] = f;
      S[i] = s;
    }
    return top;
  }
}

// ------------------------------------------------------------------------------------------------
// Switchback climbs
// ------------------------------------------------------------------------------------------------

export interface ClimbOptions {
  /** Grade the legs climb at (fraction): below the design grade, so hairpins can be absorbed. */
  grade: number;
  /** Half-width (m) of the corridor around the guide polyline; legs turn back at its edges. */
  halfWidth: number;
  /** Hairpin radius (m). */
  hairpinRadius: number;
  /** Past the corridor edge, look this far (m) for the gentlest spot to place the hairpin. */
  hairpinSearch?: number;
  /** Integration step (m). */
  step?: number;
  /** Gradient estimation half-distance (m). */
  gradientReach?: number;
  /** True where the road may not go; a leg turns back before such a point. */
  blocked(x: number, z: number): boolean;
}

export interface ClimbResult {
  /**
   * From the guide's first (lower) point to the hand-over point, from which the target is
   * within grade reach (or which a ridge separates from it): the caller routes the rest.
   */
  points: Vec2[];
  hairpins: number;
  /** False when the walk ran out of steps without getting within reach of the target. */
  reached: boolean;
  ms: number;
}

/**
 * Switchback walker for climbs too steep to make directly (the needed length |Δh| / grade is well
 * above the distance). `guide` runs from the low end to the high end through the spec
 * waypoints. Starting at the low end the road traverses the slope at the leg grade — its heading
 * is the contour direction tilted uphill by asin(grade / slope), so legs hug the mountainside
 * into gullies and around spurs like a real mountain road — and turns back through a hairpin (a
 * half circle on the uphill side) when it leaves the corridor around the guide, placed at the
 * gentlest spot within `hairpinSearch` past the edge (real hairpins sit on spurs and benches).
 * On gentle ground it heads for the target; at the target's height it follows the contour to it.
 *
 * Run it on smoothed terrain (smoothedTerrain): gullies narrower than the blur are crossed by
 * the profile (cut, fill, short bridges) instead of being followed.
 */
export function switchbackClimb(guide: readonly Vec2[], terrain: RouteTerrain, o: ClimbOptions): ClimbResult {
  const t0 = nowMs();
  const step = o.step ?? 8;
  const eps = o.gradientReach ?? 18;
  const search = o.hairpinSearch ?? 220;
  const g = o.grade;
  const A = guide[0]!, B = guide[guide.length - 1]!;
  const bx = B[0], bz = B[1];
  const hb = terrain.height(bx, bz);
  const pts: Vec2[] = [[A[0], A[1]]];
  let px = A[0], pz = A[1];
  let hairpins = 0;
  let sign = 0;
  const maxSteps = Math.ceil((Math.abs(hb - terrain.height(A[0], A[1])) / g) * 3 / step) + 400;
  let reached = false;
  const g1 = guide[1] ?? B;
  let prevDx = g1[0] - A[0], prevDz = g1[1] - A[1];
  const l0 = Math.hypot(prevDx, prevDz) || 1;
  prevDx /= l0;
  prevDz /= l0;
  // Past the corridor edge: where the excursion started and its gentlest point so far.
  let edge: { best: number; bestS: number; run: number } | null = null;
  let traverseSteps = 0;
  let bestDist = Infinity;
  const grad = (x: number, z: number): [number, number] => [
    (terrain.height(x + eps, z) - terrain.height(x - eps, z)) / (2 * eps),
    (terrain.height(x, z + eps) - terrain.height(x, z - eps)) / (2 * eps),
  ];
  const hairpinAt = (dx: number, dz: number) => {
    const [gx, gz] = grad(px, pz);
    const side = dx * gz - dz * gx >= 0 ? 1 : -1; // +1: uphill is to the right of travel
    const R = o.hairpinRadius;
    const cx = px - dz * R * side, cz = pz + dx * R * side;
    const a0 = Math.atan2(pz - cz, px - cx);
    const n = Math.max(6, Math.ceil((Math.PI * R) / 5));
    for (let k = 1; k <= n; k++) {
      const ang = a0 + side * Math.PI * (k / n);
      pts.push([cx + Math.cos(ang) * R, cz + Math.sin(ang) * R]);
    }
    const last = pts[pts.length - 1]!;
    px = last[0];
    pz = last[1];
    prevDx = -dx;
    prevDz = -dz;
    sign = -sign;
    hairpins++;
    edge = null;
  };
  for (let it = 0; it < maxSteps; it++) {
    const h = terrain.height(px, pz);
    const toBx = bx - px, toBz = bz - pz;
    const dist = Math.hypot(toBx, toBz);
    if (dist < step * 2 || (dist < 600 && Math.abs(hb - h) <= 0.9 * g * dist)) {
      reached = true;
      break;
    }
    // Following the contour without getting closer (a ridge between us and the target): hand
    // the last stretch to the caller's router.
    if (it % 40 === 0) {
      if (traverseSteps >= 80 && dist > bestDist - 20) {
        reached = true;
        break;
      }
      if (traverseSteps === 0 || it % 80 === 0) bestDist = dist;
    }
    const [gx, gz] = grad(px, pz);
    const S = Math.hypot(gx, gz);
    const tbx = toBx / dist, tbz = toBz / dist;
    let dx: number, dz: number;
    if (h >= hb - 0.5 * g * dist && S > 1e-6) {
      // At the target's height: follow the contour towards it, holding the height.
      const nx = gx / S, nz = gz / S;
      let tx = -nz, tz = nx;
      if (tx * tbx + tz * tbz < 0) {
        tx = -tx;
        tz = -tz;
      }
      const want = clamp((hb - h) / 40, -1, 1) * g;
      const sinP = clamp(want / S, -0.9, 0.9), cosP = Math.sqrt(1 - sinP * sinP);
      dx = tx * cosP + nx * sinP;
      dz = tz * cosP + nz * sinP;
      const w = clamp(1 - dist / 200, 0, 1);
      dx = dx * (1 - w) + tbx * w;
      dz = dz * (1 - w) + tbz * w;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      edge = null;
      traverseSteps++;
    } else if (S <= g) {
      dx = tbx;
      dz = tbz;
      edge = null;
      traverseSteps = 0;
    } else {
      traverseSteps = 0;
      const nx = gx / S, nz = gz / S; // uphill
      let tx = -nz, tz = nx; // a contour direction
      if (sign === 0) sign = tx * tbx + tz * tbz >= 0 ? 1 : -1;
      tx *= sign;
      tz *= sign;
      const sinP = g / S, cosP = Math.sqrt(1 - sinP * sinP);
      dx = tx * cosP + nx * sinP;
      dz = tz * cosP + nz * sinP;
      if (o.blocked(px + dx * step * 2, pz + dz * step * 2)) {
        hairpinAt(prevDx, prevDz);
        continue;
      }
      const dHere = distToGuide(guide, px, pz);
      const outward = dHere > o.halfWidth && distToGuide(guide, px + dx * step, pz + dz * step) > dHere;
      if (outward) {
        if (!edge) edge = { best: pts.length - 1, bestS: S, run: 0 };
        else {
          edge.run += step;
          if (S < edge.bestS) {
            edge.best = pts.length - 1;
            edge.bestS = S;
          }
        }
        if (edge.run >= search || S < 0.3) {
          // Back up to the gentlest spot of the excursion and turn there.
          const keep = edge.best;
          pts.length = keep + 1;
          const p = pts[keep]!, q = pts[Math.max(0, keep - 1)]!;
          px = p[0];
          pz = p[1];
          let ddx = p[0] - q[0], ddz = p[1] - q[1];
          const l = Math.hypot(ddx, ddz);
          if (l < 1e-6) {
            ddx = prevDx;
            ddz = prevDz;
          } else {
            ddx /= l;
            ddz /= l;
          }
          hairpinAt(ddx, ddz);
          continue;
        }
      } else edge = null;
    }
    // Limit the turn per step (≈ 20° per 8 m: a 23 m minimum radius between hairpins).
    const cross = prevDx * dz - prevDz * dx, dot = prevDx * dx + prevDz * dz;
    const ang = Math.atan2(cross, dot);
    const lim = 0.35;
    if (Math.abs(ang) > lim) {
      const a2 = Math.atan2(prevDz, prevDx) + Math.sign(ang) * lim;
      dx = Math.cos(a2);
      dz = Math.sin(a2);
    }
    px += dx * step;
    pz += dz * step;
    prevDx = dx;
    prevDz = dz;
    pts.push([px, pz]);
  }
  return { points: pts, hairpins, reached, ms: nowMs() - t0 };
}

function distToGuide(guide: readonly Vec2[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < guide.length; i++) {
    const a = guide[i]!, b = guide[i + 1]!;
    const abx = b[0] - a[0], abz = b[1] - a[1];
    const l2 = abx * abx + abz * abz;
    let t = l2 > 0 ? ((x - a[0]) * abx + (z - a[1]) * abz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - (a[0] + abx * t), dz = z - (a[1] + abz * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/**
 * A blurred copy of the terrain over a rectangle, for routing on the large-scale landform:
 * gullies and spurs narrower than about twice `blur` disappear (the profile cuts and fills or
 * bridges them later), so switchbacks follow the mountainside rather than every ravine.
 */
export function smoothedTerrain(terrain: RouteTerrain, minX: number, minZ: number, maxX: number, maxZ: number, cell: number, blur: number): RouteTerrain {
  const g = makeGridSpec(minX, minZ, maxX, maxZ, cell);
  const data = new Float32Array(g.nx * g.nz);
  for (let k = 0; k < g.nz; k++) for (let i = 0; i < g.nx; i++) data[k * g.nx + i] = terrain.height(g.x0 + i * cell, g.z0 + k * cell);
  const r = Math.max(1, Math.round(blur / cell / 1.7));
  if (blur > 0) boxBlur(data, g.nx, g.nz, r, 3);
  return { height: (x: number, z: number) => sampleBilinear(g, data, x, z) };
}
