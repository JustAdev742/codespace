/**
 * 2D geometry on the ground plane. Convention everywhere in the project:
 *   x = metres east, z = metres south (so north is -z), y = metres up.
 * A Vec2 here is [x, z].
 */
export type Vec2 = readonly [number, number];
export type Polygon = readonly Vec2[];

export interface Aabb2 {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export function aabbOf(points: readonly Vec2[]): Aabb2 {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, minZ, maxX, maxZ };
}

export function aabbContains(b: Aabb2, x: number, z: number, pad = 0): boolean {
  return x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad;
}

/** Even–odd point-in-polygon (works for either winding). */
export function pointInPolygon(x: number, z: number, poly: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Squared distance from p to segment ab, and the parameter t of the closest point. */
export function segmentDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): { d2: number; t: number } {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + dx * t - px, cz = az + dz * t - pz;
  return { d2: cx * cx + cz * cz, t };
}

/** Distance from a point to a polyline (open). */
export function distanceToPolyline(x: number, z: number, pts: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const { d2 } = segmentDistSq(x, z, a[0], a[1], b[0], b[1]);
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** Distance from a point to a polygon's boundary (closed). */
export function distanceToPolygonEdge(x: number, z: number, poly: Polygon): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!, b = poly[i]!;
    const { d2 } = segmentDistSq(x, z, a[0], a[1], b[0], b[1]);
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** Signed distance: negative inside, positive outside. */
export function signedDistanceToPolygon(x: number, z: number, poly: Polygon): number {
  const d = distanceToPolygonEdge(x, z, poly);
  return pointInPolygon(x, z, poly) ? -d : d;
}

/** Shoelace area; positive when counter-clockwise in (x, z) with z pointing "down" on screen. */
export function polygonArea(poly: Polygon): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += (poly[j]![0] * poly[i]![1]) - (poly[i]![0] * poly[j]![1]);
  }
  return a / 2;
}

export function polylineLength(pts: readonly Vec2[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return len;
}

/** Point and unit tangent at arc length s along a polyline (clamped). */
export function samplePolyline(pts: readonly Vec2[], s: number): { x: number; z: number; tx: number; tz: number } {
  let remaining = Math.max(0, s);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (remaining <= seg || i === pts.length - 1) {
      const t = seg > 0 ? Math.min(1, remaining / seg) : 0;
      return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx: seg > 0 ? (b[0] - a[0]) / seg : 1, tz: seg > 0 ? (b[1] - a[1]) / seg : 0 };
    }
    remaining -= seg;
  }
  const p = pts[0]!;
  return { x: p[0], z: p[1], tx: 1, tz: 0 };
}

/** Catmull–Rom resample of a polyline into points spaced ~`step` metres apart. */
export function smoothPolyline(pts: readonly Vec2[], step: number): Vec2[] {
  if (pts.length < 3) return resamplePolyline(pts, step);
  const out: Vec2[] = [];
  const P = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))]!;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const seg = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(1, Math.ceil(seg / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/** Linear resample at ~`step` spacing, keeping the endpoints. */
export function resamplePolyline(pts: readonly Vec2[], step: number): Vec2[] {
  const total = polylineLength(pts);
  const n = Math.max(1, Math.round(total / step));
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const s = samplePolyline(pts, (i / n) * total);
    out.push([s.x, s.z]);
  }
  return out;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
