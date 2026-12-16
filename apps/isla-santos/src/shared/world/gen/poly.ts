/**
 * Small polygon toolkit for block and lot generation: signed area, centroid, Douglas–Peucker
 * simplification, half-plane clipping and line splitting (Sutherland–Hodgman), mitred inset
 * with per-side distances, oriented frames and convex overlap tests (separating axes).
 * Polygons are arrays of [x, z]; "CCW" means positive signed area in (x, z).
 */
import type { Vec2 } from '../../math/geom2d';

export function signedArea(p: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[i]!, r = p[(i + 1) % n]!;
    a += q[0] * r[1] - r[0] * q[1];
  }
  return a / 2;
}

export function centroidOf(p: readonly Vec2[]): Vec2 {
  const A = signedArea(p);
  if (Math.abs(A) < 1e-9) {
    let x = 0, z = 0;
    for (const q of p) {
      x += q[0];
      z += q[1];
    }
    return [x / p.length, z / p.length];
  }
  let cx = 0, cz = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[i]!, r = p[(i + 1) % n]!;
    const f = q[0] * r[1] - r[0] * q[1];
    cx += (q[0] + r[0]) * f;
    cz += (q[1] + r[1]) * f;
  }
  return [cx / (6 * A), cz / (6 * A)];
}

export function bboxOf(p: readonly Vec2[]): [number, number, number, number] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const q of p) {
    if (q[0] < x0) x0 = q[0];
    if (q[0] > x1) x1 = q[0];
    if (q[1] < z0) z0 = q[1];
    if (q[1] > z1) z1 = q[1];
  }
  return [x0, z0, x1, z1];
}

