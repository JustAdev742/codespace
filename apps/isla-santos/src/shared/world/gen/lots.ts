/**
 * Lot subdivision: splits a block polygon into lots that keep street frontage.
 *
 * Every polygon side carries a tag: the road edge it fronts (>= 0), NO_ACCESS (bounded by a
 * road you cannot build an entrance on: freeway, ramp, rail) or CUT (an internal split line).
 *
 * Frontage is measured along runs of consecutive street sides that turn less than 40° from one
 * side to the next, so a curved suburban street (many short sides) counts as one frontage and a
 * block corner ends it.
 *
 * The block is split recursively (CityEngine-style "recursive OBB" subdivision, Vanegas et al.
 * 2012). Candidate cuts are perpendicular to the frontage run, to the long axis of the
 * minimum-area rectangle and, for deep parcels, to its short axis, at seeded positions near the
 * middle. A line may cross a non-convex piece (curved streets, cul-de-sac slots) several times:
 * the split returns every resulting simple piece. Candidates are scored: pieces without frontage,
 * slivers, extra pieces and very deep narrow lots cost; the cheapest cut wins. A piece stops
 * splitting once its frontage is at most maxFront and its area at most maxArea. Pieces without
 * frontage are block interiors (courtyards, yards, parking): they are returned separately and
 * never become building lots.
 */
import type { Vec2 } from '../../math/geom2d';
import type { Rng } from '../../math/rng';
import { convexHull, signedArea } from './poly';

export const CUT = -1;
export const NO_ACCESS = -2;

/** A polygon (CCW in x, z) with one tag per side (side i runs from pts[i] to pts[i+1]). */
export interface TaggedPoly {
  pts: Vec2[];
  tags: number[];
}

export interface LotRules {
  /** Lots stop splitting once their frontage is at most this (m) and area at most maxArea. */
  maxFront: number;
  maxArea: number;
  /** Pieces smaller than this (m²) are not split further. */
  minArea: number;
  /** Deep parcels (short side above 2 × minDepth) may be cut across their short axis. */
  minDepth: number;
  /** Shortest street frontage (m) that gives a lot access. */
  minFrontage: number;
  /** Position jitter of a cut around the middle (fraction of the extent). */
  jitter: number;
}

/** Minimum-area enclosing rectangle (rotating over hull edge directions). */
export interface Obb {
  cx: number;
  cz: number;
  /** Unit long axis. */
  ux: number;
  uz: number;
  /** Extents along the long and the short axis (full lengths). */
  len: number;
  wid: number;
}

export function minAreaRect(pts: readonly Vec2[]): Obb {
  const hull = pts.length > 3 ? convexHull(pts) : pts.slice();
  let best: Obb = { cx: 0, cz: 0, ux: 1, uz: 0, len: 0, wid: 0 };
  let bestArea = Infinity;
  const n = hull.length;
  for (let i = 0; i < n; i++) {
    const a = hull[i]!, b = hull[(i + 1) % n]!;
    let ux = b[0] - a[0], uz = b[1] - a[1];
    const l = Math.hypot(ux, uz);
    if (l < 1e-6) continue;
    ux /= l;
    uz /= l;
    const vx = -uz, vz = ux;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const q of hull) {
      const u = q[0] * ux + q[1] * uz, v = q[0] * vx + q[1] * vz;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestArea - 1e-6) {
      bestArea = area;
      const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
      const cx = ux * um + vx * vm, cz = uz * um + vz * vm;
      if (u1 - u0 >= v1 - v0) best = { cx, cz, ux, uz, len: u1 - u0, wid: v1 - v0 };
      else best = { cx, cz, ux: vx, uz: vz, len: v1 - v0, wid: u1 - u0 };
    }
  }
  return best;
}

