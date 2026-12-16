/**
 * Lot subdivision: splits a block polygon into lots that keep street frontage.
 *
 * Every polygon side carries a tag: the road edge it fronts (>= 0), NO_ACCESS (bounded by a
 * road you cannot build an entrance on: freeway, ramp, rail) or CUT (an internal split line).
 * The block is split recursively across its minimum-area bounding rectangle (CityEngine-style
 * "recursive OBB" subdivision), preferring the cut that leaves both halves with frontage
 * (Vanegas et al. 2012): first across the long axis, then across the short axis for deep
 * parcels, at a seeded position near the middle. A cut is only accepted where the line crosses
 * the polygon boundary exactly twice, so every piece stays a simple polygon. Pieces without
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
  /** Lots stop splitting once their long side is at most this (m) and area at most maxArea. */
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

/** Number of CUT sides of a clipped polygon (a clean split has exactly one per half). */
function cutSides(p: TaggedPoly): number {
  let k = 0;
  for (let i = 0; i < p.tags.length; i++) {
    if (p.tags[i] !== CUT) continue;
    const a = p.pts[i]!, b = p.pts[(i + 1) % p.pts.length]!;
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 1e-6) k++;
  }
  return k;
}

/** Longest single side with street access (m) and its index (−1 if none). */
export function bestFrontage(p: TaggedPoly): { side: number; length: number; total: number } {
  let side = -1, length = 0, total = 0;
  for (let i = 0; i < p.tags.length; i++) {
    if (p.tags[i]! < 0) continue;
    const a = p.pts[i]!, b = p.pts[(i + 1) % p.pts.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    total += l;
    if (l > length) {
      length = l;
      side = i;
    }
  }
  return { side, length, total };
}

export interface Subdivision {
  lots: TaggedPoly[];
  /** Pieces without street frontage (yards, courtyards, parking). */
  interior: TaggedPoly[];
}

/**
 * Subdivide a block. Deterministic for a given rng state. `maxDepth` guards degenerate input.
 */
export function subdivideBlock(block: TaggedPoly, rules: LotRules, rng: Rng, maxDepth = 16): Subdivision {
  const out: Subdivision = { lots: [], interior: [] };
  const stack: Array<{ p: TaggedPoly; depth: number }> = [{ p: block, depth: 0 }];
  while (stack.length) {
    const { p, depth } = stack.pop()!;
    const area = signedArea(p.pts);
    const front = bestFrontage(p);
    const access = front.length >= rules.minFrontage;
    if (!access) {
      if (area > 1) out.interior.push(p);
      continue;
    }
    const obb = minAreaRect(p.pts);
    if (area < rules.minArea * 2 || depth >= maxDepth || (obb.len <= rules.maxFront && area <= rules.maxArea)) {
      out.lots.push(p);
      continue;
    }
    const split = chooseSplit(p, obb, rules, rng);
    if (!split) {
      out.lots.push(p);
      continue;
    }
    stack.push({ p: split[1], depth: depth + 1 }, { p: split[0], depth: depth + 1 });
  }
  return out;
}

function chooseSplit(p: TaggedPoly, obb: Obb, rules: LotRules, rng: Rng): [TaggedPoly, TaggedPoly] | null {
  const j = (rng.next() * 2 - 1) * rules.jitter;
  const fracs = [0.5 + j, 0.5 - j * 0.5, 0.4, 0.6, 0.3, 0.7];
  let fallback: [TaggedPoly, TaggedPoly] | null = null;
  const axes: Array<{ ax: number; az: number; ext: number }> = [{ ax: obb.ux, az: obb.uz, ext: obb.len }];
  if (obb.wid > 2 * rules.minDepth) axes.push({ ax: -obb.uz, az: obb.ux, ext: obb.wid });
  for (const { ax, az, ext } of axes) {
    for (const f of fracs) {
      // Cut line perpendicular to the axis, through centre + axis·(f − 0.5)·ext.
      const ox = obb.cx + ax * (f - 0.5) * ext, oz = obb.cz + az * (f - 0.5) * ext;
      const c = ox * ax + oz * az;
      const A = clipHalfTagged(p, ax, az, c);
      const B = clipHalfTagged(p, -ax, -az, -c);
      if (A.pts.length < 3 || B.pts.length < 3) continue;
      if (cutSides(A) !== 1 || cutSides(B) !== 1) continue;
      const aa = signedArea(A.pts), ab = signedArea(B.pts);
      if (aa < rules.minArea * 0.75 || ab < rules.minArea * 0.75) continue;
      const okA = bestFrontage(A).length >= rules.minFrontage, okB = bestFrontage(B).length >= rules.minFrontage;
      if (okA && okB) return [A, B];
      if (!fallback && (okA || okB)) fallback = [A, B];
    }
  }
  return fallback;
}