/** Douglas–Peucker on a closed ring (keeps the two farthest-apart anchor points). */
export function simplifyRing(p: readonly Vec2[], tol: number): Vec2[] {
  if (p.length <= 4) return p.slice();
  // Anchor: point 0 and the point farthest from it.
  let far = 0, fd = -1;
  for (let i = 1; i < p.length; i++) {
    const d = (p[i]![0] - p[0]![0]) ** 2 + (p[i]![1] - p[0]![1]) ** 2;
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  const a = dp(p.slice(0, far + 1), tol);
  const b = dp([...p.slice(far), p[0]!], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function dp(p: readonly Vec2[], tol: number): Vec2[] {
  if (p.length <= 2) return p.slice();
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, p.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop()!;
    const a = p[i0]!, b = p[i1]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    let best = -1, bd = tol;
    for (let i = i0 + 1; i < i1; i++) {
      const d = Math.abs((p[i]![0] - a[0]) * dz - (p[i]![1] - a[1]) * dx) / l;
      if (d > bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }
  const out: Vec2[] = [];
  for (let i = 0; i < p.length; i++) if (keep[i]) out.push(p[i]!);
  return out;
}

/** Keep the part of polygon p with nx·x + nz·z ≤ c (Sutherland–Hodgman, one plane). */
export function clipHalf(p: readonly Vec2[], nx: number, nz: number, c: number): Vec2[] {
  const out: Vec2[] = [];
  const n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[i]!, b = p[(i + 1) % n]!;
    const da = a[0] * nx + a[1] * nz - c, db = b[0] * nx + b[1] * nz - c;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** Split p by the line through `o` with direction (dx, dz): [left side, right side]. */
export function splitByLine(p: readonly Vec2[], ox: number, oz: number, dx: number, dz: number): [Vec2[], Vec2[]] {
  // Normal (−dz, dx) points to the right of the direction (x east, z south convention).
  const nx = -dz, nz = dx;
  const c = ox * nx + oz * nz;
  return [clipHalf(p, nx, nz, c), clipHalf(p, -nx, -nz, -c)];
}

/** Intersection of convex polygon `subject` with convex `clip` (any orientation). */
export function clipConvex(subject: readonly Vec2[], clip: readonly Vec2[]): Vec2[] {
  let out = subject.slice();
  const s = signedArea(clip) >= 0 ? 1 : -1;
  for (let i = 0, n = clip.length; i < n && out.length; i++) {
    const a = clip[i]!, b = clip[(i + 1) % n]!;
    // Outward normal for a CCW clip polygon is (dz, -dx).
    const nx = (b[1] - a[1]) * s, nz = -(b[0] - a[0]) * s;
    out = clipHalf(out, nx, nz, a[0] * nx + a[1] * nz);
  }
  return out;
}

/**
 * Inset a simple polygon by a per-side distance (side i runs from p[i] to p[i+1]). Each side is
 * moved inwards and consecutive sides are intersected (mitre); nearly parallel neighbours use
 * the averaged offset. Returns null if the result is degenerate or flips orientation.
 */
export function insetPolygon(p: readonly Vec2[], dist: readonly number[]): Vec2[] | null {
  const n = p.length;
  if (n < 3) return null;
  const s = signedArea(p) >= 0 ? 1 : -1;
  const lines: Array<{ px: number; pz: number; dx: number; dz: number }> = [];
  for (let i = 0; i < n; i++) {
    const a = p[i]!, b = p[(i + 1) % n]!;
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz);
    if (l < 1e-9) return null;
    dx /= l;
    dz /= l;
    // Inward normal: for CCW (s = 1) it is (−dz, dx) in this convention.
    const nx = -dz * s, nz = dx * s;
    lines.push({ px: a[0] + nx * dist[i]!, pz: a[1] + nz * dist[i]!, dx, dz });
  }
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const L0 = lines[(i + n - 1) % n]!, L1 = lines[i]!;
    const den = L0.dx * L1.dz - L0.dz * L1.dx;
    if (Math.abs(den) < 0.02) {
      // Nearly parallel: use the start of the current offset line.
      out.push([L1.px, L1.pz]);
      continue;
    }
    const t = ((L1.px - L0.px) * L1.dz - (L1.pz - L0.pz) * L1.dx) / den;
    const x = L0.px + L0.dx * t, z = L0.pz + L0.dz * t;
    // Mitre limit: a vertex shooting far away means a sharp concave corner — bail out.
    const v = p[i]!;
    if (Math.hypot(x - v[0], z - v[1]) > 6 * Math.max(dist[i]!, dist[(i + n - 1) % n]!, 1)) return null;
    out.push([x, z]);
  }
  const a = signedArea(out);
  if (a * s <= 0 || Math.abs(a) < 1) return null;
  if (selfIntersects(out)) return null;
  return out;
}

export function selfIntersects(p: readonly Vec2[]): boolean {
  const n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[i]!, b = p[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = p[j]!, d = p[(j + 1) % n]!;
      if (segCross(a, b, c, d)) return true;
    }
  }
  return false;
}

function segCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function orient(a: Vec2, b: Vec2, c: Vec2): number {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return v > 1e-9 ? 1 : v < -1e-9 ? -1 : 0;
}

/** Separating-axis overlap test for two convex polygons (shrunk by `eps` to ignore touching). */
export function convexOverlap(a: readonly Vec2[], b: readonly Vec2[], eps = 0.05): boolean {
  for (const P of [a, b]) {
    for (let i = 0, n = P.length; i < n; i++) {
      const p = P[i]!, q = P[(i + 1) % n]!;
      const nx = -(q[1] - p[1]), nz = q[0] - p[0];
      const l = Math.hypot(nx, nz);
      if (l < 1e-9) continue;
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (const v of a) {
        const d = (v[0] * nx + v[1] * nz) / l;
        if (d < amin) amin = d;
        if (d > amax) amax = d;
      }
      for (const v of b) {
        const d = (v[0] * nx + v[1] * nz) / l;
        if (d < bmin) bmin = d;
        if (d > bmax) bmax = d;
      }
      if (amax - eps <= bmin || bmax - eps <= amin) return false;
    }
  }
  return true;
}

/** Convex hull (monotone chain), CCW. */
export function convexHull(pts: readonly Vec2[]): Vec2[] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Oriented rectangle from a frame: origin, unit axis u (v = right-hand normal), extents. */
export function rectFromFrame(ox: number, oz: number, ux: number, uz: number, u0: number, u1: number, v0: number, v1: number): Vec2[] {
  const vx = -uz, vz = ux;
  const P = (u: number, v: number): Vec2 => [ox + ux * u + vx * v, oz + uz * u + vz * v];
  return [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
}

/** Extents of a polygon in a frame (origin o, unit u, v = (−uz, ux)). */
export function frameExtents(p: readonly Vec2[], ox: number, oz: number, ux: number, uz: number): [number, number, number, number] {
  const vx = -uz, vz = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const q of p) {
    const dx = q[0] - ox, dz = q[1] - oz;
    const u = dx * ux + dz * uz, v = dx * vx + dz * vz;
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  return [u0, u1, v0, v1];
}

/** Remove consecutive duplicates and A→B→A spikes from a closed ring. */
export function cleanRing(p: readonly Vec2[], eps = 0.05): Vec2[] {
  let out = p.filter((q, i) => {
    const r = p[(i + 1) % p.length]!;
    return Math.abs(q[0] - r[0]) > eps || Math.abs(q[1] - r[1]) > eps;
  });
  let changed = true;
  while (changed && out.length >= 3) {
    changed = false;
    const next: Vec2[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length]!, c = out[(i + 1) % out.length]!;
      if (Math.abs(a[0] - c[0]) <= eps && Math.abs(a[1] - c[1]) <= eps) {
        // spike at i: drop i and its successor duplicate
        changed = true;
        i++;
        continue;
      }
      next.push(out[i]!);
    }
    out = next;
  }
  return out;
}