/** Pieces on either side of the line nx·x + nz·z = c, with side tags (new sides get CUT). */
export function splitTagged(p: TaggedPoly, nx: number, nz: number, c: number): TaggedPoly[] | null {
  const n = p.pts.length;
  if (n < 3) return null;
  const d = new Float64Array(n);
  let neg = 0;
  for (let i = 0; i < n; i++) {
    let v = p.pts[i]![0] * nx + p.pts[i]![1] * nz - c;
    // Vertices on the line count as positive so no crossing is ever a touching point.
    if (Math.abs(v) < 1e-7) v = 1e-7;
    d[i] = v;
    if (v < 0) neg++;
  }
  if (neg === 0 || neg === n) return null;
  // Ring with crossing points inserted. X = index into crossings or -1.
  const rx: number[] = [], rz: number[] = [], rt: number[] = [], rX: number[] = [];
  const cross: Array<{ ring: number; s: number }> = [];
  const tx = -nz, tz = nx;
  for (let i = 0; i < n; i++) {
    const a = p.pts[i]!, b = p.pts[(i + 1) % n]!;
    rx.push(a[0]);
    rz.push(a[1]);
    rt.push(p.tags[i]!);
    rX.push(-1);
    const da = d[i]!, db = d[(i + 1) % n]!;
    if (da < 0 !== db < 0) {
      const t = da / (da - db);
      const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      rX.push(cross.length);
      cross.push({ ring: rx.length, s: x * tx + z * tz });
      rx.push(x);
      rz.push(z);
      rt.push(p.tags[i]!);
    }
  }
  if (cross.length < 2 || cross.length % 2) return null;
  // Pair crossings in order along the line: the polygon interior lies between 2k and 2k + 1.
  const order = cross.map((_, k) => k).sort((a, b) => cross[a]!.s - cross[b]!.s);
  const partner = new Int32Array(cross.length);
  for (let k = 0; k < order.length; k += 2) {
    partner[order[k]!] = order[k + 1]!;
    partner[order[k + 1]!] = order[k]!;
  }
  const m = rx.length;
  const visited = new Uint8Array(m);
  const pieces: TaggedPoly[] = [];
  for (let s0 = 0; s0 < m; s0++) {
    if (visited[s0] || rX[s0]! >= 0) continue;
    const pts: Vec2[] = [];
    const tags: number[] = [];
    let i = s0;
    for (let guard = 0; guard <= m + cross.length; guard++) {
      if (guard === m + cross.length) return null;
      visited[i] = 1;
      pts.push([rx[i]!, rz[i]!]);
      const X = rX[i]!;
      if (X >= 0) {
        // Arrived at a crossing along the ring: run along the cut to its partner.
        tags.push(CUT);
        const j = cross[partner[X]!]!.ring;
        visited[j] = 1;
        pts.push([rx[j]!, rz[j]!]);
        tags.push(rt[j]!);
        i = (j + 1) % m;
      } else {
        tags.push(rt[i]!);
        i = (i + 1) % m;
      }
      if (i === s0) break;
    }
    if (pts.length >= 3) pieces.push({ pts, tags });
  }
  return pieces.length >= 2 ? pieces : null;
}

/** Keep the part with nx·x + nz·z <= c, carrying side tags (new sides on the line get CUT). */
export function clipHalfTagged(p: TaggedPoly, nx: number, nz: number, c: number): TaggedPoly {
  const pts: Vec2[] = [];
  const tags: number[] = [];
  const n = p.pts.length;
  for (let i = 0; i < n; i++) {
    const a = p.pts[i]!, b = p.pts[(i + 1) % n]!;
    const T = p.tags[i]!;
    const da = a[0] * nx + a[1] * nz - c, db = b[0] * nx + b[1] * nz - c;
    if (da <= 0) {
      if (db > 0) {
        if (da < 0) {
          const t = da / (da - db);
          pts.push(a);
          tags.push(T);
          pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
          tags.push(CUT);
        } else {
          pts.push(a);
          tags.push(CUT);
        }
      } else {
        pts.push(a);
        tags.push(T);
      }
    } else if (db < 0) {
      const t = da / (da - db);
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      tags.push(T);
    }
  }
  return { pts, tags };
}

/** Street frontage of a piece: its longest run of street sides. */
export interface Frontage {
  /** Longest side of the run (its tag is the lot's front edge); −1 without frontage. */
  side: number;
  /** Run length (m). */
  length: number;
  /** All street-side length (m). */
  total: number;
  /** Frontage frame: run start and unit direction along the street (interior on the left). */
  ox: number;
  oz: number;
  ux: number;
  uz: number;
}

/** Consecutive street sides turning less than this (cos 40°) stay one frontage run. */
const RUN_COS = Math.cos((40 * Math.PI) / 180);

export function bestFrontage(p: TaggedPoly): Frontage {
  const n = p.pts.length;
  const out: Frontage = { side: -1, length: 0, total: 0, ox: 0, oz: 0, ux: 1, uz: 0 };
  if (n < 3) return out;
  const len = new Float64Array(n), dx = new Float64Array(n), dz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = p.pts[i]!, b = p.pts[(i + 1) % n]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    len[i] = l;
    if (l > 1e-9) {
      dx[i] = (b[0] - a[0]) / l;
      dz[i] = (b[1] - a[1]) / l;
    }
    if (p.tags[i]! >= 0) out.total += l;
  }
  const access = (i: number) => p.tags[i]! >= 0;
  // Does side i continue the run of the previous non-degenerate side?
  const continues = (i: number): boolean => {
    if (!access(i)) return false;
    for (let k = 1; k < n; k++) {
      const j = (i - k + n) % n;
      if (len[j]! <= 1e-9) {
        if (!access(j)) return false;
        continue;
      }
      return access(j) && dx[j]! * dx[i]! + dz[j]! * dz[i]! >= RUN_COS;
    }
    return false;
  };
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (!continues(i)) {
      start = i;
      break;
    }
  }
  const whole = start < 0;
  if (whole) start = 0;
  let bestLen = 0, b0 = -1, b1 = -1;
  let runLen = 0, r0 = -1, r1 = -1;
  const close = () => {
    if (r0 >= 0 && runLen > bestLen) {
      bestLen = runLen;
      b0 = r0;
      b1 = r1;
    }
    r0 = -1;
    runLen = 0;
  };
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (!access(i)) {
      close();
      continue;
    }
    if (r0 < 0 || (!continues(i) && !(whole && k === 0))) {
      close();
      r0 = i;
    }
    r1 = i;
    runLen += len[i]!;
  }
  close();
  if (b0 < 0 || bestLen <= 1e-6) return out;
  out.length = bestLen;
  let longest = -1, ll = -1;
  for (let k = 0; ; k++) {
    const i = (b0 + k) % n;
    if (len[i]! > ll) {
      ll = len[i]!;
      longest = i;
    }
    if (i === b1 || k > n) break;
  }
  out.side = longest;
  const a = p.pts[b0]!, e = p.pts[(b1 + 1) % n]!;
  const cl = Math.hypot(e[0] - a[0], e[1] - a[1]);
  if (cl >= 0.35 * bestLen && !(whole && b1 === (b0 - 1 + n) % n)) {
    out.ox = a[0];
    out.oz = a[1];
    out.ux = (e[0] - a[0]) / cl;
    out.uz = (e[1] - a[1]) / cl;
  } else {
    // A strongly curved run (cul-de-sac bulb, roundabout island): frame on its longest side.
    out.ox = p.pts[longest]![0];
    out.oz = p.pts[longest]![1];
    out.ux = dx[longest]!;
    out.uz = dz[longest]!;
  }
  return out;
}

export interface Subdivision {
  lots: TaggedPoly[];
  /** Pieces without street frontage (yards, courtyards, parking). */
  interior: TaggedPoly[];
}

/**
 * Subdivide a block. Deterministic for a given rng state. `maxDepth` guards degenerate input.
 */
export function subdivideBlock(block: TaggedPoly, rules: LotRules, rng: Rng, maxDepth = 18): Subdivision {
  const out: Subdivision = { lots: [], interior: [] };
  const stack: Array<{ p: TaggedPoly; depth: number }> = [{ p: block, depth: 0 }];
  while (stack.length) {
    const { p, depth } = stack.pop()!;
    const area = signedArea(p.pts);
    if (area <= 1) continue;
    const front = bestFrontage(p);
    if (front.length < rules.minFrontage) {
      out.interior.push(p);
      continue;
    }
    if (area < rules.minArea * 2 || depth >= maxDepth || (front.length <= rules.maxFront && area <= rules.maxArea)) {
      out.lots.push(p);
      continue;
    }
    const pieces = chooseSplit(p, area, front, rules, rng);
    if (!pieces) {
      out.lots.push(p);
      continue;
    }
    for (let k = pieces.length - 1; k >= 0; k--) stack.push({ p: pieces[k]!, depth: depth + 1 });
  }
  return out;
}

/** Cost of a candidate split (lower is better; Infinity = unusable). */
function splitCost(pieces: TaggedPoly[], area: number, rules: LotRules): number {
  let cost = (pieces.length - 2) * 0.35;
  let largest = 0;
  for (const q of pieces) {
    const a = signedArea(q.pts);
    if (a <= 0.5) return Infinity;
    largest = Math.max(largest, a);
    const f = bestFrontage(q);
    if (a < rules.minArea * 0.75) cost += f.length >= rules.minFrontage ? 1.5 : 0.6;
    else if (f.length < rules.minFrontage) cost += 1;
    else if (a / f.length > 3.5 * f.length && f.length < rules.maxFront) cost += 0.75;
  }
  // Each cut must make real progress.
  if (largest > area * 0.92) return Infinity;
  return cost;
}

function chooseSplit(p: TaggedPoly, area: number, front: Frontage, rules: LotRules, rng: Rng): TaggedPoly[] | null {
  const j = (rng.next() * 2 - 1) * rules.jitter;
  const fracs = [0.5 + j, 0.5 - j * 0.5, 0.4, 0.6, 0.3, 0.7];
  const obb = minAreaRect(p.pts);
  const axes: Array<{ ax: number; az: number }> = [];
  // Across the frontage first when the street side is the long dimension (narrow lots along it).
  const extent = (ax: number, az: number) => {
    let lo = Infinity, hi = -Infinity;
    for (const q of p.pts) {
      const v = q[0] * ax + q[1] * az;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return { lo, hi };
  };
  if (front.length > rules.maxFront) axes.push({ ax: front.ux, az: front.uz });
  axes.push({ ax: obb.ux, az: obb.uz });
  if (obb.wid > 2 * rules.minDepth) axes.push({ ax: -obb.uz, az: obb.ux });
  let best: TaggedPoly[] | null = null;
  let bestCost = Infinity;
  for (const { ax, az } of axes) {
    const { lo, hi } = extent(ax, az);
    if (hi - lo < 2) continue;
    for (const f of fracs) {
      const c = lo + (hi - lo) * f;
      const pieces = splitTagged(p, ax, az, c);
      if (!pieces) continue;
      const cost = splitCost(pieces, area, rules);
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = pieces;
        if (cost === 0) return best;
      }
    }
  }
  // Only a cut that leaves some lot with frontage is worth making.
  return best && bestCost < 2 ? best : null;
}
